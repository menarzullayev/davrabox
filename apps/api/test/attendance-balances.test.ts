import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { AuthGuard, POOL, VERIFIER } from '../src/auth/auth.guard.js';
import { AdminGuard } from '../src/admin/admin.controller.js';
import type { Identity } from '../src/auth/jwt.js';
import { ATTENDANCE, AttendanceController } from '../src/attendance/attendance.controller.js';
import { AttendanceService } from '../src/attendance/attendance.service.js';
import { BALANCES, BalancesController } from '../src/attendance/balances.controller.js';
import { BalancesService } from '../src/attendance/balances.service.js';
import { ORDERS, OrdersController } from '../src/attendance/orders.controller.js';
import { OrdersService } from '../src/attendance/orders.service.js';
import { HR, HrController } from '../src/attendance/hr.controller.js';
import { HrService } from '../src/attendance/hr.service.js';
import { withTenant } from '../src/db/tenant.js';

// Integration: leave balances over real HTTP against real Postgres (RLS). The clock is fixed: Wednesday 2026-12-16, 15:00 in Tashkent.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 8 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `bal-a-${sfx}`;
const slugB = `bal-b-${sfx}`;
let nowMs = Date.parse('2026-12-16T10:00:00Z');
const now = () => new Date(nowMs);

const fakeVerifier = async (token: string): Promise<Identity> => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Identity;
@Module({
  controllers: [HrController, BalancesController, AttendanceController, OrdersController],
  providers: [
    { provide: POOL, useValue: pool },
    { provide: VERIFIER, useValue: fakeVerifier },
    { provide: HR, useValue: new HrService(pool, { now }) },
    { provide: ORDERS, useValue: new OrdersService(pool, { now }) },
    { provide: BALANCES, useValue: new BalancesService(pool, { now }) },
    { provide: ATTENDANCE, useValue: new AttendanceService(pool, { faces: {} as never, storage: null }) },
    AuthGuard,
    AdminGuard,
  ],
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
let deptX: string, deptY: string, weekdays: string, allDays: string, annual: string, working: string, capped: string;
interface Emp { actor: Actor; empId: string }
async function mkEmp(dept: string | null, hiredOn: string | null, o: { slug?: string; schedule?: string } = {}): Promise<Emp> {
  const actor = await mkUser(o.slug ?? slugA, `e-${uniq()}`);
  await owner.query('UPDATE users SET hired_on = $2 WHERE id = $1', [actor.userId, hiredOn]);
  const empId = (await owner.query('INSERT INTO attendance_employees (org_id, user_id, department_id, schedule_id) VALUES ($1,$2,$3,$4) RETURNING id', [actor.orgId, actor.userId, dept, o.schedule ?? allDays])).rows[0].id;
  return { actor, empId };
}
const ledger = async (empId: string, typeId: string) => (await owner.query('SELECT kind, days::float AS days, year, period, request_id, note FROM attendance_balance_entries WHERE employee_id = $1 AND absence_type_id = $2 ORDER BY created_at, id', [empId, typeId])).rows;
const mine = async (e: Emp, typeId: string) => {
  const r = await call('GET', '/attendance/balances', e.actor.token);
  expect(r.status).toBe(200);
  return (r.body.balances as any[]).find((b) => b.typeId === typeId);
};
const auditOf = async (orgId: string, action: string) => (await owner.query('SELECT target FROM audit_log WHERE org_id = $1 AND action = $2', [orgId, action])).rows.map((r) => r.target as string);
async function absence(e: Emp, typeId: string, from: string, to: string) {
  const r = await call('POST', '/attendance/requests', e.actor.token, { type: 'absence', absenceTypeId: typeId, from, to, reason: '' });
  expect(r.status).toBe(201);
  return r.body.id as string;
}
const approve = (mgr: Actor, id: string) => call('POST', `/attendance/requests/${id}/decision`, mgr.token, { decision: 'approve' });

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
  const sched = (days: number[]) => JSON.stringify(Object.fromEntries(days.map((d) => [String(d), { start: '09:00', end: '18:00' }])));
  allDays = (await owner.query("INSERT INTO attendance_schedules (org_id, name, weekly) VALUES ($1,'all',$2) RETURNING id", [adminA.orgId, sched([1, 2, 3, 4, 5, 6, 7])])).rows[0].id;
  weekdays = (await owner.query("INSERT INTO attendance_schedules (org_id, name, weekly) VALUES ($1,'weekdays',$2) RETURNING id", [adminA.orgId, sched([1, 2, 3, 4, 5])])).rows[0].id;
  const type = async (name: string, unit: string, cap: number | null) =>
    (await owner.query("INSERT INTO attendance_absence_types (org_id, name, tracks_balance, quota_days, unit, accrual, carry_over_cap, balance_from_year) VALUES ($1,$2,true,21,$3,'monthly',$4,2026) RETURNING id", [adminA.orgId, name, unit, cap])).rows[0].id;
  annual = await type('Annual', 'calendar', 0);
  working = await type('Annual working', 'working', 0);
  capped = await type('Annual capped', 'calendar', 5);
  await owner.query('INSERT INTO attendance_department_managers (org_id, department_id, user_id) VALUES ($1,$2,$3)', [adminA.orgId, deptX, mgrX.userId]);
});
afterAll(async () => {
  await app.close();
  await owner.query('DELETE FROM organizations WHERE slug = ANY($1)', [[slugA, slugB]]);
  await pool.end();
  await owner.end();
});

