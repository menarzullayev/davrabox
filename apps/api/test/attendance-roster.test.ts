import 'reflect-metadata';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { AuthGuard, POOL, VERIFIER, type AuthedUser } from '../src/auth/auth.guard.js';
import type { Identity } from '../src/auth/jwt.js';
import { SHIFTS, ShiftsController } from '../src/attendance/shifts.controller.js';
import { ShiftsService } from '../src/attendance/shifts.service.js';
import { SWAPS, SwapsController } from '../src/attendance/swaps.controller.js';
import { SwapsService } from '../src/attendance/swaps.service.js';
import { RosterNoticesJob } from '../src/attendance/roster-notices.job.js';
import { HrService } from '../src/attendance/hr.service.js';

// Integration: roster Excel template, shift swaps and roster-change notices, over real HTTP against real Postgres (RLS).
// "Today" for swaps is 2026-09-10; Tashkent is UTC+5.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 6 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `ro-a-${sfx}`;
const slugB = `ro-b-${sfx}`;
const NOW = new Date('2026-09-10T10:00:00Z');
const shifts = new ShiftsService(pool, { now: () => NOW });
const swaps = new SwapsService(pool, { now: () => NOW });
const hr = new HrService(pool);

const fakeVerifier = async (token: string): Promise<Identity> => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Identity;
@Module({ controllers: [ShiftsController, SwapsController], providers: [{ provide: POOL, useValue: pool }, { provide: VERIFIER, useValue: fakeVerifier }, { provide: SHIFTS, useValue: shifts }, { provide: SWAPS, useValue: swaps }, AuthGuard] })
class TestModule {}

