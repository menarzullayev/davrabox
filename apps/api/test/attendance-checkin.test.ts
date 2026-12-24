import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { AuthGuard, POOL, VERIFIER, type AuthedUser } from '../src/auth/auth.guard.js';
import type { Identity } from '../src/auth/jwt.js';
import { AttendanceService } from '../src/attendance/attendance.service.js';
import { CHECKIN, CLIENT_IP, CheckinController } from '../src/attendance/checkin.controller.js';
import { CheckinService, haversineM } from '../src/attendance/checkin.service.js';
import { FaceUnavailableError, type FaceEnroller, type FaceVerifier, type VerifyInput, type VerifyResult } from '../src/attendance/face-client.js';
import { RECORDS, RecordsController } from '../src/attendance/records.controller.js';
import { RecordsService } from '../src/attendance/records.service.js';
import type { AttendanceStore } from '../src/attendance/store.js';
import { localTime } from '../src/attendance/schedule.js';
import { KeyResolver } from '../src/byok/key-resolver.js';
import { masterKeyFrom, openWith } from '../src/files/crypto.js';
import { MemoryStore } from '../src/rate-limit/memory-store.js';
import { RateLimiter } from '../src/rate-limit/limiter.js';

// Integration: the employee check-in flow over real HTTP against real Postgres (RLS). The face service and the object store are fakes;
// no real face image exists anywhere in these tests.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 6 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `ck-a-${sfx}`;
const slugB = `ck-b-${sfx}`;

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

type Mode = 'accept' | 'mismatch' | 'liveness' | 'quality' | 'down';
const faces = {
  configured: true,
  mode: 'accept' as Mode,
  calls: [] as VerifyInput[],
  async verify(i: VerifyInput): Promise<VerifyResult> {
    this.calls.push(i);
    if (this.mode === 'down') throw new FaceUnavailableError('down');
    const ok = { decision: 'accept' as const, match: true, score: 0.77, liveness: { active: true, reasons: [] }, reasons: [] };
    if (this.mode === 'accept') return ok;
    if (this.mode === 'mismatch') return { ...ok, decision: 'reject', match: false, score: 0.1, reasons: ['frame0:no_match'] };
    if (this.mode === 'liveness') return { ...ok, decision: 'reject', liveness: { active: false, reasons: ['frame1:pose_mismatch:left'] }, reasons: ['frame1:pose_mismatch:left'] };
    return { ...ok, decision: 'reject', match: false, liveness: { active: false, reasons: [] }, reasons: ['frame0:low_quality'] };
  },
} satisfies FaceVerifier & { mode: Mode; calls: VerifyInput[] };

const master = masterKeyFrom(randomBytes(32).toString('base64'));
const keys = new KeyResolver(pool, master);
const mkLimiter = (name: string, max: number) => new RateLimiter(new MemoryStore(), { name, max, windowMs: 60_000 });
// Before local noon yesterday's 23:59 plan is nearer than today's (planForInstant picks the nearest), so tests about 23:59 /
// 00:00 schedules run with a clock moved forward (never back: challenges expire against the database clock) to 12:00-23:00.
let clock: (() => Date) | null = null;
function daytime(): Date {
  const t = Date.now();
  const h = Math.floor(localTime(new Date(t)).minutes / 60);
  return new Date(h < 12 ? t + (12 - h) * 3_600_000 : h >= 23 ? t + (36 - h) * 3_600_000 : t);
}
const svc = new CheckinService(pool, { faces, storage: { store, keys }, limiter: mkLimiter('c', 1000), challengeLimiter: mkLimiter('ch', 1000), now: () => clock?.() ?? new Date() });
const attSvc = new AttendanceService(pool, { faces: enroller, storage: { store, keys } });

const fakeVerifier = async (token: string): Promise<Identity> => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Identity;
@Module({
  controllers: [CheckinController, RecordsController],
  providers: [{ provide: POOL, useValue: pool }, { provide: VERIFIER, useValue: fakeVerifier }, { provide: CHECKIN, useValue: svc }, { provide: RECORDS, useValue: new RecordsService(pool, { store, keys }) }, { provide: CLIENT_IP, useValue: () => '203.0.113.9' }, AuthGuard],
})
class TestModule {}

