import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { AuthGuard, POOL, VERIFIER } from '../src/auth/auth.guard.js';
import type { Identity } from '../src/auth/jwt.js';
import { AdminGuard } from '../src/admin/admin.controller.js';
import { AdminService } from '../src/admin/admin.service.js';
import { EMPLOYEES, EmployeesController } from '../src/admin/employees.controller.js';
import { EmployeesService, passwordProblem } from '../src/admin/employees.js';
import { IdentityAdminError, type EmployeeIdentity, type EmployeeProfile, type NewEmployeeIdentity } from '../src/admin/identity-admin.js';
import { AttendanceService } from '../src/attendance/attendance.service.js';
import { FaceRefusedError, type FaceEnroller } from '../src/attendance/face-client.js';
import type { AttendanceStore } from '../src/attendance/store.js';
import { KeyResolver } from '../src/byok/key-resolver.js';
import { masterKeyFrom } from '../src/files/crypto.js';

// Integration: the employee form's API (one request = account + membership + attendance employee + photos) over real HTTP
// against real Postgres (RLS). The identity provider, the face service and the object store are fakes.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 6 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `emp-a-${sfx}`;
const slugB = `emp-b-${sfx}`;
const PW = 'Kz7!mQ2#vLp9xRt4';

class MemStore implements AttendanceStore {
  objects = new Map<string, Buffer>();
  failPut = false;
  async put(k: string, b: Buffer) {
    if (this.failPut) throw new Error('storage down');
    this.objects.set(k, b);
  }
  async get(k: string) {
    const o = this.objects.get(k);
    if (!o) throw new Error('NoSuchKey');
    return o;
  }
  async delete(k: string) {
    this.objects.delete(k);
  }
}

class FakeIdp implements EmployeeIdentity {
  accounts = new Map<string, EmployeeProfile & { orgSlug: string; password: string; temporary: boolean }>();
  created: NewEmployeeIdentity[] = [];
  deleted: string[] = [];
  failCreate: IdentityAdminError | null = null;
  failDelete = false;
  failPassword = false;
  async createEmployee(u: NewEmployeeIdentity) {
    if (this.failCreate) throw this.failCreate;
    for (const a of this.accounts.values()) if (a.login === u.login) throw new IdentityAdminError(409, 'this login is already taken', 'login_taken');
    this.created.push(u);
    const id = randomUUID();
    this.accounts.set(id, { login: u.login, email: u.email, firstName: u.firstName, lastName: u.lastName, orgSlug: u.orgSlug, password: u.password, temporary: u.mustChangePassword });
    return { id };
  }
  async readEmployee(sub: string, orgSlug: string) {
    const a = this.accounts.get(sub);
    if (!a || a.orgSlug !== orgSlug) return null;
    return { login: a.login, email: a.email, firstName: a.firstName, lastName: a.lastName };
  }
  async updateEmployee(sub: string, orgSlug: string, patch: Partial<EmployeeProfile>) {
    const a = this.accounts.get(sub);
    if (!a || a.orgSlug !== orgSlug) throw new IdentityAdminError(400, 'no such account');
    const before = { login: a.login, email: a.email, firstName: a.firstName, lastName: a.lastName };
    Object.assign(a, patch);
    return before;
  }
  async setPassword(sub: string, orgSlug: string, password: string, temporary: boolean) {
    const a = this.accounts.get(sub);
    if (!a || a.orgSlug !== orgSlug) throw new IdentityAdminError(400, 'no such account');
    if (this.failPassword) throw new IdentityAdminError(400, 'the password does not meet the policy', 'weak_password');
    a.password = password;
    a.temporary = temporary;
  }
  async deleteUser(sub: string) {
    if (this.failDelete) throw new IdentityAdminError(502, 'identity provider could not delete the user');
    this.deleted.push(sub);
    this.accounts.delete(sub);
  }
}