describe('accrual', () => {
  it('a year-round employee has 12 monthly accruals adding up to the quota; reading again or in parallel adds nothing', async () => {
    const e = await mkEmp(deptX, '2025-03-01');
    const first = await mine(e, annual);
    expect(first).toMatchObject({ balance: 21, accrued: 21, used: 0, pending: 0, carriedIn: 0 });
    await Promise.all([1, 2, 3, 4, 5].map(() => call('GET', '/attendance/balances', e.actor.token)));
    const rows = (await ledger(e.empId, annual)).filter((r) => r.kind === 'accrual');
    expect(rows).toHaveLength(12);
    expect(new Set(rows.map((r) => r.period)).size).toBe(12);
    expect(await mine(e, annual)).toMatchObject({ balance: 21 });
  });
  it('an employee who started in July is pro-rated by whole months (6/12 of 21)', async () => {
    const e = await mkEmp(deptX, '2026-07-20');
    expect(await mine(e, annual)).toMatchObject({ balance: 10.5, accrued: 10.5 });
  });
  it('without a hiring date the day the employee was added starts accrual (here later than the clock: nothing yet)', async () => {
    const e = await mkEmp(deptX, null); // created_at is the real current time, after the fixed test clock
    expect(await mine(e, annual)).toMatchObject({ balance: 0 });
  });
  it('lists only tracked types; an untracked type has no balance', async () => {
    const plainType = (await owner.query("INSERT INTO attendance_absence_types (org_id, name) VALUES ($1,'Sick') RETURNING id", [adminA.orgId])).rows[0].id;
    const e = await mkEmp(deptX, '2026-01-01');
    const r = await call('GET', '/attendance/balances', e.actor.token);
    expect(r.body.types.map((t: any) => t.typeId)).not.toContain(plainType);
    const p = await call('GET', `/attendance/balances/preview?absenceTypeId=${plainType}&from=2026-12-21&to=2026-12-22`, e.actor.token);
    expect(p.body).toEqual({ tracked: false });
    expect((await call('GET', '/attendance/balances', plain.token)).status).toBe(403);
  });
});

describe('deduction on approval', () => {
  it('approval deducts the days of the range once; the ledger row is tied to the request and audited', async () => {
    const e = await mkEmp(deptX, '2026-01-01');
    const id = await absence(e, annual, '2026-12-21', '2026-12-25');
    expect(await mine(e, annual)).toMatchObject({ balance: 21, pending: 5 });
    expect((await approve(mgrX, id)).status).toBe(200);
    expect(await mine(e, annual)).toMatchObject({ balance: 16, used: 5, pending: 0 });
    expect((await approve(mgrX, id)).status).toBe(409);
    const d = (await ledger(e.empId, annual)).filter((r) => r.kind === 'deduction');
    expect(d).toEqual([expect.objectContaining({ days: -5, year: 2026, request_id: id })]);
    expect(await auditOf(adminA.orgId, 'attendance.balance.deduct')).toContain(`${id}:${e.empId}:5`);
  });
  it('rejection deducts nothing', async () => {
    const e = await mkEmp(deptX, '2026-01-01');
    const id = await absence(e, annual, '2026-12-21', '2026-12-22');
    expect((await call('POST', `/attendance/requests/${id}/decision`, mgrX.token, { decision: 'reject' })).status).toBe(200);
    expect(await mine(e, annual)).toMatchObject({ balance: 21, used: 0, pending: 0 });
  });
  it('calendar unit skips the fixed public holiday (1 January); the deduction belongs to the year the request starts in', async () => {
    const e = await mkEmp(deptX, '2026-01-01');
    const id = await absence(e, annual, '2026-12-31', '2027-01-02');
    await approve(mgrX, id);
    expect((await ledger(e.empId, annual)).find((r) => r.kind === 'deduction')).toMatchObject({ days: -2, year: 2026 });
  });
  it('working unit counts only the days of the employee\'s plan (Mon-Fri schedule)', async () => {
    const e = await mkEmp(deptX, '2026-01-01', { schedule: weekdays });
    const id = await absence(e, working, '2026-12-18', '2026-12-22'); // Fri, Sat, Sun, Mon, Tue
    const p = await call('GET', `/attendance/balances/preview?absenceTypeId=${working}&from=2026-12-18&to=2026-12-22`, e.actor.token);
    expect(p.body).toMatchObject({ tracked: true, unit: 'working', days: 3 });
    await approve(mgrX, id);
    expect((await ledger(e.empId, working)).find((r) => r.kind === 'deduction')).toMatchObject({ days: -3 });
  });
  it('an untracked type writes no ledger row', async () => {
    const t = (await owner.query("INSERT INTO attendance_absence_types (org_id, name) VALUES ($1,'Unpaid') RETURNING id", [adminA.orgId])).rows[0].id;
    const e = await mkEmp(deptX, '2026-01-01');
    await approve(mgrX, await absence(e, t, '2026-12-21', '2026-12-22'));
    expect((await owner.query('SELECT 1 FROM attendance_balance_entries WHERE employee_id = $1 AND kind = $2', [e.empId, 'deduction'])).rowCount).toBe(0);
  });
});

