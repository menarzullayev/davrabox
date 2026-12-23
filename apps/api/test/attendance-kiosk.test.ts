import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { AuthGuard, POOL, VERIFIER, type AuthedUser } from '../src/auth/auth.guard.js';
import type { Identity } from '../src/auth/jwt.js';
import { ATTENDANCE, AttendanceController } from '../src/attendance/attendance.controller.js';
import { AttendanceService } from '../src/attendance/attendance.service.js';
import { CHECKIN, CLIENT_IP, CheckinController } from '../src/attendance/checkin.controller.js';
import { CheckinService } from '../src/attendance/checkin.service.js';
import { FaceUnavailableError, type FaceEnroller, type IdentifyInput, type IdentifyResult, type VerifyInput, type VerifyResult } from '../src/attendance/face-client.js';
import { KioskGuard } from '../src/attendance/kiosk-auth.js';
import { KIOSK, KioskController } from '../src/attendance/kiosk.controller.js';
import { KioskService } from '../src/attendance/kiosk.service.js';
import type { AttendanceStore } from '../src/attendance/store.js';
import { KeyResolver } from '../src/byok/key-resolver.js';
import { masterKeyFrom, openWith } from '../src/files/crypto.js';
import { MemoryStore } from '../src/rate-limit/memory-store.js';
import { RateLimiter } from '../src/rate-limit/limiter.js';

// Integration: the office kiosk over real HTTP against real Postgres (RLS). The face service and the object store are fakes; no
// real face image exists anywhere in these tests (frames are a JPEG header plus random bytes).
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 6 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `ks-a-${sfx}`;
const slugB = `ks-b-${sfx}`;

class MemObjects implements AttendanceStore {
  objects = new Map<string, Buffer>();
  async put(k: string, b: Buffer) {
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
const store = new MemObjects();
const enroller: FaceEnroller = { configured: true, enroll: async () => ({ embedding: Array.from({ length: 512 }, (_, i) => i / 512), quality: 0.9, bbox: [1, 2, 3, 4] }) };

const rejectAll = (): IdentifyResult => ({ decision: 'reject', match: null, second: null, liveness: { active: true, reasons: [] }, antiSpoof: { live: true, score: 0.99 }, reasons: [] });
const verifyOk = (): VerifyResult => ({ decision: 'accept', match: true, score: 0.8, liveness: { active: true, reasons: [] }, reasons: [] });
const faces = {
  identifyCalls: [] as IdentifyInput[],
  verifyCalls: [] as VerifyInput[],
  /** What identify and verify answer. */
  identify: rejectAll as (g: IdentifyInput) => IdentifyResult,
  verify: verifyOk as () => VerifyResult,
  down: false,
};
const fakeFaces = {
  configured: true,
  async identify(i: IdentifyInput): Promise<IdentifyResult> {
    faces.identifyCalls.push(i);
    if (faces.down) throw new FaceUnavailableError('down');
    return faces.identify(i);
  },
  async verify(i: VerifyInput): Promise<VerifyResult> {
    faces.verifyCalls.push(i);
    if (faces.down) throw new FaceUnavailableError('down');
    return faces.verify();
  },
};

const master = masterKeyFrom(randomBytes(32).toString('base64'));
const keys = new KeyResolver(pool, master);
const mkLimiter = (name: string, max: number) => new RateLimiter(new MemoryStore(), { name, max, windowMs: 60_000 });
const kioskSvc = new KioskService(pool, { faces: fakeFaces, storage: { store, keys }, limiter: mkLimiter('k', 1000), challengeLimiter: mkLimiter('kc', 1000), pairLimiter: mkLimiter('kp', 1000) });
// A service with tiny budgets, fresh for every test, to see the per-kiosk and per-address limits answer 429.
const mkTight = () => new KioskService(pool, { faces: fakeFaces, storage: { store, keys }, limiter: mkLimiter('tk', 1), challengeLimiter: mkLimiter('tkc', 2), pairLimiter: mkLimiter('tkp', 2) });
let tightSvc = mkTight();
let useTight = false;
const cur = () => (useTight ? tightSvc : kioskSvc);
const attSvc = new AttendanceService(pool, { faces: enroller, storage: { store, keys } });
const checkinSvc = new CheckinService(pool, { faces: { configured: true, verify: async () => faces.verify() }, storage: { store, keys }, limiter: mkLimiter('c', 1000), challengeLimiter: mkLimiter('ch', 1000) });

const fakeVerifier = async (token: string): Promise<Identity> => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Identity;
const kioskFacade = {
  pair: (...a: Parameters<KioskService['pair']>) => cur().pair(...a),
  me: (...a: Parameters<KioskService['me']>) => cur().me(...a),
  challenge: (...a: Parameters<KioskService['challenge']>) => cur().challenge(...a),
  checkin: (...a: Parameters<KioskService['checkin']>) => cur().checkin(...a),
  confirm: (...a: Parameters<KioskService['confirm']>) => cur().confirm(...a),
};
@Module({
  controllers: [KioskController, AttendanceController, CheckinController],
  providers: [
    { provide: POOL, useValue: pool },
    { provide: VERIFIER, useValue: fakeVerifier },
    { provide: KIOSK, useValue: kioskFacade },
    { provide: ATTENDANCE, useValue: attSvc },
    { provide: CHECKIN, useValue: checkinSvc },
    { provide: CLIENT_IP, useValue: () => '203.0.113.9' },
    AuthGuard,
    KioskGuard,
  ],
})
class TestModule {}

let app: INestApplication;
let base = '';
interface Actor { token: string; orgId: string; userId: string }
async function mkUser(slug: string, sub: string, role: 'org_admin' | 'member' = 'member', name = sub): Promise<Actor> {
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, sub, `${sub}@t.local`, name, role]);
  const identity: Identity = { sub, email: `${sub}@t.local`, name, orgSlug: slug, role };
  return { token: Buffer.from(JSON.stringify(identity)).toString('base64url'), orgId: r.rows[0].org_id, userId: r.rows[0].user_id };
}
async function http(method: string, path: string, token: string | null, body?: unknown, raw = false) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* empty */
  }
  return { status: res.status, body: json };
}
const admin = (m: string, p: string, t: string | null, b?: unknown) => http(m, `/v1/admin/attendance${p}`, t, b);
const kiosk = (m: string, p: string, t: string | null, b?: unknown) => http(m, `/v1/kiosk${p}`, t, b, p !== '/pair');
const fakeJpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(400)]);
const HQ = { lat: 41.311, lng: 69.279 };

