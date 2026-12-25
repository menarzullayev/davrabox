import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { AttendanceError } from './attendance.service.js';
import { localDayRange, localTime } from './schedule.js';
import { round2 } from './balances.js';
import { HIRED_ON } from './hired-on.js';
import { balanceAt, requestDays, summaries, syncBalances, trackedTypes, type BalanceSummary, type TrackedType } from './balances.store.js';

type Row = Record<string, any>;
const refuse = (status: number, code: string) => new AttendanceError(status, code, { code });
const DAY_MS = 86_400_000;
const LEDGER_CAP = 500;

interface Scope {
  admin: boolean;
  employee: { id: string } | null;
  managed: string[];
}

const view = (t: TrackedType) => ({ typeId: t.id, name: t.name, unit: t.unit, accrual: t.accrual, quotaDays: t.quotaDays, carryOverCap: t.carryOverCap });
const line = (s: BalanceSummary) => ({ typeId: s.typeId, balance: s.balance, carriedIn: s.carriedIn, accrued: s.accrued, adjusted: s.adjusted, used: s.used, pending: s.pending });

/** Leave balances: the employee's own, the team's for managers, everything for administrators, and the administrator's manual adjustments. */
export class BalancesService {
  private readonly now: () => Date;
  constructor(private readonly pool: Pool, deps: { now?: () => Date } = {}) {
    this.now = deps.now ?? (() => new Date());
  }