describe('over balance', () => {
  it('is never blocked: the employee sees "N days over" before sending, the manager in the list; approval makes the balance negative; later accruals repay it', async () => {
    const e = await mkEmp(deptX, '2026-12-01'); // one month accrued: 1.75
    expect(await mine(e, annual)).toMatchObject({ balance: 1.75 });
    const p = await call('GET', `/attendance/balances/preview?absenceTypeId=${annual}&from=2026-12-21&to=2026-12-25`, e.actor.token);
    expect(p.body).toEqual({ tracked: true, unit: 'calendar', days: 5, balance: 1.75, pending: 0, over: 3.25 });
    const id = await absence(e, annual, '2026-12-21', '2026-12-25'); // sent anyway
    const list = await call('GET', '/attendance/requests?state=pending', mgrX.token);
    expect(list.body.items.find((x: any) => x.id === id).balance).toEqual({ typeId: annual, unit: 'calendar', days: 5, balance: 1.75, over: 3.25 });
    expect((await approve(mgrX, id)).status).toBe(200);
    expect(await mine(e, annual)).toMatchObject({ balance: -3.25 });
    nowMs = Date.parse('2027-01-05T10:00:00Z'); // next year: accrual of January 1.75 repays; the debt moves on (nothing positive to expire)
    try {
      expect(await mine(e, annual)).toMatchObject({ balance: -1.5, carriedIn: -3.25, accrued: 1.75 });
    } finally {
      nowMs = Date.parse('2026-12-16T10:00:00Z');
    }
  });
  it('a request that fits has over 0', async () => {
    const e = await mkEmp(deptX, '2026-01-01');
    const p = await call('GET', `/attendance/balances/preview?absenceTypeId=${annual}&from=2026-12-21&to=2026-12-22`, e.actor.token);
    expect(p.body).toMatchObject({ days: 2, over: 0 });
  });
});

describe('year rollover', () => {
  it('unused days expire above the carry-over cap, once, however often it is read; the next year starts from the cap', async () => {
    const e = await mkEmp(deptX, '2026-01-01');
    nowMs = Date.parse('2027-01-10T10:00:00Z');
    try {
      const a = await mine(e, annual); // cap 0: all 21 expire
      expect(a).toMatchObject({ balance: 1.75, carriedIn: 0, accrued: 1.75 });
      const c = await mine(e, capped); // cap 5: 16 expire
      expect(c).toMatchObject({ balance: 6.75, carriedIn: 5 });
      await Promise.all([1, 2, 3].map(() => call('GET', '/attendance/balances', e.actor.token)));
      expect((await ledger(e.empId, annual)).filter((r) => r.kind === 'expiry')).toEqual([expect.objectContaining({ days: -21, year: 2026, period: '2026' })]);
      expect((await ledger(e.empId, capped)).filter((r) => r.kind === 'expiry')).toEqual([expect.objectContaining({ days: -16 })]);
    } finally {
      nowMs = Date.parse('2026-12-16T10:00:00Z');
    }
  });
  it('December leave approved in January does not take the expired days twice', async () => {
    const before = nowMs;
    try {
      const e = await mkEmp(deptX, '2025-03-01');
      expect(await mine(e, annual)).toMatchObject({ balance: 21 });
      const id = await absence(e, annual, '2026-12-28', '2026-12-30'); // 3 days, still waiting when the year ends
      nowMs = Date.parse('2027-01-05T10:00:00Z');
      const jan = await mine(e, annual);
      expect((await ledger(e.empId, annual)).find((r) => r.kind === 'expiry')).toMatchObject({ days: -21 });
      expect((await approve(mgrX, id)).status).toBe(200);
      expect((await mine(e, annual)).balance).toBe(jan.balance);
    } finally {
      nowMs = before;
    }
  });
  it('unlimited carry-over (null) never expires anything', async () => {
    const t = (await owner.query("INSERT INTO attendance_absence_types (org_id, name, tracks_balance, quota_days, carry_over_cap, balance_from_year) VALUES ($1,'Unlimited',true,21,NULL,2026) RETURNING id", [adminA.orgId])).rows[0].id;
    const e = await mkEmp(deptX, '2026-01-01');
    nowMs = Date.parse('2027-01-10T10:00:00Z');
    try {
      expect(await mine(e, t)).toMatchObject({ balance: 22.75, carriedIn: 21 });
    } finally {
      nowMs = Date.parse('2026-12-16T10:00:00Z');
    }
  });
});