let adminA: Actor;
let adminB: Actor;
let zoneId: string;
let zoneBId: string;
interface Dev { id: string; token: string }
async function pairKiosk(token = adminA.token, zone = zoneId): Promise<Dev> {
  const c = await admin('POST', '/kiosks', token, { name: `K-${Math.random().toString(36).slice(2, 6)}`, zoneId: zone });
  expect(c.status).toBe(201);
  const p = await kiosk('POST', '/pair', null, { code: c.body.pairingCode });
  expect(p.status).toBe(200);
  return { id: c.body.id, token: p.body.token };
}
interface Emp { actor: Actor; empId: string; name: string }
async function mkEmployee(o: { photo?: boolean; slug?: string; name?: string } = {}): Promise<Emp> {
  const slug = o.slug ?? slugA;
  const sub = `e-${Math.random().toString(36).slice(2, 8)}`;
  const name = o.name ?? `Person ${sub}`;
  const actor = await mkUser(slug, sub, 'member', name);
  const empId = (await owner.query('INSERT INTO attendance_employees (org_id, user_id) VALUES ($1,$2) RETURNING id', [actor.orgId, actor.userId])).rows[0].id;
  const boss = slug === slugA ? adminA : adminB;
  if (o.photo !== false) await attSvc.addPhoto({ orgId: boss.orgId, userId: boss.userId } as AuthedUser, empId, fakeJpeg(), 'v1');
  return { actor, empId, name };
}
async function challenge(d: Dev) {
  const r = await kiosk('POST', '/challenge', d.token);
  expect(r.status).toBe(200);
  return r.body as { id: string; items: string[] };
}
const framesOf = (ch: { items: string[] }) => ch.items.map(() => fakeJpeg().toString('base64'));
async function scan(d: Dev, over: Record<string, unknown> = {}, ch?: { id: string; items: string[] }) {
  const c = ch ?? (await challenge(d));
  return kiosk('POST', '/checkins', d.token, { kind: 'in', challengeId: c.id, frames: framesOf(c), ...over });
}
const accept = (id: string, score = 0.9): IdentifyResult => ({ decision: 'accept', match: { id, score }, second: null, liveness: { active: true, reasons: [] }, antiSpoof: { live: true, score: 0.98 }, reasons: [] });
const checkinRows = async (empId: string) => (await owner.query('SELECT * FROM attendance_checkins WHERE employee_id = $1 ORDER BY at', [empId])).rows;
const auditOf = async (orgId: string, action: string) => (await owner.query('SELECT actor_id, target FROM audit_log WHERE org_id = $1 AND action = $2', [orgId, action])).rows as Array<{ actor_id: string | null; target: string }>;

beforeAll(async () => {
  app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  adminA = await mkUser(slugA, `ada-${sfx}`, 'org_admin');
  adminB = await mkUser(slugB, `adb-${sfx}`, 'org_admin');
  zoneId = (await owner.query('INSERT INTO attendance_zones (org_id, name, lat, lng, radius_m) VALUES ($1,$2,$3,$4,$5) RETURNING id', [adminA.orgId, 'HQ', HQ.lat, HQ.lng, 150])).rows[0].id;
  zoneBId = (await owner.query('INSERT INTO attendance_zones (org_id, name, lat, lng, radius_m) VALUES ($1,$2,$3,$4,$5) RETURNING id', [adminB.orgId, 'B-HQ', 1, 1, 150])).rows[0].id;
});
beforeEach(() => {
  faces.identifyCalls.length = 0;
  faces.verifyCalls.length = 0;
  faces.down = false;
  faces.identify = rejectAll;
  faces.verify = verifyOk;
  useTight = false;
  tightSvc = mkTight();
});
afterAll(async () => {
  await app.close();
  await owner.query('DELETE FROM organizations WHERE slug = ANY($1)', [[slugA, slugB]]);
  await pool.end();
  await owner.end();
});

