import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { AttendanceError } from './attendance.service.js';
import { localTime } from './schedule.js';
import { addDays, type DayPlan } from './shifts.js';
import { buildRosterXlsx, capErrors, OFF_TOKEN, parseRosterXlsx, type RosterFileError } from './roster-xlsx.js';
import { ensureHolidays, getShiftSettings, loadPlans, toShiftDef, type ShiftSettings } from './shifts.store.js';

type Row = Record<string, any>;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const refuse = (status: number, code: string) => new AttendanceError(status, code, { code });
const notFound = (what: string) => new AttendanceError(404, `${what} not found`);

interface Scope {
  admin: boolean;
  employee: { id: string; departmentId: string | null } | null;
  managed: string[];
}

const planView = (p: DayPlan) => ({
  date: p.date,
  source: p.source,
  off: p.off,
  shiftTypeId: p.shiftTypeId,
  shiftName: p.shiftName,
  start: p.start?.toISOString() ?? null,
  end: p.end?.toISOString() ?? null,
  plannedMinutes: p.plannedMinutes,
  isNight: p.isNight,
  holidayKind: p.holidayKind,
  holidayWork: p.holidayWork,
});

/** Month "YYYY-MM" -> its first and last local date. */
const monthSpan = (month: string): { first: string; last: string } => {
  const first = `${month}-01`;
  return { first, last: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10) };
};

/**
 * Shift types, rotating patterns, assignments, day overrides, the holiday calendar and month publication. Org-level setup (types,
 * patterns, holidays, settings) is for administrators; the roster (assignments, overrides, publishing) for administrators and the
 * managers of the employee's department. Changes to a published month apply at once and are logged in attendance_roster_changes.
 */
export class ShiftsService {
  private readonly now: () => Date;
  constructor(private readonly pool: Pool, deps: { now?: () => Date } = {}) {
    this.now = deps.now ?? (() => new Date());
  }

