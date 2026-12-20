import { Logger } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db/tenant.js';
import { localTime } from './schedule.js';

/** Advisory-lock key: one API instance turns roster changes into notices at a time. */
export const ROSTER_NOTICES_LOCK = 'davrabox.attendance_roster_notices';
const BATCH = 500;
const MAX_BATCHES = 20;

export interface RosterNoticesDeps {
  now?: () => Date;
  /** Restricts the pass to these organizations (tests share a database). Production leaves it unset. */
  onlyOrgs?: string[];
}

interface Change {
  id: string;
  month: string;
  employee_id: string | null;
  kind: string;
  ref_id: string | null;
}

/**
 * Employees whose published plan in the month an organization-wide change (a shift type or a pattern was edited) can touch: those
 * assigned the pattern, or whose pattern or overrides use the shift type. Rows without a reference (written before it existed)
 * touch everyone in a published department who has an assignment or an override in the month.
 */
async function affected(c: PoolClient, ch: Change): Promise<Array<{ id: string; user_id: string | null }>> {
  const first = `${ch.month}-01`;
  const last = new Date(Date.UTC(Number(ch.month.slice(0, 4)), Number(ch.month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const base = `SELECT DISTINCT e.id, e.user_id FROM attendance_employees e
      JOIN attendance_roster_months m ON m.month = $1 AND m.department_id IS NOT DISTINCT FROM e.department_id WHERE e.active AND `;
  const inMonth = `a.employee_id = e.id AND a.start_date <= $3 AND (a.end_date IS NULL OR a.end_date >= $2)`;
  const overrideIn = `o.employee_id = e.id AND o.day BETWEEN $2 AND $3`;
  if (ch.kind === 'pattern' && ch.ref_id) {
    return (await c.query(`${base} EXISTS (SELECT 1 FROM attendance_shift_assignments a WHERE ${inMonth} AND a.pattern_id = $4)`, [ch.month, first, last, ch.ref_id])).rows;
  }
  if (ch.kind === 'shift_type' && ch.ref_id) {
    return (await c.query(
      `${base} (EXISTS (SELECT 1 FROM attendance_shift_assignments a JOIN attendance_shift_pattern_days d ON d.pattern_id = a.pattern_id WHERE ${inMonth} AND d.shift_type_id = $4)
                OR EXISTS (SELECT 1 FROM attendance_shift_overrides o WHERE ${overrideIn} AND o.shift_type_id = $4))`,
      [ch.month, first, last, ch.ref_id],
    )).rows;
  }
  return (await c.query(`${base} (EXISTS (SELECT 1 FROM attendance_shift_assignments a WHERE ${inMonth}) OR EXISTS (SELECT 1 FROM attendance_shift_overrides o WHERE ${overrideIn}))`, [ch.month, first, last])).rows;
}

/**
 * Turns roster changes made after publication (attendance_roster_changes without notified_at) into in-app notices, one per affected
 * employee and day (a later change the same day marks the notice unread again), then marks the changes as told. Changes and notices
 * are written in one transaction per organization, so running the job again, or on two instances, never notifies twice.
 */
export class RosterNoticesJob {
  private timer: NodeJS.Timeout | null = null;
  private readonly log = new Logger('AttendanceRosterNotices');

  constructor(private readonly pool: Pool, private readonly deps: RosterNoticesDeps = {}) {}

  async runOnce(): Promise<{ skipped: boolean; notified: number }> {
    const lock = await this.pool.connect();
    try {
      const l = await lock.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok', [ROSTER_NOTICES_LOCK]);
      if (!l.rows[0]?.ok) return { skipped: true, notified: 0 };
      try {
        const day = localTime(this.deps.now?.() ?? new Date()).date;
        const orgs = (await this.pool.query<{ org_id: string }>('SELECT org_id FROM privacy_list_orgs()')).rows.map((r) => r.org_id);
        let notified = 0;
        for (const orgId of orgs) {
          if (this.deps.onlyOrgs && !this.deps.onlyOrgs.includes(orgId)) continue;
          try {
            notified += await this.sweep(orgId, day);
          } catch (e) {
            this.log.warn(`roster notices failed for one organization: ${e instanceof Error ? e.message : 'error'}`);
          }
        }
        return { skipped: false, notified };
      } finally {
        await lock.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [ROSTER_NOTICES_LOCK]);
      }
    } finally {
      lock.release();
    }
  }

  private async sweep(orgId: string, day: string): Promise<number> {
    let total = 0;
    for (let i = 0; i < MAX_BATCHES; i++) {
      const n = await withTenant(this.pool, orgId, async (c) => {
        const rows = (await c.query<Change>('SELECT id::text AS id, month, employee_id, kind, ref_id FROM attendance_roster_changes WHERE notified_at IS NULL ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED', [BATCH])).rows;
        if (!rows.length) return -1;
        const who = new Map<string, string>(); // employee id -> user id
        for (const ch of rows) {
          if (ch.employee_id) {
            const e = (await c.query('SELECT id, user_id FROM attendance_employees WHERE id = $1 AND active', [ch.employee_id])).rows[0];
            if (e?.user_id) who.set(e.id, e.user_id);
          } else {
            for (const e of await affected(c, ch)) if (e.user_id) who.set(e.id, e.user_id);
          }
        }
        for (const [employeeId, userId] of who) {
          await c.query(
            `INSERT INTO attendance_notices (org_id, employee_id, user_id, kind, day) VALUES ($1,$2,$3,'roster_change',$4) ON CONFLICT (employee_id, kind, day) DO UPDATE SET read_at = NULL`,
            [orgId, employeeId, userId, day],
          );
        }
        await c.query('UPDATE attendance_roster_changes SET notified_at = now() WHERE id = ANY($1::bigint[])', [rows.map((r) => r.id)]);
        return who.size;
      });
      if (n < 0) break;
      total += n;
    }
    return total;
  }

  start(intervalMs = 900_000): void {
    if (this.timer) return;
    const tick = () => {
      this.runOnce().then(
        (r) => {
          if (r.notified) this.log.log(`${r.notified} roster notice(s) created`);
        },
        (e: unknown) => this.log.warn(`roster notices pass failed: ${e instanceof Error ? e.message : String(e)}`),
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
