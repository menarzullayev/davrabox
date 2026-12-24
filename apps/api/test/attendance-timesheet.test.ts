import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool, type PoolClient } from 'pg';
import ExcelJS from 'exceljs';
import { inflateSync } from 'node:zlib';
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
const slugC = `tsh-c-${sfx}`;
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

let adminA: Actor, memberA: Actor, adminB: Actor, adminC: Actor;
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
  adminC = await mkUser(slugC, `tsc-${sfx}`, 'org_admin');
  // Org C: 60 employees (the PDF runs over several pages) and one Cyrillic + Uzbek Latin name.
  // Every employee has an account (decision 166): users are inserted directly (no seat limit in this fixture).
  const names = [...Array.from({ length: 60 }, (_, i) => `Worker ${String(i + 1).padStart(2, '0')}`), 'Нодира G‘ulomova'];
  const userIds: string[] = [];
  for (const [i, name] of names.entries()) {
    const u = await owner.query("INSERT INTO users (org_id, external_sub, email, display_name, role) VALUES ($1, $2, $3, $4, 'member') RETURNING id", [adminC.orgId, `tsc-w${i}-${sfx}`, `tsc-w${i}-${sfx}@t.local`, name]);
    userIds.push(u.rows[0].id as string);
  }
  await inOrg(adminC.orgId, async (c) => {
    for (const [i, uid] of userIds.entries()) await c.query('INSERT INTO attendance_employees (org_id, user_id, display_name) VALUES ($1, $2, $3)', [adminC.orgId, uid, names[i]]);
  });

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
    // Mon 2 March: 08:55-18:30 -> on time; the departure (recorded before 2026-12-23) is ignored.
    await checkin(emp1, 'in', at('2026-03-02', '08:55'));
    await checkin(emp1, 'out', at('2026-03-02', '18:30'));
    // Tue 3 March: 09:20-17:00 -> late by 10 min.
    await checkin(emp1, 'in', at('2026-03-03', '09:20'));
    await checkin(emp1, 'out', at('2026-03-03', '17:00'));
    // Wed 4 March: arrival only -> present.
    await checkin(emp1, 'in', at('2026-03-04', '09:00'));
    // Employee 2 on Mon 2 March: came, with no schedule -> present, no hours.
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

  // Org A, third employee (no department, no schedule): a night shift 22:00-06:00 on 10 March, checked out 06:30 on 11 March, and a
  // short shift on Sunday 8 March, a public holiday (holiday work). Both come from published overrides (March is published org-wide).
  const user3 = await person('ts-e3', 'Night Worker');
  await inOrg(adminA.orgId, async (c) => {
    const night = (await c.query("INSERT INTO attendance_shift_types (org_id, name, start_time, end_time, break_minutes, grace_minutes) VALUES ($1, $2, '22:00', '06:00', 0, 0) RETURNING id", [adminA.orgId, `Night-${sfx}`])).rows[0].id as string;
    const short = (await c.query("INSERT INTO attendance_shift_types (org_id, name, start_time, end_time, break_minutes, grace_minutes) VALUES ($1, $2, '09:00', '13:00', 0, 0) RETURNING id", [adminA.orgId, `Short-${sfx}`])).rows[0].id as string;
    const emp3 = (await c.query('INSERT INTO attendance_employees (org_id, user_id) VALUES ($1, $2) RETURNING id', [adminA.orgId, user3])).rows[0].id as string;
    await c.query('INSERT INTO attendance_roster_months (org_id, month) VALUES ($1, $2)', [adminA.orgId, MONTH]);
    await c.query('INSERT INTO attendance_shift_overrides (org_id, employee_id, day, shift_type_id) VALUES ($1, $2, $3, $4), ($1, $2, $5, $6)', [adminA.orgId, emp3, '2026-03-10', night, '2026-03-08', short]);
    const checkin = (kind: 'in' | 'out', when: Date) => c.query('INSERT INTO attendance_checkins (org_id, employee_id, kind, at) VALUES ($1, $2, $3, $4)', [adminA.orgId, emp3, kind, when]);
    await checkin('in', at('2026-03-08', '08:55'));
    await checkin('out', at('2026-03-08', '13:00'));
    await checkin('in', at('2026-03-10', '22:00'));
    await checkin('out', at('2026-03-11', '06:30'));
  });

  // Org B: an employee that must never appear in org A's export.
  const orgBUser = (await pool.query('SELECT user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slugB, slugB, `ts-b-${sfx}`, `ts-b-${sfx}@t.local`, 'OrgB Person', 'member'])).rows[0].user_id as string;
  await inOrg(adminB.orgId, async (c) => {
    await c.query('INSERT INTO attendance_employees (org_id, user_id) VALUES ($1, $2)', [adminB.orgId, orgBUser]);
  });
});
afterAll(async () => {
  await app.close();
  await owner.query('DELETE FROM organizations WHERE slug = ANY($1)', [[slugA, slugB, slugC]]);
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
    ['docx format', `month=${MONTH}&format=docx`],
    ['bad department', `month=${MONTH}&format=csv&departmentId=not-a-uuid`],
    ['unknown language', `month=${MONTH}&format=csv&lang=de`],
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
    expect(rows[0]).toEqual(['Organisation', expect.any(String)]);
    expect(rows[1]).toEqual(['Month', MONTH]);
    const header = rows.find((x) => x[0] === 'Employee')!;
    expect(header.slice(2, 33)).toEqual(monthDates(MONTH).map((d) => String(Number(d.slice(8)))));
    expect(header.slice(33)).toEqual(['Days at work', 'Late minutes', 'Absent days', 'Leave days', 'Work hours', 'Planned hours', 'Night hours', 'Holiday hours']);

    const e1 = rows.find((x) => x[0] === 'Test, Alisher')!;
    const cells = e1.slice(2, 33);
    expect(e1[1]).toBe(`Sales-${sfx}`);
    expect(cells[0]).toBe('-'); // Sunday
    expect(cells[1]).toBe('P'); // 2 March on time
    expect(cells[2]).toBe('L'); // 3 March late
    expect(cells[3]).toBe('P'); // 4 March
    expect(cells[4]).toBe('A'); // 5 March, nothing recorded
    expect(cells[5]).toBe('SIC'); // 6 March approved sick leave
    expect(cells[6]).toBe('-'); // Saturday
    expect(cells[8]).toBe('A'); // 9 March: pending absence does not count
    // 22 weekdays - 3 with events - 1 approved absence = 18 absent days. Planned: 22 weekdays x 8 h (9-18 minus 1 h lunch) = 176 h.
    // No night or holiday hours; one leave day (6 March).
    expect(e1.slice(33)).toEqual(['3', '10', '18', '1', '24', '176', '0', '0']);
  });

  it('escapes formula-like names and counts the days of an unscheduled employee', async () => {
    const rows = parseCsv((await get(`?month=${MONTH}&format=csv`, adminA.token)).text.slice(1));
    const e2 = rows.find((x) => x[0] === guardText('=HYPERLINK("a,b")'))!;
    expect(e2).toBeDefined();
    expect(e2[0]).toBe(`'=HYPERLINK("a,b")`);
    expect(new Set(e2.slice(2, 33))).toEqual(new Set(['-', 'P']));
    // No schedule at all: 2 March is a day at work, but there are no scheduled hours to count.
    expect(e2.slice(33)).toEqual(['1', '0', '0', '0', '0', '0', '0', '0']);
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

describe('language of the file (lang=uz|en|ru)', () => {
  it('writes the CSV headers in Uzbek and Russian, English by default, with the same data', async () => {
    const uz = parseCsv((await get(`?month=${MONTH}&format=csv&lang=uz`, adminA.token)).text.slice(1));
    expect(uz[0]![0]).toBe('Tashkilot');
    expect(uz[1]).toEqual(['Oy', MONTH]);
    const uzHead = uz.find((x) => x[0] === 'Xodim')!;
    expect(uzHead[1]).toBe('Bo‘lim');
    expect(uzHead.slice(33)).toEqual(['Kelgan kunlar', 'Kechikish (daq.)', 'Kelmagan kunlar', 'Sababli kunlar', 'Ish soati', 'Reja soat', 'Tungi soat', 'Bayram soat']);
    const ru = parseCsv((await get(`?month=${MONTH}&format=csv&lang=ru`, adminA.token)).text.slice(1));
    expect(ru.find((x) => x[0] === 'Сотрудник')![1]).toBe('Отдел');
    const en = parseCsv((await get(`?month=${MONTH}&format=csv&lang=en`, adminA.token)).text.slice(1));
    expect(en.some((x) => x[0] === 'Employee')).toBe(true);
    const row = (rows: string[][]) => rows.find((x) => x[0] === 'Test, Alisher')!;
    expect(row(uz)).toEqual(row(en));
    expect(row(ru)).toEqual(row(en));
  });

  it('names the XLSX sheet and its header row in the requested language', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await get(`?month=${MONTH}&format=xlsx&lang=ru`, adminA.token)).buf as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    expect(ws.name).toBe('Табель');
    let found = false;
    ws.eachRow((r) => {
      if (r.getCell(1).value === 'Сотрудник') found = true;
    });
    expect(found).toBe(true);
  });

  it('format=json gives the on-screen grid: days, rows with codes and totals, the departments; members get 403', async () => {
    const r = await get(`?month=${MONTH}&format=json`, adminA.token);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('application/json');
    expect(r.headers.get('cache-control')).toBe('no-store');
    const sheet = JSON.parse(r.text);
    expect(sheet.month).toBe(MONTH);
    expect(sheet.days).toHaveLength(31);
    const e1 = sheet.rows.find((x: { employee: string }) => x.employee === 'Test, Alisher');
    expect(e1.cells.slice(0, 6)).toEqual(['-', 'P', 'L', 'P', 'A', 'SIC']);
    expect(e1.leaves).toEqual({ 6: 'Sick leave' });
    expect(e1.absentDays).toBe(18);
    expect(sheet.departments).toEqual(expect.arrayContaining([{ id: deptId, name: `Sales-${sfx}` }]));
    const dept = JSON.parse((await get(`?month=${MONTH}&format=json&departmentId=${deptId}`, adminA.token)).text);
    expect(dept.departmentName).toBe(`Sales-${sfx}`);
    expect(dept.rows.every((x: { department: string }) => x.department === `Sales-${sfx}`)).toBe(true);
    expect((await get(`?month=${MONTH}&format=json`, memberA.token)).status).toBe(403);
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
    expect(ws.getCell(r1, 3 + 1).value).toBe('✓'); // day 2
    expect(ws.getCell(r1, 3 + 2).value).toBe('L'); // day 3
    expect(ws.getCell(r1, 3 + 5).value).toBe('E'); // day 6
    expect(ws.getCell(r1, 34).value).toBe(3);
    expect(ws.getCell(r1, 35).value).toBe(10);
    expect(ws.getCell(r1, 36).value).toBe(18);
    expect(ws.getCell(r1, 37).value).toBe(1);
    expect(ws.getCell(r1, 38).value).toBe(24); // work hours
    expect(ws.getCell(r1, 39).value).toBe(176); // planned
    expect(ws.getCell(r1, 40).value).toBe(0); // night
    expect(ws.getCell(r1, 41).value).toBe(0); // holiday
    const r2 = find(`'=HYPERLINK("a,b")`);
    expect(r2).toBeGreaterThan(0);
    expect(ws.getCell(r2, 1).type).not.toBe(ExcelJS.ValueType.Formula);
    expect(ws.getCell(r2, 34).value).toBe(1);
    expect(ws.getCell(r2, 38).value).toBe(0); // no schedule: no hours
    const r3 = find('Night Worker');
    expect(r3).toBeGreaterThan(0);
    expect(ws.getCell(r3, 34).value).toBe(2);
    expect(ws.getCell(r3, 38).value).toBe(12);
    expect(ws.getCell(r3, 39).value).toBe(12);
    expect(ws.getCell(r3, 40).value).toBe(8);
    expect(ws.getCell(r3, 41).value).toBe(4);
  });
});

