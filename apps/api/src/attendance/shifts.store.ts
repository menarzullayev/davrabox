import type { PoolClient } from 'pg';
import { localDayRange, localTime, type ScheduleDef } from './schedule.js';
import { addDays, eveningOpening, FIXED_HOLIDAYS, inCheckinWindow, patternIndex, planForInstant, resolveDayPlan, type DayPlan, type HolidayKind, type PlanCtx, type ShiftTypeDef } from './shifts.js';

type Row = Record<string, any>;

export interface ShiftSettings {
  nightStart: string;
  nightEnd: string;
  checkinBeforeMin: number;
  checkinAfterMin: number;
}
export const DEFAULT_SHIFT_SETTINGS: ShiftSettings = { nightStart: '22:00', nightEnd: '06:00', checkinBeforeMin: 120, checkinAfterMin: 240 };

export const toShiftDef = (r: Row): ShiftTypeDef => ({ id: r.id, name: r.name, start: r.start_time, end: r.end_time, breakMinutes: r.break_minutes, graceMinutes: r.grace_minutes });
const toSchedule = (r: Row): ScheduleDef => ({ weekly: r.weekly, lunchStart: r.lunch_start, lunchEnd: r.lunch_end, graceMinutes: r.grace_minutes });

export async function getShiftSettings(c: PoolClient): Promise<ShiftSettings> {
  const x = (await c.query('SELECT night_start, night_end, checkin_before_min, checkin_after_min FROM attendance_shift_settings')).rows[0];
  return x ? { nightStart: x.night_start, nightEnd: x.night_end, checkinBeforeMin: x.checkin_before_min, checkinAfterMin: x.checkin_after_min } : { ...DEFAULT_SHIFT_SETTINGS };
}

/**
 * Adds the fixed public holidays of the given years to the organization's calendar, once per year (the years done are remembered, so a
 * row the admin deletes or edits does not come back). Called whenever plans or the calendar are read; safe when two requests race.
 */
export async function ensureHolidays(c: PoolClient, years: number[]): Promise<void> {
  const done = (await c.query('SELECT holiday_years FROM attendance_shift_settings')).rows[0]?.holiday_years as number[] | undefined;
  const todo = years.filter((y) => !done?.includes(y));
  if (!todo.length) return;
  await c.query("INSERT INTO attendance_shift_settings (org_id) VALUES (nullif(current_setting('app.current_org', true), '')::uuid) ON CONFLICT DO NOTHING");
  for (const y of todo) {
    for (const [md, name] of FIXED_HOLIDAYS) {
      await c.query("INSERT INTO attendance_holidays (org_id, day, name, kind) VALUES (nullif(current_setting('app.current_org', true), '')::uuid, $1, $2, 'holiday') ON CONFLICT (org_id, day) DO NOTHING", [`${y}-${md}`, name]);
    }
  }
  await c.query('UPDATE attendance_shift_settings SET holiday_years = (SELECT coalesce(array_agg(DISTINCT y ORDER BY y), \'{}\') FROM unnest(holiday_years || $1::int[]) y)', [todo]);
}

export interface PlanEmp {
  id: string;
  scheduleId: string | null;
  departmentId: string | null;
}

/** Day plans for many employees and a date range, loaded with a fixed number of queries (no per-employee or per-day reads). */
export interface PlanBook {
  settings: ShiftSettings;
  plan(employeeId: string, date: string): DayPlan;
  /** The plan with its neighbour for planDayStatus. */
  ctx(employeeId: string, date: string): PlanCtx;
  /** Whether the date's month is published for the department (always true when drafts are included); null = no department. */
  published(date: string, departmentId: string | null): boolean;
}

/**
 * Loads everything resolveDayPlan needs for [fromDate, toDate] (with the day before and the day after: a shift can run over midnight or open before it). Overrides and
 * pattern assignments count only in published months unless includeDrafts is set (the manager's roster view).
 */