  private audit(c: PoolClient, a: AuthedUser, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, action, target.slice(0, 500)]);
  }

  private async scope(c: PoolClient, a: AuthedUser): Promise<Scope> {
    const e = (await c.query('SELECT id, department_id FROM attendance_employees WHERE user_id = $1 AND active', [a.userId])).rows[0];
    const m = await c.query('SELECT department_id FROM attendance_department_managers WHERE user_id = $1', [a.userId]);
    return { admin: a.role === 'org_admin', employee: e ? { id: e.id, departmentId: e.department_id } : null, managed: m.rows.map((r: Row) => r.department_id as string) };
  }

  private staff(s: Scope): void {
    if (!s.admin && !s.managed.length) throw refuse(403, 'not_a_manager');
  }
  private adminOnly(s: Scope): void {
    if (!s.admin) throw refuse(403, 'admin_only');
  }
  private canManage(s: Scope, departmentId: string | null): boolean {
    return s.admin || (departmentId !== null && s.managed.includes(departmentId));
  }

  /** The employee a roster write is about; a manager outside the department gets 403. */
  private async managedEmployee(c: PoolClient, s: Scope, employeeId: string, lock = false) {
    if (!UUID_RE.test(employeeId)) throw notFound('employee');
    const e = (await c.query(`SELECT id, department_id FROM attendance_employees WHERE id = $1 AND active${lock ? ' FOR UPDATE' : ''}`, [employeeId])).rows[0];
    if (!e) throw notFound('employee');
    if (!this.canManage(s, e.department_id)) throw refuse(403, 'not_your_department');
    if (!s.admin && s.employee?.id === e.id) throw refuse(403, 'own_roster'); // a manager does not write their own shifts, as with requests and swaps
    return { id: e.id as string, departmentId: e.department_id as string | null };
  }

  private id(v: string, what: string): void {
    if (!UUID_RE.test(v)) throw notFound(what);
  }

  /**
   * Records a change in every month it touches that is published for the employee's department (from/to null = unbounded), for the
   * employee notices of wave 2. employeeId null = organization-wide: one row per month published for any department.
   */
  private logChange(c: PoolClient, a: AuthedUser, employeeId: string | null, kind: string, action: string, detail: string, from: string | null, to: string | null, refId: string | null = null) {
    const range = '($7::text IS NULL OR m.month >= $7) AND ($8::text IS NULL OR m.month <= $8)';
    const args = [a.orgId, employeeId, kind, action, detail.slice(0, 300), a.userId, from?.slice(0, 7) ?? null, to?.slice(0, 7) ?? null, refId];
    return employeeId
      ? c.query(
          `INSERT INTO attendance_roster_changes (org_id, month, employee_id, kind, action, detail, actor_id, ref_id)
           SELECT $1, m.month, $2, $3, $4, $5, $6, $9 FROM attendance_roster_months m JOIN attendance_employees e ON e.id = $2 AND e.department_id IS NOT DISTINCT FROM m.department_id WHERE ${range}`,
          args,
        )
      : c.query(
          `INSERT INTO attendance_roster_changes (org_id, month, employee_id, kind, action, detail, actor_id, ref_id)
           SELECT DISTINCT $1::uuid, m.month, $2::uuid, $3::text, $4::text, $5::text, $6::uuid, $9::uuid FROM attendance_roster_months m WHERE ${range}`,
          args,
        );
  }

  /** The department group a publish call is about: a managed department, the no-department group (admin) or all (admin). */
  private async pubGroups(c: PoolClient, s: Scope, departmentId: string | undefined): Promise<Array<string | null>> {
    if (departmentId === undefined) {
      this.adminOnly(s);
      return [null];
    }
    if (departmentId === 'all') {
      this.adminOnly(s);
      return [null, ...(await c.query('SELECT id FROM departments')).rows.map((r: Row) => r.id as string)];
    }
    if (!this.canManage(s, departmentId)) throw refuse(403, 'not_your_department');
    if (!(await c.query('SELECT 1 FROM departments WHERE id = $1', [departmentId])).rowCount) throw notFound('department');
    return [departmentId];
  }

  private run<T>(a: AuthedUser, fn: (c: PoolClient) => Promise<T>): Promise<T> {
    return withTenant(this.pool, a.orgId, fn).catch((e) => {
      const code = (e as { code?: string }).code;
      if (code === '23505') throw refuse(409, 'already_exists');
      if (code === '23503' || code === '23001') throw refuse(409, 'in_use'); // RESTRICT: a shift type or pattern that is still used
      throw e;
    });
  }

  // --- settings ----------------------------------------------------------------------------------------------

  getSettings(a: AuthedUser) {
    return this.run(a, async (c) => {
      this.staff(await this.scope(c, a));
      return getShiftSettings(c);
    });
  }

  putSettings(a: AuthedUser, s: ShiftSettings) {
    return this.run(a, async (c) => {
      this.adminOnly(await this.scope(c, a));
      await c.query(
        `INSERT INTO attendance_shift_settings (org_id, night_start, night_end, checkin_before_min, checkin_after_min) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (org_id) DO UPDATE SET night_start = $2, night_end = $3, checkin_before_min = $4, checkin_after_min = $5, updated_at = now()`,
        [a.orgId, s.nightStart, s.nightEnd, s.checkinBeforeMin, s.checkinAfterMin],
      );
      await this.audit(c, a, 'attendance.shifts.settings', `night=${s.nightStart}-${s.nightEnd},window=-${s.checkinBeforeMin}/+${s.checkinAfterMin}`);
      return s;
    });
  }

  // --- shift types -------------------------------------------------------------------------------------------

  listTypes(a: AuthedUser) {
    return this.run(a, async (c) => {
      this.staff(await this.scope(c, a));
      return { items: (await c.query('SELECT * FROM attendance_shift_types ORDER BY lower(name)')).rows.map(toShiftDef) };
    });
  }

  createType(a: AuthedUser, i: { name: string; start: string; end: string; breakMinutes: number; graceMinutes: number }) {
    return this.run(a, async (c) => {
      this.adminOnly(await this.scope(c, a));
      const r = await c.query('INSERT INTO attendance_shift_types (org_id, name, start_time, end_time, break_minutes, grace_minutes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [a.orgId, i.name, i.start, i.end, i.breakMinutes, i.graceMinutes]);
      await this.audit(c, a, 'attendance.shift_type.create', `${r.rows[0].id}:${i.name}`);
      return toShiftDef(r.rows[0]);
    });
  }

  updateType(a: AuthedUser, id: string, i: { name: string; start: string; end: string; breakMinutes: number; graceMinutes: number }) {
    this.id(id, 'shift type');
    return this.run(a, async (c) => {
      this.adminOnly(await this.scope(c, a));
      const old = (await c.query('SELECT start_time, end_time, break_minutes FROM attendance_shift_types WHERE id = $1 FOR UPDATE', [id])).rows[0] as Row | undefined;
      const r = await c.query('UPDATE attendance_shift_types SET name=$2, start_time=$3, end_time=$4, break_minutes=$5, grace_minutes=$6 WHERE id = $1 RETURNING *', [id, i.name, i.start, i.end, i.breakMinutes, i.graceMinutes]);
      if (!r.rows[0]) throw notFound('shift type');
      // People are told about new hours from this month on, not about a new name or a month that is over.
      if (old && (old.start_time !== i.start || old.end_time !== i.end || old.break_minutes !== i.breakMinutes)) await this.logChange(c, a, null, 'shift_type', 'update', i.name, localTime(this.now()).date, null, id);
      await this.audit(c, a, 'attendance.shift_type.update', `${id}:${i.name}`);
      return toShiftDef(r.rows[0]);
    });
  }

  deleteType(a: AuthedUser, id: string) {
    this.id(id, 'shift type');
    return this.run(a, async (c) => {
      this.adminOnly(await this.scope(c, a));
      if (!(await c.query('DELETE FROM attendance_shift_types WHERE id = $1', [id])).rowCount) throw notFound('shift type');
      await this.audit(c, a, 'attendance.shift_type.delete', id);
      return { ok: true as const };
    });
  }

  // --- patterns ----------------------------------------------------------------------------------------------

  private async patternView(c: PoolClient, where = '', args: unknown[] = []) {
    const r = await c.query(
      `SELECT p.id, p.name, p.cycle_days, d.day_index, d.shift_type_id FROM attendance_shift_patterns p LEFT JOIN attendance_shift_pattern_days d ON d.pattern_id = p.id ${where} ORDER BY lower(p.name), p.id, d.day_index`,
      args,
    );
    const out = new Map<string, { id: string; name: string; days: Array<string | null> }>();
    for (const x of r.rows as Row[]) {
      const p = out.get(x.id) ?? { id: x.id as string, name: x.name as string, days: Array.from({ length: x.cycle_days as number }, () => null as string | null) };
      if (x.day_index !== null) p.days[x.day_index] = x.shift_type_id;
      out.set(x.id, p);
    }
    return [...out.values()];
  }

  private async writeDays(c: PoolClient, a: AuthedUser, patternId: string, days: Array<string | null>) {
    const used = [...new Set(days.filter((d): d is string => d !== null))];
    if (used.length && (await c.query('SELECT 1 FROM attendance_shift_types WHERE id = ANY($1::uuid[])', [used])).rowCount !== used.length) throw notFound('shift type');
    await c.query('DELETE FROM attendance_shift_pattern_days WHERE pattern_id = $1', [patternId]);
    await c.query(
      'INSERT INTO attendance_shift_pattern_days (org_id, pattern_id, day_index, shift_type_id) SELECT $1, $2, t.i - 1, t.s FROM unnest($3::uuid[]) WITH ORDINALITY AS t(s, i)',
      [a.orgId, patternId, days],
    );
  }

  listPatterns(a: AuthedUser) {
    return this.run(a, async (c) => {
      this.staff(await this.scope(c, a));
      return { items: await this.patternView(c) };
    });
  }

  createPattern(a: AuthedUser, i: { name: string; days: Array<string | null> }) {
    return this.run(a, async (c) => {
      this.adminOnly(await this.scope(c, a));
      const id = (await c.query('INSERT INTO attendance_shift_patterns (org_id, name, cycle_days) VALUES ($1,$2,$3) RETURNING id', [a.orgId, i.name, i.days.length])).rows[0].id as string;
      await this.writeDays(c, a, id, i.days);
      await this.audit(c, a, 'attendance.shift_pattern.create', `${id}:${i.name}:${i.days.length}`);
      return { id, name: i.name, days: i.days };
    });
  }

  updatePattern(a: AuthedUser, id: string, i: { name: string; days: Array<string | null> }) {
    this.id(id, 'pattern');
    return this.run(a, async (c) => {
      this.adminOnly(await this.scope(c, a));
      const old = (await this.patternView(c, 'WHERE p.id = $1', [id]))[0]?.days;
      if (!(await c.query('UPDATE attendance_shift_patterns SET name = $2, cycle_days = $3 WHERE id = $1', [id, i.name, i.days.length])).rowCount) throw notFound('pattern');
      await this.writeDays(c, a, id, i.days);
      if (JSON.stringify(old) !== JSON.stringify(i.days)) await this.logChange(c, a, null, 'pattern', 'update', i.name, localTime(this.now()).date, null, id);
      await this.audit(c, a, 'attendance.shift_pattern.update', `${id}:${i.name}:${i.days.length}`);
      return { id, name: i.name, days: i.days };
    });
  }

  deletePattern(a: AuthedUser, id: string) {
    this.id(id, 'pattern');
    return this.run(a, async (c) => {
      this.adminOnly(await this.scope(c, a));
      if (!(await c.query('DELETE FROM attendance_shift_patterns WHERE id = $1', [id])).rowCount) throw notFound('pattern');
      await this.audit(c, a, 'attendance.shift_pattern.delete', id);
      return { ok: true as const };
    });
  }

  // --- assignments -------------------------------------------------------------------------------------------

  listAssignments(a: AuthedUser, employeeId?: string) {
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      this.staff(s);
      const r = await c.query(
        `SELECT x.id, x.employee_id, x.pattern_id, x.start_date::text AS start_date, x.end_date::text AS end_date, e.department_id
           FROM attendance_shift_assignments x JOIN attendance_employees e ON e.id = x.employee_id
          WHERE ($1::uuid IS NULL OR x.employee_id = $1) AND ($2::boolean OR e.department_id = ANY($3::uuid[])) ORDER BY x.employee_id, x.start_date LIMIT 1000`,
        [employeeId ?? null, s.admin, s.managed],
      );
      return { items: r.rows.map((x: Row) => ({ id: x.id as string, employeeId: x.employee_id as string, patternId: x.pattern_id as string, startDate: x.start_date as string, endDate: x.end_date as string | null })) };
    });
  }

  private async noOverlap(c: PoolClient, employeeId: string, start: string, end: string | null, exceptId: string | null) {
    const r = await c.query(
      `SELECT 1 FROM attendance_shift_assignments WHERE employee_id = $1 AND ($4::uuid IS NULL OR id <> $4) AND daterange(start_date, end_date, '[]') && daterange($2::date, $3::date, '[]')`,
      [employeeId, start, end, exceptId],
    );
    if (r.rowCount) throw refuse(409, 'overlapping_assignment');
  }

  createAssignment(a: AuthedUser, i: { employeeId: string; patternId: string; startDate: string; endDate: string | null }) {
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      this.staff(s);
      const e = await this.managedEmployee(c, s, i.employeeId, true); // the row lock serializes two writers for one employee
      if (!(await c.query('SELECT 1 FROM attendance_shift_patterns WHERE id = $1', [i.patternId])).rowCount) throw notFound('pattern');
      await this.noOverlap(c, e.id, i.startDate, i.endDate, null);
      const id = (await c.query('INSERT INTO attendance_shift_assignments (org_id, employee_id, pattern_id, start_date, end_date, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [a.orgId, e.id, i.patternId, i.startDate, i.endDate, a.userId])).rows[0].id as string;
      await this.logChange(c, a, e.id, 'assignment', 'create', `${i.startDate}..${i.endDate ?? ''}`, i.startDate, i.endDate);
      await this.audit(c, a, 'attendance.shift_assignment.create', `${id}:${e.id}:${i.patternId}:${i.startDate}`);
      return { id, employeeId: e.id, patternId: i.patternId, startDate: i.startDate, endDate: i.endDate };
    });
  }

  updateAssignment(a: AuthedUser, id: string, i: { patternId: string; startDate: string; endDate: string | null }) {
    this.id(id, 'assignment');
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      this.staff(s);
      const cur = (await c.query('SELECT employee_id, start_date::text AS start_date, end_date::text AS end_date FROM attendance_shift_assignments WHERE id = $1', [id])).rows[0];
      if (!cur) throw notFound('assignment');
      const e = await this.managedEmployee(c, s, cur.employee_id, true);
      if (!(await c.query('SELECT 1 FROM attendance_shift_patterns WHERE id = $1', [i.patternId])).rowCount) throw notFound('pattern');
      await this.noOverlap(c, e.id, i.startDate, i.endDate, id);
      await c.query('UPDATE attendance_shift_assignments SET pattern_id = $2, start_date = $3, end_date = $4 WHERE id = $1', [id, i.patternId, i.startDate, i.endDate]);
      const lo = [cur.start_date, i.startDate].sort()[0]!;
      const hi = cur.end_date === null || i.endDate === null ? null : [cur.end_date, i.endDate].sort().reverse()[0]!;
      await this.logChange(c, a, e.id, 'assignment', 'update', `${i.startDate}..${i.endDate ?? ''}`, lo, hi);
      await this.audit(c, a, 'attendance.shift_assignment.update', `${id}:${e.id}:${i.patternId}:${i.startDate}`);
      return { id, employeeId: e.id, patternId: i.patternId, startDate: i.startDate, endDate: i.endDate };
    });
  }

  deleteAssignment(a: AuthedUser, id: string) {
    this.id(id, 'assignment');
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      this.staff(s);
      const cur = (await c.query('SELECT employee_id, start_date::text AS start_date, end_date::text AS end_date FROM attendance_shift_assignments WHERE id = $1', [id])).rows[0];
      if (!cur) throw notFound('assignment');
      await this.managedEmployee(c, s, cur.employee_id);
      await c.query('DELETE FROM attendance_shift_assignments WHERE id = $1', [id]);
      await this.logChange(c, a, cur.employee_id, 'assignment', 'delete', `${cur.start_date}..${cur.end_date ?? ''}`, cur.start_date, cur.end_date);
      await this.audit(c, a, 'attendance.shift_assignment.delete', `${id}:${cur.employee_id}`);
      return { ok: true as const };
    });
  }

  // --- overrides ---------------------------------------------------------------------------------------------

  listOverrides(a: AuthedUser, month: string | undefined, employeeId?: string) {
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      this.staff(s);
      const span = month ? monthSpan(month) : null;
      const r = await c.query(
        `SELECT o.id, o.employee_id, o.day::text AS day, o.shift_type_id FROM attendance_shift_overrides o JOIN attendance_employees e ON e.id = o.employee_id
          WHERE ($1::text IS NULL OR o.day BETWEEN $1::date AND $2::date) AND ($3::uuid IS NULL OR o.employee_id = $3) AND ($4::boolean OR e.department_id = ANY($5::uuid[])) ORDER BY o.day, o.employee_id LIMIT 2000`,
        [span?.first ?? null, span?.last ?? null, employeeId ?? null, s.admin, s.managed],
      );
      return { items: r.rows.map((x: Row) => ({ id: x.id as string, employeeId: x.employee_id as string, day: x.day as string, shiftTypeId: x.shift_type_id as string | null })) };
    });
  }

  setOverride(a: AuthedUser, i: { employeeId: string; day: string; shiftTypeId: string | null }) {
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      this.staff(s);
      const e = await this.managedEmployee(c, s, i.employeeId);
      if (i.shiftTypeId && !(await c.query('SELECT 1 FROM attendance_shift_types WHERE id = $1', [i.shiftTypeId])).rowCount) throw notFound('shift type');
      const r = await c.query(
        `INSERT INTO attendance_shift_overrides (org_id, employee_id, day, shift_type_id, set_by) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (employee_id, day) DO UPDATE SET shift_type_id = $4, set_by = $5, updated_at = now() RETURNING id`,
        [a.orgId, e.id, i.day, i.shiftTypeId, a.userId],
      );
      await this.logChange(c, a, e.id, 'override', 'update', `${i.day}:${i.shiftTypeId ?? 'off'}`, i.day, i.day);
      await this.audit(c, a, 'attendance.shift_override.set', `${e.id}:${i.day}:${i.shiftTypeId ?? 'off'}`);
      return { id: r.rows[0].id as string, employeeId: e.id, day: i.day, shiftTypeId: i.shiftTypeId };
    });
  }

  deleteOverride(a: AuthedUser, id: string) {
    this.id(id, 'override');
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      this.staff(s);
      const cur = (await c.query('SELECT employee_id, day::text AS day FROM attendance_shift_overrides WHERE id = $1', [id])).rows[0];
      if (!cur) throw notFound('override');
      await this.managedEmployee(c, s, cur.employee_id);
      await c.query('DELETE FROM attendance_shift_overrides WHERE id = $1', [id]);
      await this.logChange(c, a, cur.employee_id, 'override', 'delete', cur.day, cur.day, cur.day);
      await this.audit(c, a, 'attendance.shift_override.delete', `${cur.employee_id}:${cur.day}`);
      return { ok: true as const };
    });
  }

  // --- holidays ----------------------------------------------------------------------------------------------

  listHolidays(a: AuthedUser, year: number) {
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      if (!s.admin && !s.managed.length && !s.employee) throw refuse(403, 'not_an_employee');
      await ensureHolidays(c, [year]);
      const r = await c.query('SELECT id, day::text AS day, name, kind FROM attendance_holidays WHERE day BETWEEN $1 AND $2 ORDER BY day', [`${year}-01-01`, `${year}-12-31`]);
      return { items: r.rows.map((x: Row) => ({ id: x.id as string, day: x.day as string, name: x.name as string, kind: x.kind as string })) };
    });
  }

  createHoliday(a: AuthedUser, i: { day: string; name: string; kind: string }) {
    return this.run(a, async (c) => {
      this.adminOnly(await this.scope(c, a));
      await ensureHolidays(c, [Number(i.day.slice(0, 4))]); // so an added row is not shadowed by a later seeding of the same date
      const id = (await c.query('INSERT INTO attendance_holidays (org_id, day, name, kind) VALUES ($1,$2,$3,$4) RETURNING id', [a.orgId, i.day, i.name, i.kind])).rows[0].id as string;
      await this.audit(c, a, 'attendance.holiday.create', `${id}:${i.day}:${i.kind}`);
      return { id, ...i };
    });
  }

  updateHoliday(a: AuthedUser, id: string, i: { day: string; name: string; kind: string }) {
    this.id(id, 'holiday');
    return this.run(a, async (c) => {
      this.adminOnly(await this.scope(c, a));
      if (!(await c.query('UPDATE attendance_holidays SET day = $2, name = $3, kind = $4 WHERE id = $1', [id, i.day, i.name, i.kind])).rowCount) throw notFound('holiday');
      await this.audit(c, a, 'attendance.holiday.update', `${id}:${i.day}:${i.kind}`);
      return { id, ...i };
    });
  }

  deleteHoliday(a: AuthedUser, id: string) {
    this.id(id, 'holiday');
    return this.run(a, async (c) => {
      this.adminOnly(await this.scope(c, a));
      if (!(await c.query('DELETE FROM attendance_holidays WHERE id = $1', [id])).rowCount) throw notFound('holiday');
      await this.audit(c, a, 'attendance.holiday.delete', id);
      return { ok: true as const };
    });
  }

  // --- roster and publication --------------------------------------------------------------------------------

  /** Employees x days of a month with the resolved plan, drafts included (the manager's grid). */
  roster(a: AuthedUser, month: string, departmentId?: string) {
    return this.run(a, (c) => this.rosterIn(c, a, month, departmentId));
  }

  /** On the caller's connection: the export runs it inside its own transaction instead of waiting for a second one. */
  private async rosterIn(c: PoolClient, a: AuthedUser, month: string, departmentId?: string) {
    const s = await this.scope(c, a);
    this.staff(s);
    if (departmentId && !this.canManage(s, departmentId)) throw refuse(403, 'not_your_department');
    const { first, last } = monthSpan(month);
    const emps = (await c.query(
      `SELECT e.id, COALESCE(NULLIF(u.display_name, ''), e.display_name) AS name, e.department_id, e.schedule_id
         FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id
        WHERE e.active AND ($1::boolean OR e.department_id = ANY($2::uuid[])) AND ($3::uuid IS NULL OR e.department_id = $3)
        ORDER BY lower(COALESCE(NULLIF(u.display_name, ''), e.display_name)), e.id`,
      [s.admin, s.managed, departmentId ?? null],
    )).rows;
    const book = await loadPlans(c, emps.map((e: Row) => ({ id: e.id, scheduleId: e.schedule_id, departmentId: e.department_id })), first, last, { includeDrafts: true });
    const pubs = (await c.query('SELECT department_id, published_at FROM attendance_roster_months WHERE month = $1', [month])).rows;
    const pubAt = (d: string | null) => pubs.find((p: Row) => (p.department_id ?? null) === d)?.published_at as Date | undefined;
    const dates: string[] = [];
    for (let d = first; d <= last; d = addDays(d, 1)) dates.push(d);
    const holidays = (await c.query('SELECT day::text AS day, name, kind FROM attendance_holidays WHERE day BETWEEN $1 AND $2 ORDER BY day', [first, last])).rows;
    const depts = (await c.query('SELECT id, name FROM departments WHERE $1::boolean OR id = ANY($2::uuid[]) ORDER BY lower(name)', [s.admin, s.managed])).rows;
    return {
      month,
      departments: depts.map((d: Row) => ({ id: d.id as string, name: d.name as string })),
      // true when every listed employee's department group is published; publications lists the groups (departmentId null = no department)
      published: emps.length > 0 && emps.every((e: Row) => pubAt(e.department_id ?? null)),
      publications: pubs.map((p: Row) => ({ departmentId: (p.department_id ?? null) as string | null, publishedAt: (p.published_at as Date).toISOString() })),
      holidays: holidays.map((h: Row) => ({ day: h.day as string, name: h.name as string, kind: h.kind as string })),
      employees: emps.map((e: Row) => ({ id: e.id as string, name: e.name as string, departmentId: e.department_id as string | null, published: Boolean(pubAt(e.department_id ?? null)), days: dates.map((d) => planView(book.plan(e.id, d))) })),
    };
  }

  /** Publication state of a month for a department (departmentId absent = no-department group, "all" = every group; both admin-only). */
  publication(a: AuthedUser, month: string, departmentId?: string) {
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      this.staff(s);
      const groups = await this.pubGroups(c, s, departmentId);
      const rows = (await c.query('SELECT department_id, published_at, published_by FROM attendance_roster_months WHERE month = $1', [month])).rows as Row[];
      const items = groups.map((g) => {
        const r = rows.find((x) => (x.department_id ?? null) === g);
        return { departmentId: g, published: Boolean(r), publishedAt: r ? (r.published_at as Date).toISOString() : null, publishedBy: (r?.published_by ?? null) as string | null };
      });
      return { month, items };
    });
  }

  /** Publishing makes the month's overrides and pattern assignments of that department count for its employees. Idempotent. */
  publish(a: AuthedUser, month: string, departmentId?: string) {
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      this.staff(s);
      const groups = await this.pubGroups(c, s, departmentId);
      for (const g of groups) {
        const r = await c.query('INSERT INTO attendance_roster_months (org_id, month, department_id, published_by) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [a.orgId, month, g, a.userId]);
        if (r.rowCount) await this.audit(c, a, 'attendance.roster.publish', `${month}:${g ?? 'none'}`);
      }
      return { month, published: true as const, departments: groups };
    });
  }

  unpublish(a: AuthedUser, month: string, departmentId?: string) {
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      this.staff(s);
      const groups = await this.pubGroups(c, s, departmentId);
      for (const g of groups) {
        const r = await c.query('DELETE FROM attendance_roster_months WHERE month = $1 AND department_id IS NOT DISTINCT FROM $2::uuid', [month, g]);
        if (r.rowCount) await this.audit(c, a, 'attendance.roster.unpublish', `${month}:${g ?? 'none'}`);
      }
      return { month, published: false as const, departments: groups };
    });
  }

  /** Changes made after publication (newest first); wave 2 turns the un-notified ones into employee notices. */
  changes(a: AuthedUser, month: string) {
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      this.staff(s);
      const r = await c.query(
        `SELECT x.id, x.employee_id, x.kind, x.action, x.detail, x.at, x.notified_at FROM attendance_roster_changes x LEFT JOIN attendance_employees e ON e.id = x.employee_id
          WHERE x.month = $1 AND ($2::boolean OR x.employee_id IS NULL OR e.department_id = ANY($3::uuid[])) ORDER BY x.at DESC, x.id DESC LIMIT 500`,
        [month, s.admin, s.managed],
      );
      return { items: r.rows.map((x: Row) => ({ id: String(x.id), employeeId: x.employee_id as string | null, kind: x.kind as string, action: x.action as string, detail: x.detail as string, at: (x.at as Date).toISOString(), notified: x.notified_at !== null })) };
    });
  }

  /** The employee's own published plan for a date range. */
  myPlan(a: AuthedUser, from: string, to: string) {
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      const e = (await c.query('SELECT id, schedule_id, department_id FROM attendance_employees WHERE user_id = $1 AND active', [a.userId])).rows[0];
      if (!s.employee || !e) throw refuse(403, 'not_an_employee');
      const book = await loadPlans(c, [{ id: e.id, scheduleId: e.schedule_id, departmentId: e.department_id }], from, to);
      const days: ReturnType<typeof planView>[] = [];
      for (let d = from; d <= to; d = addDays(d, 1)) days.push(planView(book.plan(e.id, d)));
      return { from, to, days };
    });
  }
  // --- Excel template ----------------------------------------------------------------------------------------

  /** The month grid of the roster (drafts included) as a template: one row per employee, one column per day. */
  exportRoster(a: AuthedUser, month: string, departmentId?: string) {
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      this.staff(s);
      const { first, last } = monthSpan(month);
      const dates: string[] = [];
      for (let d = first; d <= last; d = addDays(d, 1)) dates.push(d);
      const grid = await this.rosterIn(c, a, month, departmentId);
      await this.audit(c, a, 'attendance.roster.export', `${month}:${departmentId ?? 'all'}:${grid.employees.length}`);
      return buildRosterXlsx(dates, grid.employees.map((e) => ({ id: e.id, name: e.name, cells: e.days.map((p) => (p.off ? OFF_TOKEN : p.shiftName ?? '')) })));
    });
  }

  /**
   * Applies a filled template as draft overrides for one department. Every cell is checked first; on any error nothing is written.
   * Cells equal to the current plan are left alone, so importing an untouched export changes nothing.
   */
  importRoster(a: AuthedUser, month: string, departmentId: string, file: Buffer) {
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      this.staff(s);
      if (!this.canManage(s, departmentId)) throw refuse(403, 'not_your_department');
      if (!(await c.query('SELECT 1 FROM departments WHERE id = $1', [departmentId])).rowCount) throw notFound('department');
      const { first, last } = monthSpan(month);
      const dates: string[] = [];
      for (let d = first; d <= last; d = addDays(d, 1)) dates.push(d);
      const parsed = await parseRosterXlsx(file, dates);
      if (parsed.errors.length) return { applied: false as const, errors: parsed.errors };
      const emps = (await c.query('SELECT id, schedule_id, department_id FROM attendance_employees WHERE active AND department_id = $1', [departmentId])).rows as Row[];
      const empById = new Map(emps.map((e) => [e.id as string, e]));
      const types = new Map<string, string>((await c.query('SELECT id, name FROM attendance_shift_types')).rows.map((t: Row) => [(t.name as string).toLowerCase(), t.id as string]));
      const errors: RosterFileError[] = [];
      const want: Array<{ emp: string; day: string; type: string | null; off: boolean; row: number; col: number }> = [];
      for (const r of parsed.rows) {
        if (!empById.has(r.employeeId)) {
          errors.push({ row: r.row, col: 1, code: 'unknown_employee' });
          continue;
        }
        for (const cell of r.cells) {
          const key = cell.text.toLowerCase();
          if (key === OFF_TOKEN.toLowerCase()) want.push({ emp: r.employeeId, day: cell.date, type: null, off: true, row: r.row, col: cell.col });
          else if (types.has(key)) want.push({ emp: r.employeeId, day: cell.date, type: types.get(key)!, off: false, row: r.row, col: cell.col });
          else errors.push({ row: r.row, col: cell.col, code: 'unknown_shift' });
        }
      }
      if (errors.length) return { applied: false as const, errors: capErrors(errors) };
      const book = await loadPlans(c, emps.map((e) => ({ id: e.id, scheduleId: e.schedule_id, departmentId: e.department_id })), first, last, { includeDrafts: true });
      const todo = want.filter((w) => {
        const p = book.plan(w.emp, w.day);
        return w.off ? !p.off : p.off || p.shiftTypeId !== w.type;
      });
      // A manager does not write their own shifts through a file either (as in the grid); their row may stay in it unchanged.
      const own = s.admin ? [] : todo.filter((w) => w.emp === s.employee?.id);
      if (own.length) return { applied: false as const, errors: capErrors(own.map((w) => ({ row: w.row, col: w.col, code: 'own_roster' as const }))) };
      if (todo.length) {
        await c.query(
          `INSERT INTO attendance_shift_overrides (org_id, employee_id, day, shift_type_id, set_by) SELECT $1, t.e, t.d, t.s, $2 FROM unnest($3::uuid[], $4::date[], $5::uuid[]) AS t(e, d, s)
           ON CONFLICT (employee_id, day) DO UPDATE SET shift_type_id = excluded.shift_type_id, set_by = excluded.set_by, updated_at = now()`,
          [a.orgId, a.userId, todo.map((w) => w.emp), todo.map((w) => w.day), todo.map((w) => w.type)],
        );
        for (const emp of new Set(todo.map((w) => w.emp))) {
          const days = todo.filter((w) => w.emp === emp).map((w) => w.day).sort();
          await this.logChange(c, a, emp, 'override', 'update', `import ${days.length} day(s)`, days[0]!, days[days.length - 1]!);
        }
      }
      const isPublished = ((await c.query('SELECT 1 FROM attendance_roster_months WHERE month = $1 AND department_id = $2', [month, departmentId])).rowCount ?? 0) > 0;
      await this.audit(c, a, 'attendance.roster.import', `${month}:${departmentId}:${todo.length}`);
      return { applied: true as const, published: isPublished, changed: todo.length, unchanged: want.length - todo.length };
    });
  }
}
