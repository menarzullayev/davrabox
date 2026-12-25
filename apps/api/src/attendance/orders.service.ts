import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { AttendanceError } from './attendance.service.js';
import { deductForApproval } from './balances.store.js';
import { nextDate } from './hr.service.js';
import { localDayRange, localTime } from './schedule.js';

type Row = Record<string, any>;
const refuse = (status: number, code: string) => new AttendanceError(status, code, { code });
const DAY_MS = 86_400_000;
const LIST_CAP = 1000;

export const ORDER_KINDS = ['hire', 'dismiss', 'transfer', 'leave', 'trip', 'reward', 'reprimand', 'other'] as const;
export type OrderKind = (typeof ORDER_KINDS)[number];
/** The kinds whose days can go into the timesheet. */
const AWAY: readonly OrderKind[] = ['leave', 'trip'];

export interface NewOrder {
  number: string;
  date: string;
  kind: OrderKind;
  employeeId: string | null;
  from: string | null;
  to: string | null;
  body: string;
  /** Leave and business trips: the absence type the days get in the timesheet; null keeps the order on paper only. */
  absenceTypeId: string | null;
}

const NAME = "COALESCE(NULLIF(u.display_name, ''), e.display_name)";

/** The organisation's register of HR orders (administrators only; the controller checks the role). */
export class OrdersService {
  private readonly now: () => Date;
  constructor(private readonly pool: Pool, deps: { now?: () => Date } = {}) {
    this.now = deps.now ?? (() => new Date());
  }