const store = new MemStore();
const idp = new FakeIdp();
const fakeFace: FaceEnroller & { refuse: Set<number>; calls: number; configured: boolean } = {
  configured: true,
  refuse: new Set(),
  calls: 0,
  async enroll() {
    const n = this.calls++;
    if (this.refuse.has(n)) throw new FaceRefusedError('no_face');
    return { embedding: Array.from({ length: 512 }, (_, i) => i / 512), quality: 0.9, bbox: [1, 2, 3, 4] };
  },
};
const master = masterKeyFrom(randomBytes(32).toString('base64'));
const attendance = new AttendanceService(pool, { faces: fakeFace, storage: { store, keys: new KeyResolver(pool, master) } });
const adminSvc = new AdminService(pool, null);
const svc = new EmployeesService(pool, idp, attendance, (c, id) => adminSvc.userItem(c, id));

const fakeVerifier = async (token: string): Promise<Identity> => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Identity;

@Module({
  controllers: [EmployeesController],
  providers: [{ provide: POOL, useValue: pool }, { provide: VERIFIER, useValue: fakeVerifier }, { provide: EMPLOYEES, useValue: svc }, AuthGuard, AdminGuard],
})
class TestModule {}

let app: INestApplication;
let base = '';
interface Actor { token: string; orgId: string; userId: string }
async function mkUser(slug: string, sub: string, role: 'org_admin' | 'member'): Promise<Actor> {
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, sub, `${sub}@t.local`, sub, role]);
  const identity: Identity = { sub, email: `${sub}@t.local`, name: sub, orgSlug: slug, role };
  return { token: Buffer.from(JSON.stringify(identity)).toString('base64url'), orgId: r.rows[0].org_id, userId: r.rows[0].user_id };
}
const fakeJpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(2000)]);

