import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { AuthGuard, POOL, VERIFIER, type AuthedUser } from '../src/auth/auth.guard.js';
import type { Identity } from '../src/auth/jwt.js';
import { SHIFTS, ShiftsController } from '../src/attendance/shifts.controller.js';
import { ShiftsService } from '../src/attendance/shifts.service.js';
import { arrivalOutsideWindow, planAround, recordedArrival } from '../src/attendance/shifts.store.js';
import { HrService } from '../src/attendance/hr.service.js';
import { TimesheetService } from '../src/attendance/timesheet.service.js';
import { withTenant } from '../src/db/tenant.js';

// Integration: shifts over real HTTP against real Postgres (RLS), and their effect on the HR views, the unclosed-day job, the
// timesheet and the check-in window. Month under test: 2026-09 (Tuesday 1 September is a public holiday). Tashkent is UTC+5.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 6 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `sh-a-${sfx}`;
const slugB = `sh-b-${sfx}`;
const MONTH = '2026-09';
const svc = new ShiftsService(pool, { now: () => new Date('2026-09-10T10:00:00Z') });
const hr = new HrService(pool, { now: () => new Date('2026-09-20T10:00:00Z') });
const sheets = new TimesheetService(pool);

const fakeVerifier = async (token: string): Promise<Identity> => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Identity;
@Module({ controllers: [ShiftsController], providers: [{ provide: POOL, useValue: pool }, { provide: VERIFIER, useValue: fakeVerifier }, { provide: SHIFTS, useValue: svc }, AuthGuard] })
class TestModule {}