let app: INestApplication;
let base = '';
interface Actor { token: string; orgId: string; userId: string }
async function mkUser(slug: string, sub: string, role: 'org_admin' | 'member' = 'member'): Promise<Actor> {
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, sub, `${sub}@t.local`, sub, role]);
  const identity: Identity = { sub, email: `${sub}@t.local`, name: sub, orgSlug: slug, role };
  return { token: Buffer.from(JSON.stringify(identity)).toString('base64url'), orgId: r.rows[0].org_id, userId: r.rows[0].user_id };
}
async function call(method: string, path: string, token: string | null, body?: unknown) {
  const res = await fetch(`${base}/v1/attendance${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/octet-stream' } : {}) },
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
const fakeJpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(400)]);
const HQ = { lat: 41.311, lng: 69.279 };
const ok = { ...HQ, accuracy_m: 12, mock: false, source: 'android' as const };

interface Emp { actor: Actor; empId: string }
let adminA: Actor;
let adminB: Actor;
let zoneId: string;
async function mkEmployee(o: { remote?: boolean; photo?: boolean; slug?: string; schedule?: { start: string; end: string; grace?: number } } = {}): Promise<Emp> {
  const slug = o.slug ?? slugA;
  const actor = await mkUser(slug, `emp-${Math.random().toString(36).slice(2, 8)}`);
  const admin = slug === slugA ? adminA : adminB;
  let scheduleId: string | null = null;
  if (o.schedule) {
    const weekly = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [String(d), { start: o.schedule!.start, end: o.schedule!.end }]));
    scheduleId = (await owner.query('INSERT INTO attendance_schedules (org_id, name, weekly, grace_minutes) VALUES ($1,$2,$3,$4) RETURNING id', [actor.orgId, `s-${Math.random()}`, JSON.stringify(weekly), o.schedule.grace ?? 0])).rows[0].id;
  }
  const empId = (await owner.query('INSERT INTO attendance_employees (org_id, user_id, remote_allowed, schedule_id) VALUES ($1,$2,$3,$4) RETURNING id', [actor.orgId, actor.userId, o.remote ?? false, scheduleId])).rows[0].id;
  if (o.photo !== false) await attSvc.addPhoto({ orgId: admin.orgId, userId: admin.userId } as AuthedUser, empId, fakeJpeg(), 'v1');
  return { actor, empId };
}
async function newChallenge(e: Emp) {
  const r = await call('POST', '/challenge', e.actor.token);
  expect(r.status).toBe(200);
  return r.body as { id: string; items: string[]; expiresAt: string };
}
const body = (ch: { id: string; items: string[] }, over: Record<string, unknown> = {}) => ({
  kind: 'in',
  challengeId: ch.id,
  frames: ch.items.map(() => fakeJpeg().toString('base64')),
  location: ok,
  device: 'test-device',
  ...over,
});
async function checkin(e: Emp, over: Record<string, unknown> = {}, ch?: { id: string; items: string[] }) {
  const c = ch ?? (await newChallenge(e));
  return call('POST', '/checkins', e.actor.token, body(c, over));
}
const rows = async (empId: string) => (await owner.query('SELECT * FROM attendance_checkins WHERE employee_id = $1 ORDER BY at', [empId])).rows;
const auditOf = async (orgId: string, action: string) => (await owner.query('SELECT target FROM audit_log WHERE org_id = $1 AND action = $2', [orgId, action])).rows.map((r) => r.target as string);

beforeAll(async () => {
  app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  adminA = await mkUser(slugA, `ada-${sfx}`, 'org_admin');
  adminB = await mkUser(slugB, `adb-${sfx}`, 'org_admin');
  zoneId = (await owner.query('INSERT INTO attendance_zones (org_id, name, lat, lng, radius_m) VALUES ($1,$2,$3,$4,$5) RETURNING id', [adminA.orgId, 'HQ', HQ.lat, HQ.lng, 150])).rows[0].id;
});
beforeEach(() => {
  faces.mode = 'accept';
  faces.calls.length = 0;
});
afterAll(async () => {
  await app.close();
  await owner.query('DELETE FROM organizations WHERE slug = ANY($1)', [[slugA, slugB]]);
  await pool.end();
  await owner.end();
});

describe('geometry', () => {
  it('haversine: about 111 km per degree of latitude, zero for the same point', () => {
    expect(Math.round(haversineM({ lat: 0, lng: 0 }, { lat: 1, lng: 0 }) / 1000)).toBe(111);
    expect(haversineM(HQ, HQ)).toBe(0);
  });
});

describe('GET /me', () => {
  it('says "not an employee" for a member who is none, and needs a token', async () => {
    const m = await mkUser(slugA, `plain-${sfx}`);
    expect((await call('GET', '/me', m.token)).body).toEqual({ isEmployee: false });
    expect((await call('GET', '/me', null)).status).toBe(401);
  });
  it('an inactive employee is not an employee', async () => {
    const e = await mkEmployee({ photo: false });
    await owner.query('UPDATE attendance_employees SET active = false WHERE id = $1', [e.empId]);
    expect((await call('GET', '/me', e.actor.token)).body).toEqual({ isEmployee: false });
  });
  it("shows settings, today's arrival and when it was", async () => {
    const e = await mkEmployee({ schedule: { start: '23:59', end: '23:59' } });
    let me = (await call('GET', '/me', e.actor.token)).body;
    expect(me).toMatchObject({ isEmployee: true, employee: { id: e.empId, remoteAllowed: false }, settings: { faceRequired: true }, arrivedAt: null });
    expect(me.today.events).toEqual([]);
    const at = (await checkin(e)).body.at;
    me = (await call('GET', '/me', e.actor.token)).body;
    expect(me.arrivedAt).toBe(at);
    expect(me.today.events).toHaveLength(1);
    expect(me.today.workday).toEqual({ startMin: 1439, endMin: 1439 });
  });
});

describe('GET /me prompt (the check-in-first screen)', () => {
  it('asks for an arrival on a working day and stops asking once checked in', async () => {
    clock = daytime;
    try {
      const e = await mkEmployee({ schedule: { start: '00:01', end: '23:58' } });
      const me = (await call('GET', '/me', e.actor.token)).body;
      expect(me).toMatchObject({ prompt: 'in', canSkip: true });
      expect((await checkin(e)).status).toBe(200);
      expect((await call('GET', '/me', e.actor.token)).body.prompt).toBeNull();
    } finally {
      clock = null;
    }
  });

  it('asks someone with no schedule at all too', async () => {
    const e = await mkEmployee();
    expect((await call('GET', '/me', e.actor.token)).body.prompt).toBe('in');
  });

  it('after the working day nothing is asked, whether the person came or not', async () => {
    clock = daytime;
    try {
      const e = await mkEmployee({ schedule: { start: '00:01', end: '00:30' } });
      expect((await call('GET', '/me', e.actor.token)).body.prompt).toBeNull();
      expect((await checkin(e)).status).toBe(200);
      expect((await call('GET', '/me', e.actor.token)).body.prompt).toBeNull();
    } finally {
      clock = null;
    }
  });

  it('a member who is not an employee gets no prompt field at all', async () => {
    const m = await mkUser(slugA, `noprompt-${sfx}`);
    expect((await call('GET', '/me', m.token)).body).toEqual({ isEmployee: false });
  });
});

describe('POST /challenge', () => {
  it('issues random items starting with front, a 90 s expiry, stored unused', async () => {
    const e = await mkEmployee({ photo: false });
    const seen = new Set<string>();
    for (let n = 0; n < 12; n++) {
      const ch = await newChallenge(e);
      expect(ch.items).toHaveLength(3);
      expect(ch.items[0]).toBe('front');
      expect(ch.items[1]).not.toBe('front');
      expect(ch.items[2]).not.toBe(ch.items[1]);
      expect(ch.items.every((x) => ['front', 'left', 'right'].includes(x))).toBe(true);
      const ms = new Date(ch.expiresAt).getTime() - Date.now();
      expect(ms).toBeGreaterThan(80_000);
      expect(ms).toBeLessThan(100_000);
      seen.add(ch.items.join());
    }
    expect(seen.size).toBeGreaterThan(1);
    expect((await owner.query('SELECT count(*)::int AS n FROM attendance_challenges WHERE employee_id = $1 AND used_at IS NULL', [e.empId])).rows[0].n).toBe(12);
  });
  it('is for employees only', async () => {
    const m = await mkUser(slugA, `plain2-${sfx}`);
    const r = await call('POST', '/challenge', m.token);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('not_an_employee');
  });
});

describe('POST /checkins success', () => {
  afterEach(() => {
    clock = null;
  });
  it('stores an encrypted front frame and a row with the verdict, and verifies with the issued challenge and the stored reference', async () => {
    clock = daytime;
    const e = await mkEmployee({ schedule: { start: '23:59', end: '23:59' } });
    const ch = await newChallenge(e);
    const frames = ch.items.map(() => fakeJpeg());
    const r = await call('POST', '/checkins', e.actor.token, body(ch, { frames: frames.map((f) => f.toString('base64')) }));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ scheduleStatus: 'on_time', outsideZone: false, zone: { id: zoneId, name: 'HQ' } });
    const [row] = await rows(e.empId);
    expect(row).toMatchObject({ kind: 'in', status: 'accepted', schedule_status: 'on_time', outside_zone: false, zone_id: zoneId, face_score: 0.77, liveness_ok: true, device: 'test-device', client_ip: '203.0.113.9' });
    expect(row.distance_m).toBeLessThan(1);
    // The call to the face service carried the challenge and exactly one reference embedding of 512 numbers.
    expect(faces.calls).toHaveLength(1);
    expect(faces.calls[0]!.challenge).toEqual(ch.items);
    expect(faces.calls[0]!.references).toHaveLength(1);
    expect(faces.calls[0]!.references[0]).toHaveLength(512);
    expect(faces.calls[0]!.references[0]![256]).toBeCloseTo(0.5, 5);
    // The crop is an encrypted object: not the plain bytes, but it opens with the stored key into the front frame.
    const blob = store.objects.get(row.crop_object_key)!;
    expect(blob.includes(frames[0]!.subarray(4, 40))).toBe(false);
    const plain = await openWith(await keys.wrapperForRead(e.actor.orgId, row.crop_kek_id), row.id, blob, row.crop_wrapped_key);
    expect(plain.equals(frames[0]!)).toBe(true);
    expect(await auditOf(e.actor.orgId, 'attendance.checkin')).toContain(`${e.empId}:in:${row.id}`);
  });
  it('late is recorded from the schedule; no schedule is "unscheduled"', async () => {
    clock = daytime;
    const late = await mkEmployee({ schedule: { start: '00:00', end: '00:01' } });
    expect((await checkin(late)).body.scheduleStatus).toBe('late');
    const none = await mkEmployee();
    expect((await checkin(none)).body.scheduleStatus).toBe('unscheduled');
    expect((await rows(none.empId))[0].schedule_status).toBe('unscheduled');
  });
  it('without the face requirement the face service is not called, yet the frame is still kept', async () => {
    await owner.query('INSERT INTO attendance_settings (org_id, face_required) VALUES ($1, false)', [adminB.orgId]);
    await owner.query('INSERT INTO attendance_zones (org_id, name, lat, lng, radius_m) VALUES ($1,$2,$3,$4,$5)', [adminB.orgId, 'HQB', HQ.lat, HQ.lng, 150]);
    const e = await mkEmployee({ slug: slugB, photo: false });
    expect((await checkin(e)).status).toBe(200);
    expect(faces.calls).toHaveLength(0);
    const [row] = await rows(e.empId);
    expect(row.face_score).toBeNull();
    expect(row.crop_object_key).toBeTruthy();
  });
});

describe('one arrival a day', () => {
  it('a second check-in the same day is refused with the time of the first; a departure is refused too', async () => {
    const e = await mkEmployee();
    const at = (await checkin(e)).body.at;
    expect(await checkin(e)).toMatchObject({ status: 409, body: { code: 'already_checked_in', at } });
    expect((await checkin(e, { kind: 'out' })).status).toBe(400);
    expect(await rows(e.empId)).toHaveLength(1);
    expect([...store.objects.keys()].filter((k) => k.includes(`${e.empId}/checkins/`))).toHaveLength(1); // no photo without a record
    // yesterday's arrival does not count for today
    await owner.query("UPDATE attendance_checkins SET at = at - interval '1 day' WHERE employee_id = $1", [e.empId]);
    expect((await checkin(e)).status).toBe(200);
  });
  it('two check-ins at the same moment record one arrival', async () => {
    const e = await mkEmployee();
    const [a, b] = [await newChallenge(e), await newChallenge(e)];
    const r = await Promise.all([checkin(e, {}, a), checkin(e, {}, b)]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(await rows(e.empId)).toHaveLength(1);
  });
});

describe('POST /checkins refusals (nothing is stored)', () => {
  const none = async (e: Emp) => expect(await rows(e.empId)).toHaveLength(0);
  it('mock location', async () => {
    const e = await mkEmployee();
    const r = await checkin(e, { location: { ...ok, mock: true } });
    expect(r).toMatchObject({ status: 403, body: { code: 'mock_location' } });
    await none(e);
    expect(await auditOf(e.actor.orgId, 'attendance.checkin.refused')).toContain(`${e.empId}:in:mock_location`);
  });
  it('only the Android app: a browser on a phone or a computer is refused whatever it claims, and nothing is stored', async () => {
    const e = await mkEmployee();
    // The old organization switch for computers no longer opens anything.
    await owner.query("INSERT INTO attendance_settings (org_id, computer_checkin, office_cidrs) VALUES ($1, true, '{203.0.113.0/24}') ON CONFLICT (org_id) DO UPDATE SET computer_checkin = true, office_cidrs = '{203.0.113.0/24}'", [adminA.orgId]);
    for (const location of [{ ...ok, source: 'desktop' }, { ...ok, mock: null, source: 'browser' }, { ...ok, source: 'browser' }, { ...ok, mock: null }]) {
      expect(await checkin(e, { location }), JSON.stringify(location)).toMatchObject({ status: 403, body: { code: 'android_app_only' } });
    }
    expect(await rows(e.empId)).toHaveLength(0);
  });
  it('low accuracy, and the challenge survives so the client can retry', async () => {
    const e = await mkEmployee();
    const ch = await newChallenge(e);
    expect(await checkin(e, { location: { ...ok, accuracy_m: 101 } }, ch)).toMatchObject({ status: 422, body: { code: 'low_accuracy' } });
    expect((await checkin(e, {}, ch)).status).toBe(200);
  });
  it('outside every zone, with the distance for the message', async () => {
    const e = await mkEmployee();
    const r = await checkin(e, { location: { ...ok, lat: HQ.lat + 0.01 } });
    expect(r).toMatchObject({ status: 403, body: { code: 'outside_zone', zone: 'HQ', radiusM: 150 } });
    expect(r.body.distanceM).toBeGreaterThan(1000);
    await none(e);
  });
  it('an organization without zones refuses a non-remote employee', async () => {
    const e = await mkEmployee({ slug: slugB, photo: false });
    expect((await checkin(e, { location: { ...ok, lat: -33, lng: 151 } })).body.code).toBe('outside_zone');
  });
  it('remote employee outside the zones is accepted and flagged', async () => {
    const e = await mkEmployee({ remote: true });
    const r = await checkin(e, { location: { ...ok, lat: HQ.lat + 0.01 } });
    expect(r.status).toBe(200);
    expect(r.body.outsideZone).toBe(true);
    expect((await rows(e.empId))[0]).toMatchObject({ outside_zone: true, status: 'accepted' });
  });
  it('challenge: used twice, expired, unknown, and another employee\'s', async () => {
    const e = await mkEmployee();
    const ch = await newChallenge(e);
    expect((await checkin(e, {}, ch)).status).toBe(200);
    await owner.query('DELETE FROM attendance_checkins WHERE employee_id = $1', [e.empId]); // else "already checked in" comes first
    expect(await checkin(e, {}, ch)).toMatchObject({ status: 409, body: { code: 'challenge_used' } });
    expect(await checkin(e, {}, { id: '11111111-1111-4111-8111-111111111111', items: ch.items })).toMatchObject({ status: 400, body: { code: 'challenge_invalid' } });
    const old = await newChallenge(e);
    await owner.query("UPDATE attendance_challenges SET expires_at = now() - interval '1 second' WHERE id = $1", [old.id]);
    expect(await checkin(e, {}, old)).toMatchObject({ status: 410, body: { code: 'challenge_expired' } });
    const other = await mkEmployee();
    const theirs = await newChallenge(other);
    expect(await checkin(e, {}, theirs)).toMatchObject({ status: 400, body: { code: 'challenge_invalid' } });
    expect((await checkin(other, {}, theirs)).status).toBe(200); // the foreign attempt did not burn it
  });
  it('concurrent use of one challenge succeeds exactly once', async () => {
    const e = await mkEmployee();
    const ch = await newChallenge(e);
    const rs = await Promise.all([1, 2, 3, 4].map(() => checkin(e, {}, ch)));
    expect(rs.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await rows(e.empId)).toHaveLength(1);
  });
  it('face mismatch, liveness and quality are separate codes, and the challenge is spent', async () => {
    const e = await mkEmployee();
    faces.mode = 'mismatch';
    const ch = await newChallenge(e);
    expect(await checkin(e, {}, ch)).toMatchObject({ status: 422, body: { code: 'face_mismatch' } });
    faces.mode = 'accept';
    expect((await checkin(e, {}, ch)).body.code).toBe('challenge_used');
    faces.mode = 'liveness';
    expect((await checkin(e)).body.code).toBe('liveness_failed');
    faces.mode = 'quality';
    expect((await checkin(e)).body.code).toBe('face_quality');
    await none(e);
    expect((await auditOf(e.actor.orgId, 'attendance.checkin.refused')).filter((t) => t.startsWith(e.empId))).toEqual(expect.arrayContaining([`${e.empId}:in:face_mismatch`, `${e.empId}:in:liveness_failed`]));
  });
  it('face service down is 503 and never accepts', async () => {
    const e = await mkEmployee();
    faces.mode = 'down';
    expect(await checkin(e)).toMatchObject({ status: 503, body: { code: 'face_unavailable' } });
    await none(e);
  });
  it('an employee without a reference photo cannot pass the face check', async () => {
    const e = await mkEmployee({ photo: false });
    expect((await checkin(e)).body.code).toBe('no_reference_photo');
    expect(faces.calls).toHaveLength(0);
  });
  it('not an employee, and an inactive employee', async () => {
    const m = await mkUser(slugA, `plain3-${sfx}`);
    const fake = { id: '11111111-1111-4111-8111-111111111111', items: ['front', 'left', 'front'] };
    expect(await call('POST', '/checkins', m.token, body(fake))).toMatchObject({ status: 403, body: { code: 'not_an_employee' } });
    const e = await mkEmployee();
    const ch = await newChallenge(e);
    await owner.query('UPDATE attendance_employees SET active = false WHERE id = $1', [e.empId]);
    expect((await checkin(e, {}, ch)).body.code).toBe('not_an_employee');
  });
  it('refuses pictures that were already sent with an earlier attempt', async () => {
    const e = await mkEmployee();
    const first = await newChallenge(e);
    const frames = first.items.map(() => fakeJpeg().toString('base64'));
    await checkin(e, { frames }, first);
    const e2 = await mkEmployee();
    const again = await checkin(e2, { frames });
    expect([again.status, again.body.code]).toEqual([422, 'liveness_failed']);
  });

  it('bad input: wrong frame count, non-image frame, junk body, unknown field', async () => {
    const e = await mkEmployee();
    const ch = await newChallenge(e);
    expect((await checkin(e, { frames: [fakeJpeg().toString('base64')] }, ch)).status).toBe(400); // schema: at least 2
    const e2 = await mkEmployee();
    const ch2 = await newChallenge(e2);
    expect((await checkin(e2, { frames: [fakeJpeg(), fakeJpeg()].map((f) => f.toString('base64')) }, ch2)).body.code).toBe('frame_count');
    const e3 = await mkEmployee();
    const ch3 = await newChallenge(e3);
    expect((await checkin(e3, { frames: ch3.items.map(() => randomBytes(300).toString('base64')) }, ch3)).body.code).toBe('bad_frame');
    expect(faces.calls).toHaveLength(0);
    expect((await checkin(e, { extra: 1 }, ch)).status).toBe(400);
    const raw = await fetch(`${base}/v1/attendance/checkins`, { method: 'POST', headers: { Authorization: `Bearer ${e.actor.token}`, 'Content-Type': 'application/octet-stream' }, body: '{nope' });
    expect(raw.status).toBe(400);
    const big = await fetch(`${base}/v1/attendance/checkins`, { method: 'POST', headers: { Authorization: `Bearer ${e.actor.token}`, 'Content-Type': 'application/octet-stream' }, body: Buffer.alloc(6 * 1024 * 1024 + 10, 97) });
    expect(big.status).toBe(413);
  });
  it('needs a token', async () => {
    expect((await call('POST', '/checkins', null, {})).status).toBe(401);
    expect((await call('POST', '/challenge', null)).status).toBe(401);
  });
  it('is rate limited per employee', async () => {
    const limited = new CheckinService(pool, { faces, storage: { store, keys }, limiter: mkLimiter('x', 2), challengeLimiter: mkLimiter('y', 1) });
    const e = await mkEmployee({ photo: false });
    const a = { orgId: e.actor.orgId, userId: e.actor.userId } as AuthedUser;
    await limited.challenge(a);
    await expect(limited.challenge(a)).rejects.toMatchObject({ status: 429 });
    const input = { challengeId: '11111111-1111-4111-8111-111111111111', frames: [], location: ok };
    for (let n = 0; n < 2; n++) await expect(limited.checkin(a, input, { ip: '1.1.1.1' })).rejects.toMatchObject({ status: 400 });
    await expect(limited.checkin(a, input, { ip: '1.1.1.1' })).rejects.toMatchObject({ status: 429 });
  });
  it('storage not configured is 503', async () => {
    const bare = new CheckinService(pool, { faces, storage: null, limiter: mkLimiter('z', 100), challengeLimiter: mkLimiter('w', 100) });
    const e = await mkEmployee({ photo: false });
    await expect(bare.checkin({ orgId: e.actor.orgId, userId: e.actor.userId } as AuthedUser, { challengeId: '11111111-1111-4111-8111-111111111111', frames: ['a', 'b'], location: ok }, { ip: '1.1.1.1' })).rejects.toMatchObject({ status: 503 });
  });
});

describe('tenant isolation (RLS)', () => {
  it('an employee of another organization cannot use a challenge or see check-ins of this one', async () => {
    const a = await mkEmployee();
    const b = await mkEmployee({ slug: slugB, photo: false });
    const chA = await newChallenge(a);
    expect((await checkin(b, {}, chA)).body.code).toBe('challenge_invalid');
    expect((await checkin(a, {}, chA)).status).toBe(200);
    expect((await call('GET', '/me', b.actor.token)).body.today.events).toEqual([]);
    // Straight through the application role: with B's tenant set, A's rows are invisible.
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_org', $1, true)", [b.actor.orgId]);
      expect((await c.query('SELECT 1 FROM attendance_challenges WHERE id = $1', [chA.id])).rowCount).toBe(0);
      expect((await c.query('SELECT 1 FROM attendance_checkins WHERE employee_id = $1', [a.empId])).rowCount).toBe(0);
      await c.query('ROLLBACK');
    } finally {
      c.release();
    }
  });
});

describe('check-in log (GET /attendance/records) and its photos', () => {
  const month = () => localTime(new Date()).date.slice(0, 7);
  const list = (token: string, q = '') => call('GET', `/records?month=${month()}${q}`, token);
  const photo = async (token: string, id: string) => {
    const r = await fetch(`${base}/v1/attendance/records/${id}/photo`, { headers: { Authorization: `Bearer ${token}` } });
    return { status: r.status, type: r.headers.get('content-type'), cache: r.headers.get('cache-control'), body: Buffer.from(await r.arrayBuffer()) };
  };

  it('administrators see everyone, an employee only their own; the photo is the picture sent, and only a view of someone else is audited', async () => {
    const e = await mkEmployee();
    const other = await mkEmployee();
    const front = fakeJpeg();
    const ch = await newChallenge(e);
    const r = await checkin(e, { frames: ch.items.map((i) => (i === 'front' ? front : fakeJpeg()).toString('base64')) }, ch);
    expect(r.status).toBeLessThan(300);
    const id = r.body.id as string;

    const seen = (await list(adminA.token, `&employeeId=${e.empId}`)).body;
    expect(seen.items).toHaveLength(1);
    expect(seen.items[0]).toMatchObject({ id, employeeId: e.empId, zone: 'HQ', kiosk: null, outsideZone: false, hasPhoto: true });
    expect(seen.summary).toMatchObject({ total: 1, outside: 0 });
    expect((await list(other.actor.token)).body.summary.total).toBe(0);
    expect(seen.employees.map((x: { id: string }) => x.id)).toEqual(expect.arrayContaining([e.empId, other.empId]));

    expect((await list(e.actor.token)).body.items.map((x: { id: string }) => x.id)).toEqual([id]);
    expect((await list(other.actor.token)).body.items).toEqual([]);
    expect((await list(other.actor.token)).body.employees).toEqual([{ id: other.empId, name: expect.any(String) }]);
    expect((await list(other.actor.token, `&employeeId=${e.empId}`)).body.items).toEqual([]);
    // Org B has check-ins of its own from other tests; nothing of org A may be among them.
    expect((await list(adminB.token)).body.items.map((x: { id: string }) => x.id)).not.toContain(id);
    expect((await list(adminB.token, `&employeeId=${e.empId}`)).body.items).toEqual([]);

    const own = await photo(e.actor.token, id);
    expect(own).toMatchObject({ status: 200, type: 'image/jpeg', cache: 'private, no-store' });
    expect(own.body.equals(front)).toBe(true);
    expect(await auditOf(adminA.orgId, 'attendance.checkin.photo.view')).not.toContain(`${e.empId}:${id}`);
    expect((await photo(adminA.token, id)).status).toBe(200);
    expect(await auditOf(adminA.orgId, 'attendance.checkin.photo.view')).toContain(`${e.empId}:${id}`);
    for (const t of [other.actor.token, adminB.token]) expect((await photo(t, id)).status).toBe(404);
  });

  it("a department's manager sees that department only", async () => {
    const e = await mkEmployee();
    const other = await mkEmployee();
    const mgr = await mkUser(slugA, `mgr-${Math.random().toString(36).slice(2, 8)}`);
    expect((await list(mgr.token)).status).toBe(403); // neither an employee nor a manager
    const dept = (await owner.query("INSERT INTO departments (org_id, name) VALUES ($1, 'Log') RETURNING id", [adminA.orgId])).rows[0].id;
    await owner.query('UPDATE attendance_employees SET department_id = $1 WHERE id = $2', [dept, e.empId]);
    await owner.query('INSERT INTO attendance_department_managers (org_id, department_id, user_id) VALUES ($1,$2,$3)', [adminA.orgId, dept, mgr.userId]);
    const mine = (await checkin(e)).body.id as string;
    const notMine = (await checkin(other)).body.id as string;
    expect((await list(mgr.token)).body.items.map((x: { id: string }) => x.id)).toEqual([mine]);
    expect((await photo(mgr.token, mine)).status).toBe(200);
    expect((await photo(mgr.token, notMine)).status).toBe(404);
  });

  it('pages newest first without a gap or a repeat, and refuses a bad query', async () => {
    const e = await mkEmployee();
    await owner.query("INSERT INTO attendance_checkins (org_id, employee_id, kind, at) SELECT $1, $2, 'in', $3::timestamptz + (n / 2) * interval '1 second' FROM generate_series(1, 60) n", [adminA.orgId, e.empId, `${month()}-01T06:00:00Z`]);
    const first = (await list(adminA.token, `&employeeId=${e.empId}`)).body;
    expect([first.items.length, first.more]).toEqual([50, true]);
    const rest = (await list(adminA.token, `&employeeId=${e.empId}&before=${first.items[49].id}`)).body;
    expect([rest.items.length, rest.more]).toEqual([10, false]);
    const all = [...first.items, ...rest.items] as Array<{ id: string; at: string; hasPhoto: boolean }>;
    expect(new Set(all.map((x) => x.id)).size).toBe(60);
    expect(all.map((x) => x.at)).toEqual(all.map((x) => x.at).sort().reverse());
    expect((await photo(adminA.token, all[0]!.id)).status).toBe(404); // a record without a photo
    for (const q of ['?month=2026-13', '?month=2026-12&employeeId=x', '']) expect((await call('GET', `/records${q}`, adminA.token)).status).toBe(400);
  });

  it('deleting an employee also deletes the photos of their check-ins from the storage', async () => {
    const e = await mkEmployee();
    expect((await checkin(e)).status).toBeLessThan(300);
    const key = (await rows(e.empId))[0].crop_object_key as string;
    expect(store.objects.has(key)).toBe(true);
    await attSvc.deleteEmployee({ orgId: adminA.orgId, userId: adminA.userId } as AuthedUser, e.empId);
    expect([...store.objects.keys()].filter((k) => k.includes(e.empId))).toEqual([]);
  });
});
