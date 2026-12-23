import type { Pool, PoolClient } from 'pg';
import { IdentityAdminError, type SignupIdentity } from '../admin/identity-admin.js';
import { withTenant } from '../db/tenant.js';
import { slugify } from '../signup/slug.js';
import { HrService } from '../attendance/hr.service.js';

export { platformOwners } from './owners.js';

/** A refusal with a stable machine-readable `code` (the console maps it to a message in the user's language). */
export class PlatformError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface PlatformOrg {
  id: string;
  slug: string;
  name: string;
  createdAt: string;
  suspended: boolean;
  suspendedAt: string | null;
  members: number;
  admins: number;
}

export interface PlatformOrgDetail extends PlatformOrg {
  adminList: Array<{ name: string; email: string; owner: boolean; disabled: boolean }>;
}

export interface NewOrgInput {
  name: string;
  adminName: string;
  /** The first administrator's sign-in (an email for now). */
  adminEmail: string;
  /** Chosen by the platform administrator; the new administrator replaces it at first sign-in. */
  adminPassword: string;
  lang?: 'uz' | 'ru' | 'en';
}

/** An administrator for an organisation that already exists. */
export type NewAdminInput = Omit<NewOrgInput, 'name'>;

type Row = { id: string; slug: string; name: string; created_at: Date; suspended_at: Date | null; members: string | number; admins: string | number };
const view = (r: Row): PlatformOrg => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  createdAt: r.created_at.toISOString(),
  suspended: r.suspended_at !== null,
  suspendedAt: r.suspended_at ? r.suspended_at.toISOString() : null,
  members: Number(r.members),
  admins: Number(r.admins),
});

const NOBODY = '00000000-0000-0000-0000-000000000000';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The platform console (owner decision 2026-12-22): organisations are opened only here, by the platform administrator, with
 * their first organisation administrator. Every cross-tenant read or write goes through the SECURITY DEFINER functions of
 * migration 050; the rows of a new organisation are written inside its own tenant context.
 */
export class PlatformService {
  constructor(
    private readonly pool: Pool,
    private readonly identity: SignupIdentity | null,
    readonly owners: ReadonlySet<string>,
  ) {}

  isOwner(sub: string): boolean {
    return this.owners.has(sub);
  }

  async list(): Promise<PlatformOrg[]> {
    const r = await this.pool.query('SELECT id, slug, name, created_at, suspended_at, members, admins FROM platform_orgs()');
    return (r.rows as Row[]).map(view);
  }

  /**
   * Today's attendance of every active organisation (owner decision 2026-12-23): the same overview an organisation's
   * administrator sees, one per organisation. Each is read inside its own tenant context.
   */
  async today() {
    const hr = new HrService(this.pool);
    const items = [];
    let date = '';
    for (const o of (await this.list()).filter((x) => !x.suspended)) {
      // No person of the organisation asks: an administrator's scope with a user id nobody has.
      const v = await hr.today({ orgId: o.id, orgSlug: o.slug, userId: NOBODY, role: 'org_admin', sub: '', email: '', name: '', platform: true }, {});
      date = v.date;
      items.push({ slug: o.slug, name: o.name, totals: v.totals, departments: v.departments, lists: v.lists });
    }
    return { date, items };
  }

  async detail(id: string): Promise<PlatformOrgDetail> {
    if (!UUID_RE.test(id)) throw new PlatformError(404, 'not_found', 'no such organisation');
    const r = await this.pool.query('SELECT id, slug, name, created_at, suspended_at, members, admins FROM platform_orgs() WHERE id = $1', [id]);
    if (!r.rows[0]) throw new PlatformError(404, 'not_found', 'no such organisation');
    const a = await this.pool.query('SELECT display_name, email, is_owner, disabled FROM platform_org_admins($1)', [id]);
    return {
      ...view(r.rows[0] as Row),
      adminList: (a.rows as Array<{ display_name: string; email: string; is_owner: boolean | null; disabled: boolean }>).map((x) => ({
        name: x.display_name,
        email: x.email,
        owner: x.is_owner === true,
        disabled: x.disabled,
      })),
    };
  }

  /**
   * Creates the organisation and its first administrator (the organisation's owner) in one go: the database rows and the
   * identity-provider account appear together or not at all.
   */
  async create(actorSub: string, input: NewOrgInput): Promise<PlatformOrg> {
    if (!this.identity) throw new PlatformError(503, 'identity_unavailable', 'the sign-in service is not configured');
    const name = input.name.trim();
    const email = input.adminEmail.trim().toLowerCase();
    const adminName = input.adminName.trim();
    const client = await this.pool.connect();
    let kcId: string | null = null;
    let slug: string | null = null;
    let ambiguous = false;
    try {
      await client.query('BEGIN');
      const org = (await client.query('SELECT org_id, slug FROM create_platform_org($1, $2)', [slugify(name), name])).rows[0] as { org_id: string; slug: string };
      slug = org.slug;
      try {
        kcId = (
          await this.identity.createOrgAdmin({ email, name: adminName, orgSlug: slug, password: input.adminPassword, role: 'org_admin', temporary: true, ...(input.lang ? { locale: input.lang } : {}) })
        ).id;
      } catch (e) {
        if (e instanceof IdentityAdminError && e.status === 409) throw new PlatformError(409, 'email_taken', 'an account with this email already exists');
        if (e instanceof IdentityAdminError && e.status === 400) throw new PlatformError(422, 'identity_rejected', 'the email or password was rejected');
        ambiguous = true;
        throw new PlatformError(503, 'identity_unavailable', 'the sign-in service is not reachable, please try again');
      }
      await this.finish(client, org.org_id, kcId, email, adminName, slug, actorSub);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (kcId) await this.identity.deleteUser(kcId).catch(() => undefined);
      else if (ambiguous && slug) await this.identity.deleteOrgAdminByEmail(email, slug).catch(() => undefined);
      if (e instanceof PlatformError) throw e;
      if ((e as { code?: string }).code === '22023') throw new PlatformError(400, 'invalid_input', 'the organisation name is not valid');
      throw new PlatformError(503, 'create_failed', 'the organisation could not be created, please try again');
    } finally {
      client.release();
    }
    const r = await this.pool.query('SELECT id, slug, name, created_at, suspended_at, members, admins FROM platform_orgs() WHERE slug = $1', [slug]);
    return view(r.rows[0] as Row);
  }

