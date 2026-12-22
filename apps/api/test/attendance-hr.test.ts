import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { AuthGuard, POOL, VERIFIER } from '../src/auth/auth.guard.js';
import type { Identity } from '../src/auth/jwt.js';
import { HR, HrController } from '../src/attendance/hr.controller.js';
import { HrService } from '../src/attendance/hr.service.js';
import { UnclosedDaysJob } from '../src/attendance/unclosed.job.js';
import { withTenant } from '../src/db/tenant.js';

// Integration: the HR tab API over real HTTP against real Postgres (RLS). The clock is fixed: Wednesday 2026-12-16, 15:00 in Tashkent (UTC+5).
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 6 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `hr-a-${sfx}`;
const slugB = `hr-b-${sfx}`;
let nowMs = Date.parse('2026-12-16T10:00:00Z');
const svc = new HrService(pool, { now: () => new Date(nowMs) });

const fakeVerifier = async (token: string): Promise<Identity> => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Identity;
@Module({ controllers: [HrController], providers: [{ provide: POOL, useValue: pool }, { provide: VERIFIER, useValue: fakeVerifier }, { provide: HR, useValue: svc }, AuthGuard] })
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
  const res = await fetch(`${base}/v1${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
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
const uniq = () => Math.random().toString(36).slice(2, 8);

let adminA: Actor, adminB: Actor, mgrX: Actor, plain: Actor;
let deptX: string, deptY: string, scheduleId: string, absenceTypeId: string, zoneId: string;
interface Emp { actor: Actor; empId: string }
async function mkEmp(dept: string | null, o: { schedule?: boolean; slug?: string; admin?: Actor } = {}): Promise<Emp> {
  const actor = await mkUser(o.slug ?? slugA, `e-${uniq()}`);
  const empId = (await owner.query('INSERT INTO attendance_employees (org_id, user_id, department_id, schedule_id) VALUES ($1,$2,$3,$4) RETURNING id', [actor.orgId, actor.userId, dept, o.schedule === false ? null : scheduleId])).rows[0].id;
  return { actor, empId };
}
/** A check-in at a local Tashkent time ("2026-12-15T09:05"). */
const local = (s: string) => new Date(`${s}:00+05:00`);
async function ev(e: Emp, kind: 'in' | 'out', at: string, o: { outside?: boolean; zone?: string | null; device?: string } = {}) {
  await owner.query('INSERT INTO attendance_checkins (org_id, employee_id, kind, at, outside_zone, zone_id, device) VALUES ($1,$2,$3,$4,$5,$6,$7)', [e.actor.orgId, e.empId, kind, local(at), o.outside ?? false, o.zone ?? null, o.device ?? null]);
}
const auditOf = async (orgId: string, action: string) => (await owner.query('SELECT target FROM audit_log WHERE org_id = $1 AND action = $2', [orgId, action])).rows.map((r) => r.target as string);
const checkinsOf = async (empId: string) => (await owner.query('SELECT id, kind, at, status, outside_zone FROM attendance_checkins WHERE employee_id = $1 ORDER BY at, id', [empId])).rows;

beforeAll(async () => {
  app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  adminA = await mkUser(slugA, `ada-${sfx}`, 'org_admin');
  adminB = await mkUser(slugB, `adb-${sfx}`, 'org_admin');
  mgrX = await mkUser(slugA, `mgr-${sfx}`);
  plain = await mkUser(slugA, `plain-${sfx}`);
  deptX = (await owner.query("INSERT INTO departments (org_id, name) VALUES ($1, 'X') RETURNING id", [adminA.orgId])).rows[0].id;
  deptY = (await owner.query("INSERT INTO departments (org_id, name) VALUES ($1, 'Y') RETURNING id", [adminA.orgId])).rows[0].id;
  const weekly = JSON.stringify(Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [String(d), { start: '09:00', end: '18:00' }])));
  scheduleId = (await owner.query("INSERT INTO attendance_schedules (org_id, name, weekly, grace_minutes) VALUES ($1,'std',$2,10) RETURNING id", [adminA.orgId, weekly])).rows[0].id;
  absenceTypeId = (await owner.query("INSERT INTO attendance_absence_types (org_id, name) VALUES ($1,'Sick') RETURNING id", [adminA.orgId])).rows[0].id;
  zoneId = (await owner.query("INSERT INTO attendance_zones (org_id, name, lat, lng, radius_m) VALUES ($1,'HQ',41.3,69.2,100) RETURNING id", [adminA.orgId])).rows[0].id;
  await owner.query('INSERT INTO attendance_department_managers (org_id, department_id, user_id) VALUES ($1,$2,$3)', [adminA.orgId, deptX, mgrX.userId]);
});
afterAll(async () => {
  await app.close();
  await owner.query('DELETE FROM organizations WHERE slug = ANY($1)', [[slugA, slugB]]);
  await pool.end();
  await owner.end();
});

describe('GET /attendance/access', () => {
  it('reads the role from the database: employee, manager, administrator, and none', async () => {
    const e = await mkEmp(deptX);
    expect((await call('GET', '/attendance/access', e.actor.token)).body).toMatchObject({ isEmployee: true, isManager: false, isAdmin: false });
    const m = (await call('GET', '/attendance/access', mgrX.token)).body;
    expect(m).toMatchObject({ isEmployee: false, isManager: true, isAdmin: false, managedDepartments: [{ id: deptX, name: 'X' }] });
    expect((await call('GET', '/attendance/access', adminA.token)).body).toMatchObject({ isAdmin: true });
    expect((await call('GET', '/attendance/access', plain.token)).body).toMatchObject({ isEmployee: false, isManager: false, isAdmin: false });
    expect((await call('GET', '/attendance/access', null)).status).toBe(401);
  });
});

describe('GET /attendance/absence-types', () => {
  it('lists the types for an employee only', async () => {
    const e = await mkEmp(deptX);
    expect((await call('GET', '/attendance/absence-types', e.actor.token)).body.items).toEqual([{ id: absenceTypeId, name: 'Sick', paid: true, tracksBalance: false, unit: 'calendar' }]);
    expect((await call('GET', '/attendance/absence-types', plain.token)).status).toBe(403);
  });
});

describe('GET /attendance/history', () => {
  it('summarises days through dayStatus: on time, late, left early, unclosed, absent, in progress, absence and request badges', async () => {
    const e = await mkEmp(deptX);
    await ev(e, 'in', '2026-12-01T08:55');
    await ev(e, 'out', '2026-12-01T18:05'); // on time -> present, 9 h minus 0 lunch = 550 min
    await ev(e, 'in', '2026-12-02T09:40'); // late by 30 after the 10 minutes of grace
    await ev(e, 'out', '2026-12-02T18:00');
    await ev(e, 'in', '2026-12-03T09:00');
    await ev(e, 'out', '2026-12-03T16:00'); // left early
    await ev(e, 'in', '2026-12-04T09:00'); // no out: unclosed
    await ev(e, 'in', '2026-12-16T09:00'); // today, still in: in progress
    await owner.query("INSERT INTO attendance_requests (org_id, employee_id, type, absence_type_id, from_at, to_at, state) VALUES ($1,$2,'absence',$3,$4,$5,'approved')", [e.actor.orgId, e.empId, absenceTypeId, local('2026-12-07T00:00'), local('2026-12-07T23:59')]);
    const r = await call('GET', '/attendance/history?month=2026-12', e.actor.token);
    expect(r.status).toBe(200);
    const by = Object.fromEntries((r.body.days as any[]).map((d) => [d.date, d]));
    expect(by['2026-12-01']).toMatchObject({ state: 'present', workedMinutes: 550, lateMinutes: 0 });
    expect(by['2026-12-02']).toMatchObject({ state: 'late', lateMinutes: 30 });
    expect(by['2026-12-03'].state).toBe('left_early');
    expect(by['2026-12-04']).toMatchObject({ state: 'unclosed', lastOut: null });
    expect(by['2026-12-05'].state).toBe('absent'); // Saturday has a working day in this fixture
    expect(by['2026-12-07']).toMatchObject({ state: 'absent', absence: { typeName: 'Sick', paid: true } });
    expect(by['2026-12-16'].state).toBe('in_progress');
    expect(by['2026-12-17']).toBeUndefined(); // future days are not listed
  });

  it('role scoping: own only; another employee is "not found" for an employee, a manager of another department and another organization; allowed for the manager and the administrator', async () => {
    const x = await mkEmp(deptX);
    const x2 = await mkEmp(deptX);
    const y = await mkEmp(deptY);
    const url = (id: string) => `/attendance/history?month=2026-12&employeeId=${id}`;
    expect((await call('GET', url(x2.empId), x.actor.token)).status).toBe(404); // a colleague
    expect((await call('GET', url(x.empId), x.actor.token)).status).toBe(200); // oneself by id
    expect((await call('GET', url(x.empId), mgrX.token)).status).toBe(200); // the department's manager
    expect((await call('GET', url(y.empId), mgrX.token)).status).toBe(404); // another department
    expect((await call('GET', url(y.empId), adminA.token)).status).toBe(200);
    expect((await call('GET', url(x.empId), adminB.token)).status).toBe(404); // another organization
    expect((await call('GET', '/attendance/history?month=2026-12', mgrX.token)).status).toBe(403); // a manager who is no employee has no own history
    expect((await call('GET', '/attendance/history?month=2026-13', x.actor.token)).status).toBe(400);
    expect((await call('GET', '/attendance/history?month=2026-12&employeeId=nope', adminA.token)).status).toBe(400);
  });
});

describe('requests and decisions', () => {
  it('creates a correction and an absence request and audits both; refuses bad input', async () => {
    const e = await mkEmp(deptX);
    const c = await call('POST', '/attendance/requests', e.actor.token, { type: 'correction', kind: 'out', at: '2026-12-15T18:00:00+05:00', reason: 'forgot' });
    expect(c.status).toBe(201);
    const a = await call('POST', '/attendance/requests', e.actor.token, { type: 'absence', absenceTypeId, from: '2026-12-17', to: '2026-12-18', reason: 'flu' });
    expect(a.status).toBe(201);
    expect(await auditOf(e.actor.orgId, 'attendance.request.create')).toEqual(expect.arrayContaining([expect.stringContaining(c.body.id), expect.stringContaining(a.body.id)]));
    const row = (await owner.query('SELECT from_at, to_at FROM attendance_requests WHERE id = $1', [a.body.id])).rows[0];
    expect((row.to_at as Date).toISOString()).toBe('2026-12-18T18:59:59.000Z'); // the last second of 18 December in Tashkent
    const bad = (b: unknown) => call('POST', '/attendance/requests', e.actor.token, b);
    expect((await bad({ type: 'correction', kind: 'out', at: '2026-12-17T18:00:00+05:00' })).status).toBe(400); // the future
    expect((await bad({ type: 'correction', kind: 'out', at: '2026-01-01T18:00:00+05:00' })).status).toBe(400); // too old
    expect((await bad({ type: 'absence', absenceTypeId, from: '2026-12-18', to: '2026-12-17' })).status).toBe(400);
    expect((await bad({ type: 'absence', absenceTypeId, from: '2026-12-17', to: '2027-06-17' })).status).toBe(400);
    expect((await bad({ type: 'absence', absenceTypeId: '00000000-0000-4000-8000-000000000000', from: '2026-12-17', to: '2026-12-17' })).status).toBe(404);
    expect((await bad({ type: 'other' })).status).toBe(400);
    expect((await call('POST', '/attendance/requests', plain.token, { type: 'correction', kind: 'in', at: '2026-12-15T09:00:00+05:00' })).status).toBe(403); // no employee
    // an absence type of another organization is not usable
    const foreign = (await owner.query("INSERT INTO attendance_absence_types (org_id, name) VALUES ($1,'Other') RETURNING id", [adminB.orgId])).rows[0].id;
    expect((await bad({ type: 'absence', absenceTypeId: foreign, from: '2026-12-17', to: '2026-12-17' })).status).toBe(404);
  });

  it('a manager approves a correction: the original check-ins are untouched, a separate record is added, the day changes, the decision is audited', async () => {
    const e = await mkEmp(deptX);
    await ev(e, 'in', '2026-12-14T09:00'); // no out
    const before = await checkinsOf(e.empId);
    const req = await call('POST', '/attendance/requests', e.actor.token, { type: 'correction', kind: 'out', at: '2026-12-14T18:00:00+05:00', reason: 'forgot' });
    const dayOf = async () => ((await call('GET', '/attendance/history?month=2026-12', e.actor.token)).body.days as any[]).find((d) => d.date === '2026-12-14');
    expect(await dayOf()).toMatchObject({ state: 'unclosed', requests: [{ type: 'correction', state: 'pending' }] });
    expect((await call('POST', `/attendance/requests/${req.body.id}/decision`, e.actor.token, { decision: 'approve' })).status).toBe(403); // its own author
    const d = await call('POST', `/attendance/requests/${req.body.id}/decision`, mgrX.token, { decision: 'approve', note: 'ok' });
    expect(d).toMatchObject({ status: 200, body: { state: 'approved' } });
    expect(await checkinsOf(e.empId)).toEqual(before); // the originals are as they were
    expect((await owner.query('SELECT kind, at FROM attendance_corrections WHERE employee_id = $1', [e.empId])).rows).toHaveLength(1);
    expect(await dayOf()).toMatchObject({ state: 'present', corrected: true, workedMinutes: 540 });
    expect(await auditOf(e.actor.orgId, 'attendance.request.approve')).toEqual(expect.arrayContaining([expect.stringContaining(req.body.id)]));
    expect((await call('POST', `/attendance/requests/${req.body.id}/decision`, mgrX.token, { decision: 'reject' })).status).toBe(409); // decided once
    expect((await owner.query('SELECT count(*)::int AS n FROM attendance_corrections WHERE employee_id = $1', [e.empId])).rows[0].n).toBe(1);
  });

  it('a rejection adds no correction; nobody decides their own request, an administrator included; another department\'s manager sees nothing', async () => {
    const e = await mkEmp(deptX);
    const y = await mkEmp(deptY);
    const req = (await call('POST', '/attendance/requests', e.actor.token, { type: 'correction', kind: 'in', at: '2026-12-14T09:00:00+05:00' })).body.id;
    const mgrY = await mkUser(slugA, `mgry-${uniq()}`);
    await owner.query('INSERT INTO attendance_department_managers (org_id, department_id, user_id) VALUES ($1,$2,$3)', [adminA.orgId, deptY, mgrY.userId]);
    expect((await call('POST', `/attendance/requests/${req}/decision`, mgrY.token, { decision: 'approve' })).status).toBe(404);
    expect((await call('POST', `/attendance/requests/${req}/decision`, y.actor.token, { decision: 'approve' })).status).toBe(404); // a plain employee
    expect((await call('POST', `/attendance/requests/${req}/decision`, adminB.token, { decision: 'approve' })).status).toBe(404);
    const rej = await call('POST', `/attendance/requests/${req}/decision`, mgrX.token, { decision: 'reject', note: 'no' });
    expect(rej.body.state).toBe('rejected');
    expect((await owner.query('SELECT count(*)::int AS n FROM attendance_corrections WHERE request_id = $1', [req])).rows[0].n).toBe(0);
    expect(await auditOf(e.actor.orgId, 'attendance.request.reject')).toEqual(expect.arrayContaining([expect.stringContaining(req)]));
    // an administrator who is an employee cannot approve their own request; another administrator can
    const own = await mkUser(slugA, `adm2-${uniq()}`, 'org_admin');
    await owner.query('INSERT INTO attendance_employees (org_id, user_id, department_id) VALUES ($1,$2,$3)', [own.orgId, own.userId, deptY]);
    const mine = (await call('POST', '/attendance/requests', own.token, { type: 'absence', absenceTypeId, from: '2026-12-17', to: '2026-12-17' })).body.id;
    expect((await call('POST', `/attendance/requests/${mine}/decision`, own.token, { decision: 'approve' })).status).toBe(403);
    expect((await call('POST', `/attendance/requests/${mine}/decision`, adminA.token, { decision: 'approve' })).status).toBe(200);
    expect((await call('POST', `/attendance/requests/${mine}/decision`, adminA.token, { decision: 'bogus' })).status).toBe(400);
  });

  it('lists by role: employee own, manager the department plus own, administrator all; the list says who may decide', async () => {
    const x = await mkEmp(deptX);
    const x2 = await mkEmp(deptX);
    const y = await mkEmp(deptY);
    const mk = async (e: Emp) => (await call('POST', '/attendance/requests', e.actor.token, { type: 'absence', absenceTypeId, from: '2026-12-17', to: '2026-12-17', reason: uniq() })).body.id as string;
    const [rx, rx2, ry] = [await mk(x), await mk(x2), await mk(y)];
    const ids = async (t: string, q = '') => ((await call('GET', `/attendance/requests${q}`, t)).body.items as any[]).map((i) => i.id);
    expect(await ids(x.actor.token)).toEqual([rx]);
    const m = await ids(mgrX.token);
    expect(m).toEqual(expect.arrayContaining([rx, rx2]));
    expect(m).not.toContain(ry);
    expect(await ids(adminA.token)).toEqual(expect.arrayContaining([rx, rx2, ry]));
    expect(await ids(adminB.token)).not.toContain(rx);
    const item = ((await call('GET', '/attendance/requests?state=pending', mgrX.token)).body.items as any[]).find((i) => i.id === rx)!;
    expect(item).toMatchObject({ canDecide: true, mine: false, absenceName: 'Sick' });
    expect(((await call('GET', '/attendance/requests', x.actor.token)).body.items as any[])[0]).toMatchObject({ canDecide: false, mine: true });
    expect((await call('GET', '/attendance/requests?state=bogus', x.actor.token)).status).toBe(400);
  });
});

describe('hire date (owner decision 2026-12-22)', () => {
  it('history starts on the hire date and today does not expect someone who starts later', async () => {
    const e = await mkEmp(deptX);
    await owner.query("UPDATE users SET hired_on = '2026-12-10' WHERE id = $1", [e.actor.userId]);
    const days = (await call('GET', '/attendance/history?month=2026-12', e.actor.token)).body.days as Array<{ date: string; state: string }>;
    expect(days[0]!.date).toBe('2026-12-10');
    expect(days.some((d) => d.date < '2026-12-10')).toBe(false);
    expect(days.find((d) => d.date === '2026-12-11')!.state).toBe('absent'); // from the hire date on, days count as before

    const dep = (await owner.query('INSERT INTO departments (org_id, name) VALUES ($1, $2) RETURNING id', [adminA.orgId, `H-${uniq()}`])).rows[0].id;
    const later = await mkEmp(dep);
    const now = await mkEmp(dep);
    await owner.query("UPDATE users SET hired_on = '2026-12-21' WHERE id = $1", [later.actor.userId]);
    await owner.query("UPDATE users SET hired_on = '2026-12-16' WHERE id = $1", [now.actor.userId]); // starts today: expected
    const t = (await call('GET', `/attendance/today?departmentId=${dep}`, adminA.token)).body;
    expect(t.totals).toMatchObject({ expected: 1, absent: 1 });
    expect(t.lists.absent.map((p: any) => p.employeeId)).toEqual([now.empId]);
  });
});

describe('GET /attendance/today', () => {
  it('counts present, late, absent, on absence, remote and unclosed per department; scoped to the role', async () => {
    const ox = await mkUser(slugA, `dash-${uniq()}`);
    const dep = (await owner.query("INSERT INTO departments (org_id, name) VALUES ($1, $2) RETURNING id", [adminA.orgId, `D-${uniq()}`])).rows[0].id;
    await owner.query('INSERT INTO attendance_department_managers (org_id, department_id, user_id) VALUES ($1,$2,$3)', [adminA.orgId, dep, ox.userId]);
    const onTime = await mkEmp(dep);
    const late = await mkEmp(dep);
    const absent = await mkEmp(dep);
    const away = await mkEmp(dep);
    const remote = await mkEmp(dep);
    const dayOff = await mkEmp(dep, { schedule: false }); // no schedule: never expected, never absent
    await ev(onTime, 'in', '2026-12-16T08:58');
    await ev(late, 'in', '2026-12-16T09:45', { device: 'kiosk:00000000-0000-4000-8000-000000000001' });
    await ev(remote, 'in', '2026-12-16T09:00', { outside: true });
    await owner.query("INSERT INTO attendance_requests (org_id, employee_id, type, absence_type_id, from_at, to_at, state) VALUES ($1,$2,'absence',$3,$4,$5,'approved')", [away.actor.orgId, away.empId, absenceTypeId, local('2026-12-16T00:00'), local('2026-12-16T23:59')]);
    void absent;
    void dayOff;
    const r = await call('GET', `/attendance/today?departmentId=${dep}`, ox.token);
    expect(r.status).toBe(200);
    expect(r.body.date).toBe('2026-12-16');
    expect(r.body.totals).toEqual({ expected: 4, present: 3, late: 1, absent: 1, onAbsence: 1, remote: 1, unclosed: 0 });
    expect(r.body.lists.absent.map((p: any) => p.employeeId)).toEqual([absent.empId]);
    expect(r.body.lists.late[0]).toMatchObject({ employeeId: late.empId, lateMinutes: 35 });
    expect(r.body.departments).toHaveLength(1);
    // the people behind the numbers: still in, gone for the day, expected and not in yet, with department, times and source
    const ids = (k: string) => r.body.lists[k].map((p: any) => p.employeeId).sort();
    expect(ids('atWork')).toEqual([onTime.empId, late.empId, remote.empId].sort());
    expect(ids('left')).toEqual([]);
    expect(ids('notArrived')).toEqual([absent.empId]);
    const lateOne = r.body.lists.atWork.find((p: any) => p.employeeId === late.empId);
    expect(lateOne).toMatchObject({ department: expect.stringMatching(/^D-/), lateMinutes: 35, lastOut: null, source: { kind: 'kiosk', name: null } });
    expect(lateOne.firstIn).toBe(local('2026-12-16T09:45').toISOString());
    expect(r.body.lists.atWork.find((p: any) => p.employeeId === remote.empId).source).toEqual({ kind: 'remote', name: null });
    expect(r.body.lists.notArrived[0].expectedAt).toEqual(expect.any(String));
    // after the working day: those who came and never left are unclosed
    nowMs = Date.parse('2026-12-16T14:00:00Z'); // 19:00 local
    expect((await call('GET', `/attendance/today?departmentId=${dep}`, ox.token)).body.totals.unclosed).toBe(3);
    nowMs = Date.parse('2026-12-16T10:00:00Z');
    // zone filter keeps people who checked in at that zone
    await ev(onTime, 'out', '2026-12-16T12:00', { zone: zoneId });
    const afterOut = (await call('GET', `/attendance/today?departmentId=${dep}`, ox.token)).body;
    expect(afterOut.lists.left.map((p: any) => p.employeeId)).toEqual([onTime.empId]);
    expect(afterOut.lists.left[0].lastOut).toBe(local('2026-12-16T12:00').toISOString());
    expect(afterOut.lists.atWork.map((p: any) => p.employeeId)).not.toContain(onTime.empId);
    expect((await call('GET', `/attendance/today?departmentId=${dep}&zoneId=${zoneId}`, ox.token)).body.totals.present).toBe(1);
    // scope: another department's manager, a plain employee and no role are refused; the manager's whole view is only their departments
    expect((await call('GET', `/attendance/today?departmentId=${deptY}`, ox.token)).status).toBe(404);
    expect((await call('GET', '/attendance/today', onTime.actor.token)).status).toBe(403);
    expect((await call('GET', '/attendance/today', plain.token)).status).toBe(403);
    const all = (await call('GET', '/attendance/today', ox.token)).body;
    expect(all.departments.map((d: any) => d.departmentId)).toEqual([dep]);
    expect((await call('GET', '/attendance/today', adminA.token)).body.departments.length).toBeGreaterThan(1);
    expect((await call('GET', '/attendance/today', adminB.token)).body.totals.present).toBe(0);
  });
});

describe('department managers (administrator)', () => {
  it('are managed by administrators only, audited, scoped to the organization', async () => {
    const dep = (await owner.query("INSERT INTO departments (org_id, name) VALUES ($1, $2) RETURNING id", [adminA.orgId, `M-${uniq()}`])).rows[0].id;
    const u = await mkUser(slugA, `mu-${uniq()}`);
    const body = { departmentId: dep, userId: u.userId };
    expect((await call('POST', '/admin/attendance/department-managers', u.token, body)).status).toBe(403);
    expect((await call('GET', '/admin/attendance/department-managers', u.token)).status).toBe(403);
    expect((await call('POST', '/admin/attendance/department-managers', adminA.token, body)).status).toBe(200);
    expect((await call('POST', '/admin/attendance/department-managers', adminA.token, body)).status).toBe(200); // again: no duplicate
    const list = (await call('GET', '/admin/attendance/department-managers', adminA.token)).body.items as any[];
    expect(list.filter((m) => m.departmentId === dep)).toHaveLength(1);
    expect((await call('POST', '/admin/attendance/department-managers', adminB.token, body)).status).toBe(404); // another organization's department
    expect((await call('POST', '/admin/attendance/department-managers', adminA.token, { departmentId: dep, userId: adminB.userId })).status).toBe(404);
    expect(await auditOf(adminA.orgId, 'attendance.manager.add')).toContain(`${dep}:${u.userId}`);
    expect((await call('DELETE', `/admin/attendance/department-managers/${dep}/${u.userId}`, u.token)).status).toBe(403);
    expect((await call('DELETE', `/admin/attendance/department-managers/${dep}/${u.userId}`, adminA.token)).status).toBe(200);
    expect((await call('DELETE', `/admin/attendance/department-managers/${dep}/${u.userId}`, adminA.token)).status).toBe(404);
    expect(await auditOf(adminA.orgId, 'attendance.manager.remove')).toContain(`${dep}:${u.userId}`);
  });
});

describe('unclosed days job', () => {
  it('notifies once per employee and day (idempotent), leaves the day unclosed, and skips days that have an out or a correction', async () => {
    const open = await mkEmp(deptX);
    const closed = await mkEmp(deptX);
    const fixed = await mkEmp(deptX);
    await ev(open, 'in', '2026-12-15T09:00');
    await ev(closed, 'in', '2026-12-15T09:00');
    await ev(closed, 'out', '2026-12-15T18:00');
    await ev(fixed, 'in', '2026-12-15T09:00');
    await owner.query("INSERT INTO attendance_requests (org_id, employee_id, type, correction_kind, from_at, to_at, state) VALUES ($1,$2,'correction','out',$3,$3,'approved') RETURNING id", [fixed.actor.orgId, fixed.empId, local('2026-12-15T18:00')]);
    const rid = (await owner.query('SELECT id FROM attendance_requests WHERE employee_id = $1', [fixed.empId])).rows[0].id;
    await owner.query('INSERT INTO attendance_corrections (org_id, request_id, employee_id, kind, at, decided_by) VALUES ($1,$2,$3,$4,$5,$6)', [fixed.actor.orgId, rid, fixed.empId, 'out', local('2026-12-15T18:00'), adminA.userId]);
    const sent: string[] = [];
    const job = new UnclosedDaysJob(pool, { notify: async (_o, userId, day) => void sent.push(`${userId}:${day}`), now: () => new Date(nowMs), onlyOrgs: [adminA.orgId] });
    const first = await job.runOnce();
    expect(first.skipped).toBe(false);
    expect(sent).toContain(`${open.actor.userId}:2026-12-15`);
    expect(sent).not.toContain(`${closed.actor.userId}:2026-12-15`);
    expect(sent).not.toContain(`${fixed.actor.userId}:2026-12-15`);
    const n = sent.length;
    const again = await job.runOnce();
    expect(again.notified).toBe(0);
    expect(sent).toHaveLength(n); // no second email
    expect((await owner.query("SELECT count(*)::int AS c FROM attendance_notices WHERE employee_id = $1 AND kind = 'unclosed'", [open.empId])).rows[0].c).toBe(1);
    // the day stays computed as unclosed: no automatic out was written
    expect((await owner.query("SELECT count(*)::int AS c FROM attendance_checkins WHERE employee_id = $1 AND kind = 'out'", [open.empId])).rows[0].c).toBe(0);
    // the employee sees the notice and can mark it read
    const notices = (await call('GET', '/attendance/notices', open.actor.token)).body.items as any[];
    expect(notices).toMatchObject([{ kind: 'unclosed', day: '2026-12-15' }]);
    expect((await call('GET', '/attendance/notices', closed.actor.token)).body.items).toEqual([]);
    expect((await call('POST', `/attendance/notices/${notices[0].id}/read`, closed.actor.token)).status).toBe(404); // not theirs
    expect((await call('POST', `/attendance/notices/${notices[0].id}/read`, open.actor.token)).status).toBe(200);
    expect((await call('GET', '/attendance/notices', open.actor.token)).body.items).toEqual([]);
  });

  it('a second instance holding the lock skips its turn; a failing notify does not undo the notice', async () => {
    const e = await mkEmp(deptX);
    await ev(e, 'in', '2026-12-15T09:00');
    const holder = await pool.connect();
    try {
      await holder.query("SELECT pg_advisory_lock(hashtextextended('davrabox.attendance_unclosed', 0))");
      expect(await new UnclosedDaysJob(pool, { now: () => new Date(nowMs), onlyOrgs: [adminA.orgId] }).runOnce()).toEqual({ skipped: true, notified: 0 });
    } finally {
      await holder.query("SELECT pg_advisory_unlock(hashtextextended('davrabox.attendance_unclosed', 0))");
      holder.release();
    }
    const r = await new UnclosedDaysJob(pool, { notify: async () => { throw new Error('smtp down'); }, now: () => new Date(nowMs), onlyOrgs: [adminA.orgId] }).runOnce();
    expect(r.notified).toBeGreaterThanOrEqual(1);
    expect((await owner.query('SELECT count(*)::int AS c FROM attendance_notices WHERE employee_id = $1', [e.empId])).rows[0].c).toBe(1);
  });
});

describe('row-level security of migration 041', () => {
  it('another organization sees none of the managers, corrections or notices, and cannot write into this one', async () => {
    const e = await mkEmp(deptX);
    await ev(e, 'in', '2026-12-15T09:00');
    await new UnclosedDaysJob(pool, { now: () => new Date(nowMs), onlyOrgs: [adminA.orgId] }).runOnce();
    const count = (orgId: string | null, table: string) =>
      orgId
        ? withTenant(pool, orgId, async (c) => (await c.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n as number)
        : pool.query(`SELECT count(*)::int AS n FROM ${table}`).then((r) => r.rows[0].n as number);
    for (const t of ['attendance_department_managers', 'attendance_notices']) {
      expect(await count(adminA.orgId, t)).toBeGreaterThan(0);
      expect(await count(adminB.orgId, t)).toBe(0);
      expect(await count(null, t)).toBe(0); // no tenant at all
    }
    expect(await count(adminB.orgId, 'attendance_corrections')).toBe(0);
    await expect(withTenant(pool, adminB.orgId, (c) => c.query('INSERT INTO attendance_department_managers (org_id, department_id, user_id) VALUES ($1,$2,$3)', [adminA.orgId, deptX, adminB.userId]))).rejects.toThrow();
    await expect(withTenant(pool, adminB.orgId, (c) => c.query("INSERT INTO attendance_notices (org_id, employee_id, user_id, kind, day) VALUES ($1,$2,$3,'unclosed','2026-01-01')", [adminA.orgId, e.empId, e.actor.userId]))).rejects.toThrow();
    // the application role cannot rewrite a correction or a notice's content
    await expect(withTenant(pool, adminA.orgId, (c) => c.query("UPDATE attendance_notices SET day = '2026-01-01'"))).rejects.toThrow();
    await expect(withTenant(pool, adminA.orgId, (c) => c.query('DELETE FROM attendance_corrections'))).rejects.toThrow();
  });
});
