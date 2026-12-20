import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool, type PoolClient } from 'pg';
import ExcelJS from 'exceljs';
import { loadConfig } from '../src/config.js';
import { AuthGuard, POOL, VERIFIER } from '../src/auth/auth.guard.js';
import type { Identity } from '../src/auth/jwt.js';
import { AdminGuard } from '../src/admin/admin.controller.js';
import { TimesheetController } from '../src/attendance/timesheet.controller.js';
import { guardText, monthDates } from '../src/attendance/timesheet.service.js';
import { withTenant } from '../src/db/tenant.js';

// Integration: the monthly timesheet export over real HTTP against real Postgres (RLS). Month under test: 2026-03, Asia/Tashkent.
// March 2026 has 22 weekdays; Sundays are 1, 8, 15, 22, 29; Saturdays are 7, 14, 21, 28.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 6 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `tsh-a-${sfx}`;
const slugB = `tsh-b-${sfx}`;
const MONTH = '2026-03';

const fakeVerifier = async (token: string): Promise<Identity> => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Identity;

@Module({
  controllers: [TimesheetController],
  providers: [{ provide: POOL, useValue: pool }, { provide: VERIFIER, useValue: fakeVerifier }, AuthGuard, AdminGuard],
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
async function get(path: string, token: string | null) {
  const res = await fetch(`${base}/v1/admin/attendance/timesheet${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, buf, text: buf.toString('utf8'), headers: res.headers };
}
const auditRows = async (orgId: string) => (await owner.query("SELECT action, target FROM audit_log WHERE org_id = $1 AND action = 'attendance.timesheet.export' ORDER BY id", [orgId])).rows as Array<{ action: string; target: string }>;

/** RFC 4180 parser for the test: quoted fields, doubled quotes, CRLF records. */
function parseCsv(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(field);
      out.push(row);
      row = [];
      field = '';
      i++;
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    out.push(row);
  }
  return out;
}

/** Runs fn as the org (RLS on), so fixtures go through the same policy as the app. */
const inOrg = <T>(orgId: string, fn: (c: PoolClient) => Promise<T>) => withTenant(pool, orgId, fn);

let adminA: Actor, memberA: Actor, adminB: Actor;
let deptId = '';
let emp1 = '';
let emp2 = '';
const WEEKLY = { '1': { start: '09:00', end: '18:00' }, '2': { start: '09:00', end: '18:00' }, '3': { start: '09:00', end: '18:00' }, '4': { start: '09:00', end: '18:00' }, '5': { start: '09:00', end: '18:00' } };
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+05:00`);

beforeAll(async () => {
  app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  adminA = await mkUser(slugA, `tsa-${sfx}`, 'org_admin');
  memberA = await mkUser(slugA, `tsm-${sfx}`, 'member');
  adminB = await mkUser(slugB, `tsb-${sfx}`, 'org_admin');

  // Every employee has an account; the names matter to the export (a comma, a formula).
  const person = async (sub: string, name: string) => (await pool.query('SELECT user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slugA, slugA, `${sub}-${sfx}`, `${sub}-${sfx}@t.local`, name, 'member'])).rows[0].user_id as string;
  const user1 = await person('ts-e1', 'Test, Alisher');
  const user2 = await person('ts-e2', '=HYPERLINK("a,b")');

  // Org A: one schedule (weekdays 09:00-18:00, lunch 13:00-14:00, 10 min grace), one department, two employees.
  await inOrg(adminA.orgId, async (c) => {
    const sch = (await c.query("INSERT INTO attendance_schedules (org_id, name, weekly, lunch_start, lunch_end, grace_minutes) VALUES ($1, $2, $3, '13:00', '14:00', 10) RETURNING id", [adminA.orgId, `Office-${sfx}`, JSON.stringify(WEEKLY)])).rows[0].id as string;
    deptId = (await c.query('INSERT INTO departments (org_id, name) VALUES ($1, $2) RETURNING id', [adminA.orgId, `Sales-${sfx}`])).rows[0].id as string;
    // Employee 1: scheduled, in the department. Name has a comma: the CSV must quote it.
    emp1 = (await c.query("INSERT INTO attendance_employees (org_id, user_id, department_id, schedule_id) VALUES ($1, $4, $2, $3) RETURNING id", [adminA.orgId, deptId, sch, user1])).rows[0].id as string;
    // Employee 2: no schedule, no department. Name is a formula-injection attempt.
    emp2 = (await c.query('INSERT INTO attendance_employees (org_id, user_id) VALUES ($1, $2) RETURNING id', [adminA.orgId, user2])).rows[0].id as string;

    const checkin = (emp: string, kind: 'in' | 'out', when: Date) => c.query('INSERT INTO attendance_checkins (org_id, employee_id, kind, at) VALUES ($1, $2, $3, $4)', [adminA.orgId, emp, kind, when]);
    // Mon 2 March: 08:55-18:30 -> on time, 20 min overtime, 515 min worked (lunch excluded).
    await checkin(emp1, 'in', at('2026-03-02', '08:55'));
    await checkin(emp1, 'out', at('2026-03-02', '18:30'));
    // Tue 3 March: 09:20-17:00 -> late by 10 min, 400 min worked.
    await checkin(emp1, 'in', at('2026-03-03', '09:20'));
    await checkin(emp1, 'out', at('2026-03-03', '17:00'));
    // Wed 4 March: arrival only -> unclosed.
    await checkin(emp1, 'in', at('2026-03-04', '09:00'));
    // Employee 2 on Mon 2 March: 09:00-17:00 with no schedule -> unscheduled ("-"), 480 min worked.
    await checkin(emp2, 'in', at('2026-03-02', '09:00'));
    await checkin(emp2, 'out', at('2026-03-02', '17:00'));

    const sick = (await c.query("INSERT INTO attendance_absence_types (org_id, name, paid) VALUES ($1, 'Sick leave', true) RETURNING id", [adminA.orgId])).rows[0].id as string;
    // Approved sick leave on Fri 6 March (cell "SIC"); a pending absence on Mon 9 March does not count.
    await c.query(
      "INSERT INTO attendance_requests (org_id, employee_id, type, absence_type_id, from_at, to_at, state) VALUES ($1, $2, 'absence', $3, $4, $5, 'approved')",
      [adminA.orgId, emp1, sick, at('2026-03-06', '09:00'), at('2026-03-06', '18:00')],
    );
    await c.query("INSERT INTO attendance_requests (org_id, employee_id, type, absence_type_id, from_at, to_at, state) VALUES ($1, $2, 'absence', $3, $4, $5, 'pending')", [adminA.orgId, emp1, sick, at('2026-03-09', '09:00'), at('2026-03-09', '18:00')]);
  });

  // Org B: an employee that must never appear in org A's export.
  const orgBUser = (await pool.query('SELECT user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slugB, slugB, `ts-b-${sfx}`, `ts-b-${sfx}@t.local`, 'OrgB Person', 'member'])).rows[0].user_id as string;
  await inOrg(adminB.orgId, async (c) => {
    await c.query('INSERT INTO attendance_employees (org_id, user_id) VALUES ($1, $2)', [adminB.orgId, orgBUser]);
  });
});
afterAll(async () => {
  await app.close();
  await owner.query('DELETE FROM organizations WHERE slug = ANY($1)', [[slugA, slugB]]);
  await pool.end();
  await owner.end();
});

describe('access control', () => {
  it('a member gets 403, nobody gets in without a token', async () => {
    expect((await get(`?month=${MONTH}&format=csv`, memberA.token)).status).toBe(403);
    expect((await get(`?month=${MONTH}&format=csv`, null)).status).toBe(401);
  });
  it('a member download leaves no audit trace', async () => {
    await get(`?month=${MONTH}&format=csv`, memberA.token);
    expect((await auditRows(adminA.orgId)).filter((r) => r.target.startsWith(MONTH))).toHaveLength(0);
  });
});

describe('query validation', () => {
  it.each([
    ['missing month', 'format=csv'],
    ['month 13', 'month=2026-13&format=csv'],
    ['month 00', 'month=2026-00&format=csv'],
    ['short month', 'month=2026-3&format=csv'],
    ['day included', 'month=2026-03-01&format=csv'],
    ['text month', 'month=march&format=csv'],
    ['missing format', `month=${MONTH}`],
    ['pdf format', `month=${MONTH}&format=pdf`],
    ['bad department', `month=${MONTH}&format=csv&departmentId=not-a-uuid`],
  ])('refuses %s with 400', async (_label, q) => {
    expect((await get(`?${q}`, adminA.token)).status).toBe(400);
  });
});

describe('CSV', () => {
  it('is UTF-8 with a BOM, RFC 4180 quoting and the day codes from the schedule rules', async () => {
    const r = await get(`?month=${MONTH}&format=csv`, adminA.token);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/csv');
    expect(r.headers.get('content-disposition')).toBe(`attachment; filename="timesheet-${MONTH}.csv"`);
    expect(r.buf.subarray(0, 3).toString('hex')).toBe('efbbbf');
    const rows = parseCsv(r.text.slice(1));
    expect(rows[0]).toEqual(['Organization', expect.any(String)]);
    expect(rows[1]).toEqual(['Month', MONTH]);
    const header = rows.find((x) => x[0] === 'Employee')!;
    expect(header.slice(2, 33)).toEqual(monthDates(MONTH).map((d) => String(Number(d.slice(8)))));
    expect(header.slice(33)).toEqual(['Worked hours', 'Late minutes', 'Absent days', 'Overtime hours']);

    const e1 = rows.find((x) => x[0] === 'Test, Alisher')!;
    const cells = e1.slice(2, 33);
    expect(e1[1]).toBe(`Sales-${sfx}`);
    expect(cells[0]).toBe('-'); // Sunday
    expect(cells[1]).toBe('P'); // 2 March on time
    expect(cells[2]).toBe('L'); // 3 March late
    expect(cells[3]).toBe('U'); // 4 March no check-out
    expect(cells[4]).toBe('A'); // 5 March, nothing recorded
    expect(cells[5]).toBe('SIC'); // 6 March approved sick leave
    expect(cells[6]).toBe('-'); // Saturday
    expect(cells[8]).toBe('A'); // 9 March: pending absence does not count
    // 22 weekdays - 3 with events - 1 approved absence = 18 absent days.
    expect(e1.slice(33)).toEqual(['15.25', '10', '18', '0.33']);
  });

  it('escapes formula-like names and counts worked hours for an unscheduled employee', async () => {
    const rows = parseCsv((await get(`?month=${MONTH}&format=csv`, adminA.token)).text.slice(1));
    const e2 = rows.find((x) => x[0] === guardText('=HYPERLINK("a,b")'))!;
    expect(e2).toBeDefined();
    expect(e2[0]).toBe(`'=HYPERLINK("a,b")`);
    expect(new Set(e2.slice(2, 33))).toEqual(new Set(['-']));
    expect(e2.slice(33)).toEqual(['8', '0', '0', '0']);
    expect(guardText('-')).toBe('-');
    expect(guardText('+1')).toBe(`'+1`);
    expect(guardText('@a')).toBe(`'@a`);
  });

  it('lists only the org own employees and filters by department', async () => {
    const all = (await get(`?month=${MONTH}&format=csv`, adminA.token)).text;
    expect(all).not.toContain('OrgB Person');
    const onlyDept = parseCsv((await get(`?month=${MONTH}&format=csv&departmentId=${deptId}`, adminA.token)).text.slice(1));
    expect(onlyDept.some((x) => x[0] === 'Test, Alisher')).toBe(true);
    expect(onlyDept.some((x) => (x[0] ?? '').startsWith("'=HYPERLINK"))).toBe(false);
    const none = await get(`?month=${MONTH}&format=csv&departmentId=00000000-0000-4000-8000-000000000000`, adminA.token);
    expect(none.status).toBe(200);
    expect(none.text).not.toContain('Test, Alisher');
    expect((await get(`?month=${MONTH}&format=csv`, adminB.token)).text).not.toContain('Test, Alisher');
  });
});

describe('XLSX', () => {
  it('opens, has the same cell values and keeps formula-like text as text', async () => {
    const r = await get(`?month=${MONTH}&format=xlsx`, adminA.token);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('spreadsheetml');
    expect(r.headers.get('content-disposition')).toBe(`attachment; filename="timesheet-${MONTH}.xlsx"`);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.buf as unknown as ArrayBuffer); // exceljs types predate Node's generic Buffer
    const ws = wb.getWorksheet('Timesheet')!;
    let headerRow = 0;
    ws.eachRow((row, n) => {
      if (row.getCell(1).value === 'Employee') headerRow = n;
    });
    expect(headerRow).toBe(5);
    expect(ws.getCell(2, 2).value).toBe(MONTH);
    const find = (name: string) => {
      let found = 0;
      ws.eachRow((row, n) => {
        if (row.getCell(1).value === name) found = n;
      });
      return found;
    };
    const r1 = find('Test, Alisher');
    expect(ws.getCell(r1, 3 + 1).value).toBe('P'); // day 2
    expect(ws.getCell(r1, 3 + 2).value).toBe('L'); // day 3
    expect(ws.getCell(r1, 3 + 5).value).toBe('SIC'); // day 6
    expect(ws.getCell(r1, 34).value).toBe(15.25);
    expect(ws.getCell(r1, 35).value).toBe(10);
    expect(ws.getCell(r1, 36).value).toBe(18);
    expect(ws.getCell(r1, 37).value).toBe(0.33);
    const r2 = find(`'=HYPERLINK("a,b")`);
    expect(r2).toBeGreaterThan(0);
    expect(ws.getCell(r2, 1).type).not.toBe(ExcelJS.ValueType.Formula);
    expect(ws.getCell(r2, 34).value).toBe(8);
  });
});

describe('audit', () => {
  it('records each export with its month and format only', async () => {
    await get(`?month=${MONTH}&format=csv`, adminA.token);
    await get(`?month=${MONTH}&format=xlsx`, adminA.token);
    const targets = (await auditRows(adminA.orgId)).map((r) => r.target);
    expect(targets).toContain(`${MONTH}:csv`);
    expect(targets).toContain(`${MONTH}:xlsx`);
    expect(targets.join(' ')).not.toContain('Alisher');
  });
});

describe('approved corrections', () => {
  it('count like check-ins: the unclosed 4 March becomes present after an approved check-out correction', async () => {
    const out = new Date('2026-03-04T13:00:00Z'); // 18:00 in Tashkent
    const req = await owner.query(
      "INSERT INTO attendance_requests (org_id, employee_id, type, correction_kind, from_at, to_at, state) VALUES ($1, $2, 'correction', 'out', $3, $3, 'approved') RETURNING id",
      [adminA.orgId, emp1, out],
    );
    await owner.query('INSERT INTO attendance_corrections (org_id, request_id, employee_id, kind, at, decided_by) VALUES ($1, $2, $3, $4, $5, $6)', [adminA.orgId, req.rows[0].id, emp1, 'out', out, adminA.userId]);
    const rows = parseCsv((await get(`?month=${MONTH}&format=csv`, adminA.token)).text.slice(1));
    expect(rows.find((x) => x[0] === 'Test, Alisher')!.slice(2, 33)[3]).toBe('P');
  });
});