  /** Attaches one more administrator to an organisation: a new account with a password they replace at first sign-in. */
  async addAdmin(actorSub: string, id: string, input: NewAdminInput): Promise<PlatformOrgDetail> {
    if (!this.identity) throw new PlatformError(503, 'identity_unavailable', 'the sign-in service is not configured');
    const org = await this.detail(id);
    const email = input.adminEmail.trim().toLowerCase();
    const name = input.adminName.trim();
    let kcId: string;
    try {
      kcId = (
        await this.identity.createOrgAdmin({ email, name, orgSlug: org.slug, password: input.adminPassword, role: 'org_admin', temporary: true, ...(input.lang ? { locale: input.lang } : {}) })
      ).id;
    } catch (e) {
      if (e instanceof IdentityAdminError && e.status === 409) throw new PlatformError(409, 'email_taken', 'an account with this email already exists');
      if (e instanceof IdentityAdminError && e.status === 400) throw new PlatformError(422, 'identity_rejected', 'the email or password was rejected');
      await this.identity.deleteOrgAdminByEmail(email, org.slug).catch(() => undefined);
      throw new PlatformError(503, 'identity_unavailable', 'the sign-in service is not reachable, please try again');
    }
    try {
      await withTenant(this.pool, id, async (c) => {
        const u = await c.query(`INSERT INTO users (org_id, external_sub, email, display_name, role) VALUES ($1, $2, $3, $4, 'org_admin') RETURNING id`, [id, kcId, email, name]);
        // An organisation without an owner gets its first administrator as the owner.
        await c.query('UPDATE organizations SET owner_user_id = $1 WHERE id = $2 AND owner_user_id IS NULL', [u.rows[0].id, id]);
        await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, NULL, $2, $3)', [id, 'platform.org.admin', `${email}:by:${actorSub}`.slice(0, 200)]);
      });
    } catch {
      await this.identity.deleteUser(kcId).catch(() => undefined);
      throw new PlatformError(503, 'create_failed', 'the administrator could not be added, please try again');
    }
    return this.detail(id);
  }

  /** Renames and/or suspends or resumes an organisation; the change is written to the organisation's own audit log. */
  async update(actorSub: string, id: string, patch: { name?: string; suspended?: boolean }): Promise<PlatformOrg> {
    if (!UUID_RE.test(id)) throw new PlatformError(404, 'not_found', 'no such organisation');
    let r;
    try {
      r = await this.pool.query('SELECT id FROM platform_org_update($1, $2, $3)', [id, patch.name?.trim() ?? null, patch.suspended ?? null]);
    } catch (e) {
      if ((e as { code?: string }).code === '22023') throw new PlatformError(400, 'invalid_input', 'the organisation name is not valid');
      throw e;
    }
    if (!r.rows[0]) throw new PlatformError(404, 'not_found', 'no such organisation');
    const what = [patch.name !== undefined ? 'name' : '', patch.suspended === true ? 'suspended' : patch.suspended === false ? 'resumed' : ''].filter(Boolean).join(',');
    await withTenant(this.pool, id, (c) =>
      c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, NULL, $2, $3)', [id, 'platform.org.update', `${what}:by:${actorSub}`.slice(0, 200)]),
    );
    const out = await this.pool.query('SELECT id, slug, name, created_at, suspended_at, members, admins FROM platform_orgs() WHERE id = $1', [id]);
    return view(out.rows[0] as Row);
  }

  /** Inside the creating transaction, in the new tenant: the administrator's user row, ownership, the audit row. */
  private async finish(c: PoolClient, orgId: string, sub: string, email: string, name: string, slug: string, actorSub: string): Promise<void> {
    await c.query("SELECT set_config('app.current_org', $1, true)", [orgId]);
    const u = await c.query(`INSERT INTO users (org_id, external_sub, email, display_name, role) VALUES ($1, $2, $3, $4, 'org_admin') RETURNING id`, [orgId, sub, email, name]);
    await c.query('UPDATE organizations SET owner_user_id = $1 WHERE id = $2', [u.rows[0].id, orgId]);
    await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, NULL, $2, $3)', [orgId, 'platform.org.create', `${slug}:by:${actorSub}`.slice(0, 200)]);
  }
}