describe('manual adjustment', () => {
  it('an administrator adds days with a required note; the ledger keeps the note, the audit log the ids and days', async () => {
    const e = await mkEmp(deptX, '2026-01-01');
    const r = await call('POST', '/admin/attendance/balances/adjustments', adminA.token, { employeeId: e.empId, absenceTypeId: annual, days: -2.5, note: 'worked on a day off, taken earlier' });
    expect(r.status).toBe(200);
    expect(r.body.balance).toBe(18.5);
    expect((await ledger(e.empId, annual)).find((x) => x.kind === 'adjustment')).toMatchObject({ days: -2.5, note: 'worked on a day off, taken earlier' });
    const audit = await auditOf(adminA.orgId, 'attendance.balance.adjust');
    expect(audit).toContain(`${e.empId}:${annual}:-2.5`);
    expect(audit.join()).not.toContain('worked on a day off');
    const lg = await call('GET', `/attendance/balances/ledger?absenceTypeId=${annual}&employeeId=${e.empId}`, adminA.token);
    expect(lg.body.items.find((x: any) => x.kind === 'adjustment')).toMatchObject({ days: -2.5, note: 'worked on a day off, taken earlier' });
  });
  it('refuses a missing note, zero days, a non-admin, and a type that keeps no balance', async () => {
    const e = await mkEmp(deptX, '2026-01-01');
    const t = (await owner.query("INSERT INTO attendance_absence_types (org_id, name) VALUES ($1,'Untracked') RETURNING id", [adminA.orgId])).rows[0].id;
    const post = (token: string, b: object) => call('POST', '/admin/attendance/balances/adjustments', token, b);
    expect((await post(adminA.token, { employeeId: e.empId, absenceTypeId: annual, days: 1 })).status).toBe(400);
    expect((await post(adminA.token, { employeeId: e.empId, absenceTypeId: annual, days: 1, note: '  ' })).status).toBe(400);
    expect((await post(adminA.token, { employeeId: e.empId, absenceTypeId: annual, days: 0, note: 'x' })).status).toBe(400);
    expect((await post(adminA.token, { employeeId: e.empId, absenceTypeId: annual, days: 1.234, note: 'x' })).status).toBe(400);
    expect((await post(mgrX.token, { employeeId: e.empId, absenceTypeId: annual, days: 1, note: 'x' })).status).toBe(403);
    expect((await post(e.actor.token, { employeeId: e.empId, absenceTypeId: annual, days: 1, note: 'x' })).status).toBe(403);
    expect((await post(adminA.token, { employeeId: e.empId, absenceTypeId: t, days: 1, note: 'x' })).status).toBe(404);
    expect((await ledger(e.empId, annual)).filter((x) => x.kind === 'adjustment')).toHaveLength(0);
  });
  it('the ledger cannot be rewritten by the application role: no update, no delete', async () => {
    const e = await mkEmp(deptX, '2026-01-01');
    await mine(e, annual);
    await expect(withTenant(pool, adminA.orgId, (c) => c.query('UPDATE attendance_balance_entries SET days = 99 WHERE employee_id = $1', [e.empId]))).rejects.toThrow(/permission denied/);
    await expect(withTenant(pool, adminA.orgId, (c) => c.query('DELETE FROM attendance_balance_entries WHERE employee_id = $1', [e.empId]))).rejects.toThrow(/permission denied/);
  });
  it('the hiring date is set by an administrator only, audited, and moves the start of accrual', async () => {
    const e = await mkEmp(deptX, null);
    expect((await call('PUT', `/admin/attendance/balances/employees/${e.empId}/hired-on`, e.actor.token, { hiredOn: '2026-10-01' })).status).toBe(403);
    expect((await call('PUT', `/admin/attendance/balances/employees/${e.empId}/hired-on`, adminA.token, { hiredOn: '2026-13-01' })).status).toBe(400);
    expect((await call('PUT', `/admin/attendance/balances/employees/${e.empId}/hired-on`, adminA.token, { hiredOn: '2026-10-01' })).status).toBe(200);
    expect(await mine(e, annual)).toMatchObject({ balance: 5.25 }); // Oct, Nov, Dec
    expect((await owner.query('SELECT hired_on::text AS d FROM users WHERE id = $1', [e.actor.userId])).rows[0].d).toBe('2026-10-01'); // the same date the employee form and the timesheet use
    expect(await auditOf(adminA.orgId, 'attendance.balance.start_date')).toContain(`${e.empId}:2026-10-01`);
  });
});