export async function loadPlans(c: PoolClient, emps: PlanEmp[], fromDate: string, toDate: string, o: { includeDrafts?: boolean } = {}): Promise<PlanBook> {
  const lo = addDays(fromDate, -1);
  const hi = addDays(toDate, 1);
  const ids = emps.map((e) => e.id);
  const y0 = Number(lo.slice(0, 4));
  await ensureHolidays(c, Array.from({ length: Number(hi.slice(0, 4)) - y0 + 1 }, (_, k) => y0 + k));
  const [st, pat, asg, ovr, hol, mon, sch, dsch, settings, org, mov] = await Promise.all([
    c.query('SELECT * FROM attendance_shift_types'),
    c.query('SELECT p.id, p.cycle_days, d.day_index, d.shift_type_id FROM attendance_shift_patterns p LEFT JOIN attendance_shift_pattern_days d ON d.pattern_id = p.id'),
    c.query('SELECT employee_id, pattern_id, start_date::text AS start_date, end_date::text AS end_date FROM attendance_shift_assignments WHERE employee_id = ANY($1::uuid[]) AND start_date <= $3 AND (end_date IS NULL OR end_date >= $2) ORDER BY start_date', [ids, lo, hi]),
    c.query('SELECT employee_id, day::text AS day, shift_type_id FROM attendance_shift_overrides WHERE employee_id = ANY($1::uuid[]) AND day BETWEEN $2 AND $3', [ids, lo, hi]),
    c.query('SELECT day::text AS day, kind FROM attendance_holidays WHERE day BETWEEN $1 AND $2', [lo, hi]),
    c.query('SELECT month, department_id FROM attendance_roster_months'),
    c.query('SELECT * FROM attendance_schedules'),
    c.query('SELECT department_id, schedule_id FROM attendance_department_schedules'),
    getShiftSettings(c),
    c.query('SELECT default_schedule_id FROM attendance_settings'),
    c.query('SELECT employee_id, department_id, until::text AS until FROM attendance_department_moves WHERE employee_id = ANY($1::uuid[]) AND until > $2 ORDER BY until, id', [ids, `${lo.slice(0, 7)}-01`]),
  ]);
  const types = new Map<string, ShiftTypeDef>(st.rows.map((r: Row) => [r.id as string, toShiftDef(r)]));
  const patterns = new Map<string, { cycle: number; days: Array<ShiftTypeDef | null> }>();
  for (const r of pat.rows as Row[]) {
    const p = patterns.get(r.id) ?? { cycle: r.cycle_days as number, days: Array.from({ length: r.cycle_days as number }, () => null) };
    if (r.day_index !== null && r.shift_type_id) p.days[r.day_index] = types.get(r.shift_type_id) ?? null;
    patterns.set(r.id, p);
  }
  const months = new Set<string>(mon.rows.map((r: Row) => `${r.month}|${r.department_id ?? ''}`));
  const defs = new Map<string, ScheduleDef>(sch.rows.map((r: Row) => [r.id as string, toSchedule(r)]));
  const deptSched = new Map<string, string>(dsch.rows.map((r: Row) => [r.department_id as string, r.schedule_id as string]));
  const orgDefault = (org.rows[0]?.default_schedule_id ?? '') as string;
  const holidays = new Map<string, HolidayKind>(hol.rows.map((r: Row) => [r.day as string, r.kind as HolidayKind]));
  const assignments = new Map<string, Array<{ patternId: string; start: string; end: string | null }>>();
  for (const r of asg.rows as Row[]) assignments.set(r.employee_id, [...(assignments.get(r.employee_id) ?? []), { patternId: r.pattern_id, start: r.start_date, end: r.end_date }]);
  const overrides = new Map<string, ShiftTypeDef | null>();
  for (const r of ovr.rows as Row[]) overrides.set(`${r.employee_id}|${r.day}`, r.shift_type_id ? (types.get(r.shift_type_id) ?? null) : null);
  const empById = new Map(emps.map((e) => [e.id, e]));
  const published = (date: string, departmentId: string | null) => o.includeDrafts === true || months.has(`${date.slice(0, 7)}|${departmentId ?? ''}`);
  const moves = new Map<string, Array<{ department: string; until: string }>>();
  for (const r of mov.rows as Row[]) moves.set(r.employee_id, [...(moves.get(r.employee_id) ?? []), { department: r.department_id, until: r.until }]);
  /** The department the employee was in on that date. */
  const departmentOn = (e: PlanEmp | undefined, date: string): string | null => (e && moves.get(e.id)?.find((m) => date < m.until)?.department) ?? e?.departmentId ?? null;
  // Whoever moves in the middle of a month keeps the shifts already published for them until that month ends.
  const publishedFor = (e: PlanEmp | undefined, date: string): boolean =>
    published(date, departmentOn(e, date)) || Boolean(e && moves.get(e.id)?.some((m) => m.until <= date && m.until.slice(0, 7) === date.slice(0, 7) && published(date, m.department)));
  const cache = new Map<string, DayPlan>();

  const plan = (employeeId: string, date: string): DayPlan => {
    const key = `${employeeId}|${date}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const e = empById.get(employeeId);
    const pub = publishedFor(e, date);
    let override: ShiftTypeDef | null | undefined;
    let pattern: ShiftTypeDef | null | undefined;
    if (pub && overrides.has(key)) override = overrides.get(key);
    if (pub && override === undefined) {
      const a = assignments.get(employeeId)?.find((x) => x.start <= date && (x.end === null || x.end >= date));
      const p = a && patterns.get(a.patternId);
      if (a && p) pattern = p.days[patternIndex(a.start, date, p.cycle)] ?? null;
    }
    const own = e?.scheduleId ? (defs.get(e.scheduleId) ?? null) : null;
    // The department's schedule, else the working hours the administrator set for the whole organisation.
    const dept = departmentOn(e, date);
    const department = defs.get((dept && deptSched.get(dept)) || orgDefault) ?? null;
    const r = resolveDayPlan(date, { override, pattern, weekly: { own, department }, holiday: holidays.get(date) ?? null });
    cache.set(key, r);
    return r;
  };
  return {
    settings,
    plan,
    ctx: (employeeId, date) => ({ plan: plan(employeeId, date), prev: plan(employeeId, addDays(date, -1)), next: plan(employeeId, addDays(date, 1)), beforeMin: settings.checkinBeforeMin, afterMin: settings.checkinAfterMin }),
    published,
  };
}

export interface PlanAround {
  /** The working plan nearest to the instant (a night shift that began yesterday counts), or null. */
  plan: DayPlan | null;
  settings: ShiftSettings;
  /** Where this working day begins for its arrival: a shift's check-in window; null = local midnight. */
  since: Date | null;
}

/**
 * The plan a check-in at `at` belongs to: the working plan (today's, a night shift that began yesterday, or tomorrow's that
 * starts at midnight) whose check-in window
 * contains the instant; failing that today's working plan (the arrival is outside its window); failing that none.
 */
export async function planAround(c: PoolClient, emp: PlanEmp, at: Date): Promise<PlanAround> {
  const date = localTime(at).date;
  const book = await loadPlans(c, [emp], date, date);
  const { checkinBeforeMin: before, checkinAfterMin: after } = book.settings;
  const today = book.plan(emp.id, date);
  const yesterday = book.plan(emp.id, addDays(date, -1));
  const tomorrow = book.plan(emp.id, addDays(date, 1));
  const evening = eveningOpening(tomorrow, today, before, after);
  if (evening && at >= evening) return { plan: tomorrow, settings: book.settings, since: evening };
  const open = [yesterday, today].filter((p) => !p.off && inCheckinWindow(p, at, before, after));
  const plan = planForInstant(open, at) ?? (today.off ? null : today);
  const shift = plan?.start && (plan.source === 'override' || plan.source === 'pattern');
  const since = shift ? ((plan === today ? eveningOpening(today, yesterday, before, after) : null) ?? new Date(plan.start!.getTime() - before * 60_000)) : null;
  return { plan, settings: book.settings, since };
}

/** True when an arrival outside the check-in window of its shift must be refused. Only shifts (override or pattern) have a window. */
export function arrivalOutsideWindow(at: Date, a: PlanAround): boolean {
  return a.plan !== null && (a.plan.source === 'override' || a.plan.source === 'pattern') && !inCheckinWindow(a.plan, at, a.settings.checkinBeforeMin, a.settings.checkinAfterMin);
}

/**
 * The arrival already recorded for the working day `at` belongs to, or null: a day has one arrival, a second check-in is refused.
 * A shift's day begins when its check-in window opens (a night shift runs over midnight), any other day at local midnight.
 */
export async function recordedArrival(c: PoolClient, employeeId: string, at: Date, a: PlanAround): Promise<Date | null> {
  const from = a.since ?? localDayRange(localTime(at).date).from;
  const r = await c.query("SELECT min(at) AS at FROM attendance_checkins WHERE employee_id = $1 AND kind = 'in' AND status <> 'rejected' AND at >= $2", [employeeId, from]);
  return (r.rows[0]?.at ?? null) as Date | null;
}

/** Serialises the check-ins of one employee until the transaction ends, so two at the same moment cannot both be the first. */
export const lockArrival = (c: PoolClient, employeeId: string) => c.query("SELECT pg_advisory_xact_lock(hashtextextended('attendance.arrival:' || $1, 0))", [employeeId]);