  private audit(c: PoolClient, a: AuthedUser, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, action, target.slice(0, 500)]);
  }

  /** One year's orders, newest first, with what the form needs: the people, the absence types and the next free number. */
  list(a: AuthedUser, year: number) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const r = await c.query(
        `SELECT o.id, o.number, o.order_date::text AS date, o.kind, o.employee_id, ${NAME} AS employee, d.name AS department, o.starts_on::text AS starts_on, o.ends_on::text AS ends_on, o.body,
                o.request_id IS NOT NULL AS in_timesheet, t.name AS absence, o.cancelled_at, COALESCE(NULLIF(b.display_name, ''), b.email) AS by
           FROM hr_orders o LEFT JOIN attendance_employees e ON e.id = o.employee_id LEFT JOIN users u ON u.id = e.user_id
           LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN attendance_absence_types t ON t.id = o.absence_type_id LEFT JOIN users b ON b.id = o.created_by
          WHERE o.year = $1 ORDER BY o.order_date DESC, o.created_at DESC, o.id LIMIT ${LIST_CAP}`,
        [year],
      );
      const next = (await c.query("SELECT coalesce(max(number::bigint), 0) + 1 AS n FROM hr_orders WHERE year = $1 AND number ~ '^[0-9]{1,9}$'", [year])).rows[0].n;
      const people = await c.query(`SELECT e.id, ${NAME} AS name FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id WHERE e.active ORDER BY lower(${NAME}), e.id`);
      const types = await c.query('SELECT id, name FROM attendance_absence_types WHERE NOT archived ORDER BY lower(name)');
      const org = (await c.query('SELECT name FROM organizations WHERE id = $1', [a.orgId])).rows[0];
      return {
        organization: (org?.name ?? '') as string,
        nextNumber: String(next),
        employees: people.rows.map((x: Row) => ({ id: x.id as string, name: x.name as string })),
        absenceTypes: types.rows.map((x: Row) => ({ id: x.id as string, name: x.name as string })),
        items: r.rows.map((x: Row) => ({
          id: x.id as string,
          number: x.number as string,
          date: x.date as string,
          kind: x.kind as OrderKind,
          employeeId: x.employee_id as string | null,
          employee: x.employee as string | null,
          department: x.department as string | null,
          from: x.starts_on as string | null,
          to: x.ends_on as string | null,
          body: x.body as string,
          inTimesheet: x.in_timesheet as boolean,
          absence: x.absence as string | null,
          by: x.by as string | null,
          cancelledAt: x.cancelled_at ? (x.cancelled_at as Date).toISOString() : null,
        })),
      };
    });
  }

  create(a: AuthedUser, i: NewOrder) {
    return withTenant(this.pool, a.orgId, async (c) => {
      let userId: string | null = null;
      if (i.employeeId) {
        // Locked: one absence at a time per person, as when a request is sent or approved.
        const e = (await c.query('SELECT user_id FROM attendance_employees WHERE id = $1 FOR UPDATE', [i.employeeId])).rows[0] as Row | undefined;
        if (!e) throw new AttendanceError(404, 'employee not found');
        userId = e.user_id as string | null;
      }
      const away = i.absenceTypeId ? await this.addAbsence(c, a, i, userId) : { requestId: null, balance: 0 };
      const r = await c.query(
        `INSERT INTO hr_orders (org_id, number, order_date, kind, employee_id, starts_on, ends_on, body, absence_type_id, request_id, balance_days, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT (org_id, year, lower(number)) DO NOTHING RETURNING id`,
        [a.orgId, i.number, i.date, i.kind, i.employeeId, i.from, i.to, i.body, i.absenceTypeId, away.requestId, away.balance, a.userId],
      );
      if (!r.rowCount) throw refuse(409, 'number_taken'); // the transaction takes the absence back too
      const id = r.rows[0].id as string;
      await this.audit(c, a, 'attendance.order.create', `${id}:${i.kind}:${i.employeeId ?? '-'}`);
      return { id };
    });
  }

  /** The order's days as an approved absence: the timesheet, today's overview and the leave balance follow it. */
  private async addAbsence(c: PoolClient, a: AuthedUser, i: NewOrder, userId: string | null): Promise<{ requestId: string; balance: number }> {
    if (!AWAY.includes(i.kind) || !i.employeeId || !i.from || !i.to) throw refuse(400, 'bad_dates');
    if (userId === a.userId) throw refuse(403, 'own_request'); // nobody decides their own absence, an administrator included
    const day = (n: number) => new Date(Date.parse(`${localTime(this.now()).date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
    const span = (Date.parse(i.to) - Date.parse(i.from)) / DAY_MS;
    if (span < 0 || span > 366 || i.from < day(-45) || i.to > day(731)) throw refuse(400, 'bad_dates');
    if (!(await c.query('SELECT 1 FROM attendance_absence_types WHERE id = $1 AND NOT archived', [i.absenceTypeId])).rowCount) throw new AttendanceError(404, 'absence type not found');
    const fromAt = localDayRange(i.from).from;
    const toAt = new Date(localDayRange(nextDate(i.to)).from.getTime() - 1000);
    const taken = await c.query("SELECT 1 FROM attendance_requests WHERE employee_id = $1 AND type = 'absence' AND state IN ('pending', 'approved') AND from_at <= $3 AND to_at >= $2 LIMIT 1", [i.employeeId, fromAt, toAt]);
    if (taken.rowCount) throw refuse(409, 'absence_overlap');
    const requestId = (await c.query(
      `INSERT INTO attendance_requests (org_id, employee_id, type, absence_type_id, from_at, to_at, reason) VALUES ($1, $2, 'absence', $3, $4, $5, $6) RETURNING id`,
      [a.orgId, i.employeeId, i.absenceTypeId, fromAt, toAt, `№ ${i.number}`],
    )).rows[0].id as string;
    await c.query("UPDATE attendance_requests SET state = 'approved', decided_by = $2, decided_at = now() WHERE id = $1", [requestId, a.userId]);
    const balance = async () => Number((await c.query('SELECT coalesce(sum(days), 0) AS n FROM attendance_balance_entries WHERE employee_id = $1 AND absence_type_id = $2', [i.employeeId, i.absenceTypeId])).rows[0].n);
    const before = await balance();
    await deductForApproval(c, a.userId, { id: requestId, employeeId: i.employeeId, absenceTypeId: i.absenceTypeId, fromAt, toAt });
    return { requestId, balance: Math.round(((await balance()) - before) * 100) / 100 };
  }

  /** The order stays in the register, marked; its days leave the timesheet and return to the leave balance. */
  cancel(a: AuthedUser, id: string) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const o = (await c.query(
        `SELECT o.number, o.employee_id, o.absence_type_id, o.request_id, o.balance_days, o.starts_on::text AS starts_on, o.cancelled_at, e.user_id
           FROM hr_orders o LEFT JOIN attendance_employees e ON e.id = o.employee_id WHERE o.id = $1 FOR UPDATE OF o`,
        [id],
      )).rows[0] as Row | undefined;
      if (!o) throw new AttendanceError(404, 'order not found');
      if (o.cancelled_at) throw refuse(409, 'already_cancelled');
      if (o.request_id && o.user_id === a.userId) throw refuse(403, 'own_request');
      await c.query('UPDATE hr_orders SET cancelled_by = $2, cancelled_at = now() WHERE id = $1', [id, a.userId]);
      if (o.request_id) {
        await c.query("UPDATE attendance_requests SET state = 'rejected', decided_by = $2, decided_at = now() WHERE id = $1", [o.request_id, a.userId]);
        const days = -Number(o.balance_days);
        if (days !== 0 && o.employee_id && o.absence_type_id) {
          await c.query(
            `INSERT INTO attendance_balance_entries (org_id, employee_id, absence_type_id, kind, days, year, note, created_by) VALUES ($1, $2, $3, 'adjustment', $4, $5, $6, $7)`,
            [a.orgId, o.employee_id, o.absence_type_id, days, Number((o.starts_on as string).slice(0, 4)), `№ ${o.number}`, a.userId],
          );
        }
      }
      await this.audit(c, a, 'attendance.order.cancel', id);
      return { id };
    });
  }
}
