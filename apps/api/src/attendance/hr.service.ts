import { HIRED_ON } from './hired-on.js';
import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { AttendanceError } from './attendance.service.js';
import { assertMonthsOpen, withdrawAbsence } from './absences.js';
import { employedOn, localDayRange, localTime, type DayEvent, type EmploymentBreak } from './schedule.js';
import { addDays, dayStatusAt, planDayStatus, stillAwaited, type PlanCtx } from './shifts.js';
import { loadPlans } from './shifts.store.js';
import { deductForApproval, pendingWarnings } from './balances.store.js';

type Row = Record<string, any>;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const refuse = (status: number, code: string) => new AttendanceError(status, code, { code });
const DAY_MS = 86_400_000;
export const MAX_PENDING_REQUESTS = 50;
/** Far above a real organisation: the page counts the people of these lists, so a cut list would disagree with the totals. */
const LIST_CAP = 5000;
/** Requests (alias r) without the corrections of a departure that people sent before 2026-12-23: departures are not recorded any more. */
const ARRIVALS_ONLY = "r.correction_kind IS DISTINCT FROM 'out'";

export interface EmpRef {
  id: string;
  userId: string | null;
  name: string;
  departmentId: string | null;
  scheduleId: string | null;
  /** "YYYY-MM-DD" or null (not known): the days before it are not counted (employedOn). */
  hiredOn?: string | null;
  /** The last working day, or null (still working): the days after it are not counted. */
  endedOn?: string | null;
  breaks?: EmploymentBreak[];
}
const toEmp = (r: Row): EmpRef => ({ id: r.id, userId: r.user_id, name: r.name, departmentId: r.department_id, scheduleId: r.schedule_id, hiredOn: r.hired_on ?? null, endedOn: r.ended_on ?? null, breaks: r.breaks ?? [] });
const EMP_SELECT = `SELECT e.id, e.user_id, COALESCE(NULLIF(u.display_name, ''), e.display_name) AS name, e.department_id, e.schedule_id, (${HIRED_ON})::text AS hired_on, e.ended_on::text AS ended_on, e.breaks
  FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id`;

export interface DayData {
  events: Array<DayEvent & { outside: boolean; corrected: boolean; zoneId: string | null; /** "kiosk:<id>" for a kiosk check-in. */ device?: string | null }>;
  absences: Array<{ from: Date; to: Date; typeName: string | null; paid: boolean | null }>;
  requests: Array<{ id: string; type: string; state: string; from: Date; to: Date }>;
  /** The day plan of a local date (override > pattern > weekly, holidays applied) with its previous day, for planDayStatus. */
  ctx(date: string): PlanCtx;
}

/** The next calendar date ("YYYY-MM-DD") after a date. */
export const nextDate = (d: string): string => new Date(new Date(`${d}T00:00:00Z`).getTime() + DAY_MS).toISOString().slice(0, 10);

/**
 * Everything the day summaries of some employees need for the local dates [fromDate, toDate): check-ins plus applied corrections,
 * the schedules, approved absences and requests. The one reader shared by history and today.
 */