/** Test-only PDF reader: inflates the streams and decodes glyph codes through the ToUnicode map pdfkit writes (one font per document). */
function pdfStreams(pdf: Buffer): Buffer[] {
  const out: Buffer[] = [];
  let i = 0;
  for (let s = pdf.indexOf('stream', 0, 'latin1'); s >= 0; s = pdf.indexOf('stream', i, 'latin1')) {
    if (pdf.subarray(s - 3, s).toString('latin1') === 'end') {
      i = s + 6;
      continue;
    }
    let start = s + 6;
    if (pdf[start] === 0x0d) start++;
    if (pdf[start] === 0x0a) start++;
    const end = pdf.indexOf('endstream', start, 'latin1');
    try {
      out.push(inflateSync(pdf.subarray(start, end)));
    } catch {
      // Not flate-compressed (not text): skip.
    }
    i = end + 9;
  }
  return out;
}
const fromUtf16 = (hex: string) => String.fromCharCode(...(hex.match(/.{4}/g) ?? []).map((h) => parseInt(h, 16)));
/** Text per page content stream, in document order of the streams. */
function pdfTexts(pdf: Buffer): { pages: number; texts: string[] } {
  const streams = pdfStreams(pdf);
  const map = new Map<string, string>();
  for (const s of streams) {
    const body = s.toString('latin1');
    if (!body.includes('beginbfrange')) continue;
    for (const m of body.matchAll(/<([0-9a-f]{4})> <([0-9a-f]{4})> \[([^\]]*)\]/gi)) {
      const start = parseInt(m[1]!, 16);
      // One entry per glyph, in code order; an entry can hold several UTF-16 units (ligatures such as ff): <0066 0066>.
      [...m[3]!.matchAll(/<([0-9a-f ]+)>/gi)].forEach((v, k) => map.set((start + k).toString(16).padStart(4, '0'), fromUtf16(v[1]!.replace(/ /g, ''))));
    }
  }
  // pdfkit shows text as [<glyph> kern <glyph> ...] TJ with 4 hex digits per glyph (2-byte codespace).
  const glyphText = (arr: string) => [...arr.matchAll(/<([0-9a-f]+)>/gi)].map((h) => (h[1]!.match(/.{4}/g) ?? []).map((g) => map.get(g.toLowerCase()) ?? '\uFFFD').join('')).join('');
  const texts = streams
    .filter((s) => s.toString('latin1').includes('TJ'))
    .map((s) => [...s.toString('latin1').matchAll(/\[([^\]]*)\]\s*TJ/g)].map((m) => glyphText(m[1]!)).join('\n'));
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  return { pages, texts };
}

