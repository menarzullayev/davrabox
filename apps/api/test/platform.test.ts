import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { IdentityAdminError, type NewOrgAdmin, type SignupIdentity } from '../src/admin/identity-admin.js';
import { IdentityGuard, IDENTITY_VERIFIER, VERIFIER } from '../src/auth/auth.guard.js';
import type { Identity } from '../src/auth/jwt.js';
import { PLATFORM, PlatformController, PlatformGuard } from '../src/platform/platform.controller.js';
import { platformOwners, PlatformService } from '../src/platform/platform.service.js';

// Integration: the platform console over real HTTP (Nest) against real Postgres (migration 050). Only the identity provider
// and the token verifier are fakes.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 4 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const OWNER_SUB = `owner-${sfx}`;
const PASSWORD = 'Plum-Kettle-Orbit-42';

class FakeIdp implements SignupIdentity {
  created: NewOrgAdmin[] = [];
  deleted: string[] = [];
  fail: IdentityAdminError | null = null;
  async createOrgAdmin(u: NewOrgAdmin) {
    if (this.fail) throw this.fail;
    this.created.push(u);
    return { id: crypto.randomUUID() };
  }
  async deleteUser(sub: string) {
    this.deleted.push(sub);
  }
  cleanups: Array<{ email: string; since: Date }> = [];
  async deleteOrgAdminByEmail(email: string, _slug: string, since: Date) {
    this.cleanups.push({ email, since });
  }
}
const idp = new FakeIdp();
let suspensions = 0;
const service = new PlatformService(pool, idp, platformOwners({ PLATFORM_OWNER_SUBS: ` ${OWNER_SUB} , other-owner ` }), async () => void suspensions++);

// "tok:<sub>": the real verifier is tested elsewhere; any role or organisation, the platform guard looks only at the subject.
const verify = async (t: string): Promise<Identity> => {
  if (!t.startsWith('tok:')) throw new Error('bad token');
  const sub = t.slice(4);
  return { sub, email: `${sub}@t.local`, name: sub, orgSlug: 'whatever', role: 'org_admin' };
};

@Module({
  controllers: [PlatformController],
  providers: [{ provide: PLATFORM, useValue: service }, { provide: VERIFIER, useValue: verify }, { provide: IDENTITY_VERIFIER, useValue: verify }, IdentityGuard, PlatformGuard],
})
class TestModule {}

let app: INestApplication;
let base = '';
const slugs: string[] = [];
let n = 0;