export async function loadEmployeeDays(c: PoolClient, emps: EmpRef[], fromDate: string, toDate: string): Promise<Map<string, DayData>> {
  const out = new Map<string, DayData>();
  if (!emps.length) return out;
  const ids = emps.map((e) => e.id);
  const from = localDayRange(fromDate).from;
  const to = localDayRange(toDate).from;
  const eventsFrom = localDayRange(addDays(fromDate, -1)).from; // an early arrival to a shift that starts at midnight falls on the previous date
  const eventsTo = localDayRange(nextDate(toDate)).from; // a late arrival to a night shift can fall on the next date
  const book = await loadPlans(c, emps, fromDate, toDate);
  const [ev, cor, abs, req] = await Promise.all([
    c.query("SELECT employee_id, at, outside_zone, zone_id, device FROM attendance_checkins WHERE kind = 'in' AND employee_id = ANY($1::uuid[]) AND at >= $2 AND at < $3 AND status <> 'rejected'", [ids, eventsFrom, eventsTo]),
    c.query("SELECT employee_id, at FROM attendance_corrections WHERE kind = 'in' AND employee_id = ANY($1::uuid[]) AND at >= $2 AND at < $3", [ids, eventsFrom, eventsTo]),
    c.query(
      `SELECT r.employee_id, r.from_at, r.to_at, t.name, t.paid FROM attendance_requests r LEFT JOIN attendance_absence_types t ON t.id = r.absence_type_id
        WHERE r.type = 'absence' AND r.state = 'approved' AND r.employee_id = ANY($1::uuid[]) AND r.from_at < $3 AND r.to_at >= $2`,
      [ids, from, to],
    ),
    c.query(`SELECT id, employee_id, type, state, from_at, to_at FROM attendance_requests r WHERE employee_id = ANY($1::uuid[]) AND from_at < $3 AND to_at >= $2 AND ${ARRIVALS_ONLY} ORDER BY created_at`, [ids, from, to]),
  ]);
  for (const e of emps) {
    out.set(e.id, {
      events: [],
      absences: [],
      requests: [],
      ctx: (date) => book.ctx(e.id, date),
    });
  }
  for (const r of ev.rows as Row[]) out.get(r.employee_id)?.events.push({ at: r.at, outside: r.outside_zone, corrected: false, zoneId: r.zone_id, device: r.device ?? null });
  for (const r of cor.rows as Row[]) out.get(r.employee_id)?.events.push({ at: r.at, outside: false, corrected: true, zoneId: null });
  for (const r of abs.rows as Row[]) out.get(r.employee_id)?.absences.push({ from: r.from_at, to: r.to_at, typeName: r.name, paid: r.paid });
  for (const r of req.rows as Row[]) out.get(r.employee_id)?.requests.push({ id: r.id, type: r.type, state: r.state, from: r.from_at, to: r.to_at });
  return out;
}

export type CheckinSource = { kind: 'kiosk' | 'zone' | 'remote' | 'correction'; name: string | null };

/**
 * Where the check-in at `firstIn` came from, for the overview: an approved correction, a kiosk (by its name), a check-in outside
 * every zone, or the zone it was made in. Null when there is no such event.
 */
export function checkinSource(events: DayData['events'], firstIn: Date | null, names: { zones: Map<string, string>; kiosks: Map<string, string> }): CheckinSource | null {
  if (!firstIn) return null;
  const e = events.find((x) => x.at.getTime() === firstIn.getTime());
  if (!e) return null;
  if (e.corrected) return { kind: 'correction', name: null };
  if (e.device?.startsWith('kiosk:')) return { kind: 'kiosk', name: names.kiosks.get(e.device.slice(6)) ?? null };
  if (e.outside || !e.zoneId) return { kind: 'remote', name: null };
  return { kind: 'zone', name: names.zones.get(e.zoneId) ?? null };
}

const covers = (a: { from: Date; to: Date }, date: string): boolean => {
  const r = localDayRange(date);
  return a.from < r.to && a.to >= r.from;
};

export interface Scope {
  admin: boolean;
  employee: EmpRef | null;
  managed: string[];
}
/** Whose attendance this person may read: everyone's (administrator), the managed departments', their own. From the database, never the token. */
export async function loadScope(c: PoolClient, a: AuthedUser): Promise<Scope> {
  const e = (await c.query(`${EMP_SELECT} WHERE e.user_id = $1 AND e.active`, [a.userId])).rows[0];
  const m = await c.query('SELECT department_id FROM attendance_department_managers WHERE user_id = $1', [a.userId]);
  return { admin: a.role === 'org_admin', employee: e ? toEmp(e) : null, managed: m.rows.map((r: Row) => r.department_id as string) };
}
const canSee = (s: Scope, e: EmpRef): boolean => s.admin || s.employee?.id === e.id || (e.departmentId !== null && s.managed.includes(e.departmentId));

export interface HrDeps {
  now?: () => Date;
}

/** Employee history, requests with their approval, and the manager's and administrator's views. All reads are scoped by the role the database gives. */
export class HrService {
  private readonly now: () => Date;
  constructor(private readonly pool: Pool, deps: HrDeps = {}) {
    this.now = deps.now ?? (() => new Date());
  }