let app: INestApplication;
let base = '';
interface Actor { token: string; orgId: string; userId: string; user: AuthedUser }
async function mkUser(slug: string, sub: string, role: 'org_admin' | 'member' = 'member'): Promise<Actor> {
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, sub, `${sub}@t.local`, sub, role]);
  const identity: Identity = { sub, email: `${sub}@t.local`, name: sub, orgSlug: slug, role };
  return { token: Buffer.from(JSON.stringify(identity)).toString('base64url'), orgId: r.rows[0].org_id, userId: r.rows[0].user_id, user: { ...identity, orgId: r.rows[0].org_id, userId: r.rows[0].user_id } };
}
async function raw(method: string, path: string, token: string | null, body?: unknown, headers: Record<string, string> = {}) {
  const isBuf = Buffer.isBuffer(body);
  return fetch(`${base}/v1/attendance${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': isBuf ? 'application/octet-stream' : 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : isBuf ? new Uint8Array(body) : JSON.stringify(body),
  });
}
async function call(method: string, path: string, token: string | null, body?: unknown) {
  const res = await raw(method, path, token, body);
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* empty */
  }
  return { status: res.status, body: json };
}
const sh = (method: string, path: string, token: string | null, body?: unknown) => call(method, `/shifts${path}`, token, body);
const uniq = () => Math.random().toString(36).slice(2, 8);

let adminA: Actor, adminB: Actor, mgrX: Actor, mgrY: Actor, plain: Actor;
let deptX: string, deptY: string, dayType: string, nightType: string;
interface Emp { actor: Actor; empId: string }
async function mkEmp(dept: string | null, slug = slugA): Promise<Emp> {
  const actor = await mkUser(slug, `e-${uniq()}`);
  const empId = (await owner.query('INSERT INTO attendance_employees (org_id, user_id, department_id) VALUES ($1,$2,$3) RETURNING id', [actor.orgId, actor.userId, dept])).rows[0].id;
  return { actor, empId };
}
const setDay = (e: Emp, day: string, type: string | null) => sh('PUT', '/overrides', adminA.token, { employeeId: e.empId, day, shiftTypeId: type });
const overrideOf = async (e: Emp, day: string) => (await owner.query('SELECT shift_type_id FROM attendance_shift_overrides WHERE employee_id = $1 AND day = $2', [e.empId, day])).rows[0] as { shift_type_id: string | null } | undefined;
const overrideCount = async (orgId: string) => Number((await owner.query('SELECT count(*) FROM attendance_shift_overrides WHERE org_id = $1', [orgId])).rows[0].count);

beforeAll(async () => {
  app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  adminA = await mkUser(slugA, `ada-${sfx}`, 'org_admin');
  adminB = await mkUser(slugB, `adb-${sfx}`, 'org_admin');
  mgrX = await mkUser(slugA, `mgx-${sfx}`);
  mgrY = await mkUser(slugA, `mgy-${sfx}`);
  plain = await mkUser(slugA, `plain-${sfx}`);
  deptX = (await owner.query("INSERT INTO departments (org_id, name) VALUES ($1, 'X') RETURNING id", [adminA.orgId])).rows[0].id;
  deptY = (await owner.query("INSERT INTO departments (org_id, name) VALUES ($1, 'Y') RETURNING id", [adminA.orgId])).rows[0].id;
  await owner.query('INSERT INTO attendance_department_managers (org_id, department_id, user_id) VALUES ($1,$2,$3), ($1,$4,$5)', [adminA.orgId, deptX, mgrX.userId, deptY, mgrY.userId]);
  dayType = (await sh('POST', '/types', adminA.token, { name: 'Day 8-20', start: '08:00', end: '20:00', breakMinutes: 60 })).body.id;
  nightType = (await sh('POST', '/types', adminA.token, { name: 'Night 20-8', start: '20:00', end: '08:00', breakMinutes: 60 })).body.id;
});
afterAll(async () => {
  await app.close();
  await owner.query('DELETE FROM organizations WHERE slug = ANY($1)', [[slugA, slugB]]);
  await pool.end();
  await owner.end();
});

// --- Excel ---------------------------------------------------------------------------------------------------

const MONTH = '2026-09';
const datesOf = Array.from({ length: 30 }, (_, i) => `${MONTH}-${String(i + 1).padStart(2, '0')}`);
async function download(departmentId: string, token = adminA.token) {
  const res = await raw('GET', `/shifts/roster-export?month=${MONTH}&departmentId=${departmentId}`, token);
  const wb = new ExcelJS.Workbook();
  if (res.status === 200) await wb.xlsx.load(Buffer.from(await res.arrayBuffer()) as unknown as ArrayBuffer);
  return { res, ws: wb.worksheets[0]!, wb };
}
const toBuf = async (wb: ExcelJS.Workbook) => Buffer.from(await wb.xlsx.writeBuffer());
const upload = async (file: Buffer, departmentId: string, token = adminA.token) => {
  const res = await raw('POST', `/shifts/roster-import?month=${MONTH}&departmentId=${departmentId}`, token, file);
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};

describe('roster Excel template', () => {
  let x1: Emp, x2: Emp, y1: Emp;
  beforeAll(async () => {
    x1 = await mkEmp(deptX);
    x2 = await mkEmp(deptX);
    y1 = await mkEmp(deptY);
    await setDay(x1, '2026-09-02', dayType);
    await setDay(x2, '2026-09-02', null);
  });
  const rowOf = (ws: ExcelJS.Worksheet, e: Emp) => {
    for (let r = 2; r <= ws.rowCount; r++) if (ws.getRow(r).getCell(1).text === e.empId) return r;
    throw new Error('employee row not found');
  };

  it('exports the department grid: id column, a date per column, a shift name or OFF per cell', async () => {
    const { res, ws } = await download(deptX);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('spreadsheetml');
    expect(ws.getRow(1).values).toEqual([undefined, 'employee_id', 'name', ...datesOf]);
    expect(ws.getRow(rowOf(ws, x1)).getCell(4).text).toBe('Day 8-20'); // 2026-09-02
    expect(ws.getRow(rowOf(ws, x2)).getCell(4).text).toBe('OFF');
    expect(ws.getRow(rowOf(ws, x1)).getCell(5).text).toBe('OFF'); // no plan at all counts as off
    expect(() => rowOf(ws, y1)).toThrow(); // another department is not in the file
  });

  it('imports a good file as draft overrides, and importing an untouched export changes nothing', async () => {
    const { wb, ws } = await download(deptX);
    const fresh = await toBuf(wb);
    expect((await upload(fresh, deptX)).body).toEqual({ applied: true, published: expect.any(Boolean), changed: 0, unchanged: expect.any(Number) });
    ws.getRow(rowOf(ws, x1)).getCell(8).value = 'night 20-8'; // 2026-09-06, case-insensitive
    ws.getRow(rowOf(ws, x2)).getCell(8).value = 'off';
    ws.getRow(rowOf(ws, x2)).getCell(9).value = 'Day 8-20';
    const r = await upload(await toBuf(wb), deptX);
    expect(r.body).toEqual({ applied: true, published: expect.any(Boolean), changed: 2, unchanged: expect.any(Number) }); // 'off' on an already-off day is not a change
    expect((await overrideOf(x1, '2026-09-06'))?.shift_type_id).toBe(nightType);
    expect((await overrideOf(x2, '2026-09-07'))?.shift_type_id).toBe(dayType);
    expect(await overrideOf(y1, '2026-09-06')).toBeUndefined();
    const audit = await owner.query("SELECT 1 FROM audit_log WHERE org_id = $1 AND action = 'attendance.roster.import'", [adminA.orgId]);
    expect(audit.rowCount).toBeGreaterThan(0);
  });

  it('a manager imports for their own department only; a plain member and anonymous are refused', async () => {
    const { wb } = await download(deptX);
    const file = await toBuf(wb);
    expect((await upload(file, deptX, mgrX.token)).status).toBe(200);
    expect((await upload(file, deptX, mgrY.token)).status).toBe(403);
    expect((await upload(file, deptX, plain.token)).status).toBe(403);
    expect((await raw('POST', `/shifts/roster-import?month=${MONTH}&departmentId=${deptX}`, null, file)).status).toBe(401);
    expect((await raw('GET', `/shifts/roster-export?month=${MONTH}&departmentId=${deptX}`, mgrY.token)).status).toBe(403);
    expect((await raw('GET', `/shifts/roster-export?month=${MONTH}&departmentId=${deptX}`, plain.token)).status).toBe(403);
  });

  it('a manager does not write their own shifts; an administrator does', async () => {
    const own = (await owner.query('INSERT INTO attendance_employees (org_id, user_id, department_id) VALUES ($1,$2,$3) RETURNING id', [mgrX.orgId, mgrX.userId, deptX])).rows[0].id;
    const put = (token: string) => sh('PUT', '/overrides', token, { employeeId: own, day: '2026-09-25', shiftTypeId: null });
    expect(await put(mgrX.token)).toMatchObject({ status: 403, body: { code: 'own_roster' } });
    expect((await put(adminA.token)).status).toBeLessThan(300);
    // nor through the Excel file: their row may stay in it, but not change
    const { wb, ws } = await download(deptX);
    const row = rowOf(ws, { empId: own } as Emp);
    ws.getRow(rowOf(ws, x1)).getCell(20).value = 'Day 8-20'; // 2026-09-18, somebody else
    ws.getRow(row).getCell(21).value = 'Day 8-20';
    const file = await toBuf(wb);
    expect((await upload(file, deptX, mgrX.token)).body).toEqual({ applied: false, errors: [{ row, col: 21, code: 'own_roster' }] });
    expect(await overrideOf(x1, '2026-09-18')).toBeUndefined();
    expect((await upload(file, deptX)).body).toMatchObject({ applied: true, changed: 2 });
    await owner.query('DELETE FROM attendance_employees WHERE id = $1', [own]);
  });

  it('reports every bad cell with row and column and applies nothing', async () => {
    const { wb, ws } = await download(deptX);
    const before = await overrideCount(adminA.orgId);
    ws.getRow(rowOf(ws, x1)).getCell(10).value = 'Day 8-20'; // a good cell next to bad ones: still not applied
    ws.getRow(rowOf(ws, x1)).getCell(11).value = 'Midnight Special';
    ws.getRow(rowOf(ws, x2)).getCell(12).value = 'Day 8-21';
    const r = await upload(await toBuf(wb), deptX);
    expect(r.status).toBe(200);
    expect(r.body.applied).toBe(false);
    expect(r.body.errors).toEqual(expect.arrayContaining([
      { row: rowOf(ws, x1), col: 11, code: 'unknown_shift' },
      { row: rowOf(ws, x2), col: 12, code: 'unknown_shift' },
    ]));
    expect(r.body.errors).toHaveLength(2);
    expect(await overrideCount(adminA.orgId)).toBe(before);
  });

  it('refuses a file of another month, a bad employee id, a duplicate row and a file that is not a workbook', async () => {
    const { wb, ws } = await download(deptX);
    ws.getRow(1).getCell(5).value = '2026-10-03';
    const month = await upload(await toBuf(wb), deptX);
    expect(month.body.applied).toBe(false);
    expect(month.body.errors).toEqual([{ row: 1, col: 5, code: 'bad_header' }]);

    const w2 = await download(deptX);
    const x1Row = rowOf(w2.ws, x1);
    w2.ws.getRow(x1Row).getCell(1).value = 'not-an-id';
    w2.ws.addRow([x2.empId]);
    w2.ws.addRow([x2.empId]);
    const bad = await upload(await toBuf(w2.wb), deptX);
    expect(bad.body.errors).toEqual(expect.arrayContaining([{ row: x1Row, col: 1, code: 'bad_employee_id' }, { row: w2.ws.rowCount, col: 1, code: 'duplicate_employee' }]));

    const junk = await upload(Buffer.from('this is not a workbook'), deptX);
    expect(junk.body).toEqual({ applied: false, errors: [{ row: 0, col: 0, code: 'bad_file' }] });
  });

  it('rejects an employee of another department or another organization, and applies nothing', async () => {
    const { wb, ws } = await download(deptX);
    const foreign = await mkEmp(null, slugB);
    const before = await overrideCount(adminA.orgId);
    const a = ws.addRow([y1.empId, 'Y person']);
    a.getCell(3).value = 'Day 8-20';
    const b = ws.addRow([foreign.empId, 'Other org']);
    b.getCell(3).value = 'Day 8-20';
    ws.getRow(rowOf(ws, x1)).getCell(13).value = 'Day 8-20';
    const r = await upload(await toBuf(wb), deptX);
    expect(r.body.applied).toBe(false);
    expect(r.body.errors).toEqual([{ row: a.number, col: 1, code: 'unknown_employee' }, { row: b.number, col: 1, code: 'unknown_employee' }]);
    expect(await overrideCount(adminA.orgId)).toBe(before);
    expect(await overrideCount(foreign.actor.orgId)).toBe(0);
  });

  it('refuses a file over the size cap and a file with too many rows', async () => {
    const big = await raw('POST', `/shifts/roster-import?month=${MONTH}&departmentId=${deptX}`, adminA.token, Buffer.alloc(256 * 1024 + 10));
    expect(big.status).toBe(413);
    const { wb, ws } = await download(deptX);
    for (let i = 0; i < 520; i++) ws.addRow([crypto.randomUUID()]);
    const many = await upload(await toBuf(wb), deptX);
    expect(many.body.applied).toBe(false);
    expect(many.body.errors[0].code).toBe('too_many_rows');
    expect((await raw('POST', `/shifts/roster-import?month=2026-13&departmentId=${deptX}`, adminA.token, Buffer.alloc(10))).status).toBe(400);
  });
});

// --- swaps ---------------------------------------------------------------------------------------------------

const S = (method: string, path: string, token: string | null, body?: unknown) => call(method, `/swaps${path}`, token, body);
const swapState = async (id: string) => (await owner.query('SELECT state FROM attendance_shift_swaps WHERE id = $1', [id])).rows[0].state as string;

describe('shift swaps', () => {
  /** Two colleagues of department X with a published September 2026 roster: A works the 21st (B off), B works the 22nd (A off). */
  async function pair() {
    const A = await mkEmp(deptX);
    const B = await mkEmp(deptX);
    await setDay(A, '2026-09-21', dayType);
    await setDay(B, '2026-09-21', null);
    await setDay(A, '2026-09-22', null);
    await setDay(B, '2026-09-22', nightType);
    await sh('POST', `/roster/2026-09/publish?departmentId=${deptX}`, mgrX.token);
    return { A, B };
  }
  const ask = (A: Emp, B: Emp, ra = '2026-09-21', pb = '2026-09-22') => S('POST', '', A.actor.token, { partnerId: B.empId, requesterDay: ra, partnerDay: pb, reason: 'family' });

  it('full flow: request, partner accepts, manager approves; both plans change at once, are logged and both are told', async () => {
    const { A, B } = await pair();
    const r = await ask(A, B);
    expect(r.status).toBe(201);
    const id = r.body.id as string;
    expect(await swapState(id)).toBe('pending_partner');
    const bList = (await S('GET', '', B.actor.token)).body.items;
    expect(bList).toEqual([expect.objectContaining({ id, incoming: true, mine: false, canDecide: false, requesterDay: '2026-09-21', partnerDay: '2026-09-22' })]);
    expect((await S('GET', '', A.actor.token)).body.items[0]).toMatchObject({ id, mine: true, incoming: false });
    expect((await S('POST', `/${id}/decision`, mgrX.token, { decision: 'approve' })).status).toBe(409); // the partner has not answered
    expect((await S('POST', `/${id}/partner`, A.actor.token, { decision: 'accept' })).status).toBe(404); // only the partner
    expect((await S('POST', `/${id}/partner`, B.actor.token, { decision: 'accept' })).body.state).toBe('pending_manager');
    expect((await S('GET', '', mgrX.token)).body.items.find((x: any) => x.id === id)).toMatchObject({ canDecide: true });
    expect((await S('POST', `/${id}/decision`, A.actor.token, { decision: 'approve' })).status).toBe(403); // an employee decides nothing
    expect((await S('POST', `/${id}/decision`, mgrY.token, { decision: 'approve' })).status).toBe(403); // a manager of another department
    expect((await S('POST', `/${id}/decision`, mgrX.token, { decision: 'approve', note: 'ok' })).body.state).toBe('approved');
    expect((await overrideOf(A, '2026-09-21'))?.shift_type_id).toBeNull();
    expect((await overrideOf(B, '2026-09-21'))?.shift_type_id).toBe(dayType);
    expect((await overrideOf(A, '2026-09-22'))?.shift_type_id).toBe(nightType);
    expect((await overrideOf(B, '2026-09-22'))?.shift_type_id).toBeNull();
    const plan = (await sh('GET', '/my-plan?from=2026-09-21&to=2026-09-22', A.actor.token)).body.days;
    expect(plan.map((d: any) => d.shiftName)).toEqual([null, 'Night 20-8']);
    const log = await owner.query("SELECT employee_id, month, notified_at FROM attendance_roster_changes WHERE org_id = $1 AND detail LIKE 'swap %' AND employee_id = ANY($2)", [A.actor.orgId, [A.empId, B.empId]]);
    expect(log.rowCount).toBe(2);
    expect(log.rows.every((x) => x.notified_at !== null && x.month === '2026-09')).toBe(true);
    const notices = (await hr.notices(A.actor.user)).items;
    expect(notices.filter((n) => n.kind === 'swap').map((n) => n.day).sort()).toEqual(['2026-09-21', '2026-09-22']);
    expect((await hr.notices(B.actor.user)).items.filter((n) => n.kind === 'swap')).toHaveLength(2);
    expect((await S('POST', `/${id}/decision`, mgrX.token, { decision: 'approve' })).status).toBe(409); // already decided
    const audit = await owner.query("SELECT action FROM audit_log WHERE org_id = $1 AND action LIKE 'attendance.shift_swap.%'", [A.actor.orgId]);
    expect(audit.rows.map((x) => x.action)).toEqual(expect.arrayContaining(['attendance.shift_swap.create', 'attendance.shift_swap.accept', 'attendance.shift_swap.approve']));
  });

  it('a single day: the two colleagues exchange that day, and an administrator may decide', async () => {
    const A = await mkEmp(deptX);
    const B = await mkEmp(deptX);
    await setDay(A, '2026-09-23', dayType);
    await setDay(B, '2026-09-23', nightType);
    await sh('POST', `/roster/2026-09/publish?departmentId=${deptX}`, mgrX.token);
    const id = (await ask(A, B, '2026-09-23', '2026-09-23')).body.id as string;
    await S('POST', `/${id}/partner`, B.actor.token, { decision: 'accept' });
    expect((await S('POST', `/${id}/decision`, adminA.token, { decision: 'approve' })).body.state).toBe('approved');
    expect((await overrideOf(A, '2026-09-23'))?.shift_type_id).toBe(nightType);
    expect((await overrideOf(B, '2026-09-23'))?.shift_type_id).toBe(dayType);
  });

  it('decline, reject and cancel end the swap and change nothing', async () => {
    const { A, B } = await pair();
    const declined = (await ask(A, B)).body.id as string;
    expect((await S('POST', `/${declined}/partner`, B.actor.token, { decision: 'decline' })).body.state).toBe('declined');
    expect((await S('POST', `/${declined}/partner`, B.actor.token, { decision: 'accept' })).status).toBe(409);
    const rejected = (await ask(A, B)).body.id as string; // a declined swap does not block asking again
    await S('POST', `/${rejected}/partner`, B.actor.token, { decision: 'accept' });
    expect((await S('POST', `/${rejected}/decision`, mgrX.token, { decision: 'reject', note: 'no' })).body.state).toBe('rejected');
    expect((await S('GET', '', A.actor.token)).body.items.find((x: any) => x.id === rejected)).toMatchObject({ state: 'rejected', note: 'no' });
    const cancelled = (await ask(A, B)).body.id as string;
    expect((await S('POST', `/${cancelled}/cancel`, B.actor.token)).status).toBe(404); // only the requester cancels
    expect((await S('POST', `/${cancelled}/cancel`, A.actor.token)).body.state).toBe('cancelled');
    expect((await overrideOf(A, '2026-09-21'))?.shift_type_id).toBe(dayType);
    expect((await overrideOf(B, '2026-09-22'))?.shift_type_id).toBe(nightType);
  });

  it('refuses: another department, yourself, a started day, a day without a plan, a mismatching pair, a second identical request', async () => {
    const { A, B } = await pair();
    const other = await mkEmp(deptY);
    expect((await ask(A, other)).body.code).toBe('not_same_department');
    expect((await S('POST', '', A.actor.token, { partnerId: A.empId, requesterDay: '2026-09-21', partnerDay: '2026-09-22' })).status).toBe(400);
    expect((await S('POST', '', A.actor.token, { partnerId: crypto.randomUUID(), requesterDay: '2026-09-21', partnerDay: '2026-09-22' })).status).toBe(404);
    expect((await ask(A, B, '2026-09-10', '2026-09-22')).body.code).toBe('day_started'); // today has started
    expect((await ask(A, B, '2026-09-21', '2026-09-09')).body.code).toBe('day_started');
    expect((await ask(A, B, '2026-09-21', '2026-09-24')).body.code).toBe('no_plan'); // nothing is planned on the 24th
    expect((await ask(A, B, '2026-09-22', '2026-09-21')).body.code).toBe('plan_mismatch'); // A is off on the 22nd
    expect((await ask(A, B)).status).toBe(201);
    expect((await ask(A, B)).status).toBe(409);
    expect((await S('POST', '', A.actor.token, { partnerId: B.empId, requesterDay: '2026-09-21', partnerDay: '2026-09-22', extra: 1 })).status).toBe(400);
    expect((await S('POST', '', plain.token, { partnerId: B.empId, requesterDay: '2026-09-21', partnerDay: '2026-09-22' })).status).toBe(403); // not an employee
    const colleagues = (await S('GET', '/colleagues', A.actor.token)).body.items.map((x: any) => x.id);
    expect(colleagues).toContain(B.empId);
    expect(colleagues).not.toContain(other.empId);
  });

  it('an unpublished month cannot be swapped, and a plan changed after the request fails the approval', async () => {
    const A = await mkEmp(deptX);
    const B = await mkEmp(deptX);
    await setDay(A, '2026-12-07', dayType);
    await setDay(B, '2026-12-07', null);
    await setDay(A, '2026-12-08', null);
    await setDay(B, '2026-12-08', nightType);
    expect((await ask(A, B, '2026-12-07', '2026-12-08')).body.code).toBe('no_plan'); // December is a draft
    const { A: A2, B: B2 } = await pair();
    const id = (await ask(A2, B2)).body.id as string;
    await S('POST', `/${id}/partner`, B2.actor.token, { decision: 'accept' });
    await setDay(B2, '2026-09-22', null); // the manager changed the roster meanwhile
    expect((await S('POST', `/${id}/decision`, mgrX.token, { decision: 'approve' })).body.code).toBe('plan_mismatch');
    expect(await swapState(id)).toBe('pending_manager');
  });

  it('keeps the shifts they agreed on: other hours by the time of approval need a new question', async () => {
    const { A, B } = await pair();
    const id = (await ask(A, B)).body.id as string;
    const seen = (await S('GET', '', B.actor.token)).body.items.find((x: any) => x.id === id);
    expect(seen.requesterShift).toMatchObject({ name: 'Day 8-20', start: '2026-09-21T03:00:00.000Z' });
    expect(seen.partnerShift).toMatchObject({ name: 'Night 20-8' });
    await S('POST', `/${id}/partner`, B.actor.token, { decision: 'accept' });
    await setDay(B, '2026-09-22', dayType); // still a shift, but another one
    expect((await S('POST', `/${id}/decision`, mgrX.token, { decision: 'approve' })).body.code).toBe('plan_changed');
    await setDay(B, '2026-09-22', nightType);
    expect((await S('POST', `/${id}/decision`, mgrX.token, { decision: 'approve' })).body.state).toBe('approved');
  });

  it('the colleague is told about a request, and the requester about a refusal', async () => {
    const { A, B } = await pair();
    const kinds = async (e: Emp) => (await hr.notices(e.actor.user)).items.map((n) => `${n.kind} ${n.day}`);
    const id = (await ask(A, B)).body.id as string;
    expect(await kinds(B)).toContain('swap_request 2026-09-22');
    await S('POST', `/${id}/partner`, B.actor.token, { decision: 'decline' });
    expect(await kinds(A)).toContain('swap_refused 2026-09-21');
  });

  it('a swap expires once its first day has started, for every action', async () => {
    const { A, B } = await pair();
    const id = (await ask(A, B)).body.id as string;
    const late = new SwapsService(pool, { now: () => new Date('2026-09-21T03:00:00Z') }); // 08:00 on the 21st in Tashkent
    expect((await late.list(A.actor.user)).items.find((x) => x.id === id)?.state).toBe('expired');
    expect(await swapState(id)).toBe('expired');
    await expect(late.partnerDecide(B.actor.user, id, 'accept')).rejects.toMatchObject({ status: 409, extra: { code: 'expired' } });
    const id2 = (await ask(A, B)).body.id as string;
    await S('POST', `/${id2}/partner`, B.actor.token, { decision: 'accept' });
    await expect(late.decide(mgrX.user, id2, 'approve', '')).rejects.toMatchObject({ status: 409, extra: { code: 'expired' } });
    await expect(late.cancel(A.actor.user, id2)).rejects.toMatchObject({ status: 409 });
  });

  it('is isolated per organization', async () => {
    const { A, B } = await pair();
    const id = (await ask(A, B)).body.id as string;
    await S('POST', `/${id}/partner`, B.actor.token, { decision: 'accept' });
    expect((await S('POST', `/${id}/decision`, adminB.token, { decision: 'approve' })).status).toBe(404);
    expect((await S('POST', `/${id}/partner`, adminB.token, { decision: 'decline' })).status).toBe(403); // not an employee there
    const eB = await mkEmp(null, slugB);
    expect((await S('GET', '', eB.actor.token)).body.items).toEqual([]);
    expect((await S('POST', '', eB.actor.token, { partnerId: B.empId, requesterDay: '2026-09-21', partnerDay: '2026-09-22' })).status).toBe(404);
    expect(await swapState(id)).toBe('pending_manager');
  });
});

// --- notices -------------------------------------------------------------------------------------------------

describe('roster change notices job', () => {
  it('turns organization-wide and employee changes into notices once, only for the people affected', async () => {
    const month = '2027-02';
    const eveType = (await sh('POST', '/types', adminA.token, { name: `Eve ${uniq()}`, start: '16:00', end: '23:00' })).body.id as string;
    const pattern = (await sh('POST', '/patterns', adminA.token, { name: `Eve pattern ${uniq()}`, days: [eveType, null] })).body.id as string;
    const users = await mkEmp(deptX);
    const users2 = await mkEmp(deptX);
    const unaffected = await mkEmp(deptX);
    const unpublished = await mkEmp(deptY);
    const direct = await mkEmp(deptX);
    for (const e of [users, users2, unpublished]) await sh('POST', '/assignments', adminA.token, { employeeId: e.empId, patternId: pattern, startDate: `${month}-01`, endDate: null });
    await sh('POST', `/roster/${month}/publish?departmentId=${deptX}`, adminA.token);
    // after publication: an organization-wide edit and one override
    expect((await sh('PUT', `/types/${eveType}`, adminA.token, { name: `Eve moved ${uniq()}`, start: '17:00', end: '23:00', breakMinutes: 0, graceMinutes: 0 })).status).toBe(200);
    expect((await setDay(direct, `${month}-10`, dayType)).status).toBe(200);
    const job = new RosterNoticesJob(pool, { now: () => NOW, onlyOrgs: [adminA.orgId] });
    const before = await owner.query('SELECT count(*)::int AS n FROM attendance_roster_changes WHERE org_id = $1 AND notified_at IS NULL', [adminA.orgId]);
    expect(before.rows[0].n).toBeGreaterThan(0);
    const first = await job.runOnce();
    expect(first.skipped).toBe(false);
    const notified = async (e: Emp) => (await owner.query("SELECT day::text AS day FROM attendance_notices WHERE employee_id = $1 AND kind = 'roster_change'", [e.empId])).rows;
    expect(await notified(users)).toEqual([{ day: '2026-09-10' }]);
    expect(await notified(users2)).toHaveLength(1);
    expect(await notified(direct)).toHaveLength(1);
    expect(await notified(unaffected)).toEqual([]); // nothing assigned
    expect(await notified(unpublished)).toEqual([]); // its department is not published
    expect((await owner.query('SELECT count(*)::int AS n FROM attendance_roster_changes WHERE org_id = $1 AND notified_at IS NULL', [adminA.orgId])).rows[0].n).toBe(0);
    const total = async () => Number((await owner.query("SELECT count(*) FROM attendance_notices WHERE org_id = $1 AND kind = 'roster_change'", [adminA.orgId])).rows[0].count);
    const n1 = await total();
    expect((await job.runOnce()).notified).toBe(0);
    expect(await total()).toBe(n1);
    // the employee sees it; once read, a later change the same day makes it unread again
    const items = (await hr.notices(users.actor.user)).items;
    expect(items).toEqual([expect.objectContaining({ kind: 'roster_change', day: '2026-09-10' })]);
    await hr.readNotice(users.actor.user, items[0]!.id);
    expect((await hr.notices(users.actor.user)).items).toEqual([]);
    await sh('PUT', `/patterns/${pattern}`, adminA.token, { name: `Eve pattern 2 ${uniq()}`, days: [eveType, null, null] });
    await job.runOnce();
    expect((await hr.notices(users.actor.user)).items).toHaveLength(1);
    expect(await notified(users)).toHaveLength(1); // still one notice for the day
  });

  it('two runs at once notify once (advisory lock) and another organization is untouched', async () => {
    const e = await mkEmp(deptX);
    await sh('POST', `/roster/2027-03/publish?departmentId=${deptX}`, adminA.token);
    await setDay(e, '2027-03-05', dayType);
    const job = new RosterNoticesJob(pool, { now: () => NOW, onlyOrgs: [adminA.orgId] });
    await Promise.all([job.runOnce(), job.runOnce()]);
    expect((await owner.query("SELECT count(*)::int AS n FROM attendance_notices WHERE employee_id = $1 AND kind = 'roster_change'", [e.empId])).rows[0].n).toBe(1);
    const other = await mkEmp(null, slugB);
    expect((await owner.query('SELECT count(*)::int AS n FROM attendance_notices WHERE employee_id = $1', [other.empId])).rows[0].n).toBe(0);
  });
});