  private audit(c: PoolClient, a: AuthedUser, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, action, target.slice(0, 500)]);
  }

  private async scope(c: PoolClient, a: AuthedUser): Promise<Scope> {
    const e = (await c.query('SELECT id FROM attendance_employees WHERE user_id = $1 AND active', [a.userId])).rows[0];
    const m = await c.query('SELECT department_id FROM attendance_department_managers WHERE user_id = $1', [a.userId]);
    return { admin: a.role === 'org_admin', employee: e ? { id: e.id as string } : null, managed: m.rows.map((r: Row) => r.department_id as string) };
  }

  private today = () => localTime(this.now()).date;

  /** The signed-in employee's balances for the current year. */
  mine(a: AuthedUser) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const s = await this.scope(c, a);
      if (!s.employee) throw refuse(403, 'not_an_employee');
      const today = this.today();
      await syncBalances(c, [s.employee.id], today);
      const types = await trackedTypes(c);
      const sums = await summaries(c, [s.employee.id], Number(today.slice(0, 4)));
      return { year: Number(today.slice(0, 4)), types: types.map(view), balances: sums.map(line) };
    });
  }

  /** Before sending: the days a request would take, the balance and how far over it would go. Never blocks. */
  preview(a: AuthedUser, absenceTypeId: string, from: string, to: string) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const s = await this.scope(c, a);
      if (!s.employee) throw refuse(403, 'not_an_employee');
      const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;
      if (!(span >= 0 && span <= 92)) throw refuse(400, 'bad_dates');
      if (!(await c.query('SELECT 1 FROM attendance_absence_types WHERE id = $1 AND NOT archived', [absenceTypeId])).rowCount) throw new AttendanceError(404, 'absence type not found');
      const t = (await trackedTypes(c, [absenceTypeId]))[0];
      if (!t) return { tracked: false as const };
      const today = this.today();
      await syncBalances(c, [s.employee.id], today);
      const sum = (await summaries(c, [s.employee.id], Number(today.slice(0, 4)))).find((x) => x.typeId === t.id)!;
      const toAt = new Date(localDayRange(new Date(Date.parse(`${to}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10)).from.getTime() - 1000);
      const days = (await requestDays(c, [{ employeeId: s.employee.id, unit: t.unit, fromAt: localDayRange(from).from, toAt }]))[0]!;
      const balance = await balanceAt(c, s.employee.id, t, sum.balance, from, today);
      return { tracked: true as const, unit: t.unit, days, balance, pending: sum.pending, over: round2(Math.max(0, days - balance)) };
    });
  }

  /** Everyone the caller may see: administrators all active employees, managers the employees of their departments. */
  team(a: AuthedUser, departmentId?: string) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const s = await this.scope(c, a);
      if (!s.admin && !s.managed.length) throw refuse(403, 'not_a_manager');
      if (departmentId && !s.admin && !s.managed.includes(departmentId)) throw refuse(403, 'forbidden_department');
      const emps = (await c.query(
        `SELECT e.id, e.department_id, COALESCE(NULLIF(u.display_name, ''), e.display_name) AS name, (${HIRED_ON})::text AS hired_on
           FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id
          WHERE e.active AND ($1::boolean OR e.department_id = ANY($2::uuid[])) AND ($3::uuid IS NULL OR e.department_id = $3)
          ORDER BY lower(COALESCE(NULLIF(u.display_name, ''), e.display_name)), e.id`,
        [s.admin, s.managed, departmentId ?? null],
      )).rows as Row[];
      const today = this.today();
      const ids = emps.map((e) => e.id as string);
      await syncBalances(c, ids, today);
      const sums = await summaries(c, ids, Number(today.slice(0, 4)));
      const types = await trackedTypes(c);
      return {
        year: Number(today.slice(0, 4)),
        types: types.map(view),
        items: emps.map((e) => ({ employeeId: e.id as string, name: e.name as string, departmentId: e.department_id as string | null, hiredOn: e.hired_on as string | null, balances: sums.filter((x) => x.employeeId === e.id).map(line) })),
      };
    });
  }

  /** The ledger of one employee and type, newest first: the employee's own, a manager's department, or anyone for an administrator. */
  ledger(a: AuthedUser, employeeId: string | undefined, absenceTypeId: string) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const s = await this.scope(c, a);
      const id = employeeId ?? s.employee?.id;
      if (!id) throw refuse(403, 'not_an_employee');
      if (id !== s.employee?.id && !s.admin) {
        const e = (await c.query('SELECT department_id FROM attendance_employees WHERE id = $1', [id])).rows[0];
        if (!e || !e.department_id || !s.managed.includes(e.department_id)) throw refuse(403, 'forbidden'); // the same answer for "missing" and "not yours"
      } else if (!(await c.query('SELECT 1 FROM attendance_employees WHERE id = $1', [id])).rowCount) throw new AttendanceError(404, 'employee not found');
      await syncBalances(c, [id], this.today());
      const r = await c.query(
        `SELECT l.id, l.kind, l.days, l.year, l.period, l.request_id, l.note, l.created_at, COALESCE(NULLIF(u.display_name, ''), u.email) AS by
           FROM attendance_balance_entries l LEFT JOIN users u ON u.id = l.created_by
          WHERE l.employee_id = $1 AND l.absence_type_id = $2 ORDER BY l.created_at DESC, l.id LIMIT ${LEDGER_CAP}`,
        [id, absenceTypeId],
      );
      return {
        items: r.rows.map((x: Row) => ({ id: x.id as string, kind: x.kind as 'accrual' | 'deduction' | 'adjustment' | 'expiry', days: Number(x.days), year: x.year as number, period: x.period as string | null, requestId: x.request_id as string | null, note: x.note as string | null, by: x.by as string | null, createdAt: (x.created_at as Date).toISOString() })),
      };
    });
  }

  /** A manual correction by an administrator; the note is required and kept in the ledger. The audit entry holds ids and days, not the note. */
  adjust(a: AuthedUser, i: { employeeId: string; absenceTypeId: string; days: number; note: string }) {
    return withTenant(this.pool, a.orgId, async (c) => {
      if (!(await c.query('SELECT 1 FROM attendance_employees WHERE id = $1', [i.employeeId])).rowCount) throw new AttendanceError(404, 'employee not found');
      if (!(await trackedTypes(c, [i.absenceTypeId])).length) throw new AttendanceError(404, 'absence type not found or keeps no balance');
      const today = this.today();
      await syncBalances(c, [i.employeeId], today);
      const id = (await c.query(
        `INSERT INTO attendance_balance_entries (org_id, employee_id, absence_type_id, kind, days, year, note, created_by) VALUES ($1, $2, $3, 'adjustment', $4, $5, $6, $7) RETURNING id`,
        [a.orgId, i.employeeId, i.absenceTypeId, i.days, Number(today.slice(0, 4)), i.note, a.userId],
      )).rows[0].id as string;
      await this.audit(c, a, 'attendance.balance.adjust', `${i.employeeId}:${i.absenceTypeId}:${i.days}`);
      const sum = (await summaries(c, [i.employeeId], Number(today.slice(0, 4)))).find((x) => x.typeId === i.absenceTypeId)!;
      return { id, balance: sum.balance };
    });
  }

  /** The hiring date that starts an employee's accrual (null = the day the employee was added). Affects periods not accrued yet. */
  setHiredOn(a: AuthedUser, employeeId: string, hiredOn: string | null) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const e = (await c.query('SELECT user_id FROM attendance_employees WHERE id = $1', [employeeId])).rows[0] as Row | undefined;
      if (!e) throw new AttendanceError(404, 'employee not found');
      if (e.user_id) await c.query('UPDATE users SET hired_on = $2 WHERE id = $1', [e.user_id, hiredOn]);
      else await c.query('UPDATE attendance_employees SET hired_on = $2 WHERE id = $1', [employeeId, hiredOn]);
      await this.audit(c, a, 'attendance.balance.start_date', `${employeeId}:${hiredOn ?? 'none'}`);
      return { employeeId, hiredOn };
    });
  }
}