  private audit(c: PoolClient, a: AuthedUser, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, action, target.slice(0, 500)]);
  }

  /** What the HR tab shows this person; the role comes from the database, never from the token. */
  access(a: AuthedUser) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const s = await loadScope(c, a);
      const depts = s.managed.length ? (await c.query('SELECT id, name FROM departments WHERE id = ANY($1::uuid[]) ORDER BY lower(name)', [s.managed])).rows : [];
      return { isEmployee: s.employee !== null, isManager: s.managed.length > 0, isAdmin: s.admin, managedDepartments: depts.map((d: Row) => ({ id: d.id as string, name: d.name as string })) };
    });
  }

  // --- history ---------------------------------------------------------------------------------------------

  history(a: AuthedUser, month: string, employeeId?: string) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const s = await loadScope(c, a);
      let emp = s.employee;
      if (employeeId && employeeId !== s.employee?.id) {
        const r = UUID_RE.test(employeeId) ? (await c.query(`${EMP_SELECT} WHERE e.id = $1`, [employeeId])).rows[0] : undefined;
        if (!r || !canSee(s, toEmp(r))) throw new AttendanceError(404, 'employee not found'); // the same answer for "missing" and "not yours"
        emp = toEmp(r);
      }
      if (!emp) throw refuse(403, 'not_an_employee');
      const first = `${month}-01`;
      const end = nextDate(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10)); // first day of the next month
      const today = localTime(this.now()).date;
      const data = (await loadEmployeeDays(c, [emp], first, end)).get(emp.id)!;
      const days = [];
      for (let d = first; d < end; d = nextDate(d)) {
        if (d > today) break;
        if (!employedOn(emp.hiredOn, d, emp.endedOn, emp.breaks)) continue; // not employed yet: no day to show
        const sum = dayStatusAt(data.events, data.ctx(d), this.now());
        const abs = data.absences.find((x) => covers(x, d));
        days.push({
          date: d,
          state: sum.state,
          firstIn: sum.firstIn?.toISOString() ?? null,
          lateMinutes: sum.lateMinutes,
          corrected: data.events.some((e) => e.corrected && localTime(e.at).date === d),
          absence: abs ? { typeName: abs.typeName, paid: abs.paid } : null,
          requests: data.requests.filter((r) => covers(r, d)).map((r) => ({ id: r.id, type: r.type, state: r.state })),
        });
      }
      return { month, employee: { id: emp.id, name: emp.name }, days };
    });
  }

  /** The absence types an employee can pick (the administrator defines them). */
  absenceTypes(a: AuthedUser) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const s = await loadScope(c, a);
      if (!s.employee) throw refuse(403, 'not_an_employee');
      return { items: (await c.query('SELECT id, name, paid, tracks_balance, unit FROM attendance_absence_types WHERE NOT archived ORDER BY lower(name)')).rows.map((r: Row) => ({ id: r.id as string, name: r.name as string, paid: r.paid as boolean, tracksBalance: r.tracks_balance as boolean, unit: r.unit as 'calendar' | 'working' })) };
    });
  }

  // --- requests --------------------------------------------------------------------------------------------

  createRequest(a: AuthedUser, i: { type: 'correction'; at: Date; reason: string } | { type: 'absence'; absenceTypeId: string; from: string; to: string; reason: string }) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const s = await loadScope(c, a);
      if (!s.employee) throw refuse(403, 'not_an_employee');
      const now = this.now();
      const today = localTime(now).date;
      const pending = (await c.query("SELECT count(*)::int AS n FROM attendance_requests r WHERE employee_id = $1 AND state = 'pending' AND " + ARRIVALS_ONLY, [s.employee.id])).rows[0].n as number;
      if (pending >= MAX_PENDING_REQUESTS) throw refuse(409, 'too_many_pending');
      let id: string;
      if (i.type === 'correction') {
        if (i.at > now || i.at.getTime() < now.getTime() - 45 * DAY_MS) throw refuse(400, 'bad_time');
        id = (await c.query(
          `INSERT INTO attendance_requests (org_id, employee_id, type, correction_kind, from_at, to_at, reason) VALUES ($1, $2, 'correction', 'in', $3, $3, $4) RETURNING id`,
          [a.orgId, s.employee.id, i.at, i.reason],
        )).rows[0].id;
      } else {
        const span = (new Date(`${i.to}T00:00:00Z`).getTime() - new Date(`${i.from}T00:00:00Z`).getTime()) / DAY_MS;
        const lowest = new Date(new Date(`${today}T00:00:00Z`).getTime() - 45 * DAY_MS).toISOString().slice(0, 10);
        if (span < 0 || span > 92 || i.from < lowest || i.to > new Date(new Date(`${today}T00:00:00Z`).getTime() + 366 * DAY_MS).toISOString().slice(0, 10)) throw refuse(400, 'bad_dates');
        if (!(await c.query('SELECT 1 FROM attendance_absence_types WHERE id = $1 AND NOT archived', [i.absenceTypeId])).rowCount) throw new AttendanceError(404, 'absence type not found');
        const fromAt = localDayRange(i.from).from;
        const toAt = new Date(localDayRange(nextDate(i.to)).from.getTime() - 1000); // the last second of the last day, so its local date stays `to`
        // One request at a time per person, or two sent together would both find the days free.
        await c.query('SELECT 1 FROM attendance_employees WHERE id = $1 FOR UPDATE', [s.employee.id]);
        if (await this.absenceOverlaps(c, s.employee.id, fromAt, toAt, ['pending', 'approved'])) throw refuse(409, 'absence_overlap');
        id = (await c.query(
          `INSERT INTO attendance_requests (org_id, employee_id, type, absence_type_id, from_at, to_at, reason) VALUES ($1, $2, 'absence', $3, $4, $5, $6) RETURNING id`,
          [a.orgId, s.employee.id, i.absenceTypeId, fromAt, toAt, i.reason],
        )).rows[0].id;
      }
      await this.audit(c, a, 'attendance.request.create', `${id}:${i.type}:${s.employee.id}`);
      return { id };
    });
  }

  /** Whether another absence of this person covers a day of the range: the same day must not leave the leave balance twice. */
  private async absenceOverlaps(c: PoolClient, employeeId: string, from: Date, to: Date, states: string[], except: string | null = null): Promise<boolean> {
    const r = await c.query("SELECT 1 FROM attendance_requests WHERE employee_id = $1 AND type = 'absence' AND state = ANY($2::text[]) AND from_at <= $4 AND to_at >= $3 AND ($5::uuid IS NULL OR id <> $5) LIMIT 1", [employeeId, states, from, to, except]);
    return (r.rowCount ?? 0) > 0;
  }

  listRequests(a: AuthedUser, state?: 'pending' | 'approved' | 'rejected') {
    return withTenant(this.pool, a.orgId, async (c) => {
      const s = await loadScope(c, a);
      const r = await c.query(
        `SELECT r.id, r.type, r.from_at, r.to_at, r.reason, r.state, r.decided_at, r.decision_note, r.created_at, r.absence_type_id, t.name AS absence_name, EXISTS (SELECT 1 FROM hr_orders o WHERE o.request_id = r.id AND o.cancelled_at IS NULL) AS ordered,
                e.id AS employee_id, e.user_id, e.department_id, COALESCE(NULLIF(u.display_name, ''), e.display_name) AS employee_name
           FROM attendance_requests r JOIN attendance_employees e ON e.id = r.employee_id LEFT JOIN users u ON u.id = e.user_id
           LEFT JOIN attendance_absence_types t ON t.id = r.absence_type_id
          WHERE ${ARRIVALS_ONLY} AND ($1::text IS NULL OR r.state = $1) AND ($2::boolean OR e.user_id = $3 OR e.department_id = ANY($4::uuid[]))
          -- The person's own and the ones still waiting come before the cut: other people's old requests must not push them out.
          ORDER BY (e.user_id IS NOT DISTINCT FROM $3::uuid) DESC, (r.state = 'pending') DESC, r.created_at DESC, r.id LIMIT 500`,
        [state ?? null, s.admin, a.userId, s.managed],
      );
      r.rows.sort((x: Row, y: Row) => y.created_at.getTime() - x.created_at.getTime());
      const balances = await pendingWarnings(c, r.rows, localTime(this.now()).date); // days, balance and "N days over" of pending absence requests
      return {
        items: r.rows.map((x: Row) => {
          const mine = x.user_id === a.userId;
          const manages = s.admin || (x.department_id !== null && s.managed.includes(x.department_id));
          return {
            id: x.id as string,
            type: x.type as 'correction' | 'absence',
            absenceTypeId: x.absence_type_id as string | null,
            absenceName: x.absence_name as string | null,
            from: (x.from_at as Date).toISOString(),
            to: (x.to_at as Date).toISOString(),
            reason: x.reason as string,
            state: x.state as 'pending' | 'approved' | 'rejected' | 'withdrawn',
            note: x.decision_note as string | null,
            decidedAt: x.decided_at ? (x.decided_at as Date).toISOString() : null,
            createdAt: (x.created_at as Date).toISOString(),
            employee: { id: x.employee_id as string, name: x.employee_name as string },
            mine,
            canDecide: x.state === 'pending' && manages && !mine,
            // The person's own unanswered request, or (administrators) an approved absence that no order holds.
            canWithdraw: mine ? x.state === 'pending' : s.admin && x.state === 'approved' && x.type === 'absence' && !x.ordered,
            balance: balances.get(x.id as string) ?? null,
          };
        }),
      };
    });
  }

  decide(a: AuthedUser, id: string, decision: 'approve' | 'reject', note: string) {
    return withTenant(this.pool, a.orgId, async (c) => {
      if (!UUID_RE.test(id)) throw new AttendanceError(404, 'request not found');
      const s = await loadScope(c, a);
      const r = (await c.query(
        `SELECT r.id, r.type, r.state, r.from_at, r.to_at, r.absence_type_id, r.employee_id, e.user_id, e.department_id
           FROM attendance_requests r JOIN attendance_employees e ON e.id = r.employee_id WHERE r.id = $1 AND ${ARRIVALS_ONLY} FOR UPDATE OF r`,
        [id],
      )).rows[0] as Row | undefined;
      if (!r) throw new AttendanceError(404, 'request not found');
      if (r.user_id === a.userId) throw refuse(403, 'own_request'); // nobody decides their own request, an administrator included
      if (!(s.admin || (r.department_id && s.managed.includes(r.department_id)))) throw new AttendanceError(404, 'request not found');
      if (r.state !== 'pending') throw refuse(409, 'already_decided');
      if (decision === 'approve') await assertMonthsOpen(c, r.from_at, r.to_at);
      if (decision === 'approve' && r.type === 'absence') {
        // Requests from before the rule above may still overlap an approved one.
        await c.query('SELECT 1 FROM attendance_employees WHERE id = $1 FOR UPDATE', [r.employee_id]);
        if (await this.absenceOverlaps(c, r.employee_id, r.from_at, r.to_at, ['approved'], id)) throw refuse(409, 'absence_overlap');
      }
      const state = decision === 'approve' ? 'approved' : 'rejected';
      await c.query('UPDATE attendance_requests SET state = $2, decided_by = $3, decided_at = now(), decision_note = $4 WHERE id = $1', [id, state, a.userId, note || null]);
      // The original check-ins stay as they are: an approved correction is a record of its own that the day summaries read next to them.
      if (decision === 'approve' && r.type === 'correction') {
        await c.query("INSERT INTO attendance_corrections (org_id, request_id, employee_id, kind, at, decided_by) VALUES ($1, $2, $3, 'in', $4, $5)", [a.orgId, id, r.employee_id, r.from_at, a.userId]);
      }
      await this.audit(c, a, `attendance.request.${decision}`, `${id}:${r.type}:${r.employee_id}`);
      // A tracked leave type: the days of the range leave the balance now (it may go negative; later accruals repay it).
      if (decision === 'approve' && r.type === 'absence') {
        const days = await deductForApproval(c, a.userId, { id, employeeId: r.employee_id, absenceTypeId: r.absence_type_id, fromAt: r.from_at, toAt: r.to_at });
        if (days !== null) await this.audit(c, a, 'attendance.balance.deduct', `${id}:${r.employee_id}:${days}`);
      }
      return { id, state };
    });
  }

  /** The employee takes back a request nobody has answered; an administrator takes back an approved absence (the leave was moved or called off). */
  withdraw(a: AuthedUser, id: string) {
    return withTenant(this.pool, a.orgId, async (c) => {
      if (!UUID_RE.test(id)) throw new AttendanceError(404, 'request not found');
      const s = await loadScope(c, a);
      const r = (await c.query(
        `SELECT r.type, r.state, r.employee_id, e.user_id, EXISTS (SELECT 1 FROM hr_orders o WHERE o.request_id = r.id AND o.cancelled_at IS NULL) AS ordered
           FROM attendance_requests r JOIN attendance_employees e ON e.id = r.employee_id WHERE r.id = $1 AND ${ARRIVALS_ONLY} FOR UPDATE OF r`,
        [id],
      )).rows[0] as Row | undefined;
      const mine = r?.user_id === a.userId;
      if (!r || !(mine || s.admin)) throw new AttendanceError(404, 'request not found');
      if (mine) {
        if (r.state !== 'pending') throw refuse(409, 'already_decided');
        await c.query("UPDATE attendance_requests SET state = 'withdrawn' WHERE id = $1", [id]);
      } else {
        if (r.state !== 'approved' || r.type !== 'absence') throw refuse(409, 'not_approved');
        if (r.ordered) throw refuse(409, 'has_order'); // the order is cancelled in the register, and takes its days along
        await withdrawAbsence(c, a, id, '');
      }
      await this.audit(c, a, 'attendance.request.withdraw', `${id}:${r.type}:${r.employee_id}`);
      return { id, state: 'withdrawn' as const };
    });
  }

  // --- notices ---------------------------------------------------------------------------------------------

  notices(a: AuthedUser) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const r = await c.query("SELECT id, kind, day::text AS day, created_at FROM attendance_notices WHERE user_id = $1 AND read_at IS NULL AND kind <> 'unclosed' ORDER BY day DESC LIMIT 30", [a.userId]);
      return { items: r.rows.map((x: Row) => ({ id: x.id as string, kind: x.kind as 'roster_change' | 'swap' | 'swap_request' | 'swap_refused', day: x.day as string, createdAt: (x.created_at as Date).toISOString() })) };
    });
  }

  readNotice(a: AuthedUser, id: string) {
    return withTenant(this.pool, a.orgId, async (c) => {
      if (!UUID_RE.test(id)) throw new AttendanceError(404, 'notice not found');
      const r = await c.query('UPDATE attendance_notices SET read_at = COALESCE(read_at, now()) WHERE id = $1 AND user_id = $2', [id, a.userId]);
      if (!r.rowCount) throw new AttendanceError(404, 'notice not found');
      return { ok: true as const };
    });
  }

  // --- today -----------------------------------------------------------------------------------------------

  today(a: AuthedUser, f: { departmentId?: string; zoneId?: string }) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const s = await loadScope(c, a);
      if (!s.admin && !s.managed.length) throw refuse(403, 'not_a_manager');
      if (f.departmentId && !s.admin && !s.managed.includes(f.departmentId)) throw new AttendanceError(404, 'department not found');
      const now = this.now();
      const { date } = localTime(now);
      const emps = (await c.query(
        `${EMP_SELECT} WHERE e.active AND ($1::boolean OR e.department_id = ANY($2::uuid[])) AND ($3::uuid IS NULL OR e.department_id = $3) ORDER BY lower(COALESCE(NULLIF(u.display_name, ''), e.display_name)), e.id`,
        [s.admin, s.managed, f.departmentId ?? null],
      )).rows.map(toEmp);
      const data = await loadEmployeeDays(c, emps, date, nextDate(date));
      const byId = async (sql: string) => new Map<string, string>((await c.query(sql)).rows.map((d: Row) => [d.id as string, d.name as string]));
      const names = await byId('SELECT id, name FROM departments');
      const places = { zones: await byId('SELECT id, name FROM attendance_zones'), kiosks: await byId('SELECT id, name FROM attendance_kiosks') };

      type Person = {
        employeeId: string;
        name: string;
        departmentId: string | null;
        department: string | null;
        firstIn: string | null;
        lateMinutes: number;
        expectedAt: string | null;
        source: CheckinSource | null;
      };
      const empty = () => ({ expected: 0, present: 0, late: 0, absent: 0, onAbsence: 0, remote: 0 });
      type Counts = ReturnType<typeof empty>;
      const total = empty();
      const per = new Map<string, Counts & { departmentId: string | null; name: string | null }>();
      // The counted lists, plus the people expected today and not in yet (notArrived).
      type ListKey = 'present' | 'late' | 'absent' | 'remote' | 'notArrived' | 'onAbsence';
      const lists: Record<ListKey, Person[]> = { present: [], late: [], absent: [], remote: [], notArrived: [], onAbsence: [] };
      const add = (list: ListKey, p: Person) => void (lists[list].length < LIST_CAP && lists[list].push(p));
      for (const e of emps) {
        const d = data.get(e.id)!;
        if (!employedOn(e.hiredOn, date, e.endedOn, e.breaks)) continue; // starts later or left: not expected, never absent
        const ctx = d.ctx(date);
        const sum = planDayStatus(d.events, ctx);
        // Today's check-ins, and the arrival before midnight that counts for today.
        const todays = d.events.filter((x) => localTime(x.at).date === date || x.at.getTime() === sum.firstIn?.getTime());
        if (f.zoneId && !todays.some((x) => x.zoneId === f.zoneId)) continue; // a zone filter keeps the people who checked in at that zone
        const plan = ctx.plan;
        const working = !plan.off && plan.start !== null && plan.end !== null;
        const key = e.departmentId ?? '';
        const dep = per.get(key) ?? { ...empty(), departmentId: e.departmentId, name: e.departmentId ? (names.get(e.departmentId) ?? null) : null };
        per.set(key, dep);
        const person: Person = {
          employeeId: e.id,
          name: e.name,
          departmentId: e.departmentId,
          department: e.departmentId ? (names.get(e.departmentId) ?? null) : null,
          firstIn: sum.firstIn?.toISOString() ?? null,
          lateMinutes: sum.lateMinutes,
          expectedAt: working ? plan.start!.toISOString() : null,
          source: checkinSource(d.events, sum.firstIn, places),
        };
        const hit = (k: keyof Counts, list?: ListKey) => {
          total[k]++;
          dep[k]++;
          if (list) add(list, person);
        };
        const away = d.absences.some((x) => covers(x, date));
        // Who came without being due (a day off, no schedule, on leave) is counted too, so "arrived of expected" never hides an absence.
        if ((working && !away) || sum.firstIn) hit('expected');
        if (sum.firstIn) {
          hit('present', 'present');
          if (sum.lateMinutes > 0) hit('late', 'late');
          if (todays.some((x) => x.outside)) hit('remote', 'remote');
        } else if (away) hit('onAbsence', 'onAbsence');
        else if (working) {
          add('notArrived', person); // expected today and not in yet, before or after the start
          if (!stillAwaited(plan, now)) hit('absent', 'absent'); // scheduled, past start + grace, nobody has checked in
        }
      }
      return { date, totals: total, departments: [...per.values()], lists };
    });
  }

  // --- department managers (administrator) -----------------------------------------------------------------

  listManagers(a: AuthedUser) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const r = await c.query(
        `SELECT m.department_id, m.user_id, COALESCE(NULLIF(u.display_name, ''), u.email) AS name FROM attendance_department_managers m JOIN users u ON u.id = m.user_id ORDER BY lower(COALESCE(NULLIF(u.display_name, ''), u.email))`,
      );
      return { items: r.rows.map((x: Row) => ({ departmentId: x.department_id as string, userId: x.user_id as string, name: x.name as string })) };
    });
  }

  addManager(a: AuthedUser, departmentId: string, userId: string) {
    return withTenant(this.pool, a.orgId, async (c) => {
      if (!(await c.query('SELECT 1 FROM departments WHERE id = $1', [departmentId])).rowCount) throw new AttendanceError(404, 'department not found');
      if (!(await c.query('SELECT 1 FROM users WHERE id = $1 AND NOT disabled', [userId])).rowCount) throw new AttendanceError(404, 'user not found');
      const r = await c.query('INSERT INTO attendance_department_managers (org_id, department_id, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [a.orgId, departmentId, userId]);
      if (r.rowCount) await this.audit(c, a, 'attendance.manager.add', `${departmentId}:${userId}`);
      return { departmentId, userId };
    });
  }

  removeManager(a: AuthedUser, departmentId: string, userId: string) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const r = await c.query('DELETE FROM attendance_department_managers WHERE department_id = $1 AND user_id = $2', [departmentId, userId]);
      if (!r.rowCount) throw new AttendanceError(404, 'manager not found');
      await this.audit(c, a, 'attendance.manager.remove', `${departmentId}:${userId}`);
      return { ok: true as const };
    });
  }
}