describe('scope', () => {
  it('a manager sees the balances of their own departments only; another department is 403', async () => {
    const inX = await mkEmp(deptX, '2026-01-01');
    const inY = await mkEmp(deptY, '2026-01-01');
    const all = await call('GET', '/attendance/balances/team', mgrX.token);
    expect(all.status).toBe(200);
    const ids = all.body.items.map((i: any) => i.employeeId);
    expect(ids).toContain(inX.empId);
    expect(ids).not.toContain(inY.empId);
    expect((await call('GET', `/attendance/balances/team?departmentId=${deptY}`, mgrX.token)).status).toBe(403);
    expect((await call('GET', `/attendance/balances/ledger?absenceTypeId=${annual}&employeeId=${inY.empId}`, mgrX.token)).status).toBe(403);
    expect((await call('GET', `/attendance/balances/ledger?absenceTypeId=${annual}&employeeId=${inX.empId}`, mgrX.token)).status).toBe(200);
    expect((await call('GET', `/attendance/balances/ledger?absenceTypeId=${annual}&employeeId=${inX.empId}`, inY.actor.token)).status).toBe(403); // a colleague
    expect((await call('GET', `/attendance/balances/ledger?absenceTypeId=${annual}`, inX.actor.token)).status).toBe(200); // own ledger
  });
  it('an administrator sees everyone; a member who manages nothing gets 403 on the team view', async () => {
    const inY = await mkEmp(deptY, '2026-01-01');
    const r = await call('GET', '/attendance/balances/team', adminA.token);
    expect(r.body.items.map((i: any) => i.employeeId)).toContain(inY.empId);
    expect((await call('GET', '/attendance/balances/team', plain.token)).status).toBe(403);
    expect((await call('GET', '/attendance/balances/team', inY.actor.token)).status).toBe(403);
  });
});

describe('tenant isolation (RLS)', () => {
  it('another organization sees none of the ledger and cannot adjust or read an employee of this one', async () => {
    const e = await mkEmp(deptX, '2026-01-01');
    await mine(e, annual);
    expect((await ledger(e.empId, annual)).length).toBeGreaterThan(0);
    const seen = await withTenant(pool, adminB.orgId, (c) => c.query('SELECT count(*)::int AS n FROM attendance_balance_entries'));
    expect(seen.rows[0].n).toBe(0);
    expect((await call('POST', '/admin/attendance/balances/adjustments', adminB.token, { employeeId: e.empId, absenceTypeId: annual, days: 1, note: 'x' })).status).toBe(404);
    expect((await call('GET', `/attendance/balances/ledger?absenceTypeId=${annual}&employeeId=${e.empId}`, adminB.token)).status).toBe(404);
    const team = await call('GET', '/attendance/balances/team', adminB.token);
    expect(team.body.items).toEqual([]);
    await expect(withTenant(pool, adminB.orgId, (c) => c.query("INSERT INTO attendance_balance_entries (org_id, employee_id, absence_type_id, kind, days, year, period) VALUES ($1,$2,$3,'accrual',1,2026,'2026-01')", [adminA.orgId, e.empId, annual]))).rejects.toThrow();
  });
});