describe('migration 042: legacy employees without an account', () => {
  it('deactivates them, keeps their check-ins, and then refuses any active employee without an account', async () => {
    const sql = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations', '042_attendance_kiosk.sql'), 'utf8');
    const section = sql.slice(sql.indexOf('-- BEGIN legacy-accountless'), sql.indexOf('-- END legacy-accountless'));
    expect(section).toContain('UPDATE attendance_employees');
    const c = await owner.connect();
    try {
      await c.query('BEGIN');
      // A phase-1 database: no constraint yet, an active accountless employee with a check-in.
      await c.query('ALTER TABLE attendance_employees DROP CONSTRAINT attendance_employees_account_required');
      const legacy = (await c.query("INSERT INTO attendance_employees (org_id, display_name, active) VALUES ($1, 'Legacy Person', true) RETURNING id", [adminA.orgId])).rows[0].id;
      await c.query("INSERT INTO attendance_checkins (org_id, employee_id, kind) VALUES ($1, $2, 'in')", [adminA.orgId, legacy]);
      await c.query(section);
      expect((await c.query('SELECT active FROM attendance_employees WHERE id = $1', [legacy])).rows[0].active).toBe(false);
      expect((await c.query('SELECT 1 FROM attendance_checkins WHERE employee_id = $1', [legacy])).rowCount).toBe(1); // history stays
      await c.query('SAVEPOINT s1');
      await expect(c.query("INSERT INTO attendance_employees (org_id, display_name, active) VALUES ($1, 'New', true)", [adminA.orgId])).rejects.toThrow(/account_required/);
      await c.query('ROLLBACK TO s1');
      await expect(c.query('UPDATE attendance_employees SET active = true WHERE id = $1', [legacy])).rejects.toThrow(/account_required/);
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
    expect((await owner.query("SELECT 1 FROM attendance_employees WHERE display_name = 'Legacy Person'")).rowCount).toBe(0); // nothing leaked out of the rollback
  });
  it('the API will not reactivate such a row either (409)', async () => {
    const id = (await owner.query("INSERT INTO attendance_employees (org_id, display_name, active) VALUES ($1, 'Old', false) RETURNING id", [adminA.orgId])).rows[0].id;
    expect(await admin('PUT', `/employees/${id}`, adminA.token, { active: true })).toMatchObject({ status: 409, body: { code: 'account_required' } });
  });
});

describe('admin: kiosks', () => {
  it('create returns the pairing code once; list never shows it; revoke and delete work and are audited', async () => {
    const member = await mkUser(slugA, `m-${sfx}`);
    expect((await admin('GET', '/kiosks', member.token)).status).toBe(403);
    expect((await admin('POST', '/kiosks', member.token, { name: 'x', zoneId })).status).toBe(403);
    expect((await admin('GET', '/kiosks', null)).status).toBe(401);
    const c = await admin('POST', '/kiosks', adminA.token, { name: 'Lobby', zoneId });
    expect(c.status).toBe(201);
    expect(c.body.pairingCode).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    expect(new Date(c.body.pairingExpiresAt).getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    const row = (await owner.query('SELECT pairing_code_hash, token_hash FROM attendance_kiosks WHERE id = $1', [c.body.id])).rows[0];
    expect(row.pairing_code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(c.body.pairingCode.replace('-', '')); // only a hash is stored
    const l = await admin('GET', '/kiosks', adminA.token);
    expect(JSON.stringify(l.body)).not.toContain(c.body.pairingCode);
    expect(l.body.items.find((k: any) => k.id === c.body.id)).toMatchObject({ name: 'Lobby', zoneName: 'HQ', state: 'waiting', pairedAt: null, lastSeenAt: null });
    expect(Object.keys(l.body.items[0]).sort()).toEqual(['createdAt', 'id', 'lastSeenAt', 'name', 'pairedAt', 'revokedAt', 'state', 'zoneId', 'zoneName']);
    // Bad input; another organization's zone; another organization cannot see or revoke it.
    expect((await admin('POST', '/kiosks', adminA.token, { name: '', zoneId })).status).toBe(400);
    expect((await admin('POST', '/kiosks', adminA.token, { name: 'x', zoneId, extra: 1 })).status).toBe(400);
    expect((await admin('POST', '/kiosks', adminA.token, { name: 'x', zoneId: zoneBId })).status).toBe(404);
    expect((await admin('GET', '/kiosks', adminB.token)).body.items).toEqual([]);
    expect((await admin('POST', `/kiosks/${c.body.id}/revoke`, adminB.token)).status).toBe(404);
    expect((await admin('POST', `/kiosks/${c.body.id}/revoke`, adminA.token)).status).toBe(200);
    expect((await admin('POST', `/kiosks/${c.body.id}/revoke`, adminA.token)).status).toBe(404); // already revoked
    expect((await admin('GET', '/kiosks', adminA.token)).body.items.find((k: any) => k.id === c.body.id).state).toBe('revoked');
    expect((await admin('DELETE', `/kiosks/${c.body.id}`, adminA.token)).status).toBe(200);
    for (const a of ['attendance.kiosk.create', 'attendance.kiosk.revoke', 'attendance.kiosk.delete']) expect((await auditOf(adminA.orgId, a)).length, a).toBeGreaterThan(0);
  });
});

describe('pairing', () => {
  it('works once: the code is single-use, case and dash do not matter, and the token is stored only as a hash', async () => {
    const c = await admin('POST', '/kiosks', adminA.token, { name: 'Gate', zoneId });
    const typed = c.body.pairingCode.toLowerCase().replace('-', ' ');
    const p = await kiosk('POST', '/pair', null, { code: typed });
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ kiosk: { id: c.body.id, name: 'Gate', zone: { id: zoneId, name: 'HQ' } } });
    expect(p.body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const row = (await owner.query('SELECT pairing_code_hash, token_hash, paired_at FROM attendance_kiosks WHERE id = $1', [c.body.id])).rows[0];
    expect(row.pairing_code_hash).toBeNull();
    expect(row.paired_at).not.toBeNull();
    expect(JSON.stringify(row)).not.toContain(p.body.token);
    expect(await kiosk('POST', '/pair', null, { code: c.body.pairingCode })).toMatchObject({ status: 400, body: { code: 'pairing_code_invalid' } });
    expect((await auditOf(adminA.orgId, 'attendance.kiosk.pair')).some((a) => a.target === c.body.id && a.actor_id === null)).toBe(true);
    expect((await kiosk('GET', '/me', p.body.token)).body).toMatchObject({ kiosk: { id: c.body.id, zone: { name: 'HQ' } } });
  });
  it('an expired, unknown or revoked code is refused with the same answer', async () => {
    const expired = await admin('POST', '/kiosks', adminA.token, { name: 'Old', zoneId });
    await owner.query("UPDATE attendance_kiosks SET pairing_expires_at = now() - interval '1 second' WHERE id = $1", [expired.body.id]);
    expect((await admin('GET', '/kiosks', adminA.token)).body.items.find((k: any) => k.id === expired.body.id).state).toBe('expired');
    const revoked = await admin('POST', '/kiosks', adminA.token, { name: 'Gone', zoneId });
    await admin('POST', `/kiosks/${revoked.body.id}/revoke`, adminA.token);
    for (const code of [expired.body.pairingCode, revoked.body.pairingCode, 'AAAA-AAAA']) {
      expect(await kiosk('POST', '/pair', null, { code })).toMatchObject({ status: 400, body: { code: 'pairing_code_invalid' } });
    }
    for (const bad of [{}, { code: '' }, { code: 123 }, { code: 'ABCDEFGH', x: 1 }]) expect((await kiosk('POST', '/pair', null, bad)).status).toBe(400);
  });
  it('two devices racing for one code: exactly one wins', async () => {
    const c = await admin('POST', '/kiosks', adminA.token, { name: 'Race', zoneId });
    const r = await Promise.all([1, 2, 3, 4].map(() => kiosk('POST', '/pair', null, { code: c.body.pairingCode })));
    expect(r.filter((x) => x.status === 200)).toHaveLength(1);
  });
  it('guessing is rate limited per address', async () => {
    useTight = true;
    const statuses: number[] = [];
    for (let n = 0; n < 4; n++) statuses.push((await kiosk('POST', '/pair', null, { code: 'ZZZZ-ZZZZ' })).status);
    expect(statuses).toEqual([400, 400, 429, 429]);
  });
});

describe('who may call what', () => {
  it('a kiosk token reaches kiosk endpoints only; user tokens never do; a revoked kiosk is refused', async () => {
    const d = await pairKiosk();
    expect((await kiosk('GET', '/me', d.token)).status).toBe(200);
    // The kiosk token on everything else.
    for (const [m, p, b] of [
      ['GET', '/v1/attendance/me'],
      ['POST', '/v1/attendance/challenge'],
      ['GET', '/v1/admin/attendance/kiosks'],
      ['GET', '/v1/admin/attendance/employees'],
      ['POST', '/v1/admin/attendance/kiosks', { name: 'x', zoneId }],
      ['PUT', '/v1/admin/attendance/settings', { faceRequired: false, photoRetentionDays: null, computerCheckin: true, officeCidrs: [] }],
    ] as Array<[string, string, unknown?]>) {
      expect((await http(m, p, d.token, b)).status, `${m} ${p}`).toBe(401);
    }
    // A user token (even an admin's) on the kiosk endpoints, and no token at all.
    const member = await mkUser(slugA, `u-${sfx}`);
    for (const t of [adminA.token, member.token, null, 'garbage', d.token + 'x']) {
      for (const [m, p] of [['GET', '/me'], ['POST', '/challenge'], ['POST', '/checkins'], ['POST', '/confirm']] as const) {
        expect((await kiosk(m, p, t, m === 'POST' ? {} : undefined)).status, `${m} ${p}`).toBe(401);
      }
    }
    // Another organization's admin cannot revoke it; ours can, and the kiosk is cut off at once.
    expect((await admin('POST', `/kiosks/${d.id}/revoke`, adminB.token)).status).toBe(404);
    expect((await kiosk('GET', '/me', d.token)).status).toBe(200);
    expect((await admin('POST', `/kiosks/${d.id}/revoke`, adminA.token)).status).toBe(200);
    expect((await kiosk('GET', '/me', d.token)).status).toBe(401);
    expect((await kiosk('POST', '/challenge', d.token)).status).toBe(401);
    expect((await scan(d, {}, { id: '00000000-0000-4000-8000-000000000000', items: ['front', 'left'] })).status).toBe(401);
  });
  it('last_seen_at moves when the kiosk calls', async () => {
    const d = await pairKiosk();
    await owner.query("UPDATE attendance_kiosks SET last_seen_at = now() - interval '1 hour' WHERE id = $1", [d.id]);
    await kiosk('GET', '/me', d.token);
    const seen = (await owner.query('SELECT last_seen_at FROM attendance_kiosks WHERE id = $1', [d.id])).rows[0].last_seen_at as Date;
    expect(Date.now() - seen.getTime()).toBeLessThan(60_000);
  });
});

describe('RLS of the 042 tables', () => {
  it('org B sees none of org A kiosks, challenges or confirmations, and cannot write into org A', async () => {
    const d = await pairKiosk();
    await challenge(d);
    const e = await mkEmployee();
    faces.identify = () => ({ ...accept(e.empId), decision: 'confirm' });
    expect((await scan(d)).body.status).toBe('confirm');
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_org', $1, true)", [adminB.orgId]);
      for (const t of ['attendance_kiosks', 'attendance_kiosk_confirmations', 'attendance_challenges']) expect((await c.query(`SELECT 1 FROM ${t} WHERE org_id = $1`, [adminA.orgId])).rowCount, t).toBe(0);
      await expect(c.query("INSERT INTO attendance_kiosks (org_id, name, zone_id, pairing_expires_at) VALUES ($1, 'evil', $2, now())", [adminA.orgId, zoneId])).rejects.toThrow(/row-level security/);
      await c.query('ROLLBACK');
      await c.query('BEGIN'); // no tenant: nothing visible
      for (const t of ['attendance_kiosks', 'attendance_kiosk_confirmations']) expect((await c.query(`SELECT 1 FROM ${t}`)).rowCount, t).toBe(0);
      await c.query('ROLLBACK');
    } finally {
      c.release();
    }
    // The app role cannot rewrite a kiosk's token, and a lookup needs the token itself.
    await expect(pool.query("UPDATE attendance_kiosks SET token_hash = 'x'")).rejects.toThrow(/permission denied/);
    expect((await pool.query("SELECT * FROM kiosk_lookup('00')")).rowCount).toBe(0);
  });
});

describe('POST /v1/kiosk/checkins (identify)', () => {
  it('accept: records the check-in for that person at the kiosk zone with an encrypted crop, then answers with the name', async () => {
    const d = await pairKiosk();
    const e = await mkEmployee({ name: 'Aziza Karimova' });
    const other = await mkEmployee({ slug: slugB });
    faces.identify = () => accept(e.empId, 0.87);
    const r = await scan(d, { kind: 'in' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'ok', employee: { name: 'Aziza Karimova' } });
    expect(JSON.stringify(r.body)).not.toContain(e.empId); // the kiosk learns the name, not the id
    // The gallery: this organization's active people only, with their embeddings, never another organization's.
    const sent = faces.identifyCalls[0]!;
    expect(sent.gallery.some((g) => g.id === e.empId && g.embeddings.length === 1 && g.embeddings[0]!.length === 512)).toBe(true);
    expect(sent.gallery.some((g) => g.id === other.empId)).toBe(false);
    expect(sent.challenge[0]).toBe('front');
    expect(sent.frames).toHaveLength(sent.challenge.length);
    const row = (await checkinRows(e.empId))[0];
    expect(row).toMatchObject({ kind: 'in', zone_id: zoneId, outside_zone: false, status: 'accepted', device: `kiosk:${d.id}`, face_score: expect.closeTo(0.87, 5), liveness_ok: true, lat: HQ.lat, lng: HQ.lng, accuracy_m: null, client_ip: '203.0.113.9' });
    expect(row.schedule_status).toBe('unscheduled');
    const sealed = store.objects.get(row.crop_object_key)!;
    const crop = await openWith(await keys.wrapperForRead(adminA.orgId, row.crop_kek_id), row.id, sealed, row.crop_wrapped_key);
    expect(crop[0]).toBe(0xff); // a JPEG once opened; sealed in the store
    expect(sealed.subarray(0, 4)).not.toEqual(crop.subarray(0, 4));
    expect((await auditOf(adminA.orgId, 'attendance.kiosk.checkin')).some((a) => a.target === `${d.id}:${e.empId}:in:${row.id}` && a.actor_id === null)).toBe(true);
    // The person also sees it in their own view of the day.
    expect((await http('GET', '/v1/attendance/me', e.actor.token)).body.today.events).toHaveLength(1);
  });
  it('a second scan the same day records nothing and says when the person came', async () => {
    const d = await pairKiosk();
    const e = await mkEmployee({ name: 'Aziza Karimova' });
    faces.identify = () => accept(e.empId);
    const at = (await scan(d)).body.at;
    expect(await scan(d)).toMatchObject({ status: 409, body: { code: 'already_checked_in', at, name: 'Aziza Karimova' } });
    expect(await checkinRows(e.empId)).toHaveLength(1);
  });
  it('leaves out inactive employees, disabled accounts and people without a photo', async () => {
    const d = await pairKiosk();
    const active = await mkEmployee();
    const inactive = await mkEmployee();
    const disabled = await mkEmployee();
    const noPhoto = await mkEmployee({ photo: false });
    await owner.query('UPDATE attendance_employees SET active = false WHERE id = $1', [inactive.empId]);
    await owner.query('UPDATE users SET disabled = true WHERE id = $1', [disabled.actor.userId]);
    await scan(d);
    const ids = faces.identifyCalls[0]!.gallery.map((g) => g.id);
    expect(ids).toContain(active.empId);
    for (const x of [inactive, disabled, noPhoto]) expect(ids).not.toContain(x.empId);
    // And an identify answer naming one of them is never an identity.
    faces.identify = () => accept(inactive.empId);
    expect(await scan(d)).toMatchObject({ status: 422, body: { code: 'face_mismatch' } });
    expect(await checkinRows(inactive.empId)).toHaveLength(0);
  });
  it('reject paths store nothing and say why', async () => {
    const d = await pairKiosk();
    const e = await mkEmployee();
    faces.identify = () => ({ ...rejectAll(), reasons: ['frame0:no_match'] });
    expect(await scan(d)).toMatchObject({ status: 422, body: { code: 'face_mismatch' } });
    faces.identify = () => ({ ...rejectAll(), liveness: { active: false, reasons: [] }, antiSpoof: null, reasons: ['frame0:low_quality'] });
    expect(await scan(d)).toMatchObject({ status: 422, body: { code: 'face_quality' } });
    // The service says accept but its own anti-spoof says "not live" (or the head turns failed): refused.
    faces.identify = () => ({ ...accept(e.empId), antiSpoof: { live: false, score: 0.1 } });
    expect(await scan(d)).toMatchObject({ status: 422, body: { code: 'liveness_failed' } });
    faces.identify = () => ({ ...accept(e.empId), liveness: { active: false, reasons: ['frame1:pose_mismatch:left'] } });
    expect(await scan(d)).toMatchObject({ status: 422, body: { code: 'liveness_failed' } });
    faces.identify = () => ({ ...accept(e.empId), decision: 'confirm', antiSpoof: { live: false, score: 0.1 } });
    expect((await scan(d)).status).toBe(422); // never offered a list on a spoof
    expect(await checkinRows(e.empId)).toHaveLength(0);
    expect((await owner.query('SELECT 1 FROM attendance_kiosk_confirmations WHERE kiosk_id = $1', [d.id])).rowCount).toBe(0);
    expect((await auditOf(adminA.orgId, 'attendance.kiosk.refused')).some((a) => a.target === `${d.id}:in:face_mismatch`)).toBe(true);
  });
  it('face service down: 503, nothing recorded; nobody enrolled: 409', async () => {
    const d = await pairKiosk();
    const e = await mkEmployee();
    faces.down = true;
    expect(await scan(d)).toMatchObject({ status: 503, body: { code: 'face_unavailable' } });
    expect(await checkinRows(e.empId)).toHaveLength(0);
    faces.down = false;
    await owner.query('DELETE FROM attendance_photos WHERE org_id = $1', [adminB.orgId]);
    const d2 = await pairKiosk(adminB.token, zoneBId);
    expect(await scan(d2)).toMatchObject({ status: 409, body: { code: 'no_reference_photo' } });
  });
  it("challenges: single use, expiry, unknown and another kiosk's are refused; bad frames and bodies never reach the face service", async () => {
    const d = await pairKiosk();
    const d2 = await pairKiosk();
    const e = await mkEmployee();
    faces.identify = () => accept(e.empId);
    const ch = await challenge(d);
    expect(ch.items).toHaveLength(3);
    expect(ch.items[0]).toBe('front');
    expect((await scan(d, {}, ch)).status).toBe(200);
    expect(await scan(d, {}, ch)).toMatchObject({ status: 409, body: { code: 'challenge_used' } });
    const old = await challenge(d);
    await owner.query("UPDATE attendance_challenges SET expires_at = now() - interval '1 second' WHERE id = $1", [old.id]);
    expect(await scan(d, {}, old)).toMatchObject({ status: 410, body: { code: 'challenge_expired' } });
    const mine = await challenge(d);
    expect(await scan(d2, {}, mine)).toMatchObject({ status: 400, body: { code: 'challenge_invalid' } });
    expect((await scan(d, {}, { id: '00000000-0000-4000-8000-000000000000', items: ['front', 'left'] })).status).toBe(400);
    const calls = faces.identifyCalls.length;
    const c3 = await challenge(d);
    expect(await scan(d, { frames: [fakeJpeg().toString('base64'), fakeJpeg().toString('base64')] }, c3)).toMatchObject({ status: 400, body: { code: 'frame_count' } });
    const c4 = await challenge(d);
    expect(await scan(d, { frames: c4.items.map(() => Buffer.alloc(300, 1).toString('base64')) }, c4)).toMatchObject({ status: 400, body: { code: 'bad_frame' } });
    expect((await scan(d, { kind: 'out' })).status).toBe(400); // only arrivals
    expect((await scan(d, { extra: 1 })).status).toBe(400);
    expect(faces.identifyCalls.length).toBe(calls);
    // A challenge issued to an employee (phone flow) is not a kiosk's.
    const own = await http('POST', '/v1/attendance/challenge', e.actor.token);
    expect(own.status).toBe(200);
    expect(await scan(d, {}, own.body)).toMatchObject({ status: 400, body: { code: 'challenge_invalid' } });
  });
  it('a gallery above 2000 people is refused, never truncated', async () => {
    const d = await pairKiosk(adminB.token, zoneBId);
    const nums = Array.from({ length: 2001 }, (_, n) => n);
    // Bulk rows by the owner role; the content of a photo is irrelevant to the cap.
    const users = await owner.query(
      "INSERT INTO users (org_id, external_sub, email, display_name, role) SELECT $1, 'bulk-' || n || '-' || $2::text, 'bulk' || n || '-' || $2::text || '@t.local', 'B' || n, 'member' FROM unnest($3::int[]) n RETURNING id",
      [adminB.orgId, sfx, nums],
    );
    const emps = await owner.query('INSERT INTO attendance_employees (org_id, user_id) SELECT $1, u FROM unnest($2::uuid[]) u RETURNING id', [adminB.orgId, users.rows.map((r) => r.id)]);
    await owner.query(
      "INSERT INTO attendance_photos (org_id, employee_id, object_key, wrapped_key, embedding_enc, embedding_wrapped_key, quality, consent_at, consent_by, consent_version) SELECT $1, e, 'k', 'w', '\\x00', 'w', 1, now(), $3, 'v1' FROM unnest($2::uuid[]) e",
      [adminB.orgId, emps.rows.map((r) => r.id), adminB.userId],
    );
    try {
      expect(await scan(d)).toMatchObject({ status: 503, body: { code: 'gallery_too_large', max: 2000 } });
      expect(faces.identifyCalls).toHaveLength(0);
    } finally {
      await owner.query("DELETE FROM users WHERE org_id = $1 AND external_sub LIKE 'bulk-%'", [adminB.orgId]);
    }
  });
  it('limits: a kiosk has its own budget', async () => {
    useTight = true;
    const d = await pairKiosk();
    expect((await kiosk('POST', '/challenge', d.token)).status).toBe(200);
    expect((await kiosk('POST', '/challenge', d.token)).status).toBe(200);
    expect((await kiosk('POST', '/challenge', d.token)).status).toBe(429);
  });
});

describe('confirm: "is this you?"', () => {
  async function offer(d: Dev, a: Emp, b: Emp) {
    faces.identify = () => ({ decision: 'confirm', match: { id: a.empId, score: 0.55 }, second: { id: b.empId, score: 0.5 }, liveness: { active: true, reasons: [] }, antiSpoof: { live: true, score: 0.9 }, reasons: ['ambiguous'] });
    const ch = await challenge(d);
    const frames = framesOf(ch);
    const r = await kiosk('POST', '/checkins', d.token, { challengeId: ch.id, frames });
    return { r, frames };
  }
  const pick = (d: Dev, confirmationId: string, employeeId: string, frames: string[]) => kiosk('POST', '/confirm', d.token, { confirmationId, employeeId, frames });

  it('offers the best two names, then verifies the pick on the same frames and records it', async () => {
    const d = await pairKiosk();
    const a = await mkEmployee({ name: 'Anvar Aliyev' });
    const b = await mkEmployee({ name: 'Bahrom Bekov' });
    const { r, frames } = await offer(d, a, b);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'confirm', candidates: [{ id: a.empId, name: 'Anvar Aliyev' }, { id: b.empId, name: 'Bahrom Bekov' }] });
    expect(JSON.stringify(r.body)).not.toMatch(/embedding|score/);
    expect(await checkinRows(a.empId)).toHaveLength(0); // nothing recorded before the pick
    const stored = (await owner.query('SELECT * FROM attendance_kiosk_confirmations WHERE id = $1', [r.body.confirmationId])).rows[0];
    expect(JSON.stringify(stored)).not.toContain(frames[0]!.slice(0, 40)); // only a hash of the frames is kept
    expect(new Date(r.body.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(60_000);
    const ok = await pick(d, r.body.confirmationId, b.empId, frames);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ status: 'ok', employee: { name: 'Bahrom Bekov' } });
    expect(faces.verifyCalls).toHaveLength(1);
    expect(faces.verifyCalls[0]!.references).toHaveLength(1); // the picked person's references only
    expect(faces.verifyCalls[0]!.challenge).toHaveLength(frames.length);
    const row = (await checkinRows(b.empId))[0];
    expect(row).toMatchObject({ kind: 'in', device: `kiosk:${d.id}`, zone_id: zoneId });
    expect(row.crop_object_key).toBeTruthy();
    expect(await checkinRows(a.empId)).toHaveLength(0);
    expect(await pick(d, r.body.confirmationId, b.empId, frames)).toMatchObject({ status: 409, body: { code: 'confirmation_used' } });
    expect(await checkinRows(b.empId)).toHaveLength(1);
  });
  it("cannot pick someone who was not offered, change the frames, or use another kiosk's or an expired confirmation", async () => {
    const d = await pairKiosk();
    const d2 = await pairKiosk();
    const a = await mkEmployee();
    const b = await mkEmployee();
    const stranger = await mkEmployee();
    const { r, frames } = await offer(d, a, b);
    expect(await pick(d, r.body.confirmationId, stranger.empId, frames)).toMatchObject({ status: 403, body: { code: 'not_offered' } });
    expect((await pick(d, r.body.confirmationId, adminA.userId, frames)).status).toBe(403); // not even an employee id
    expect(await pick(d, r.body.confirmationId, a.empId, [...frames.slice(1), fakeJpeg().toString('base64')])).toMatchObject({ status: 400, body: { code: 'frames_changed' } });
    expect(await pick(d2, r.body.confirmationId, a.empId, frames)).toMatchObject({ status: 400, body: { code: 'confirmation_invalid' } });
    expect((await pick(d, '00000000-0000-4000-8000-000000000000', a.empId, frames)).status).toBe(400);
    expect(faces.verifyCalls).toHaveLength(0);
    for (const x of [a, b, stranger]) expect(await checkinRows(x.empId)).toHaveLength(0);
    await owner.query("UPDATE attendance_kiosk_confirmations SET expires_at = now() - interval '1 second' WHERE id = $1", [r.body.confirmationId]);
    expect(await pick(d, r.body.confirmationId, a.empId, frames)).toMatchObject({ status: 410, body: { code: 'confirmation_expired' } });
  });
  it('the pick is verified: a mismatch or a spoof is refused and burns the confirmation', async () => {
    const d = await pairKiosk();
    const a = await mkEmployee();
    const b = await mkEmployee();
    const first = await offer(d, a, b);
    faces.verify = () => ({ decision: 'reject', match: false, score: 0.1, liveness: { active: true, reasons: [] }, reasons: ['frame0:no_match'] });
    expect(await pick(d, first.r.body.confirmationId, a.empId, first.frames)).toMatchObject({ status: 422, body: { code: 'face_mismatch' } });
    expect(await pick(d, first.r.body.confirmationId, a.empId, first.frames)).toMatchObject({ status: 409, body: { code: 'confirmation_used' } });
    const second = await offer(d, a, b);
    faces.verify = () => ({ decision: 'accept', match: true, score: 0.9, liveness: { active: true, reasons: [] }, antiSpoof: { live: false, score: 0.1 }, reasons: [] });
    expect(await pick(d, second.r.body.confirmationId, a.empId, second.frames)).toMatchObject({ status: 422, body: { code: 'liveness_failed' } });
    // An inactive liveness answer is refused on the pick exactly as identify refuses it, even with a matching face.
    const third = await offer(d, a, b);
    faces.verify = () => ({ decision: 'accept', match: true, score: 0.9, liveness: { active: false, reasons: ['frame1:pose_mismatch:left'] }, antiSpoof: { live: true, score: 0.9 }, reasons: [] });
    expect(await pick(d, third.r.body.confirmationId, a.empId, third.frames)).toMatchObject({ status: 422, body: { code: 'liveness_failed' } });
    expect(await checkinRows(a.empId)).toHaveLength(0);
  });
  it('a person deactivated between the offer and the pick cannot be recorded; a revoked kiosk cannot confirm', async () => {
    const d = await pairKiosk();
    const a = await mkEmployee();
    const b = await mkEmployee();
    const { r, frames } = await offer(d, a, b);
    await owner.query('UPDATE attendance_employees SET active = false WHERE id = $1', [a.empId]);
    expect(await pick(d, r.body.confirmationId, a.empId, frames)).toMatchObject({ status: 409, body: { code: 'no_reference_photo' } });
    expect(await checkinRows(a.empId)).toHaveLength(0);
    const again = await offer(d, b, a);
    await admin('POST', `/kiosks/${d.id}/revoke`, adminA.token);
    expect((await pick(d, again.r.body.confirmationId, b.empId, again.frames)).status).toBe(401);
  });
});