describe('PDF', () => {
  it('is an A4 landscape PDF with signs for the day codes, a department header and no-store caching', async () => {
    const r = await get(`?month=${MONTH}&format=pdf&departmentId=${deptId}`, adminA.token);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('application/pdf');
    expect(r.headers.get('content-disposition')).toBe(`attachment; filename="timesheet-${MONTH}.pdf"`);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.buf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(r.buf.subarray(-8).toString('latin1')).toContain('%%EOF');
    const { pages, texts } = pdfTexts(r.buf);
    expect(pages).toBe(1);
    const all = texts.join('\n');
    expect(all).toContain(`Department: Sales-${sfx}`);
    expect(all).toContain('Test, Alisher');
    expect(all).toContain('Month: 2026-03');
    // The same numbers as the CSV row: 24 work hours, 176 planned hours.
    expect(all).toContain('24');
    expect(all).toContain('176');
    // Signs instead of codes: a tick (2 March), a cross (5 March), and no three-letter code for the sick leave of 6 March.
    expect(all).toContain('✓');
    expect(all).toContain('✕');
    expect(all).not.toContain('SIC');
    expect(all).toContain('Page 1 of 1');
    expect(all).toContain('Planned');
    expect(all).toContain('Holiday');
  });

  it('repeats the table header on every page and numbers the pages', async () => {
    const parsed = pdfTexts((await get(`?month=${MONTH}&format=pdf`, adminC.token)).buf);
    expect(parsed.pages).toBeGreaterThan(1);
    expect(parsed.texts.filter((t) => t.includes('Employee')).length).toBe(parsed.pages);
    for (let p = 1; p <= parsed.pages; p++) expect(parsed.texts.some((t) => t.includes(`Page ${p} of ${parsed.pages}`))).toBe(true);
    const everyName = parsed.texts.join('\n');
    for (let i = 1; i <= 60; i++) expect(everyName.split(`Worker ${String(i).padStart(2, '0')}`).length - 1).toBe(1);
  });

  it('renders Cyrillic and Uzbek Latin (o‘, g‘) names exactly, not as missing glyphs', async () => {
    const all = pdfTexts((await get(`?month=${MONTH}&format=pdf`, adminC.token)).buf).texts.join('\n');
    expect(all).toContain('Нодира G‘ulomova');
  });

  it('refuses a bad month with 400 and a member with 403', async () => {
    expect((await get(`?month=2026-13&format=pdf`, adminA.token)).status).toBe(400);
    expect((await get(`?month=${MONTH}&format=pdf`, memberA.token)).status).toBe(403);
  });

  it('is audited with the month and format only', async () => {
    await get(`?month=${MONTH}&format=pdf`, adminA.token);
    expect((await auditRows(adminA.orgId)).map((r) => r.target)).toContain(`${MONTH}:pdf`);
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
  it('count like check-ins: the absent 5 March becomes present after an approved correction', async () => {
    const came = new Date('2026-03-05T04:00:00Z'); // 09:00 in Tashkent
    const req = await owner.query(
      "INSERT INTO attendance_requests (org_id, employee_id, type, correction_kind, from_at, to_at, state) VALUES ($1, $2, 'correction', 'in', $3, $3, 'approved') RETURNING id",
      [adminA.orgId, emp1, came],
    );
    await owner.query('INSERT INTO attendance_corrections (org_id, request_id, employee_id, kind, at, decided_by) VALUES ($1, $2, $3, $4, $5, $6)', [adminA.orgId, req.rows[0].id, emp1, 'in', came, adminA.userId]);
    const rows = parseCsv((await get(`?month=${MONTH}&format=csv`, adminA.token)).text.slice(1));
    expect(rows.find((x) => x[0] === 'Test, Alisher')!.slice(2, 33)[4]).toBe('P');
  });
});

describe('closing a month', () => {
  const act = async (method: string, month: string, token: string) => {
    const r = await fetch(`${base}/v1/admin/attendance/timesheet/${month}/close`, { method, headers: { authorization: `Bearer ${token}` } });
    return r.status;
  };
  it('keeps the numbers of a closed month until it is opened again; a month that is not over cannot be closed', async () => {
    const names = async (q = '') => (JSON.parse((await get(`?month=${MONTH}&format=json${q}`, adminA.token)).text) as { closedAt: string | null; rows: Array<Record<string, unknown>> });
    const before = await names();
    expect(await act('POST', MONTH, memberA.token)).toBe(403);
    expect(await act('POST', '2999-01', adminA.token)).toBe(409);
    expect(await act('POST', 'x', adminA.token)).toBe(400);
    expect(await act('POST', MONTH, adminA.token)).toBe(200);
    expect(await act('POST', MONTH, adminA.token)).toBe(409);
    await owner.query("DELETE FROM attendance_checkins WHERE employee_id = $1 AND at = $2", [emp1, at('2026-03-04', '09:00')]);
    const closed = await names();
    expect(closed.rows).toEqual(before.rows);
    expect(closed.closedAt).toBeTruthy();
    expect((await names(`&departmentId=${deptId}`)).rows).toHaveLength(1);
    expect((await names()).rows[0]).not.toHaveProperty('employeeId');
    expect(await act('DELETE', MONTH, adminA.token)).toBe(200);
    expect((await names()).rows).not.toEqual(before.rows);
    expect(await act('DELETE', MONTH, adminA.token)).toBe(404);
  });
});

describe('hire date', () => {
  it('days before users.hired_on are blank and count nothing; from that day on the month counts as before (owner decision 2026-12-22)', async () => {
    const slugD = `tsh-d-${sfx}`;
    const adminD = await mkUser(slugD, `tsd-${sfx}`, 'org_admin');
    const user = (await pool.query('SELECT user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slugD, slugD, `tsd-e-${sfx}`, `tsd-e-${sfx}@t.local`, 'Hired Mid March', 'member'])).rows[0].user_id as string;
    await inOrg(adminD.orgId, async (c) => {
      // The app writes the hire date through the employee form; Monday 16 March 2026.
      await c.query("UPDATE users SET hired_on = '2026-03-16' WHERE id = $1", [user]);
      const sch = (await c.query('INSERT INTO attendance_schedules (org_id, name, weekly, grace_minutes) VALUES ($1, $2, $3, 0) RETURNING id', [adminD.orgId, `Office-D-${sfx}`, JSON.stringify(WEEKLY)])).rows[0].id as string;
      const emp = (await c.query('INSERT INTO attendance_employees (org_id, user_id, schedule_id) VALUES ($1, $2, $3) RETURNING id', [adminD.orgId, user, sch])).rows[0].id as string;
      // Present on the hire date; a stray check-in before it (a test, a trial day) still does not count.
      for (const [kind, when] of [['in', at('2026-03-16', '09:00')], ['out', at('2026-03-16', '18:00')], ['in', at('2026-03-10', '09:00')], ['out', at('2026-03-10', '18:00')]] as const) {
        await c.query('INSERT INTO attendance_checkins (org_id, employee_id, kind, at) VALUES ($1, $2, $3, $4)', [adminD.orgId, emp, kind, when]);
      }
    });
    const sheet = JSON.parse((await get(`?month=${MONTH}&format=json`, adminD.token)).text) as { rows: Array<{ employee: string; cells: string[]; absentDays: number; workedHours: number; plannedHours: number }> };
    const row = sheet.rows.find((r) => r.employee === 'Hired Mid March')!;
    expect(row.cells.slice(0, 15)).toEqual(Array(15).fill('')); // 1-15 March: not employed yet
    expect(row.cells[15]).toBe('P'); // 16 March
    // 17-31 March: 11 weekdays without an arrival are absent; the weekend days are "-".
    expect(row.cells.slice(16).filter((x) => x === 'A')).toHaveLength(11);
    expect(row.absentDays).toBe(11);
    // Only the 16th is worked (the 10th is not counted) and only the 12 weekdays from the 16th are planned.
    expect(row.workedHours).toBeGreaterThan(7);
    expect(row.workedHours).toBeLessThanOrEqual(9);
    expect(row.plannedHours).toBeCloseTo(12 * row.workedHours, 2);
    const csv = parseCsv((await get(`?month=${MONTH}&format=csv`, adminD.token)).text.slice(1));
    expect(csv.find((x) => x[0] === 'Hired Mid March')!.slice(2, 17)).toEqual(Array(15).fill(''));
  });
});