describe('admin rule editor (absence types)', () => {
  it('creates a tracked type with the rule, edits it, and keeps fields the update leaves out', async () => {
    const c = await call('POST', '/admin/attendance/absence-types', adminA.token, { name: `Leave ${uniq()}`, paid: true, tracksBalance: true });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ tracksBalance: true, quotaDays: 21, unit: 'calendar', accrual: 'monthly', carryOverCap: 0 });
    const id = c.body.id as string;
    expect((await owner.query('SELECT balance_from_year FROM attendance_absence_types WHERE id = $1', [id])).rows[0].balance_from_year).toBe(new Date().getUTCFullYear());
    const u = await call('PUT', `/admin/attendance/absence-types/${id}`, adminA.token, { name: c.body.name, paid: true, quotaDays: 28, unit: 'working', accrual: 'upfront', carryOverCap: null });
    expect(u.body).toMatchObject({ tracksBalance: true, quotaDays: 28, unit: 'working', accrual: 'upfront', carryOverCap: null });
    const keep = await call('PUT', `/admin/attendance/absence-types/${id}`, adminA.token, { name: c.body.name, paid: false });
    expect(keep.body).toMatchObject({ paid: false, quotaDays: 28, unit: 'working', carryOverCap: null });
    expect(await auditOf(adminA.orgId, 'attendance.absence_type.update')).toContain(`${id}:tracks=true,quota=28,unit=working,accrual=upfront,cap=unlimited`);
    const list = await call('GET', '/admin/attendance/absence-types', adminA.token);
    expect(list.body.items.find((x: any) => x.id === id)).toMatchObject({ quotaDays: 28, carryOverCap: null });
  });
  it('turning tracking on later starts accrual in the current year; bad values are refused', async () => {
    const t = (await owner.query("INSERT INTO attendance_absence_types (org_id, name) VALUES ($1,$2) RETURNING id", [adminA.orgId, `Later ${uniq()}`])).rows[0].id;
    const bad = (b: object) => call('PUT', `/admin/attendance/absence-types/${t}`, adminA.token, { name: 'x', paid: true, ...b });
    expect((await bad({ quotaDays: -1 })).status).toBe(400);
    expect((await bad({ quotaDays: 367 })).status).toBe(400);
    expect((await bad({ quotaDays: 1.234 })).status).toBe(400);
    expect((await bad({ unit: 'hours' })).status).toBe(400);
    expect((await bad({ carryOverCap: -2 })).status).toBe(400);
    expect((await bad({ tracksBalance: true })).status).toBe(200);
    expect((await owner.query('SELECT balance_from_year FROM attendance_absence_types WHERE id = $1', [t])).rows[0].balance_from_year).toBe(new Date().getUTCFullYear());
    const e = await mkEmp(deptX, '2020-01-01');
    expect((await call('PUT', `/admin/attendance/absence-types/${t}`, e.actor.token, { name: 'x', paid: true })).status).toBe(403);
  });
  it('deleting a type that was used archives it: gone from the lists, its history kept, its name free', async () => {
    const name = `Old ${uniq()}`;
    const id = (await call('POST', '/admin/attendance/absence-types', adminA.token, { name, paid: true, tracksBalance: true })).body.id as string;
    const e = await mkEmp(deptX, '2026-01-01');
    await absence(e, id, '2026-12-21', '2026-12-22');
    expect((await call('DELETE', `/admin/attendance/absence-types/${id}`, adminA.token)).status).toBe(200);
    expect((await call('GET', '/admin/attendance/absence-types', adminA.token)).body.items.map((x: any) => x.id)).not.toContain(id);
    expect((await call('GET', '/attendance/absence-types', e.actor.token)).body.items.map((x: any) => x.id)).not.toContain(id);
    expect((await call('GET', '/attendance/requests', e.actor.token)).body.items[0]).toMatchObject({ absenceName: name });
    expect((await call('DELETE', `/admin/attendance/absence-types/${id}`, adminA.token)).status).toBe(404);
    expect((await call('POST', '/admin/attendance/absence-types', adminA.token, { name, paid: true })).status).toBe(201);
  });
  it('the employee list of absence types tells the form which types keep a balance', async () => {
    const e = await mkEmp(deptX, '2026-01-01');
    const items = (await call('GET', '/attendance/absence-types', e.actor.token)).body.items as any[];
    expect(items.find((x) => x.id === annual)).toMatchObject({ tracksBalance: true, unit: 'calendar' });
  });
});

describe('HR orders', () => {
  const O = '/admin/attendance/orders';
  const body = (o: object) => ({ number: uniq(), date: '2026-12-16', kind: 'other', employeeId: null, from: null, to: null, body: '', absenceTypeId: null, ...o });
  it('numbers orders within a year, refuses a used number and keeps organisations apart', async () => {
    const r = await call('POST', O, adminA.token, body({ number: '41', body: 'First line\nSecond line' }));
    expect(r.status).toBe(201);
    expect((await call('POST', O, adminA.token, body({ number: '41' }))).body.code).toBe('number_taken');
    expect((await call('POST', O, adminA.token, body({ number: '41', date: '2025-12-16' }))).status).toBe(201);
    const list = (await call('GET', `${O}?year=2026`, adminA.token)).body;
    expect(list.nextNumber).toBe('42');
    expect(list.items.find((x: any) => x.id === r.body.id)).toMatchObject({ number: '41', date: '2026-12-16', kind: 'other', body: 'First line\nSecond line', cancelledAt: null });
    expect((await call('GET', `${O}?year=2026`, adminB.token)).body.items).toEqual([]);
    expect((await call('POST', `${O}/${r.body.id}/cancel`, adminB.token)).status).toBe(404);
    expect(await auditOf(adminA.orgId, 'attendance.order.create')).toContain(`${r.body.id}:other:-`);
  });
  it('is for administrators only, and checks what is sent', async () => {
    for (const who of [mgrX, plain]) {
      expect((await call('GET', `${O}?year=2026`, who.token)).status).toBe(403);
      expect((await call('POST', O, who.token, body({}))).status).toBe(403);
    }
    expect((await call('GET', `${O}?year=2026`, null)).status).toBe(401);
    for (const bad of [{ kind: 'hire' }, { from: '2026-12-20', to: '2026-12-19' }, { date: '2026-02-30' }, { number: ' ' }]) expect((await call('POST', O, adminA.token, body(bad))).status).toBe(400);
  });
  it('a leave order puts its days into attendance and the leave balance; cancelling takes them back', async () => {
    const e = await mkEmp(deptX, '2025-03-01');
    const before = (await mine(e, annual)).balance as number;
    const leave = body({ kind: 'leave', employeeId: e.empId, from: '2026-12-21', to: '2026-12-23', absenceTypeId: annual });
    const r = await call('POST', O, adminA.token, leave);
    expect(r.status).toBe(201);
    expect((await mine(e, annual)).balance).toBe(before - 3);
    expect((await call('POST', O, adminA.token, { ...leave, number: uniq() })).body.code).toBe('absence_overlap');
    const states = async () => (await owner.query('SELECT state FROM attendance_requests WHERE employee_id = $1', [e.empId])).rows.map((x) => x.state);
    expect(await states()).toEqual(['approved']);
    expect((await call('POST', `${O}/${r.body.id}/cancel`, adminA.token)).status).toBe(200);
    expect((await call('POST', `${O}/${r.body.id}/cancel`, adminA.token)).body.code).toBe('already_cancelled');
    expect((await mine(e, annual)).balance).toBe(before);
    expect(await states()).toEqual(['withdrawn']);
    expect((await call('GET', `${O}?year=2026`, adminA.token)).body.items.find((x: any) => x.id === r.body.id).cancelledAt).not.toBeNull();
  });
  it('a used number takes the absence back with it', async () => {
    const e = await mkEmp(deptX, '2025-03-01');
    const r = await call('POST', O, adminA.token, body({ number: '41', kind: 'trip', employeeId: e.empId, from: '2026-12-21', to: '2026-12-22', absenceTypeId: annual }));
    expect(r.body.code).toBe('number_taken');
    expect((await owner.query('SELECT 1 FROM attendance_requests WHERE employee_id = $1', [e.empId])).rowCount).toBe(0);
  });
});