function form(fields: Record<string, string>, photos: Buffer[] = []): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  photos.forEach((p, i) => f.append('photos', new Blob([new Uint8Array(p)], { type: 'image/jpeg' }), `p${i}.jpg`));
  return f;
}
async function call(method: string, path: string, token: string | null, body?: FormData) {
  const res = await fetch(`${base}/v1/admin/employees${path}`, { method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* empty */
  }
  return { status: res.status, body: json, text };
}
const valid = (over: Record<string, string> = {}) => ({ firstName: 'Ali', lastName: 'Valiyev', login: `ali.${sfx}`, password: PW, consent: 'true', consentVersion: 'v1', ...over });
const rows = async (orgId: string) => ({
  users: (await owner.query('SELECT id, login, email, display_name FROM users WHERE org_id = $1 AND login IS NOT NULL ORDER BY created_at', [orgId])).rows,
  employees: (await owner.query('SELECT id, user_id FROM attendance_employees WHERE org_id = $1', [orgId])).rows,
  photos: (await owner.query('SELECT id, employee_id, object_key FROM attendance_photos WHERE org_id = $1', [orgId])).rows,
});

let adminA: Actor, memberA: Actor, adminB: Actor, admin2A: Actor;
beforeAll(async () => {
  app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  adminA = await mkUser(slugA, `ada-${sfx}`, 'org_admin');
  admin2A = await mkUser(slugA, `ad2a-${sfx}`, 'org_admin');
  memberA = await mkUser(slugA, `mema-${sfx}`, 'member');
  adminB = await mkUser(slugB, `adb-${sfx}`, 'org_admin');
});
afterAll(async () => {
  await app.close();
  await owner.query('DELETE FROM organizations WHERE slug = ANY($1)', [[slugA, slugB]]);
  await pool.end();
  await owner.end();
});
function resetFakes() {
  fakeFace.refuse.clear();
  fakeFace.calls = 0;
  store.failPut = false;
  idp.failCreate = null;
  idp.failDelete = false;
  idp.failPassword = false;
}
beforeEach(resetFakes);

describe('password rules', () => {
  it('follow the realm policy and the simple-password rule', () => {
    expect(passwordProblem('short1!A', 'ali', null)).toMatch(/12 to 128/);
    expect(passwordProblem('ali.valiyev.x', 'ali.valiyev.x', null)).toMatch(/login/);
    expect(passwordProblem('aaaaaaaaaaaaaaa', 'ali', null)).toMatch(/simple/);
    expect(passwordProblem(PW, 'ali', 'ali@t.local')).toBeNull();
  });
});

describe('POST /v1/admin/employees', () => {
  it('a member gets 403 and nobody gets in without a token', async () => {
    expect((await call('POST', '', memberA.token, form(valid(), [fakeJpeg()]))).status).toBe(403);
    expect((await call('POST', '', null, form(valid(), [fakeJpeg()]))).status).toBe(401);
  });

  it('creates the account, the member, the employee and the photos in one request; the password never comes back', async () => {
    const r = await call('POST', '', adminA.token, form(valid(), [fakeJpeg(), fakeJpeg()]));
    expect(r.status).toBe(201);
    expect(r.text).not.toContain(PW);
    expect(r.body.user).toMatchObject({ login: `ali.${sfx}`, email: '', displayName: 'Ali Valiyev', role: 'member' });
    expect(r.body.photos).toBe(2);
    const made = idp.created.at(-1)!;
    expect(made).toMatchObject({ login: `ali.${sfx}`, email: null, orgSlug: slugA, role: 'member', mustChangePassword: false, password: PW });
    const db = await rows(adminA.orgId);
    expect(db.users).toHaveLength(1);
    expect(db.employees.map((e) => e.user_id)).toEqual([db.users[0].id]);
    expect(db.photos).toHaveLength(2);
    for (const p of db.photos) expect(store.objects.has(p.object_key)).toBe(true);
    const audit = (await owner.query('SELECT action, target FROM audit_log WHERE org_id = $1', [adminA.orgId])).rows;
    expect(audit.map((x) => x.action)).toEqual(expect.arrayContaining(['admin.employee.create', 'attendance.photo.add']));
    expect(JSON.stringify(audit)).not.toContain(PW);
  });

  it('passes the optional e-mail, the role, the group and "change at first sign-in" to the provider', async () => {
    const d = (await owner.query('INSERT INTO departments (org_id, name) VALUES ($1, $2) RETURNING id', [adminA.orgId, `Sklad ${sfx}`])).rows[0].id;
    const r = await call('POST', '', adminA.token, form(valid({ login: `bek.${sfx}`, email: `Bek-${sfx}@T.local`, role: 'org_admin', departmentId: d, mustChangePassword: 'true' }), [fakeJpeg()]));
    expect(r.status).toBe(201);
    expect(r.body.user).toMatchObject({ email: `bek-${sfx}@t.local`, role: 'org_admin', department: { id: d } });
    expect(idp.created.at(-1)).toMatchObject({ email: `bek-${sfx}@t.local`, role: 'org_admin', mustChangePassword: true });
  });

  it('keeps the start date given at creation', async () => {
    const r = await call('POST', '', adminA.token, form(valid({ login: `hd.${sfx}`, hiredOn: '2026-12-15' }), [fakeJpeg()]));
    expect(r.status).toBe(201);
    expect((await call('GET', `/${r.body.user.id}`, adminA.token)).body.hiredOn).toBe('2026-12-15');
  });

  it.each([
    ['a login with capitals or spaces', { login: 'Ali Valiyev' }, 'invalid_input'],
    ['a too short login', { login: 'al' }, 'invalid_input'],
    ['a bad e-mail', { email: 'not-mail' }, 'invalid_input'],
    ['no consent', { consent: 'false' }, 'invalid_input'],
    ['a simple password', { password: 'aaaaaaaaaaaaaaaa' }, 'weak_password'],
    ['a short password', { password: 'Kz7!mQ2#' }, 'weak_password'],
  ])('refuses %s before anything is created', async (_n, over, code) => {
    const before = idp.created.length;
    const r = await call('POST', '', adminA.token, form(valid({ login: `x.${sfx}`, ...over }), [fakeJpeg()]));
    expect(r.status).toBe(400);
    expect(r.body.code).toBe(code);
    expect(idp.created.length).toBe(before);
    expect(fakeFace.calls).toBe(0);
  });

  it('needs at least one photo', async () => {
    const r = await call('POST', '', adminA.token, form(valid({ login: `np.${sfx}` })));
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('photo_required');
  });

  it('a refused photo names which one and leaves no account behind', async () => {
    const before = idp.created.length;
    fakeFace.refuse.add(1);
    const r = await call('POST', '', adminA.token, form(valid({ login: `nf.${sfx}` }), [fakeJpeg(), fakeJpeg()]));
    expect(r.status).toBe(422);
    expect(r.body.code).toBe('photo_no_face');
    expect(r.body.message).toContain('#2');
    expect(idp.created.length).toBe(before);
    expect((await rows(adminA.orgId)).users.map((u) => u.login)).not.toContain(`nf.${sfx}`);
  });

  it('a login taken in the provider is a clear 409', async () => {
    idp.failCreate = new IdentityAdminError(409, 'this login is already taken', 'login_taken');
    const r = await call('POST', '', adminA.token, form(valid({ login: `tk.${sfx}` }), [fakeJpeg()]));
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('login_taken');
  });

  it('a login taken in the organization is refused before the provider is asked', async () => {
    const before = idp.created.length;
    const r = await call('POST', '', adminA.token, form(valid(), [fakeJpeg()]));
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('login_taken');
    expect(idp.created.length).toBe(before);
  });

  it('a failure after the account was created removes the account again (no half-created person)', async () => {
    store.failPut = true;
    const r = await call('POST', '', adminA.token, form(valid({ login: `sf.${sfx}` }), [fakeJpeg()]));
    expect(r.status).toBe(500);
    const made = [...idp.created].reverse().find((c) => c.login === `sf.${sfx}`);
    expect(made).toBeDefined();
    expect([...idp.accounts.values()].some((a) => a.login === `sf.${sfx}`)).toBe(false);
    expect((await rows(adminA.orgId)).users.map((u) => u.login)).not.toContain(`sf.${sfx}`);
  });

  it('says exactly what is left when even the clean-up fails', async () => {
    store.failPut = true;
    idp.failDelete = true;
    const r = await call('POST', '', adminA.token, form(valid({ login: `pl.${sfx}` }), [fakeJpeg()]));
    expect(r.status).toBe(502);
    expect(r.body.code).toBe('partial_identity');
    expect(r.body.message).toContain(`pl.${sfx}`);
    expect((await rows(adminA.orgId)).users.map((u) => u.login)).not.toContain(`pl.${sfx}`);
  });
});

describe('GET/PATCH /v1/admin/employees/:userId', () => {
  let userId = '';
  beforeAll(async () => {
    resetFakes(); // beforeEach has not run yet for this block
    const r = await call('POST', '', adminA.token, form(valid({ login: `ed.${sfx}` }), [fakeJpeg()]));
    if (r.status !== 201) throw new Error(`setup failed: ${r.status} ${r.text}`);
    userId = r.body.user.id;
  });

  it('shows the account (never a password) and the photos', async () => {
    const r = await call('GET', `/${userId}`, adminA.token);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ userId, login: `ed.${sfx}`, email: null, firstName: 'Ali', lastName: 'Valiyev' });
    expect(r.body.photos).toHaveLength(1);
    expect(r.text).not.toContain(PW);
  });

  it('another organization sees nothing', async () => {
    expect((await call('GET', `/${userId}`, adminB.token)).status).toBe(404);
    expect((await call('PATCH', `/${userId}`, adminB.token, form({ firstName: 'X' }))).status).toBe(404);
  });

  it('stores, shows, changes and clears the start date (hired_on) without touching the provider', async () => {
    expect((await call('GET', `/${userId}`, adminA.token)).body.hiredOn).toBeNull(); // created without one
    const before = idp.accounts.size;
    const r = await call('PATCH', `/${userId}`, adminA.token, form({ hiredOn: '2026-12-01' }));
    expect(r.status).toBe(200);
    expect(r.body.hiredOn).toBe('2026-12-01');
    expect((await owner.query("SELECT to_char(hired_on, 'YYYY-MM-DD') AS d FROM users WHERE id = $1", [userId])).rows[0].d).toBe('2026-12-01');
    expect((await call('PATCH', `/${userId}`, adminA.token, form({ hiredOn: '2026-02-30' }))).status).toBe(400);
    expect((await call('PATCH', `/${userId}`, adminA.token, form({ hiredOn: '' }))).body.hiredOn).toBeNull();
    expect(idp.accounts.size).toBe(before);
    const audit = (await owner.query("SELECT target FROM audit_log WHERE org_id = $1 AND action = 'admin.employee.update' ORDER BY id DESC LIMIT 2", [adminA.orgId])).rows.map((x) => x.target);
    expect(audit).toEqual([`${userId}:hiredOn=none`, `${userId}:hiredOn=2026-12-01`]);
  });

  it('changes names, login and password (temporary) together', async () => {
    const r = await call('PATCH', `/${userId}`, adminA.token, form({ firstName: 'Vali', login: `ed2.${sfx}`, password: 'Xq8#nT4!pW7zLm2$', mustChangePassword: 'true' }));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ login: `ed2.${sfx}`, firstName: 'Vali', lastName: 'Valiyev' });
    const sub = (await owner.query('SELECT external_sub, display_name, login FROM users WHERE id = $1', [userId])).rows[0];
    expect(sub).toMatchObject({ display_name: 'Vali Valiyev', login: `ed2.${sfx}` });
    expect(idp.accounts.get(sub.external_sub)).toMatchObject({ login: `ed2.${sfx}`, password: 'Xq8#nT4!pW7zLm2$', temporary: true });
  });

  it('a refused password puts the provider profile back and changes nothing in the database', async () => {
    idp.failPassword = true;
    const r = await call('PATCH', `/${userId}`, adminA.token, form({ lastName: 'Karimov', password: 'Yr5$kP9!mN3#qW8z' }));
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('weak_password');
    const u = (await owner.query('SELECT external_sub, display_name FROM users WHERE id = $1', [userId])).rows[0];
    expect(u.display_name).toBe('Vali Valiyev');
    expect(idp.accounts.get(u.external_sub)?.lastName).toBe('Valiyev');
  });

  it('replaces all photos (consent required) and removes the old objects', async () => {
    const empId = (await owner.query('SELECT id FROM attendance_employees WHERE user_id = $1', [userId])).rows[0].id;
    const old = (await owner.query('SELECT object_key FROM attendance_photos WHERE employee_id = $1', [empId])).rows.map((x) => x.object_key);
    expect((await call('PATCH', `/${userId}`, adminA.token, form({}, [fakeJpeg()]))).body.code).toBe('consent_required');
    const r = await call('PATCH', `/${userId}`, adminA.token, form({ consent: 'true', consentVersion: 'v1' }, [fakeJpeg(), fakeJpeg()]));
    expect(r.status).toBe(200);
    expect(r.body.photos).toHaveLength(2);
    for (const k of old) expect(store.objects.has(k)).toBe(false);
  });

  it('a refused replacement photo keeps the old photos', async () => {
    const before = (await call('GET', `/${userId}`, adminA.token)).body.photos.map((p: { id: string }) => p.id);
    fakeFace.refuse.add(0);
    const r = await call('PATCH', `/${userId}`, adminA.token, form({ consent: 'true', consentVersion: 'v1' }, [fakeJpeg()]));
    expect(r.status).toBe(422);
    expect((await call('GET', `/${userId}`, adminA.token)).body.photos.map((p: { id: string }) => p.id)).toEqual(before);
  });

  it("only the owner may change the owner's account", async () => {
    await owner.query('UPDATE organizations SET owner_user_id = $1 WHERE slug = $2', [userId, slugA]);
    try {
      const r = await call('PATCH', `/${userId}`, adminA.token, form({ password: 'Zt6!wQ3#rB8yHn5$' }));
      expect(r.status).toBe(403);
      expect(r.body.code).toBe('owner_protected');
    } finally {
      await owner.query('UPDATE organizations SET owner_user_id = NULL WHERE slug = $1', [slugA]);
    }
  });

  it("another administrator's sign-in is changed only by the owner; their name by any admin", async () => {
    const r = await call('POST', '', adminA.token, form(valid({ login: `adm.${sfx}`, role: 'org_admin' }), [fakeJpeg()]));
    const other = r.body.user.id as string;
    const denied = await call('PATCH', `/${other}`, admin2A.token, form({ password: 'Zt6!wQ3#rB8yHn5$' }));
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('admin_protected');
    expect((await call('PATCH', `/${other}`, admin2A.token, form({ firstName: 'Olim' }))).status).toBe(200);
    await owner.query('UPDATE organizations SET owner_user_id = $1 WHERE slug = $2', [admin2A.userId, slugA]);
    try {
      expect((await call('PATCH', `/${other}`, admin2A.token, form({ password: 'Zt6!wQ3#rB8yHn5$' }))).status).toBe(200);
    } finally {
      await owner.query('UPDATE organizations SET owner_user_id = NULL WHERE slug = $1', [slugA]);
    }
  });

  it('a member whose account is from elsewhere: photos, start date and the name here can change, the sign-in cannot', async () => {
    const id = (await owner.query("INSERT INTO users (org_id, external_sub, email, display_name, role) VALUES ($1, $2, $3, 'Vali Karimov', 'member') RETURNING id", [adminA.orgId, crypto.randomUUID(), `ext-${sfx}@t.local`])).rows[0].id as string;
    const seen = await call('GET', `/${id}`, adminA.token);
    expect(seen.status).toBe(200);
    expect(seen.body).toMatchObject({ external: true, firstName: 'Vali', lastName: 'Karimov', email: `ext-${sfx}@t.local`, employeeId: null, photos: [] });
    const saved = await call('PATCH', `/${id}`, adminA.token, form({ lastName: 'Salimov', hiredOn: '2026-12-01', consent: 'true', consentVersion: 'v1' }, [fakeJpeg()]));
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ external: true, firstName: 'Vali', lastName: 'Salimov', hiredOn: '2026-12-01' });
    expect(saved.body.employeeId).toBeTruthy(); // now an attendance employee with a reference photo
    expect(saved.body.photos).toHaveLength(1);
    for (const change of [{ password: `${PW}x` }, { login: `ext.${sfx}` }, { email: `y-${sfx}@t.local` }] as Array<Record<string, string>>) {
      const r = await call('PATCH', `/${id}`, adminA.token, form(change));
      expect([r.status, r.body.code]).toEqual([403, 'shared_account']);
    }
  });

  it('an account also used in another organisation keeps its sign-in: no password, login or e-mail change from here', async () => {
    const made = await call('POST', '', adminA.token, form(valid({ login: `shared.${sfx}` }), [fakeJpeg()]));
    expect(made.status).toBe(201);
    const id = made.body.user.id as string;
    const sub = (await owner.query('SELECT external_sub FROM users WHERE id = $1', [id])).rows[0].external_sub as string;
    await owner.query("INSERT INTO users (org_id, external_sub, email, display_name, role) VALUES ($1, $2, '', 'Shared', 'org_admin')", [adminB.orgId, sub]);
    for (const change of [{ password: `${PW}x` }, { login: `other.${sfx}` }, { email: `x-${sfx}@t.local` }] as Array<Record<string, string>>) {
      const r = await call('PATCH', `/${id}`, adminA.token, form(change));
      expect([r.status, r.body.code]).toEqual([403, 'shared_account']);
    }
    expect((await call('PATCH', `/${id}`, adminA.token, form({ firstName: 'Olim' }))).status).toBe(200); // the name is not sign-in data
    await owner.query('DELETE FROM users WHERE org_id = $1 AND external_sub = $2', [adminB.orgId, sub]);
    expect((await call('PATCH', `/${id}`, adminA.token, form({ password: `${PW}x` }))).status).toBe(200);
  });

  it('a member can neither read nor change an employee', async () => {
    expect((await call('GET', `/${adminA.userId}`, memberA.token)).status).toBe(403);
    expect((await call('PATCH', `/${adminA.userId}`, memberA.token, form({ firstName: 'X' }))).status).toBe(403);
  });

  it('an empty change is refused', async () => {
    expect((await call('PATCH', `/${userId}`, adminA.token, form({}))).body.code).toBe('empty_update');
  });
});
