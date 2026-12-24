import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { AuthGuard, POOL, VERIFIER } from '../src/auth/auth.guard.js';
import type { Identity } from '../src/auth/jwt.js';
import { AdminGuard } from '../src/admin/admin.controller.js';
import { ATTENDANCE, AttendanceController } from '../src/attendance/attendance.controller.js';
import { AttendanceService, MAX_PHOTO_BYTES } from '../src/attendance/attendance.service.js';
import { FaceClient, FaceRefusedError, type FaceEnroller } from '../src/attendance/face-client.js';
import { withTenant } from '../src/db/tenant.js';
import { loadPlans } from '../src/attendance/shifts.store.js';
import type { AttendanceStore } from '../src/attendance/store.js';
import { KeyResolver } from '../src/byok/key-resolver.js';
import { masterKeyFrom } from '../src/files/crypto.js';

// Integration: the attendance admin API over real HTTP against real Postgres (RLS). The face service and the object store are fakes.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 6 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `att-a-${sfx}`;
const slugB = `att-b-${sfx}`;

class MemStore implements AttendanceStore {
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
const store = new MemStore();
const fakeFace: FaceEnroller & { next: 'ok' | FaceRefusedError | Error; configured: boolean } = {
  configured: true,
  next: 'ok',
  async enroll() {
    if (this.next !== 'ok') throw this.next;
    return { embedding: Array.from({ length: 512 }, (_, i) => i / 512), quality: 0.9, bbox: [1, 2, 3, 4] };
  },
};
const master = masterKeyFrom(randomBytes(32).toString('base64'));
const svc = new AttendanceService(pool, { faces: fakeFace, storage: { store, keys: new KeyResolver(pool, master) } });

const fakeVerifier = async (token: string): Promise<Identity> => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Identity;

@Module({
  controllers: [AttendanceController],
  providers: [{ provide: POOL, useValue: pool }, { provide: VERIFIER, useValue: fakeVerifier }, { provide: ATTENDANCE, useValue: svc }, AuthGuard, AdminGuard],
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
async function api(method: string, path: string, token: string | null, body?: unknown, raw?: { data: Buffer | Uint8Array; type: string }) {
  const res = await fetch(`${base}/v1/admin/attendance${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(raw ? { 'Content-Type': raw.type } : body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: raw ? (raw.data as BodyInit) : body === undefined ? undefined : JSON.stringify(body),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let json: any = null;
  try {
    json = JSON.parse(buf.toString('utf8'));
  } catch {
    /* binary or empty */
  }
  return { status: res.status, body: json, buf, headers: res.headers };
}
// A generated stand-in for a photo: a JPEG header followed by random bytes (no real face anywhere in the tests).
const fakeJpeg = (n = 2000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(n)]);
const fakePng = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(100)]);
const upload = (empId: string, token: string, data: Buffer, type = 'image/jpeg', q = 'consent=true&consentVersion=v1') => api('PUT', `/employees/${empId}/photos?${q}`, token, undefined, { data, type });
const actions = async (orgId: string) => (await owner.query('SELECT action, target FROM audit_log WHERE org_id = $1 ORDER BY id', [orgId])).rows as Array<{ action: string; target: string }>;

let adminA: Actor, memberA: Actor, adminB: Actor;
beforeAll(async () => {
  app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  adminA = await mkUser(slugA, `ada-${sfx}`, 'org_admin');
  memberA = await mkUser(slugA, `mema-${sfx}`, 'member');
  adminB = await mkUser(slugB, `adb-${sfx}`, 'org_admin');
});
afterAll(async () => {
  await app.close();
  await owner.query('DELETE FROM organizations WHERE slug = ANY($1)', [[slugA, slugB]]);
  await pool.end();
  await owner.end();
});

describe('access control', () => {
  const nil = '00000000-0000-4000-8000-000000000000';
  const routes: Array<[string, string, unknown?]> = [
    ['GET', '/employees'],
    ['POST', '/employees', { userId: nil }],
    ['PUT', `/employees/${nil}`, { active: false }],
    ['DELETE', `/employees/${nil}`],
    ['GET', `/employees/${nil}/photos`],
    ['GET', `/employees/${nil}/photos/${nil}`],
    ['DELETE', `/employees/${nil}/photos/${nil}`],
    ['POST', `/employees/${nil}/consent`, { consentVersion: 'v1' }],
    ['GET', '/zones'],
    ['POST', '/zones', { name: 'Z', lat: 1, lng: 1, radiusM: 100 }],
    ['GET', '/schedules'],
    ['POST', '/schedules', { name: 'S', weekly: { '1': { start: '09:00', end: '18:00' } } }],
    ['GET', '/absence-types'],
    ['POST', '/absence-types', { name: 'Sick' }],
    ['GET', '/settings'],
    ['PUT', '/settings', { faceRequired: true, photoRetentionDays: 90 }],
  ];
  it.each(routes)('a member gets 403 and nobody gets in without a token: %s %s', async (m, p, b) => {
    expect((await api(m, p, memberA.token, b)).status).toBe(403);
    expect((await api(m, p, null, b)).status).toBe(401);
  });
  it('a member write leaves no trace', async () => {
    await api('POST', '/zones', memberA.token, { name: 'Sneaky', lat: 1, lng: 1, radiusM: 100 });
    expect((await owner.query("SELECT 1 FROM attendance_zones WHERE name = 'Sneaky'")).rowCount).toBe(0);
  });
});

describe('employees', () => {
  it('adds a member, refuses accountless employees, rejects duplicates and bad input', async () => {
    const dept = (await owner.query('INSERT INTO departments (org_id, name) VALUES ($1, $2) RETURNING id', [adminA.orgId, `HR-${sfx}`])).rows[0].id;
    const m = await api('POST', '/employees', adminA.token, { userId: memberA.userId, departmentId: dept, remoteAllowed: true });
    expect(m.status).toBe(201);
    expect(m.body).toMatchObject({ userId: memberA.userId, departmentId: dept, remoteAllowed: true, active: true, displayName: `mema-${sfx}` });
    expect((await api('POST', '/employees', adminA.token, { userId: memberA.userId })).status).toBe(409);
    // Decision 166: no employee without an account, whatever the body says.
    expect((await api('POST', '/employees', adminA.token, { displayName: 'Kiosk Person' })).status).toBe(400);
    expect((await api('POST', '/employees', adminA.token, { userId: memberA.userId, displayName: 'both' })).status).toBe(400);
    expect((await api('POST', '/employees', adminA.token, {})).status).toBe(400);
    expect((await owner.query("SELECT 1 FROM attendance_employees WHERE org_id = $1 AND user_id IS NULL", [adminA.orgId])).rowCount).toBe(0);
    expect((await api('POST', '/employees', adminA.token, { userId: memberA.userId, departmentId: nilUuid })).status).toBe(404);
    const second = await mkUser(slugA, `memb2-${sfx}`, 'member');
    const k = await api('POST', '/employees', adminA.token, { userId: second.userId });
    expect((await api('POST', '/employees', adminA.token, { userId: adminB.userId })).status).toBe(404); // another organization's user
    const u = await api('PUT', `/employees/${k.body.id}`, adminA.token, { active: false, remoteAllowed: true });
    expect(u.body).toMatchObject({ active: false, remoteAllowed: true });
    expect((await api('PUT', `/employees/${m.body.id}`, adminA.token, { displayName: 'Renamed' })).status).toBe(400);
    expect((await api('GET', '/employees', adminA.token)).body.items).toHaveLength(2);
    expect((await api('GET', '/employees', adminB.token)).body.items).toHaveLength(0);
    expect((await api('DELETE', `/employees/${k.body.id}`, adminA.token)).status).toBe(200);
    expect((await api('DELETE', `/employees/${k.body.id}`, adminA.token)).status).toBe(404);
    const acts = (await actions(adminA.orgId)).map((a) => a.action);
    expect(acts).toEqual(expect.arrayContaining(['attendance.employee.add', 'attendance.employee.update', 'attendance.employee.delete']));
  });
});
const nilUuid = '00000000-0000-4000-8000-000000000000';

describe('photos', () => {
  let emp: string;
  beforeAll(async () => {
    const person = await mkUser(slugA, `photo-${sfx}`, 'member');
    emp = (await api('POST', '/employees', adminA.token, { userId: person.userId })).body.id;
  });

  it('stores the photo and its embedding encrypted; the view endpoint decrypts it (no-store)', async () => {
    const img = fakeJpeg();
    const r = await upload(emp, adminA.token, img);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ quality: expect.closeTo(0.9, 5), consentVersion: 'v1', consentBy: adminA.userId });
    const row = (await owner.query('SELECT object_key, wrapped_key, embedding_enc, embedding_wrapped_key FROM attendance_photos WHERE id = $1', [r.body.id])).rows[0];
    const stored = store.objects.get(row.object_key)!;
    expect(stored.equals(img)).toBe(false);
    expect(stored.includes(img.subarray(10, 60))).toBe(false);
    expect(row.embedding_enc.length).toBeGreaterThan(2048); // 512 float32 plus nonce and tag
    expect(row.wrapped_key).not.toBe(row.embedding_wrapped_key);
    const v = await api('GET', `/employees/${emp}/photos/${r.body.id}`, adminA.token);
    expect(v.status).toBe(200);
    expect(v.buf.equals(img)).toBe(true);
    expect(v.headers.get('cache-control')).toContain('no-store');
    expect(v.headers.get('content-type')).toBe('image/jpeg');
    expect((await api('GET', `/employees/${emp}/photos`, adminA.token)).body.items).toHaveLength(1);
    expect((await api('GET', `/employees/${emp}/photos/${r.body.id}`, adminB.token)).status).toBe(404);
    expect((await api('GET', `/employees/${emp}/photos/${r.body.id}`, memberA.token)).status).toBe(403);
    expect((await actions(adminA.orgId)).map((a) => a.action)).toEqual(expect.arrayContaining(['attendance.photo.add', 'attendance.photo.view']));
  });

  it('accepts PNG; refuses other types, empty, oversized and missing consent', async () => {
    expect((await upload(emp, adminA.token, fakePng(), 'image/png')).status).toBe(200);
    expect((await upload(emp, adminA.token, Buffer.from('GIF89a' + 'x'.repeat(50)), 'image/jpeg')).status).toBe(415);
    expect((await upload(emp, adminA.token, Buffer.from('%PDF-1.4 hello'), 'image/jpeg')).status).toBe(415);
    expect((await upload(emp, adminA.token, Buffer.alloc(0))).status).toBe(400);
    expect((await upload(emp, adminA.token, Buffer.concat([fakeJpeg(), Buffer.alloc(MAX_PHOTO_BYTES)]))).status).toBe(413);
    expect((await upload(emp, adminA.token, fakeJpeg(), 'image/jpeg', 'consentVersion=v1')).status).toBe(400);
    expect((await upload(emp, adminA.token, fakeJpeg(), 'image/jpeg', 'consent=true')).status).toBe(400);
    expect((await upload(nilUuid, adminA.token, fakeJpeg())).status).toBe(404);
  });

  it('passes the face service refusal (422 with its reason) and a face service failure (502)', async () => {
    const before = store.objects.size;
    fakeFace.next = new FaceRefusedError('no_face');
    const r = await upload(emp, adminA.token, fakeJpeg());
    expect(r.status).toBe(422);
    expect(r.body).toMatchObject({ reason: 'no_face' });
    fakeFace.next = new FaceRefusedError('low_quality');
    expect((await upload(emp, adminA.token, fakeJpeg())).body.reason).toBe('low_quality');
    fakeFace.next = new Error('boom');
    expect((await upload(emp, adminA.token, fakeJpeg())).status).toBe(502);
    fakeFace.next = 'ok';
    expect(store.objects.size).toBe(before); // nothing stored for a refused photo
  });

  it('answers 503 when the face service is not configured', async () => {
    fakeFace.configured = false;
    expect((await upload(emp, adminA.token, fakeJpeg())).status).toBe(503);
    fakeFace.configured = true;
  });

  it('records consent again and deletes a photo with its object', async () => {
    const c = await api('POST', `/employees/${emp}/consent`, adminA.token, { consentVersion: 'v2' });
    expect(c.body.updated).toBeGreaterThan(0);
    const list = (await api('GET', `/employees/${emp}/photos`, adminA.token)).body.items;
    expect(list.every((p: any) => p.consentVersion === 'v2')).toBe(true);
    const key = (await owner.query('SELECT object_key FROM attendance_photos WHERE id = $1', [list[0].id])).rows[0].object_key;
    expect((await api('DELETE', `/employees/${emp}/photos/${list[0].id}`, adminA.token)).status).toBe(200);
    expect(store.objects.has(key)).toBe(false);
    expect((await api('DELETE', `/employees/${emp}/photos/${list[0].id}`, adminA.token)).status).toBe(404);
    expect((await actions(adminA.orgId)).map((a) => a.action)).toEqual(expect.arrayContaining(['attendance.consent.record', 'attendance.photo.delete']));
  });

  it('answers 503 without object storage', async () => {
    const bare = new AttendanceService(pool, { faces: fakeFace, storage: null });
    await expect(bare.addPhoto({ ...({} as any), orgId: adminA.orgId, userId: adminA.userId }, emp, fakeJpeg(), 'v1')).rejects.toMatchObject({ status: 503 });
  });
});

describe('face client', () => {
  const j = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  it('is not configured without url and token', () => {
    expect(new FaceClient(undefined, 'tokentoken').configured).toBe(false);
    expect(new FaceClient('http://f', undefined).configured).toBe(false);
  });
  it('maps 422 to a refusal and rejects a malformed 200', async () => {
    await expect(new FaceClient('http://f', 'tokentoken', j(422, { reason: 'many_faces' })).enroll(Buffer.from('x'))).rejects.toMatchObject({ reason: 'many_faces' });
    await expect(new FaceClient('http://f', 'tokentoken', j(200, { embedding: [1, 2], quality: 1, bbox: [1, 2, 3, 4] })).enroll(Buffer.from('x'))).rejects.toThrow(/invalid/);
    await expect(new FaceClient('http://f', 'tokentoken', j(500, {})).enroll(Buffer.from('x'))).rejects.toThrow(/500/);
  });
  it('sends the bearer token and the base64 image', async () => {
    let seen: { url: string; auth: string; body: any } | null = null;
    const f = (async (url: string, init: RequestInit) => {
      seen = { url, auth: (init.headers as Record<string, string>)['Authorization']!, body: JSON.parse(init.body as string) };
      return new Response(JSON.stringify({ embedding: new Array(512).fill(0.1), quality: 0.8, bbox: [0, 0, 1, 1] }), { status: 200 });
    }) as unknown as typeof fetch;
    await new FaceClient('http://f/', 'tokentoken', f).enroll(Buffer.from('abc'));
    expect(seen).toEqual({ url: 'http://f/v1/enroll', auth: 'Bearer tokentoken', body: { image: Buffer.from('abc').toString('base64') } });
  });
});

describe('zones, schedules, absence types, settings', () => {
  it('validates and audits zones', async () => {
    const bad = [{ radiusM: 19 }, { radiusM: 5001 }, { radiusM: 10.5 }, { lat: 90.1 }, { lat: -91 }, { lng: 180.5 }, { lng: -181 }, { name: '' }];
    for (const b of bad) expect((await api('POST', '/zones', adminA.token, { name: 'Office', lat: 41.3, lng: 69.2, radiusM: 100, ...b })).status).toBe(400);
    expect((await api('POST', '/zones', adminA.token, { name: 'Office', lat: '41.3', lng: 69.2, radiusM: 100 })).status).toBe(400);
    const z = await api('POST', '/zones', adminA.token, { name: 'Office', lat: 41.3, lng: 69.2, radiusM: 100 });
    expect(z.status).toBe(201);
    expect((await api('POST', '/zones', adminA.token, { name: 'office', lat: 1, lng: 1, radiusM: 100 })).status).toBe(409);
    const u = await api('PUT', `/zones/${z.body.id}`, adminA.token, { name: 'HQ', lat: 41.31, lng: 69.21, radiusM: 5000 });
    expect(u.body).toMatchObject({ name: 'HQ', radiusM: 5000 });
    expect((await api('GET', '/zones', adminB.token)).body.items).toHaveLength(0);
    expect((await api('PUT', `/zones/${z.body.id}`, adminB.token, { name: 'x', lat: 1, lng: 1, radiusM: 100 })).status).toBe(404);
    const kiosk = (await owner.query("INSERT INTO attendance_kiosks (org_id, name, zone_id, pairing_expires_at) VALUES ($1, 'Door', $2, now() + interval '1 hour') RETURNING id", [adminA.orgId, z.body.id])).rows[0].id;
    expect((await api('DELETE', `/zones/${z.body.id}`, adminA.token)).body.code).toBe('zone_has_kiosk'); // it would take the kiosk with it
    await owner.query('UPDATE attendance_kiosks SET revoked_at = now() WHERE id = $1', [kiosk]);
    expect((await api('DELETE', `/zones/${z.body.id}`, adminA.token)).status).toBe(200);
    expect((await actions(adminA.orgId)).map((a) => a.action)).toEqual(expect.arrayContaining(['attendance.zone.create', 'attendance.zone.update', 'attendance.zone.delete']));
  });

  it('schedules: validation, assignment to an employee and a department', async () => {
    const day = { start: '09:00', end: '18:00' };
    const mk = (o: object) => api('POST', '/schedules', adminA.token, { name: 'Std', weekly: { '1': day, '2': day }, lunchStart: '13:00', lunchEnd: '14:00', graceMinutes: 10, ...o });
    expect((await mk({ weekly: {} })).status).toBe(400);
    expect((await mk({ weekly: { '8': day } })).status).toBe(400);
    expect((await mk({ weekly: { '1': { start: '18:00', end: '09:00' } } })).status).toBe(400);
    expect((await mk({ weekly: { '1': { start: '9:00', end: '18:00' } } })).status).toBe(400);
    expect((await mk({ lunchEnd: null })).status).toBe(400);
    expect((await mk({ lunchStart: '15:00' })).status).toBe(400);
    expect((await mk({ graceMinutes: 500 })).status).toBe(400);
    const s = await mk({});
    expect(s.status).toBe(201);
    expect(s.body).toMatchObject({ lunchStart: '13:00', graceMinutes: 10 });
    const dept = (await owner.query('INSERT INTO departments (org_id, name) VALUES ($1, $2) RETURNING id', [adminA.orgId, `Ops-${sfx}`])).rows[0].id;
    const person = await mkUser(slugA, `sched-${sfx}`, 'member');
    const emp = (await api('POST', '/employees', adminA.token, { userId: person.userId, scheduleId: s.body.id })).body;
    expect(emp.scheduleId).toBe(s.body.id);
    expect((await api('PUT', `/department-schedules/${dept}`, adminA.token, { scheduleId: s.body.id })).status).toBe(200);
    expect((await api('GET', '/schedules', adminA.token)).body.departments).toEqual([{ departmentId: dept, scheduleId: s.body.id }]);
    expect((await api('PUT', `/department-schedules/${dept}`, adminB.token, { scheduleId: s.body.id })).status).toBe(404);
    expect((await api('PUT', `/employees/${emp.id}`, adminB.token, { scheduleId: s.body.id })).status).toBe(404);
    expect((await api('PUT', `/department-schedules/${dept}`, adminA.token, { scheduleId: null })).status).toBe(200);
    expect((await api('GET', '/schedules', adminA.token)).body.departments).toEqual([]);
    // the organisation's own working hours: for everyone without a schedule of their own or their department's
    expect((await api('GET', '/schedules', adminA.token)).body.defaultScheduleId).toBeNull();
    expect((await api('PUT', '/default-schedule', person.token, { scheduleId: s.body.id })).status).toBe(403);
    expect((await api('PUT', '/default-schedule', adminB.token, { scheduleId: s.body.id })).status).toBe(404);
    expect((await api('PUT', '/default-schedule', adminA.token, { scheduleId: s.body.id })).body).toEqual({ defaultScheduleId: s.body.id });
    const other = await mkUser(slugA, `sched2-${sfx}`, 'member');
    const free = (await api('POST', '/employees', adminA.token, { userId: other.userId })).body;
    const planOf = () => withTenant(pool, adminA.orgId, async (c) => (await loadPlans(c, [{ id: free.id, scheduleId: null, departmentId: null }], '2026-12-21', '2026-12-21')).plan(free.id, '2026-12-21'));
    expect((await planOf()).source).toBe('weekly');
    expect((await api('GET', '/settings', adminA.token)).body.photoRetentionDays).toBeGreaterThan(0); // choosing it does not disturb the other settings
    expect((await api('DELETE', `/schedules/${s.body.id}`, adminA.token)).status).toBe(200);
    expect((await api('GET', '/schedules', adminA.token)).body.defaultScheduleId).toBeNull();
    expect((await planOf()).source).toBe('none');
    expect((await api('GET', '/employees', adminA.token)).body.items.find((e: any) => e.id === emp.id).scheduleId).toBeNull();
    expect((await actions(adminA.orgId)).map((a) => a.action)).toEqual(expect.arrayContaining(['attendance.schedule.create', 'attendance.schedule.assign', 'attendance.schedule.delete']));
  });

  it('absence types CRUD', async () => {
    const t = await api('POST', '/absence-types', adminA.token, { name: 'Sick leave', paid: true });
    expect(t.status).toBe(201);
    expect((await api('POST', '/absence-types', adminA.token, { name: 'sick leave' })).status).toBe(409);
    expect((await api('POST', '/absence-types', adminA.token, { name: '' })).status).toBe(400);
    expect((await api('PUT', `/absence-types/${t.body.id}`, adminA.token, { name: 'Unpaid', paid: false })).body).toMatchObject({ name: 'Unpaid', paid: false });
    expect((await api('DELETE', `/absence-types/${t.body.id}`, adminA.token)).status).toBe(200);
    expect((await actions(adminA.orgId)).map((a) => a.action)).toEqual(expect.arrayContaining(['attendance.absence_type.create', 'attendance.absence_type.delete']));
  });

  it('settings: defaults, update, validation', async () => {
    expect((await api('GET', '/settings', adminB.token)).body).toEqual({ faceRequired: true, photoRetentionDays: 365 });
    expect((await api('PUT', '/settings', adminB.token, { faceRequired: false, photoRetentionDays: 30 })).status).toBe(200);
    expect((await api('GET', '/settings', adminB.token)).body).toEqual({ faceRequired: false, photoRetentionDays: 30 });
    // A page opened before the update: "keep for ever" becomes the default and the computer switch is ignored.
    expect((await api('PUT', '/settings', adminB.token, { faceRequired: true, photoRetentionDays: null, computerCheckin: true, officeCidrs: ['10.0.0.0/8'] })).body).toEqual({ faceRequired: true, photoRetentionDays: 365 });
    expect((await api('PUT', '/settings', adminB.token, { faceRequired: true, photoRetentionDays: 0 })).status).toBe(400);
    expect((await api('PUT', '/settings', adminB.token, { faceRequired: true })).status).toBe(400);
    expect((await api('GET', '/settings', adminA.token)).body.faceRequired).toBe(true); // org A is untouched by org B's writes
    expect((await actions(adminB.orgId)).map((a) => a.action)).toContain('attendance.settings.update');
  });
});

describe('row-level security (davra_app, no org set / another org)', () => {
  const tables = ['attendance_settings', 'attendance_schedules', 'attendance_department_schedules', 'attendance_zones', 'attendance_absence_types', 'attendance_employees', 'attendance_photos', 'attendance_checkins', 'attendance_requests', 'attendance_kiosks', 'attendance_kiosk_confirmations'];
  it('is enabled and forced on every table', async () => {
    const r = await owner.query('SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = ANY($1)', [tables]);
    expect(r.rowCount).toBe(tables.length);
    expect(r.rows.every((x) => x.relrowsecurity && x.relforcerowsecurity)).toBe(true);
  });
  it('org B sees none of org A rows and cannot insert into org A', async () => {
    await api('POST', '/zones', adminA.token, { name: 'RLS zone', lat: 1, lng: 1, radiusM: 100 });
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_org', $1, true)", [adminB.orgId]);
      for (const t of tables) expect((await c.query(`SELECT 1 FROM ${t} WHERE org_id = $1`, [adminA.orgId])).rowCount, t).toBe(0);
      await expect(c.query('INSERT INTO attendance_zones (org_id, name, lat, lng, radius_m) VALUES ($1, $2, 1, 1, 100)', [adminA.orgId, 'evil'])).rejects.toThrow(/row-level security/);
      await c.query('ROLLBACK');
      await c.query('BEGIN'); // no tenant at all: nothing visible
      for (const t of tables) expect((await c.query(`SELECT 1 FROM ${t}`)).rowCount, t).toBe(0);
      await c.query('ROLLBACK');
    } finally {
      c.release();
    }
  });
  it('does not let the app role touch checkins/photos beyond its grants', async () => {
    await expect(pool.query('UPDATE attendance_checkins SET status = $1', ['accepted'])).rejects.toThrow(/permission denied/);
    await expect(pool.query('DELETE FROM attendance_checkins')).rejects.toThrow(/permission denied/);
  });
});
