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

export type Plan = 'standard' | 'max';
export const ACCOUNTS_PAGE = 50;

export interface PlatformOrg {
  id: string;
  slug: string;
  name: string;
  createdAt: string;
  suspended: boolean;
  suspendedAt: string | null;
  members: number;
  admins: number;
  /** "max": its meetings have no time limit (given by the platform administrator). */
  plan: Plan;
}

/** A personal account: one person who hosts meetings without an organisation. */
/** A request of the public "Contact us" form for organisations. */
export interface PlatformOrgRequest {
  id: string;
  orgName: string;
  name: string;
  contact: string;
  employees: number;
  plan: 'business' | 'enterprise' | null;
  createdAt: string;
  handled: boolean;
}
const REQUESTS_LIMIT = 500;

export interface PlatformAccount {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  plan: Plan;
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

type Row = { id: string; slug: string; name: string; created_at: Date; suspended_at: Date | null; members: string | number; admins: string | number; plan: Plan | null };
// The plan is kept with the licence; an organisation without a licence row is on the standard one.
const ORGS = 'SELECT o.id, o.slug, o.name, o.created_at, o.suspended_at, o.members, o.admins, p.plan FROM platform_orgs() o LEFT JOIN platform_plans() p ON p.org_id = o.id';
const view = (r: Row): PlatformOrg => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  createdAt: r.created_at.toISOString(),
  suspended: r.suspended_at !== null,
  suspendedAt: r.suspended_at ? r.suspended_at.toISOString() : null,
  members: Number(r.members),
  admins: Number(r.admins),
  plan: r.plan ?? 'standard',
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
    /** Called right after an organisation was suspended: its running calls end now, not at the watchdog's next pass. */
    private readonly onSuspended: () => Promise<unknown> = async () => undefined,
  ) {}

  isOwner(sub: string): boolean {
    return this.owners.has(sub);
  }

  async list(): Promise<PlatformOrg[]> {
    const r = await this.pool.query(`${ORGS} ORDER BY o.created_at DESC, o.slug`);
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
    const r = await this.pool.query(`${ORGS} WHERE o.id = $1`, [id]);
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
    const since = new Date();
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
      else if (ambiguous && slug) await this.identity.deleteOrgAdminByEmail(email, slug, since).catch(() => undefined);
      if (e instanceof PlatformError) throw e;
      if ((e as { code?: string }).code === '22023') throw new PlatformError(400, 'invalid_input', 'the organisation name is not valid');
      throw new PlatformError(503, 'create_failed', 'the organisation could not be created, please try again');
    } finally {
      client.release();
    }
    const r = await this.pool.query(`${ORGS} WHERE o.slug = $1`, [slug]);
    return view(r.rows[0] as Row);
  }

  /** Attaches one more administrator to an organisation: a new account with a password they replace at first sign-in. */
  async addAdmin(actorSub: string, id: string, input: NewAdminInput): Promise<PlatformOrgDetail> {
    if (!this.identity) throw new PlatformError(503, 'identity_unavailable', 'the sign-in service is not configured');
    const org = await this.detail(id);
    const email = input.adminEmail.trim().toLowerCase();
    const name = input.adminName.trim();
    // Somebody of this organisation already: refused before the sign-in service is asked for anything.
    const known = await withTenant(this.pool, id, (c) => c.query('SELECT 1 FROM users WHERE lower(email) = $1', [email]));
    if (known.rowCount) throw new PlatformError(409, 'email_taken', 'an account with this email already exists');
    const since = new Date();
    let kcId: string;
    try {
      kcId = (
        await this.identity.createOrgAdmin({ email, name, orgSlug: org.slug, password: input.adminPassword, role: 'org_admin', temporary: true, ...(input.lang ? { locale: input.lang } : {}) })
      ).id;
    } catch (e) {
      if (e instanceof IdentityAdminError && e.status === 409) throw new PlatformError(409, 'email_taken', 'an account with this email already exists');
      if (e instanceof IdentityAdminError && e.status === 400) throw new PlatformError(422, 'identity_rejected', 'the email or password was rejected');
      await this.identity.deleteOrgAdminByEmail(email, org.slug, since).catch(() => undefined);
      throw new PlatformError(503, 'identity_unavailable', 'the sign-in service is not reachable, please try again');
    }
    try {
      await withTenant(this.pool, id, async (c) => {
        const u = await c.query(`INSERT INTO users (org_id, external_sub, email, display_name, role) VALUES ($1, $2, $3, $4, 'org_admin') RETURNING id`, [id, kcId, email, name]);
        // An organisation without an owner gets its first administrator as the owner.
        await c.query('UPDATE organizations SET owner_user_id = $1 WHERE id = $2 AND owner_user_id IS NULL', [u.rows[0].id, id]);
        await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, NULL, $2, $3)', [id, 'platform.org.admin', `${u.rows[0].id}:by:${actorSub}`.slice(0, 200)]);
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
    if (patch.suspended === true) void this.onSuspended().catch(() => undefined);
    const out = await this.pool.query(`${ORGS} WHERE o.id = $1`, [id]);
    return view(out.rows[0] as Row);
  }

  /** Personal accounts, newest first; `q` looks in the name and the email. */
  async accounts(q: string, offset: number): Promise<{ items: PlatformAccount[]; total: number }> {
    const r = await this.pool.query('SELECT id, name, email, created_at, plan, total FROM platform_accounts($1, $2, $3)', [q, ACCOUNTS_PAGE, offset]);
    const rows = r.rows as Array<{ id: string; name: string; email: string; created_at: Date; plan: Plan; total: string }>;
    return { items: rows.map((x) => ({ id: x.id, name: x.name, email: x.email, createdAt: x.created_at.toISOString(), plan: x.plan })), total: Number(rows[0]?.total ?? 0) };
  }

  async orgRequests(): Promise<{ items: PlatformOrgRequest[]; waiting: number }> {
    const r = await this.pool.query('SELECT id, org_name, person, contact, employees, plan, created_at, handled_at, waiting FROM platform_org_requests($1)', [REQUESTS_LIMIT]);
    const rows = r.rows as Array<{ id: string; org_name: string; person: string; contact: string; employees: number; plan: 'business' | 'enterprise' | null; created_at: Date; handled_at: Date | null; waiting: string }>;
    return {
      items: rows.map((x) => ({ id: x.id, orgName: x.org_name, name: x.person, contact: x.contact, employees: x.employees, plan: x.plan, createdAt: x.created_at.toISOString(), handled: x.handled_at !== null })),
      waiting: Number(rows[0]?.waiting ?? 0),
    };
  }

  async setRequestHandled(id: string, handled: boolean): Promise<{ id: string; handled: boolean }> {
    const r = UUID_RE.test(id) ? await this.pool.query('SELECT platform_org_request_handled($1, $2) AS ok', [id, handled]) : null;
    if (!r?.rows[0]?.ok) throw new PlatformError(404, 'not_found', 'no such request');
    return { id, handled };
  }

  /** Gives an organisation or a personal account a plan; it counts at once, also in a running meeting. Audited there. */
  async setPlan(actorSub: string, id: string, plan: Plan): Promise<{ id: string; plan: Plan }> {
    const r = UUID_RE.test(id) ? await this.pool.query('SELECT kind FROM platform_set_plan($1, $2)', [id, plan]) : { rowCount: 0 };
    if (!r.rowCount) throw new PlatformError(404, 'not_found', 'no such organisation or account');
    await withTenant(this.pool, id, (c) =>
      c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, NULL, $2, $3)', [id, 'platform.org.update', `plan=${plan}:by:${actorSub}`.slice(0, 200)]),
    );
    return { id, plan };
  }

  /** Inside the creating transaction, in the new tenant: the administrator's user row, ownership, the audit row. */
  private async finish(c: PoolClient, orgId: string, sub: string, email: string, name: string, slug: string, actorSub: string): Promise<void> {
    await c.query("SELECT set_config('app.current_org', $1, true)", [orgId]);
    const u = await c.query(`INSERT INTO users (org_id, external_sub, email, display_name, role) VALUES ($1, $2, $3, $4, 'org_admin') RETURNING id`, [orgId, sub, email, name]);
    await c.query('UPDATE organizations SET owner_user_id = $1 WHERE id = $2', [u.rows[0].id, orgId]);
    await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, NULL, $2, $3)', [orgId, 'platform.org.create', `${slug}:by:${actorSub}`.slice(0, 200)]);
  }
}
