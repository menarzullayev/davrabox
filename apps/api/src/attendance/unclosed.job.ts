import { Logger } from '@nestjs/common';
import type { Pool } from 'pg';
import { withTenant } from '../db/tenant.js';
import { loadEmployeeDays, nextDate, type EmpRef } from './hr.service.js';
import { employedOn, localDayRange, localTime } from './schedule.js';
import { planDayStatus } from './shifts.js';

/** Advisory-lock key: one API instance looks for unclosed days at a time. */
export const UNCLOSED_LOCK = 'davrabox.attendance_unclosed';

export interface UnclosedDeps {
  /** Sends the employee an email about the day (best effort); only called when the in-app notice was newly created. */
  notify?: (orgId: string, userId: string, day: string) => Promise<unknown>;
  now?: () => Date;
  /** Restricts the pass to these organizations (tests share a database). Production leaves it unset. */
  onlyOrgs?: string[];
}

/**
 * Finds yesterday's days that have an arrival but no departure and tells the employee (in-app notice, then email). The day
 * itself stays computed ("unclosed" by dayStatus): nothing is closed automatically, the employee files a correction. The notice
 * is unique per employee and day, so running the job again (or on two instances) notifies once.
 */
export class UnclosedDaysJob {
  private timer: NodeJS.Timeout | null = null;
  private readonly log = new Logger('AttendanceUnclosed');

  constructor(private readonly pool: Pool, private readonly deps: UnclosedDeps = {}) {}

  async runOnce(): Promise<{ skipped: boolean; notified: number }> {
    const lock = await this.pool.connect();
    try {
      const l = await lock.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok', [UNCLOSED_LOCK]);
      if (!l.rows[0]?.ok) return { skipped: true, notified: 0 };
      try {
        const now = this.deps.now?.() ?? new Date();
        const yesterday = localTime(new Date(localDayRange(localTime(now).date).from.getTime() - 3_600_000)).date;
        const orgs = (await this.pool.query<{ org_id: string }>('SELECT org_id FROM privacy_list_orgs()')).rows.map((r) => r.org_id);
        let notified = 0;
        for (const orgId of orgs) {
          if (this.deps.onlyOrgs && !this.deps.onlyOrgs.includes(orgId)) continue;
          try {
            notified += await this.sweep(orgId, yesterday, now);
          } catch (e) {
            this.log.warn(`unclosed days failed for one organization: ${e instanceof Error ? e.message : 'error'}`);
          }
        }
        return { skipped: false, notified };
      } finally {
        await lock.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [UNCLOSED_LOCK]);
      }
    } finally {
      lock.release();
    }
  }

  private async sweep(orgId: string, day: string, now: Date): Promise<number> {
    const fresh = await withTenant(this.pool, orgId, async (c) => {
      const emps: EmpRef[] = (await c.query(
        `SELECT e.id, e.user_id, e.display_name AS name, e.department_id, e.schedule_id, to_char(u.hired_on, 'YYYY-MM-DD') AS hired_on FROM attendance_employees e JOIN users u ON u.id = e.user_id WHERE e.active AND NOT u.disabled`,
      )).rows.map((r) => ({ id: r.id, userId: r.user_id, name: r.name, departmentId: r.department_id, scheduleId: r.schedule_id, hiredOn: r.hired_on }));
      const data = await loadEmployeeDays(c, emps, day, nextDate(day)); // events run into the next morning, for night shifts
      const out: string[] = [];
      for (const e of emps) {
        if (!employedOn(e.hiredOn, day)) continue;
        const d = data.get(e.id)!;
        const ctx = d.ctx(day);
        const sum = planDayStatus(d.events, ctx);
        if (sum.state !== 'unclosed') continue;
        // A shift (not the weekly schedule) may still be running or inside its check-out window: judge it once that has passed.
        const p = ctx.plan;
        if ((p.source === 'override' || p.source === 'pattern') && p.end && now.getTime() < p.end.getTime() + ctx.afterMin * 60_000) continue;
        const r = await c.query("INSERT INTO attendance_notices (org_id, employee_id, user_id, kind, day) VALUES ($1, $2, $3, 'unclosed', $4) ON CONFLICT DO NOTHING", [orgId, e.id, e.userId, day]);
        if (r.rowCount) out.push(e.userId!);
      }
      return out;
    });
    for (const userId of fresh) await this.deps.notify?.(orgId, userId, day).catch(() => undefined);
    return fresh.length;
  }

  start(intervalMs = 3_600_000): void {
    if (this.timer) return;
    const tick = () => {
      this.runOnce().then(
        (r) => {
          if (r.notified) this.log.log(`${r.notified} unclosed day(s) reported`);
        },
        (e: unknown) => this.log.warn(`unclosed days pass failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    };
    tick();
    this.timer = setInterval(tick, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