describe('review of 2026-12-25', () => {
  const O = '/admin/attendance/orders';
  const order = (o: object) => ({ number: uniq(), date: '2026-12-16', kind: 'leave', employeeId: null, from: null, to: null, body: '', absenceTypeId: annual, ...o });
  const january = async (fn: () => Promise<void>) => {
    const was = nowMs;
    nowMs = Date.parse('2027-01-05T10:00:00Z');
    try {
      await fn();
    } finally {
      nowMs = was;
    }
  };

  it('a leave order of a closed year, cancelled and written again, leaves the balance as it was', async () => {
    const early = await mkEmp(deptX, '2025-03-01'); // ordered in December, before the unused days expire
    const late = await mkEmp(deptX, '2025-03-01'); // everything in January
    const leave = (e: Emp) => order({ employeeId: e.empId, from: '2026-12-21', to: '2026-12-25' });
    const first = await call('POST', O, adminA.token, leave(early));
    expect(first.status).toBe(201);
    await january(async () => {
      const start = [(await mine(early, annual)).balance, (await mine(late, annual)).balance];
      expect(start).toEqual([1.75, 1.75]);
      expect((await call('POST', `${O}/${first.body.id}/cancel`, adminA.token)).status).toBe(200);
      expect((await mine(early, annual)).balance).toBe(1.75);
      for (const e of [early, late]) {
        for (let n = 0; n < 2; n++) {
          const r = await call('POST', O, adminA.token, leave(e));
          expect(r.status).toBe(201);
          expect((await mine(e, annual)).balance).toBe(1.75);
          expect((await call('POST', `${O}/${r.body.id}/cancel`, adminA.token)).status).toBe(200);
          expect((await mine(e, annual)).balance).toBe(1.75);
        }
      }
    });
  });

  it('an administrator takes an approved leave back, the employee withdraws an unanswered request', async () => {
    const e = await mkEmp(deptX, '2025-03-01');
    const id = await absence(e, annual, '2026-12-21', '2026-12-22');
    expect((await approve(mgrX, id)).status).toBe(200);
    expect((await mine(e, annual)).balance).toBe(19);
    const w = (t: Actor, x: string) => call('POST', `/attendance/requests/${x}/withdraw`, t.token);
    expect((await w(e.actor, id)).body.code).toBe('already_decided');
    expect((await w(mgrX, id)).status).toBe(404);
    expect((await w(adminB, id)).status).toBe(404);
    const seen = (await call('GET', '/attendance/requests', adminA.token)).body.items.find((x: any) => x.id === id);
    expect(seen).toMatchObject({ state: 'approved', canWithdraw: true });
    expect((await w(adminA, id)).body).toEqual({ id, state: 'withdrawn' });
    expect((await w(adminA, id)).body.code).toBe('not_approved');
    expect((await mine(e, annual)).balance).toBe(21);
    const again = await absence(e, annual, '2026-12-21', '2026-12-22'); // the days are free again
    expect((await w(adminA, again)).body.code).toBe('not_approved');
    expect((await w(e.actor, again)).status).toBe(200);
    expect((await approve(mgrX, again)).body.code).toBe('already_decided');
  });

  it('an order for days already approved holds that absence: nothing is counted twice, cancelling takes it back', async () => {
    const e = await mkEmp(deptX, '2025-03-01');
    const id = await absence(e, annual, '2026-12-21', '2026-12-22');
    await approve(mgrX, id);
    expect((await call('POST', O, adminA.token, order({ employeeId: e.empId, from: '2026-12-21', to: '2026-12-23' }))).body.code).toBe('absence_overlap');
    const r = await call('POST', O, adminA.token, order({ employeeId: e.empId, from: '2026-12-21', to: '2026-12-22' }));
    expect(r.status).toBe(201);
    expect((await mine(e, annual)).balance).toBe(19);
    expect((await call('POST', O, adminA.token, order({ employeeId: e.empId, from: '2026-12-21', to: '2026-12-22' }))).body.code).toBe('absence_overlap');
    expect((await call('POST', `/attendance/requests/${id}/withdraw`, adminA.token)).body.code).toBe('has_order');
    expect((await call('POST', `${O}/${r.body.id}/cancel`, adminA.token)).status).toBe(200);
    expect((await mine(e, annual)).balance).toBe(21);
  });

  it('a closed month takes no absence, and gives none back', async () => {
    const e = await mkEmp(deptX, '2025-03-01');
    const kept = await absence(e, annual, '2026-11-24', '2026-11-24');
    await approve(mgrX, kept);
    const waiting = await absence(e, annual, '2026-11-27', '2026-12-01');
    await owner.query("INSERT INTO attendance_closed_months (org_id, month, sheet) VALUES ($1, '2026-11', '{\"rows\":[]}')", [adminA.orgId]);
    try {
      expect((await approve(mgrX, waiting)).body).toMatchObject({ code: 'month_closed', month: '2026-11' });
      expect((await call('POST', `/attendance/requests/${kept}/withdraw`, adminA.token)).body.code).toBe('month_closed');
      expect((await call('POST', O, adminA.token, order({ employeeId: e.empId, from: '2026-11-25', to: '2026-11-26' }))).body.code).toBe('month_closed');
      expect((await mine(e, annual)).balance).toBe(20);
    } finally {
      await owner.query('DELETE FROM attendance_closed_months WHERE org_id = $1', [adminA.orgId]);
    }
    expect((await approve(mgrX, waiting)).status).toBe(200);
  });

  it('leave is not earned after the last day of work, nor in a month away', async () => {
    const left = await mkEmp(deptX, '2026-01-10');
    await owner.query("UPDATE attendance_employees SET active = false, ended_on = '2026-06-30' WHERE id = $1", [left.empId]);
    await call('GET', `/attendance/balances/ledger?absenceTypeId=${annual}&employeeId=${left.empId}`, adminA.token);
    expect((await ledger(left.empId, annual)).reduce((n, x) => n + x.days, 0)).toBe(10.5);
    const back = await mkEmp(deptX, '2026-01-10');
    await owner.query(`UPDATE attendance_employees SET breaks = '[{"from":"2026-03-16","to":"2026-06-30"}]' WHERE id = $1`, [back.empId]);
    expect((await mine(back, annual)).balance).toBe(15.75); // April, May and June are not earned
  });

  it('leave of the next year is compared with what will be left then', async () => {
    const e = await mkEmp(deptX, '2025-03-01');
    const p = await call('GET', `/attendance/balances/preview?absenceTypeId=${annual}&from=2027-01-11&to=2027-01-15`, e.actor.token);
    expect(p.body).toMatchObject({ days: 5, balance: 1.75, over: 3.25 });
  });

  it('an order keeps the name and the department of its day, also after the employee is removed', async () => {
    const e = await mkEmp(deptX, '2025-03-01');
    const r = await call('POST', O, adminA.token, order({ employeeId: e.empId, kind: 'transfer', absenceTypeId: null }));
    expect(r.status).toBe(201);
    await owner.query('UPDATE attendance_employees SET department_id = $2 WHERE id = $1', [e.empId, deptY]);
    const seen = async () => (await call('GET', `${O}?year=2026`, adminA.token)).body.items.find((x: any) => x.id === r.body.id);
    const name = (await owner.query('SELECT display_name FROM users WHERE id = $1', [e.actor.userId])).rows[0].display_name;
    expect(await seen()).toMatchObject({ employee: name, department: 'X' });
    await owner.query("INSERT INTO attendance_closed_months (org_id, month, sheet) VALUES ($1, '2026-10', $2)", [adminA.orgId, JSON.stringify({ rows: [{ employeeId: 'other' }, { employeeId: e.empId, employee: name }] })]);
    expect((await call('DELETE', `/admin/attendance/employees/${e.empId}`, adminA.token)).status).toBe(200);
    const rows = (await owner.query("SELECT sheet->'rows' AS rows FROM attendance_closed_months WHERE org_id = $1 AND month = '2026-10'", [adminA.orgId])).rows[0].rows;
    expect(rows).toEqual([{ employeeId: 'other' }, { employeeId: e.empId, employee: name, userId: e.actor.userId }]); // erasing the account still finds it
    await owner.query('DELETE FROM attendance_closed_months WHERE org_id = $1', [adminA.orgId]);
    expect(await seen()).toMatchObject({ employee: name, department: 'X' });
  });
});