let app: INestApplication;
let base = '';
interface Actor { token: string; orgId: string; userId: string; user: AuthedUser }
async function mkUser(slug: string, sub: string, role: 'org_admin' | 'member' = 'member'): Promise<Actor> {
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, sub, `${sub}@t.local`, sub, role]);
  const identity: Identity = { sub, email: `${sub}@t.local`, name: sub, orgSlug: slug, role };
  return { token: Buffer.from(JSON.stringify(identity)).toString('base64url'), orgId: r.rows[0].org_id, userId: r.rows[0].user_id, user: { ...identity, orgId: r.rows[0].org_id, userId: r.rows[0].user_id } };
}
async function call(method: string, path: string, token: string | null, body?: unknown) {
  const res = await fetch(`${base}/v1/attendance/shifts${path}`, {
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
const local = (s: string) => new Date(`${s}:00+05:00`);

let adminA: Actor, adminB: Actor, mgrX: Actor, plain: Actor;
let deptX: string, deptY: string, scheduleId: string, dayType: string, nightType: string, nightPattern: string;
interface Emp { actor: Actor; empId: string }
async function mkEmp(dept: string | null, o: { schedule?: boolean } = {}): Promise<Emp> {
  const actor = await mkUser(slugA, `e-${uniq()}`);
  const empId = (await owner.query('INSERT INTO attendance_employees (org_id, user_id, department_id, schedule_id) VALUES ($1,$2,$3,$4) RETURNING id', [actor.orgId, actor.userId, dept, o.schedule ? scheduleId : null])).rows[0].id;
  return { actor, empId };
}
async function ev(e: Emp, kind: 'in' | 'out', at: string) {
  await owner.query('INSERT INTO attendance_checkins (org_id, employee_id, kind, at) VALUES ($1,$2,$3,$4)', [e.actor.orgId, e.empId, kind, local(at)]);
}
const changes = async (orgId: string) => (await owner.query('SELECT kind, action, month, employee_id FROM attendance_roster_changes WHERE org_id = $1 ORDER BY id', [orgId])).rows;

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
  const weekly = JSON.stringify(Object.fromEntries([1, 2, 3, 4, 5].map((d) => [String(d), { start: '09:00', end: '18:00' }])));
  scheduleId = (await owner.query("INSERT INTO attendance_schedules (org_id, name, weekly, grace_minutes) VALUES ($1,'std',$2,10) RETURNING id", [adminA.orgId, weekly])).rows[0].id;
  await owner.query('INSERT INTO attendance_department_managers (org_id, department_id, user_id) VALUES ($1,$2,$3)', [adminA.orgId, deptX, mgrX.userId]);
  dayType = (await call('POST', '/types', adminA.token, { name: 'Day 8-20', start: '08:00', end: '20:00', breakMinutes: 60 })).body.id;
  nightType = (await call('POST', '/types', adminA.token, { name: 'Night 20-8', start: '20:00', end: '08:00', breakMinutes: 60 })).body.id;
  nightPattern = (await call('POST', '/patterns', adminA.token, { name: 'Night 1/1', days: [nightType, null] })).body.id;
});
afterAll(async () => {
  await app.close();
  await owner.query('DELETE FROM organizations WHERE slug = ANY($1)', [[slugA, slugB]]);
  await pool.end();
  await owner.end();
});

describe('shift types, patterns and settings: validation and roles', () => {
  it('only administrators write; staff read; others and anonymous are refused', async () => {
    expect((await call('GET', '/types', null)).status).toBe(401);
    expect((await call('GET', '/types', plain.token)).status).toBe(403);
    expect((await call('GET', '/types', mgrX.token)).status).toBe(200);
    expect((await call('POST', '/types', mgrX.token, { name: 'M', start: '09:00', end: '17:00' })).status).toBe(403);
    expect((await call('PUT', '/settings', mgrX.token, { nightStart: '22:00', nightEnd: '06:00', checkinBeforeMin: 120, checkinAfterMin: 240 })).status).toBe(403);
    expect((await call('POST', '/patterns', mgrX.token, { name: 'M', days: [null] })).status).toBe(403);
    expect((await call('POST', '/holidays', mgrX.token, { day: '2026-03-20', name: 'Hayit', kind: 'holiday' })).status).toBe(403);
  });

  it('rejects bad input: times, break longer than the shift, unknown fields, pattern length 0 and 63, a missing shift type, a duplicate name', async () => {
    expect((await call('POST', '/types', adminA.token, { name: 'x', start: '9:00', end: '17:00' })).status).toBe(400);
    expect((await call('POST', '/types', adminA.token, { name: 'x', start: '09:00', end: '10:00', breakMinutes: 60 })).status).toBe(400);
    expect((await call('POST', '/types', adminA.token, { name: 'x', start: '09:00', end: '17:00', extra: 1 })).status).toBe(400);
    expect((await call('POST', '/patterns', adminA.token, { name: 'p0', days: [] })).status).toBe(400);
    expect((await call('POST', '/patterns', adminA.token, { name: 'p63', days: Array.from({ length: 63 }, () => null) })).status).toBe(400);
    expect((await call('POST', '/patterns', adminA.token, { name: 'p62', days: Array.from({ length: 62 }, () => null) })).status).toBe(201);
    expect((await call('POST', '/patterns', adminA.token, { name: 'pm', days: [crypto.randomUUID()] })).status).toBe(404);
    expect((await call('POST', '/types', adminA.token, { name: 'day 8-20', start: '08:00', end: '20:00' })).status).toBe(409); // unique, case-insensitively
  });

  it('a shift type or pattern in use cannot be deleted', async () => {
    expect((await call('DELETE', `/types/${nightType}`, adminA.token)).status).toBe(409);
    const e = await mkEmp(deptX);
    expect((await call('POST', '/assignments', adminA.token, { employeeId: e.empId, patternId: nightPattern, startDate: '2026-01-01', endDate: '2026-01-31' })).status).toBe(201);
    expect((await call('DELETE', `/patterns/${nightPattern}`, adminA.token)).status).toBe(409);
  });

  it('settings default to 22:00-06:00 and a 2 h / 4 h window, and the administrator edits them', async () => {
    expect((await call('GET', '/settings', adminA.token)).body).toEqual({ nightStart: '22:00', nightEnd: '06:00', checkinBeforeMin: 120, checkinAfterMin: 240 });
    const put = { nightStart: '21:00', nightEnd: '05:00', checkinBeforeMin: 60, checkinAfterMin: 120 };
    expect((await call('PUT', '/settings', adminA.token, put)).status).toBe(200);
    expect((await call('GET', '/settings', adminA.token)).body).toEqual(put);
    expect((await call('PUT', '/settings', adminA.token, { ...put, checkinAfterMin: 721 })).status).toBe(400);
    await call('PUT', '/settings', adminA.token, { nightStart: '22:00', nightEnd: '06:00', checkinBeforeMin: 120, checkinAfterMin: 240 });
  });
});

describe('assignments and overrides: overlap and department scope', () => {
  it('refuses overlapping assignments of one employee, allows adjacent ones, and refuses a bad range', async () => {
    const e = await mkEmp(deptX);
    const body = (startDate: string, endDate: string | null) => ({ employeeId: e.empId, patternId: nightPattern, startDate, endDate });
    const first = await call('POST', '/assignments', adminA.token, body('2026-09-01', '2026-09-30'));
    expect(first.status).toBe(201);
    expect((await call('POST', '/assignments', adminA.token, body('2026-09-30', '2026-10-05'))).body.code).toBe('overlapping_assignment');
    expect((await call('POST', '/assignments', adminA.token, body('2026-08-01', null))).status).toBe(409); // open-ended reaches into September
    expect((await call('POST', '/assignments', adminA.token, body('2026-10-01', null))).status).toBe(201); // adjacent: fine
    expect((await call('POST', '/assignments', adminA.token, body('2026-09-10', '2026-09-01'))).status).toBe(400);
    const upd = await call('PUT', `/assignments/${first.body.id}`, adminA.token, { patternId: nightPattern, startDate: '2026-09-01', endDate: '2026-10-02' });
    expect(upd.status).toBe(409); // would run into the October one
  });

  it('a manager works only inside their departments: 403 for another department, for assignments, overrides and the roster filter', async () => {
    const mine = await mkEmp(deptX);
    const other = await mkEmp(deptY);
    const a = (e: Emp) => ({ employeeId: e.empId, patternId: nightPattern, startDate: '2026-11-01' });
    expect((await call('POST', '/assignments', mgrX.token, a(mine))).status).toBe(201);
    expect((await call('POST', '/assignments', mgrX.token, a(other))).status).toBe(403);
    expect((await call('PUT', '/overrides', mgrX.token, { employeeId: other.empId, day: '2026-11-03', shiftTypeId: dayType })).status).toBe(403);
    expect((await call('PUT', '/overrides', mgrX.token, { employeeId: mine.empId, day: '2026-11-03', shiftTypeId: dayType })).status).toBe(200);
    expect((await call('GET', `/roster?month=2026-11&departmentId=${deptY}`, mgrX.token)).status).toBe(403);
    const o = await call('PUT', '/overrides', adminA.token, { employeeId: other.empId, day: '2026-11-03', shiftTypeId: null });
    expect(o.status).toBe(200);
    expect((await call('DELETE', `/overrides/${o.body.id}`, mgrX.token)).status).toBe(403);
    const roster = (await call('GET', '/roster?month=2026-11', mgrX.token)).body;
    expect(roster.employees.length).toBeGreaterThan(0);
    expect(roster.employees.every((x: any) => x.departmentId === deptX)).toBe(true);
    expect((await call('PUT', '/overrides', plain.token, { employeeId: mine.empId, day: '2026-11-04', shiftTypeId: null })).status).toBe(403);
    expect((await call('PUT', '/overrides', adminA.token, { employeeId: crypto.randomUUID(), day: '2026-11-04', shiftTypeId: null })).status).toBe(404);
    expect((await call('PUT', '/overrides', adminA.token, { employeeId: mine.empId, day: '2026-02-30', shiftTypeId: null })).status).toBe(400);
  });
});

describe('moving to another department', () => {
  it('keeps the shifts of the month that was published for the old department', async () => {
    const e = await mkEmp(deptX);
    await call('PUT', '/overrides', adminA.token, { employeeId: e.empId, day: '2026-07-06', shiftTypeId: dayType });
    await call('POST', `/roster/2026-07/publish?departmentId=${deptX}`, adminA.token);
    const plan = async () => (await call('GET', '/my-plan?from=2026-07-06&to=2026-07-06', e.actor.token)).body.days[0].source;
    expect(await plan()).toBe('override');
    await owner.query('UPDATE attendance_employees SET department_id = $2 WHERE id = $1', [e.empId, deptY]); // July is not published there
    expect(await plan()).toBe('override');
  });
});

describe('holiday calendar', () => {
  it('is prefilled with the fixed holidays once; edits and deletions stick; the admin adds Hayit, transferred days and working days', async () => {
    const e = await mkEmp(deptX);
    const list = (await call('GET', '/holidays?year=2031', e.actor.token)).body.items as Array<{ id: string; day: string; name: string; kind: string }>;
    expect(list.map((h) => h.day.slice(5))).toEqual(['01-01', '03-08', '03-21', '05-09', '09-01', '10-01', '12-08']);
    expect(list.find((h) => h.day === '2031-03-21')?.name).toBe('Navro‘z bayrami');
    expect((await call('GET', '/holidays?year=2031', adminA.token)).body.items).toHaveLength(7); // read twice: no duplicates
    expect((await call('DELETE', `/holidays/${list[0]!.id}`, adminA.token)).status).toBe(200);
    expect((await call('GET', '/holidays?year=2031', adminA.token)).body.items).toHaveLength(6); // a deleted row does not come back
    expect((await call('PUT', `/holidays/${list[1]!.id}`, adminA.token, { day: '2031-03-10', name: 'Moved', kind: 'transferred_day_off' })).status).toBe(200);
    expect((await call('POST', '/holidays', adminA.token, { day: '2031-03-10', name: 'dup', kind: 'holiday' })).status).toBe(409);
    expect((await call('POST', '/holidays', adminA.token, { day: '2031-03-28', name: 'Hayit', kind: 'holiday' })).status).toBe(201);
    expect((await call('POST', '/holidays', adminA.token, { day: '2031-03-29', name: 'Working Saturday', kind: 'working_day' })).status).toBe(201);
    expect((await call('POST', '/holidays', adminA.token, { day: '2031-03-29', name: 'x', kind: 'bogus' })).status).toBe(400);
    expect((await call('GET', '/holidays?year=2031', plain.token)).status).toBe(403); // not part of the module
    expect((await call('GET', '/holidays?year=1999', adminA.token)).status).toBe(400);
  });
});

describe('draft and publish, roster, own plan, change log', () => {
  it('drafts are visible in the roster but not to the employee; publishing makes them count; later edits are logged', async () => {
    const e = await mkEmp(deptX);
    const asg = await call('POST', '/assignments', adminA.token, { employeeId: e.empId, patternId: nightPattern, startDate: '2026-09-07', endDate: null });
    expect(asg.status).toBe(201);
    const mine = () => call('GET', '/my-plan?from=2026-09-07&to=2026-09-10', e.actor.token);
    const roster = async () => (await call('GET', `/roster?month=${MONTH}`, adminA.token)).body;
    const row = async () => (await roster()).employees.find((x: any) => x.id === e.empId);

    expect((await row()).days[6]).toMatchObject({ date: '2026-09-07', source: 'pattern', isNight: true, plannedMinutes: 660 }); // draft: the manager sees it
    expect((await mine()).body.days.map((d: any) => d.source)).toEqual(['none', 'none', 'none', 'none']); // the employee does not
    await owner.query('DELETE FROM attendance_roster_months WHERE org_id = $1', [adminA.orgId]); // other tests publish this month too
    expect((await row()).published).toBe(false);

    expect((await call('POST', `/roster/${MONTH}/publish?departmentId=all`, adminA.token)).status).toBe(200);
    expect((await call('POST', `/roster/${MONTH}/publish?departmentId=all`, adminA.token)).status).toBe(200); // idempotent
    expect((await row()).published).toBe(true);
    const days = (await mine()).body.days;
    expect(days.map((d: any) => [d.source, d.off])).toEqual([['pattern', false], ['pattern', true], ['pattern', false], ['pattern', true]]);
    expect(days[0]).toMatchObject({ start: '2026-09-07T15:00:00.000Z', end: '2026-09-08T03:00:00.000Z', shiftName: 'Night 20-8' });
    expect((await call('GET', '/my-plan?from=2026-09-07&to=2026-09-10', plain.token)).status).toBe(403);
    expect((await call('GET', '/my-plan?from=2026-09-07&to=2027-09-10', e.actor.token)).status).toBe(400);

    // an override after publication applies at once, beats the pattern, and is logged for wave 2
    const before = (await changes(adminA.orgId)).length;
    const o = await call('PUT', '/overrides', mgrX.token, { employeeId: e.empId, day: '2026-09-08', shiftTypeId: dayType });
    expect(o.status).toBe(200);
    expect((await mine()).body.days[1]).toMatchObject({ source: 'override', off: false, shiftName: 'Day 8-20' });
    expect((await changes(adminA.orgId)).slice(before)).toEqual([{ kind: 'override', action: 'update', month: MONTH, employee_id: e.empId }]);
    expect((await call('GET', `/changes?month=${MONTH}`, adminA.token)).body.items[0]).toMatchObject({ kind: 'override', notified: false });
    expect((await call('DELETE', `/overrides/${o.body.id}`, adminA.token)).status).toBe(200);
    expect((await mine()).body.days[1].source).toBe('pattern');

    // editing a shift type is an organization-wide change; unpublishing hides the plan again
    const typeChanges = async () => (await changes(adminA.orgId)).filter((c) => c.kind === 'shift_type').length;
    const had = await typeChanges();
    await call('PUT', `/types/${nightType}`, adminA.token, { name: 'Night 20-8 renamed', start: '20:00', end: '08:00', breakMinutes: 60 });
    expect(await typeChanges()).toBe(had); // a new name changes nobody's shift
    await call('PUT', `/types/${nightType}`, adminA.token, { name: 'Night 20-8', start: '20:00', end: '08:00', breakMinutes: 45 });
    await call('PUT', `/types/${nightType}`, adminA.token, { name: 'Night 20-8', start: '20:00', end: '08:00', breakMinutes: 60 });
    expect((await changes(adminA.orgId)).some((c) => c.kind === 'shift_type' && c.employee_id === null)).toBe(true);
    expect((await call('POST', `/roster/${MONTH}/unpublish?departmentId=all`, adminA.token)).status).toBe(200);
    expect((await mine()).body.days[0].source).toBe('none');
    await call('POST', `/roster/${MONTH}/publish?departmentId=all`, adminA.token);
  });

  it('an override on a holiday is holiday work; the holiday alone makes an office day off', async () => {
    const e = await mkEmp(deptX, { schedule: true });
    const dayOf = async (d: string) => (await call('GET', `/roster?month=${MONTH}`, adminA.token)).body.employees.find((x: any) => x.id === e.empId).days[Number(d.slice(8)) - 1];
    expect(await dayOf('2026-09-01')).toMatchObject({ source: 'weekly', off: true, holidayKind: 'holiday' });
    expect(await dayOf('2026-09-02')).toMatchObject({ source: 'weekly', off: false });
    await call('PUT', '/overrides', adminA.token, { employeeId: e.empId, day: '2026-09-01', shiftTypeId: dayType });
    expect(await dayOf('2026-09-01')).toMatchObject({ source: 'override', off: false, holidayWork: true, holidayKind: 'holiday' });
  });
});

describe('publication per department', () => {
  it('a manager publishes only their department; publishing A does not reveal B; the no-department group and "all" are admin-only', async () => {
    const x = await mkEmp(deptX);
    const y = await mkEmp(deptY);
    const none = await mkEmp(null);
    for (const e of [x, y, none]) await call('POST', '/assignments', adminA.token, { employeeId: e.empId, patternId: nightPattern, startDate: '2026-10-05' });
    const plan = async (e: Emp) => (await call('GET', '/my-plan?from=2026-10-05&to=2026-10-05', e.actor.token)).body.days[0].source;
    expect([await plan(x), await plan(y), await plan(none)]).toEqual(['none', 'none', 'none']);

    expect((await call('POST', '/roster/2026-10/publish', mgrX.token)).status).toBe(403); // no department = admin only
    expect((await call('POST', '/roster/2026-10/publish?departmentId=all', mgrX.token)).status).toBe(403);
    expect((await call('POST', `/roster/2026-10/publish?departmentId=${deptY}`, mgrX.token)).status).toBe(403); // not their department
    expect((await call('POST', `/roster/2026-10/unpublish?departmentId=${deptY}`, mgrX.token)).status).toBe(403);
    expect((await call('POST', `/roster/2026-10/publish?departmentId=${deptX}`, plain.token)).status).toBe(403);
    expect((await call('POST', '/roster/2026-10/publish?departmentId=nope', adminA.token)).status).toBe(400);
    expect((await call('POST', `/roster/2026-10/publish?departmentId=${deptX}`, mgrX.token)).status).toBe(200);
    expect([await plan(x), await plan(y), await plan(none)]).toEqual(['pattern', 'none', 'none']); // B's and the no-department drafts stay hidden

    // a later edit is logged only for a department that is published
    const before = (await changes(adminA.orgId)).length;
    await call('PUT', '/overrides', adminA.token, { employeeId: y.empId, day: '2026-10-06', shiftTypeId: dayType });
    await call('PUT', '/overrides', adminA.token, { employeeId: x.empId, day: '2026-10-06', shiftTypeId: dayType });
    expect((await changes(adminA.orgId)).slice(before)).toEqual([{ kind: 'override', action: 'update', month: '2026-10', employee_id: x.empId }]);

    const pub = (await call('GET', '/roster/2026-10', mgrX.token)); // the no-department group: admin only
    expect(pub.status).toBe(403);
    expect((await call('GET', `/roster/2026-10?departmentId=${deptX}`, mgrX.token)).body.items).toMatchObject([{ departmentId: deptX, published: true }]);
    expect((await call('POST', '/roster/2026-10/publish', adminA.token)).status).toBe(200); // the no-department group
    expect([await plan(x), await plan(y), await plan(none)]).toEqual(['pattern', 'none', 'pattern']);
    expect((await call('POST', `/roster/2026-10/unpublish?departmentId=${deptX}`, mgrX.token)).status).toBe(200);
    expect([await plan(x), await plan(none)]).toEqual(['none', 'pattern']);
    expect((await call('POST', '/roster/2026-10/publish?departmentId=all', adminA.token)).status).toBe(200);
    expect([await plan(x), await plan(y), await plan(none)]).toEqual(['pattern', 'pattern', 'pattern']);
  });
});

describe('effect on status, timesheet and the check-in window', () => {
  it('a night shift is one present day (not absent next morning); a holiday is never absent; office staff are unchanged', async () => {
    const night = await mkEmp(deptX);
    const late = await mkEmp(deptX);
    const office = await mkEmp(deptX, { schedule: true });
    for (const e of [night, late]) await call('POST', '/assignments', adminA.token, { employeeId: e.empId, patternId: nightPattern, startDate: '2026-09-07' });
    await call('POST', `/roster/${MONTH}/publish?departmentId=all`, adminA.token);
    await ev(night, 'in', '2026-09-07T20:00');
    await ev(night, 'out', '2026-09-08T08:00');
    await ev(night, 'in', '2026-09-09T20:00');
    await ev(late, 'in', '2026-09-08T01:00'); // five hours late, after midnight
    await ev(office, 'in', '2026-09-02T08:55');
    await ev(office, 'out', '2026-09-02T18:00');

    const by = Object.fromEntries((await hr.history(night.actor.user, MONTH)).days.map((d) => [d.date, d]));
    expect(by['2026-09-07']!).toMatchObject({ state: 'present', lateMinutes: 0 });
    expect(by['2026-09-08']!.state).toBe('day_off'); // the pattern's day off
    expect(by['2026-09-09']).toMatchObject({ state: 'present' });
    expect(by['2026-09-01']!.state).toBe('unscheduled'); // no schedule, no shift: the holiday changes nothing
    const oh = Object.fromEntries((await hr.history(office.actor.user, MONTH)).days.map((d) => [d.date, d]));
    expect(oh['2026-09-01']!.state).toBe('day_off'); // a holiday is never absent
    expect(oh['2026-09-02']!.state).toBe('present');
    expect(oh['2026-09-03']!.state).toBe('absent'); // an ordinary weekday, as before
    expect(oh['2026-09-05']!.state).toBe('day_off');

    const lateDays = Object.fromEntries((await hr.history(late.actor.user, MONTH)).days.map((d) => [d.date, d]));
    expect(lateDays['2026-09-07']!.state).toBe('late');
    expect(lateDays['2026-09-08']!.state).toBe('day_off'); // the arrival after midnight belongs to the 7th

    // the timesheet: holiday not absent, night shift present with its hours
    const sheet = await sheets.export(adminA.user, { month: MONTH, format: 'csv', departmentId: null, lang: 'en' });
    const orow = sheet.rows.find((r) => r.employee === office.actor.user.name)!;
    expect(orow.cells[0]).toBe('-'); // 1 September
    expect(orow.cells[1]).toBe('P');
    expect(orow.absentDays).toBe(20); // 22 weekdays - the holiday - the present day
    const nrow = sheet.rows.find((r) => r.employee === night.actor.user.name)!;
    expect(nrow.cells[0]).toBe('-'); // before the assignment
    expect(nrow.cells[6]).toBe('P'); // the 7th
    expect(nrow.cells[7]).toBe('-'); // the 8th: day off by the pattern
    expect(nrow.cells[8]).toBe('P'); // the 9th
    expect(nrow.cells[10]).toBe('A'); // the 11th: a night shift with no arrival
    expect(nrow.workedHours).toBe(22); // two nights of 11 h by the schedule
  });

  it('a shift from midnight: 23:50 the evening before is accepted, once, and counts for the shift\u2019s day, across months too', async () => {
    const mid = (await call('POST', '/types', adminA.token, { name: `Mid ${uniq()}`, start: '00:00', end: '08:00' })).body.id;
    const pat = (await call('POST', '/patterns', adminA.token, { name: `Mid ${uniq()}`, days: [mid] })).body.id;
    const e = await mkEmp(deptX);
    await call('POST', '/assignments', adminA.token, { employeeId: e.empId, patternId: pat, startDate: '2026-08-01' });
    await call('POST', `/roster/2026-08/publish?departmentId=all`, adminA.token);
    const ref = { id: e.empId, scheduleId: null, departmentId: deptX };
    const look = (at: string) => withTenant(pool, adminA.orgId, async (c) => {
      const a = await planAround(c, ref, local(at));
      return { date: a.plan?.date, refused: arrivalOutsideWindow(local(at), a), already: (await recordedArrival(c, e.empId, local(at), a)) !== null };
    });
    expect(await look('2026-08-09T23:50')).toEqual({ date: '2026-08-10', refused: false, already: false });
    await ev(e, 'in', '2026-08-09T23:50');
    expect((await look('2026-08-10T00:05')).already).toBe(true); // not twice
    expect((await look('2026-08-10T23:50')).already).toBe(false); // the next night is a new day
    await ev(e, 'in', '2026-07-31T23:50');
    const by = Object.fromEntries((await hr.history(e.actor.user, '2026-08')).days.map((d) => [d.date, d]));
    expect(by['2026-08-10']).toMatchObject({ state: 'present', lateMinutes: 0 });
    expect(by['2026-08-09']!.state).toBe('absent');
    expect(by['2026-08-01']!.state).toBe('present');
    const row = (await sheets.export(adminA.user, { month: '2026-08', format: 'csv', departmentId: null, lang: 'en' })).rows.find((r) => r.employee === e.actor.user.name)!;
    expect([row.cells[0], row.cells[8], row.cells[9]]).toEqual(['P', 'A', 'P']);
  });

  it('the night shift of the month\u2019s last day: an arrival after midnight still counts in that month', async () => {
    const e = await mkEmp(deptX);
    await call('PUT', '/overrides', adminA.token, { employeeId: e.empId, day: '2026-09-30', shiftTypeId: nightType });
    await call('POST', `/roster/${MONTH}/publish?departmentId=all`, adminA.token);
    await ev(e, 'in', '2026-10-01T00:30');
    const row = (await sheets.export(adminA.user, { month: MONTH, format: 'csv', departmentId: null, lang: 'en' })).rows.find((r) => r.employee === e.actor.user.name)!;
    expect(row.cells[29]).toBe('L');
  });

  it('somebody who left stays in the months they worked and is not absent afterwards', async () => {
    const left = await mkEmp(deptX, { schedule: true });
    const blocked = await mkEmp(deptX, { schedule: true });
    const row = async (e: Emp, month: string) => (await sheets.export(adminA.user, { month, format: 'csv', departmentId: null, lang: 'en' })).rows.find((r) => r.employee === e.actor.user.name);
    const endedOn = async (e: Emp) => (await owner.query('SELECT ended_on::text AS d FROM attendance_employees WHERE id = $1', [e.empId])).rows[0].d as string | null;
    await ev(left, 'in', '2026-09-02T08:55');
    await owner.query("UPDATE attendance_employees SET active = false, ended_on = '2026-09-15' WHERE id = $1", [left.empId]);
    expect(await row(left, '2026-08')).toBeDefined();
    const r = (await row(left, MONTH))!;
    expect([r.cells[1], r.cells[14], r.cells[15], r.cells[28]]).toEqual(['P', 'A', '', '']);
    expect(await row(left, '2026-10')).toBeUndefined();

    await owner.query('UPDATE users SET disabled = true WHERE id = $1', [blocked.actor.userId]);
    const today = (await owner.query("SELECT (now() AT TIME ZONE 'Asia/Tashkent')::date::text AS d")).rows[0].d;
    expect(await endedOn(blocked)).toBe(today); // a blocked account: the day it happened
    await owner.query("UPDATE attendance_employees SET ended_on = '2026-09-10' WHERE id = $1", [blocked.empId]);
    expect((await row(blocked, MONTH))!.cells.slice(9, 12)).toEqual(['A', '', '']);
    await owner.query('UPDATE users SET disabled = false WHERE id = $1', [blocked.actor.userId]);
    expect(await endedOn(blocked)).toBeNull(); // back at work
    expect((await row(blocked, MONTH))!.cells.slice(9, 12)).toEqual(['A', '', '']); // the break does not turn into absences
    await owner.query('UPDATE attendance_employees SET active = true WHERE id = $1', [left.empId]);
    expect(await endedOn(left)).toBeNull();
  });

  it('the check-in window applies to shifts only: refused before start - 2 h, allowed inside; office staff unaffected', async () => {
    const night = await mkEmp(deptX);
    const office = await mkEmp(deptX, { schedule: true });
    await call('POST', '/assignments', adminA.token, { employeeId: night.empId, patternId: nightPattern, startDate: '2026-09-07' });
    await call('POST', `/roster/${MONTH}/publish?departmentId=all`, adminA.token);
    const around = (e: Emp, at: string) => withTenant(pool, adminA.orgId, (c) => planAround(c, { id: e.empId, scheduleId: e.empId === office.empId ? scheduleId : null, departmentId: deptX }, new Date(at)));
    const blocked = async (e: Emp, at: string) => arrivalOutsideWindow(new Date(at), await around(e, at));
    expect(await blocked(night, '2026-09-07T12:59:00Z')).toBe(true); // 17:59, the shift starts at 20:00
    expect(await blocked(night, '2026-09-07T13:00:00Z')).toBe(false); // 18:00
    expect(await blocked(night, '2026-09-08T03:00:00Z')).toBe(false); // 08:00 next morning, still inside
    expect(await blocked(night, '2026-09-08T08:00:00Z')).toBe(false); // the 8th is a day off and the 7th's window has closed: unscheduled
    expect(await blocked(night, '2026-09-09T05:00:00Z')).toBe(true); // 10:00 on the 9th: a shift day, 10 h before it starts
    expect(await blocked(office, '2026-09-02T22:00:00Z')).toBe(false); // weekly schedule: no window
    expect((await around(night, '2026-09-08T01:00:00Z')).plan?.date).toBe('2026-09-07'); // the night shift that began yesterday owns the early morning
  });
});

describe('row-level security of the new tables', () => {
  it('another organization sees none of the rows and cannot write into this one', async () => {
    const tables = ['attendance_shift_types', 'attendance_shift_patterns', 'attendance_shift_pattern_days', 'attendance_shift_assignments', 'attendance_shift_overrides', 'attendance_roster_months', 'attendance_roster_changes', 'attendance_holidays', 'attendance_shift_settings'];
    const count = (orgId: string | null, t: string) =>
      orgId ? withTenant(pool, orgId, async (c) => (await c.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n as number) : pool.query(`SELECT count(*)::int AS n FROM ${t}`).then((r) => r.rows[0].n as number);
    await call('POST', `/roster/${MONTH}/publish?departmentId=all`, adminA.token);
    for (const t of tables) {
      expect(await count(adminA.orgId, t)).toBeGreaterThan(0);
      expect(await count(adminB.orgId, t)).toBe(0);
      expect(await count(null, t)).toBe(0);
    }
    await expect(withTenant(pool, adminB.orgId, (c) => c.query("INSERT INTO attendance_holidays (org_id, day, name, kind) VALUES ($1,'2030-01-01','x','holiday')", [adminA.orgId]))).rejects.toThrow();
    await expect(withTenant(pool, adminB.orgId, (c) => c.query("INSERT INTO attendance_shift_types (org_id, name, start_time, end_time) VALUES ($1,'x','09:00','10:00')", [adminA.orgId]))).rejects.toThrow();
    await expect(withTenant(pool, adminB.orgId, (c) => c.query("INSERT INTO attendance_roster_months (org_id, month) VALUES ($1,'2030-01')", [adminA.orgId]))).rejects.toThrow();
    // the application role cannot rewrite the change log, only mark it notified
    await expect(withTenant(pool, adminA.orgId, (c) => c.query("UPDATE attendance_roster_changes SET detail = 'x'"))).rejects.toThrow();
    await expect(withTenant(pool, adminA.orgId, (c) => c.query('DELETE FROM attendance_roster_changes'))).rejects.toThrow();
    await withTenant(pool, adminA.orgId, (c) => c.query('UPDATE attendance_roster_changes SET notified_at = now()'));
    // an administrator of another organization neither reads nor changes this one's rows through the API
    expect((await call('GET', '/types', adminB.token)).body.items).toEqual([]);
    expect((await call('DELETE', `/types/${dayType}`, adminB.token)).status).toBe(404);
    const empA = (await owner.query('SELECT id FROM attendance_employees WHERE org_id = $1 LIMIT 1', [adminA.orgId])).rows[0].id;
    expect((await call('PUT', '/overrides', adminB.token, { employeeId: empA, day: '2026-09-09', shiftTypeId: null })).status).toBe(404);
  });
});