async function call(method: string, path: string, body?: unknown, sub: string | null = OWNER_SUB) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(sub ? { Authorization: `Bearer tok:${sub}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const b = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (b.slug) slugs.push(b.slug);
  return { status: res.status, body: b };
}
const newOrg = (o: Record<string, unknown> = {}) => {
  n += 1;
  return call('POST', '/v1/platform/orgs', { name: `Acme ${sfx} ${n}`, adminName: 'Dilnoza Karimova', adminEmail: `admin${n}-${sfx}@acme.example`, adminPassword: PASSWORD, ...o });
};

beforeAll(async () => {
  app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = (await app.getUrl()).replace('[::1]', '127.0.0.1');
});
afterAll(async () => {
  await owner.query('DELETE FROM organizations WHERE slug = ANY($1)', [slugs]);
  await app.close();
  await pool.end();
  await owner.end();
});

describe('platform console: who may use it', () => {
  it('nobody without a token; an organisation admin who is not the platform owner gets 403 everywhere', async () => {
    expect((await call('GET', '/v1/platform/orgs', undefined, null)).status).toBe(401);
    for (const [m, p, b] of [
      ['GET', '/v1/platform/orgs', undefined],
      ['POST', '/v1/platform/orgs', { name: 'Nope Org', adminName: 'X', adminEmail: 'x@acme.example', adminPassword: PASSWORD }],
      ['GET', '/v1/platform/orgs/00000000-0000-4000-8000-000000000000', undefined],
      ['PATCH', '/v1/platform/orgs/00000000-0000-4000-8000-000000000000', { suspended: true }],
      ['PUT', '/v1/platform/orgs/00000000-0000-4000-8000-000000000000/plan', { plan: 'max' }],
      ['GET', '/v1/platform/accounts', undefined],
    ] as const) {
      expect((await call(m, p, b, `admin-of-some-org-${sfx}`)).status, `${m} ${p}`).toBe(403);
    }
    expect(idp.created).toHaveLength(0);
  });

  it('/me tells the app whether to show the console', async () => {
    expect((await call('GET', '/v1/platform/me')).body).toEqual({ owner: true });
    expect((await call('GET', '/v1/platform/me', undefined, 'someone')).body).toEqual({ owner: false });
  });

  it('an empty PLATFORM_OWNER_SUBS means nobody', () => {
    expect(platformOwners({}).size).toBe(0);
    expect(platformOwners({ PLATFORM_OWNER_SUBS: ' , ' }).size).toBe(0);
  });
});

describe('platform console: organisations', () => {
  it('creates the organisation and its first admin (temporary password, owner of the organisation), audited', async () => {
    const r = await newOrg({ name: `Toshkent Savdo ${sfx}` });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ name: `Toshkent Savdo ${sfx}`, members: 1, admins: 1, suspended: false });
    const slug = r.body.slug as string;
    expect(slug).toMatch(/^toshkent-savdo-/);
    const kc = idp.created.at(-1)!;
    expect(kc).toMatchObject({ orgSlug: slug, name: 'Dilnoza Karimova', password: PASSWORD, role: 'org_admin', temporary: true });
    const org = (await owner.query('SELECT id, kind, owner_user_id FROM organizations WHERE slug = $1', [slug])).rows[0];
    expect(org.kind).toBe('organization');
    const users = (await owner.query('SELECT id, role, email FROM users WHERE org_id = $1', [org.id])).rows;
    expect(users).toEqual([{ id: org.owner_user_id, role: 'org_admin', email: kc.email }]);
    const lic = (await owner.query('SELECT trial_ends_at FROM org_licenses WHERE org_id = $1', [org.id])).rows;
    expect(lic.every((l) => l.trial_ends_at === null)).toBe(true); // no trial: never purged, no limits
    const audit = (await owner.query('SELECT action, target FROM audit_log WHERE org_id = $1', [org.id])).rows;
    expect(audit).toEqual([{ action: 'platform.org.create', target: `${slug}:by:${OWNER_SUB}` }]);
  });

  it('refuses bad input, a weak password and the password equal to the login, creating nothing', async () => {
    const before = idp.created.length;
    expect((await newOrg({ name: 'A' })).status).toBe(400);
    expect((await newOrg({ adminEmail: 'not-an-email' })).status).toBe(400);
    expect((await newOrg({ adminPassword: 'short' })).status).toBe(400);
    expect((await newOrg({ adminPassword: 'aaaaaaaaaaaaaa' })).body.code).toBe('weak_password');
    expect((await newOrg({ adminEmail: 'same-password@acme.example', adminPassword: 'same-password@acme.example' })).status).toBe(400);
    expect((await newOrg({ extra: true })).status).toBe(400);
    expect(idp.created.length).toBe(before);
  });

  it('a login that already exists: 409 and no organisation is left behind', async () => {
    const name = `Clash ${sfx}`;
    idp.fail = new IdentityAdminError(409, 'exists');
    const r = await newOrg({ name });
    idp.fail = null;
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('email_taken');
    expect((await owner.query('SELECT 1 FROM organizations WHERE name = $1', [name])).rowCount).toBe(0);
  });

  it('identity provider down: 503, nothing left behind', async () => {
    const name = `Down ${sfx}`;
    idp.fail = new IdentityAdminError(502, 'down');
    const r = await newOrg({ name });
    idp.fail = null;
    expect(r.status).toBe(503);
    expect((await owner.query('SELECT 1 FROM organizations WHERE name = $1', [name])).rowCount).toBe(0);
  });

  it('lists organisations with member counts, never personal workspaces', async () => {
    const made = await newOrg();
    const personal = (await pool.query('SELECT slug FROM create_personal_workspace($1, $2, $3, $4, 10, 30)', [`solo-${sfx}`, 'Solo', `hash-plat-${sfx}`, 'ip'])).rows[0].slug as string;
    slugs.push(personal);
    const list = await call('GET', '/v1/platform/orgs');
    expect(list.status).toBe(200);
    const slugsListed = (list.body.items as Array<{ slug: string }>).map((o) => o.slug);
    expect(slugsListed).toContain(made.body.slug);
    expect(slugsListed).not.toContain(personal);
    expect((list.body.items as Array<{ slug: string; members: number }>).find((o) => o.slug === made.body.slug)?.members).toBe(1);
  });

  it('detail shows the administrators; unknown or malformed ids are 404', async () => {
    const made = await newOrg({ adminName: 'Aziz Admin' });
    const d = await call('GET', `/v1/platform/orgs/${made.body.id}`);
    expect(d.status).toBe(200);
    expect(d.body.adminList).toEqual([{ name: 'Aziz Admin', email: idp.created.at(-1)!.email, owner: true, disabled: false }]);
    expect((await call('GET', '/v1/platform/orgs/00000000-0000-4000-8000-000000000000')).status).toBe(404);
    expect((await call('GET', '/v1/platform/orgs/not-a-uuid')).status).toBe(404);
  });

  it('attaches another administrator to an existing organisation; not to a personal account, not with a taken login', async () => {
    const made = await newOrg();
    const body = { adminName: 'Nodira Aliyeva', adminEmail: `second-${sfx}@acme.example`, adminPassword: PASSWORD };
    const r = await call('POST', `/v1/platform/orgs/${made.body.id}/admins`, body);
    expect(r.status).toBe(201);
    expect(r.body.adminList.map((a: { name: string; owner: boolean }) => [a.name, a.owner])).toEqual([['Dilnoza Karimova', true], ['Nodira Aliyeva', false]]);
    expect(idp.created.at(-1)).toMatchObject({ orgSlug: made.body.slug, role: 'org_admin', temporary: true });
    expect((await call('POST', `/v1/platform/orgs/${made.body.id}/admins`, body, 'someone')).status).toBe(403);
    expect((await call('POST', `/v1/platform/orgs/${made.body.id}/admins`, { ...body, name: 'x' })).status).toBe(400);
    idp.fail = new IdentityAdminError(409, 'exists');
    const taken = await call('POST', `/v1/platform/orgs/${made.body.id}/admins`, body);
    idp.fail = null;
    expect([taken.status, taken.body.code]).toEqual([409, 'email_taken']);
    const personal = (await owner.query("SELECT id FROM organizations WHERE kind = 'personal' AND slug = ANY($1)", [slugs])).rows[0];
    if (personal) expect((await call('POST', `/v1/platform/orgs/${personal.id}/admins`, body)).status).toBe(404);
  });

  it('an administrator who is already there is refused before the sign-in service is touched; an unclear failure cleans up only its own attempt', async () => {
    const made = await newOrg();
    const email = idp.created.at(-1)!.email;
    const path = `/v1/platform/orgs/${made.body.id}/admins`;
    const before = [idp.created.length, idp.cleanups.length];
    idp.fail = new IdentityAdminError(502, 'down'); // what used to end in deleting the existing administrator's sign-in
    const again = await call('POST', path, { adminName: 'Dilnoza Karimova', adminEmail: email.toUpperCase(), adminPassword: PASSWORD });
    expect([again.status, again.body.code]).toEqual([409, 'email_taken']);
    expect([idp.created.length, idp.cleanups.length]).toEqual(before);
    const t0 = Date.now();
    const other = `third-${sfx}@acme.example`;
    expect((await call('POST', path, { adminName: 'Yangi Admin', adminEmail: other, adminPassword: PASSWORD })).status).toBe(503);
    idp.fail = null;
    expect(idp.cleanups.at(-1)!.email).toBe(other);
    expect(idp.cleanups.at(-1)!.since.getTime()).toBeGreaterThanOrEqual(t0);
  });

  it('an old self-opened trial nobody used as an organisation is a personal account (migration 057)', async () => {
    const { readFile } = await import('node:fs/promises');
    const sql = await readFile(new URL('../migrations/057_self_opened_accounts.sql', import.meta.url), 'utf8');
    const c = await owner.connect();
    try {
      await c.query('BEGIN');
      const make = async (k: string, self: boolean) => {
        const id = (await c.query('INSERT INTO organizations (slug, name) VALUES ($1, $1) RETURNING id', [`${k}-${sfx}`])).rows[0].id as string;
        await c.query("INSERT INTO org_licenses (org_id, seats_limit, trial_ends_at) VALUES ($1, 10, now() + interval '7 days')", [id]);
        if (self) await c.query('INSERT INTO trial_signups (org_id, email_hash, ip_hash) VALUES ($1, $2, $3)', [id, `h-${k}-${sfx}`, 'ip']);
        return id;
      };
      const solo = await make('solo57', true);
      const used = await make('used57', true);
      const opened = await make('opened57', false);
      await c.query("SELECT set_config('app.current_org', $1, true)", [used]);
      await c.query("INSERT INTO departments (org_id, name) VALUES ($1, 'Savdo')", [used]);
      await c.query(sql);
      const kind = async (id: string) => (await c.query('SELECT o.kind, l.trial_ends_at FROM organizations o JOIN org_licenses l ON l.org_id = o.id WHERE o.id = $1', [id])).rows[0];
      expect(await kind(solo)).toEqual({ kind: 'personal', trial_ends_at: null });
      expect((await kind(used)).kind).toBe('organization');
      expect((await kind(opened)).kind).toBe('organization');
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  });

  it('gives an organisation the max plan: listed, audited, its trial over for good, its seats free', async () => {
    const made = await newOrg();
    const id = made.body.id as string;
    expect(made.body.plan).toBe('standard');
    await owner.query("INSERT INTO org_licenses (org_id, seats_limit, trial_ends_at, max_participants, max_meeting_minutes) VALUES ($1, 10, now() - interval '90 days', 10, 30)", [id]);
    expect((await call('PUT', `/v1/platform/orgs/${id}/plan`, { plan: 'max' })).body).toEqual({ id, plan: 'max' });
    expect((await call('GET', `/v1/platform/orgs/${id}`)).body.plan).toBe('max');
    expect((await call('GET', '/v1/platform/orgs')).body.items.find((o: { id: string }) => o.id === id).plan).toBe('max');
    expect((await owner.query('SELECT trial_ends_at, seats_limit FROM org_licenses WHERE org_id = $1', [id])).rows[0]).toEqual({ trial_ends_at: null, seats_limit: null });
    expect((await owner.query("SELECT target FROM audit_log WHERE org_id = $1 AND action = 'platform.org.update'", [id])).rows[0].target).toContain('plan=max');
    expect((await call('PUT', `/v1/platform/orgs/${id}/plan`, { plan: 'gold' })).status).toBe(400);
    expect((await call('PUT', '/v1/platform/orgs/00000000-0000-4000-8000-000000000000/plan', { plan: 'max' })).status).toBe(404);
  });

  it('finds a personal account by name or email and gives it the max plan; it keeps its single seat', async () => {
    const slug = `solo-${sfx}`;
    slugs.push(slug);
    const w = (await owner.query('SELECT org_id FROM create_personal_workspace($1, $2, $3, $4, 100, 30)', [slug, 'Solo', `acc-${sfx}`, 'ip'])).rows[0].org_id as string;
    await owner.query("INSERT INTO users (org_id, external_sub, email, display_name, role) VALUES ($1, $2, $3, $4, 'org_admin')", [w, `solo-${sfx}`, `solo-${sfx}@t.local`, `Yakka ${sfx}`]);
    for (const q of [`yakka ${sfx}`, `SOLO-${sfx}@`]) {
      const r = await call('GET', `/v1/platform/accounts?q=${encodeURIComponent(q)}`);
      expect(r.body.total).toBe(1);
      expect(r.body.items[0]).toMatchObject({ id: w, name: `Yakka ${sfx}`, plan: 'standard' });
    }
    expect((await call('GET', '/v1/platform/accounts?q=%25')).body.items.some((x: { id: string }) => x.id === w)).toBe(false); // no wildcards
    expect((await call('PUT', `/v1/platform/orgs/${w}/plan`, { plan: 'max' })).status).toBe(200);
    expect((await owner.query('SELECT plan, seats_limit FROM org_licenses WHERE org_id = $1', [w])).rows[0]).toEqual({ plan: 'max', seats_limit: 1 });
  });

  it('renames; a personal workspace cannot be changed from here', async () => {
    const made = await newOrg();
    const r = await call('PATCH', `/v1/platform/orgs/${made.body.id}`, { name: `Renamed ${sfx}` });
    expect(r.status).toBe(200);
    expect(r.body.name).toBe(`Renamed ${sfx}`);
    expect((await call('PATCH', `/v1/platform/orgs/${made.body.id}`, {})).status).toBe(400);
    const personal = (await owner.query("SELECT id FROM organizations WHERE kind = 'personal' AND slug = ANY($1)", [slugs])).rows[0];
    if (personal) expect((await call('PATCH', `/v1/platform/orgs/${personal.id}`, { suspended: true })).status).toBe(404);
  });

  it('suspending closes the organisation to its members and to guests; resuming opens it again', async () => {
    const made = await newOrg();
    const slug = made.body.slug as string;
    const orgId = made.body.id as string;
    // a meeting of that organisation, open to everyone
    await owner.query(
      `INSERT INTO meetings (org_id, code, title, host_user_id, guest_mode) SELECT $1, $2, 'M', owner_user_id, 'open' FROM organizations WHERE id = $1`,
      [orgId, `7${Date.now()}`.slice(0, 11)],
    );
    const code = (await owner.query('SELECT code FROM meetings WHERE org_id = $1', [orgId])).rows[0].code as string;
    const adminSub = (await owner.query('SELECT external_sub FROM users WHERE org_id = $1', [orgId])).rows[0].external_sub as string;
    expect((await pool.query('SELECT org_id FROM guest_meeting_lookup($1)', [code])).rowCount).toBe(1);

    const s = await call('PATCH', `/v1/platform/orgs/${orgId}`, { suspended: true });
    expect(s.body.suspended).toBe(true);
    expect(suspensions).toBe(1); // the running calls are closed at once
    await expect(pool.query('SELECT * FROM member_lookup($1, $2, $3, $4)', [slug, adminSub, 'a@acme.example', 'A'])).rejects.toMatchObject({ code: 'DB002' });
    expect((await pool.query('SELECT * FROM user_membership($1, $2)', [adminSub, slug])).rowCount).toBe(0);
    expect((await pool.query('SELECT org_id FROM guest_meeting_lookup($1)', [code])).rowCount).toBe(0);

    expect((await pool.query('SELECT * FROM user_memberships($1)', [adminSub])).rowCount).toBe(0); // not offered in the switcher either
    // a paired kiosk is told apart from a revoked one, so it works again once the organisation is resumed
    const zone = (await owner.query("INSERT INTO attendance_zones (org_id, name, lat, lng, radius_m) VALUES ($1, 'Z', 41.3, 69.2, 100) RETURNING id", [orgId])).rows[0].id;
    const tokenHash = orgId.replaceAll('-', '').repeat(2); // 64 hex characters
    await owner.query("INSERT INTO attendance_kiosks (org_id, zone_id, name, token_hash, paired_at, pairing_expires_at) VALUES ($1, $2, 'K', $3, now(), now())", [orgId, zone, tokenHash]);
    expect((await pool.query('SELECT revoked, suspended FROM kiosk_lookup($1)', [tokenHash])).rows).toEqual([{ revoked: false, suspended: true }]);

    const back = await call('PATCH', `/v1/platform/orgs/${orgId}`, { suspended: false });
    expect(back.body.suspended).toBe(false);
    expect(suspensions).toBe(1);
    expect((await pool.query('SELECT * FROM member_lookup($1, $2, $3, $4)', [slug, adminSub, 'a@acme.example', 'A'])).rowCount).toBe(1);
    const audit = (await owner.query("SELECT target FROM audit_log WHERE org_id = $1 AND action = 'platform.org.update' ORDER BY id", [orgId])).rows.map((r) => r.target);
    expect(audit).toEqual([`suspended:by:${OWNER_SUB}`, `resumed:by:${OWNER_SUB}`]);
  });
});

describe("platform console: every organisation's attendance today", () => {
  it('one overview per active organisation, its own people only; nobody but the platform administrator', async () => {
    const a = (await newOrg()).body;
    const b = (await newOrg()).body;
    const c = (await newOrg()).body;
    for (const o of [a, b]) {
      const u = (await owner.query("INSERT INTO users (org_id, external_sub, email, display_name, role) VALUES ($1, $2, $3, $4, 'member') RETURNING id", [o.id, `emp-${o.slug}`, `emp@${o.slug}.example`, `Worker ${o.slug}`])).rows[0].id;
      const e = (await owner.query('INSERT INTO attendance_employees (org_id, user_id) VALUES ($1, $2) RETURNING id', [o.id, u])).rows[0].id;
      if (o === a) await owner.query("INSERT INTO attendance_checkins (org_id, employee_id, kind, at, status) VALUES ($1, $2, 'in', now(), 'accepted')", [o.id, e]);
    }
    await call('PATCH', `/v1/platform/orgs/${c.id}`, { suspended: true });
    const r = await call('GET', '/v1/platform/attendance/today');
    expect(r.status).toBe(200);
    const of = (o: Record<string, any>) => r.body.items.find((x: { slug: string }) => x.slug === o.slug);
    expect(of(a)).toMatchObject({ name: a.name, totals: { present: 1 } });
    expect(of(a).lists.present.map((p: { name: string }) => p.name)).toEqual([`Worker ${a.slug}`]);
    expect(of(a).departments).toHaveLength(1);
    expect(of(b)).toMatchObject({ totals: { present: 0 }, lists: { present: [] } });
    expect(of(c)).toBeUndefined();
    expect((await call('GET', '/v1/platform/attendance/today', undefined, 'someone')).status).toBe(403);
  });
});
