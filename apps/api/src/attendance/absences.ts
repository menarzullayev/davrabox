import type { PoolClient } from 'pg';
import type { AuthedUser } from '../auth/auth.guard.js';
import { AttendanceError } from './attendance.service.js';
import { returnDeduction } from './balances.store.js';
import { localTime } from './schedule.js';

/** A closed month's sheet is the one of the day it was closed: a change of its days would be saved and never seen. The administrator opens the month first. */
export async function assertMonthsOpen(c: PoolClient, from: Date, to: Date): Promise<void> {
  const month = (d: Date) => localTime(d).date.slice(0, 7);
  const r = await c.query('SELECT month FROM attendance_closed_months WHERE month BETWEEN $1 AND $2 ORDER BY month LIMIT 1', [month(from), month(to)]);
  if (r.rowCount) throw new AttendanceError(409, 'the month is closed', { code: 'month_closed', month: r.rows[0].month });
}

/** Takes an approved absence back: its days leave the timesheet and return to the leave balance. */
export async function withdrawAbsence(c: PoolClient, a: AuthedUser, id: string, note: string): Promise<void> {
  const r = (await c.query("SELECT from_at, to_at FROM attendance_requests WHERE id = $1 AND state = 'approved' FOR UPDATE", [id])).rows[0] as { from_at: Date; to_at: Date } | undefined;
  if (!r) return; // the employee and their requests are gone
  await assertMonthsOpen(c, r.from_at, r.to_at);
  await c.query("UPDATE attendance_requests SET state = 'withdrawn', decided_by = $2, decided_at = now(), decision_note = $3 WHERE id = $1", [id, a.userId, note || null]);
  await returnDeduction(c, a.userId, id, note || '-');
}
