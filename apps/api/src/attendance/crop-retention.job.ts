import { Logger } from '@nestjs/common';
import type { Pool } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { AttendanceStore } from './store.js';

/** Advisory-lock key: one API instance applies the check-in photo retention at a time. */
export const CROP_RETENTION_LOCK = 'davrabox.attendance_crop_retention';

const DAY_MS = 86_400_000;
const BATCH = 200;
const MAX_ROUNDS = 25;

export interface CropRetentionDeps {
  /** Null = no object storage configured: nothing is cleared (the objects might still exist) and the pass reports failures. */
  store: AttendanceStore | null;
  now?: () => number;
  /** Restricts the pass to these organizations (tests share a database). Production leaves it unset. */
  onlyOrgs?: string[];
}

export interface CropRetentionReport {
  skipped: boolean;
  purged: number;
  failures: number;
}

/**
 * Makes "check-in photos are kept N days" true (attendance_settings.photo_retention_days; NULL = keep until deleted): every check-in
 * older than N days loses its encrypted face crop. Object first, row second: the crop key fields are cleared only after the object
 * is gone, so a failed delete is simply retried next pass. The check-in row (time, place, score) stays: it is the attendance record.
 */
export class CropRetentionJob {
  private timer: NodeJS.Timeout | null = null;
  private readonly log = new Logger('AttendanceCropRetention');

  constructor(private readonly pool: Pool, private readonly deps: CropRetentionDeps) {}

  async runOnce(): Promise<CropRetentionReport> {
    const rep: CropRetentionReport = { skipped: false, purged: 0, failures: 0 };
    const lock = await this.pool.connect();
    let locked = false;
    try {
      const l = await lock.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok', [CROP_RETENTION_LOCK]);
      locked = Boolean(l.rows[0]?.ok);
      if (!locked) return { ...rep, skipped: true };
      const t = this.deps.now?.() ?? Date.now();
      const orgs = (await this.pool.query<{ org_id: string }>('SELECT org_id FROM privacy_list_orgs()')).rows.map((r) => r.org_id);
      for (const orgId of orgs) {
        if (this.deps.onlyOrgs && !this.deps.onlyOrgs.includes(orgId)) continue;
        try {
          await this.sweep(orgId, t, rep);
        } catch (e) {
          rep.failures++;
          this.log.warn(`check-in photo retention failed for one organization: ${e instanceof Error ? e.message : 'error'}`);
        }
      }
      return rep;
    } finally {
      if (locked) await lock.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [CROP_RETENTION_LOCK]).catch(() => undefined);
      lock.release();
    }
  }

  private async sweep(orgId: string, t: number, rep: CropRetentionReport): Promise<void> {
    const s = await withTenant(this.pool, orgId, (c) => c.query<{ days: number | null }>('SELECT photo_retention_days AS days FROM attendance_settings'));
    const days = s.rows[0]?.days ?? null;
    if (days === null || !Number.isInteger(days) || days < 1) return; // keep until deleted
    const cut = new Date(t - days * DAY_MS).toISOString();
    let purged = 0;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const rows = (await withTenant(this.pool, orgId, (c) =>
        c.query<{ id: string; key: string }>(
          'SELECT id, crop_object_key AS key FROM attendance_checkins WHERE crop_object_key IS NOT NULL AND at < $1::timestamptz ORDER BY at LIMIT $2',
          [cut, BATCH],
        ),
      )).rows;
      if (!rows.length) break;
      if (!this.deps.store) {
        rep.failures += rows.length;
        break;
      }
      const gone: string[] = [];
      for (const r of rows) {
        try {
          await this.deps.store.delete(r.key);
          gone.push(r.id);
        } catch {
          rep.failures++;
        }
      }
      if (gone.length) {
        await withTenant(this.pool, orgId, (c) =>
          c.query('UPDATE attendance_checkins SET crop_object_key = NULL, crop_wrapped_key = NULL, crop_kek_id = NULL WHERE id = ANY($1::uuid[])', [gone]),
        );
      }
      purged += gone.length;
      if (gone.length < rows.length) break; // something could not be deleted: do not spin on it, the next pass retries
    }
    rep.purged += purged;
    if (purged > 0) {
      await withTenant(this.pool, orgId, (c) =>
        c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, NULL, $2, $3)', [orgId, 'attendance.crop.purge', `checkins=${purged},days=${days}`]),
      );
    }
  }

  start(intervalMs = 3_600_000, firstRunMs = 120_000): void {
    if (this.timer) return;
    const tick = () => {
      this.runOnce().then(
        (r) => {
          if (r.purged || r.failures) this.log.log(`check-in photos past retention: ${r.purged} deleted, ${r.failures} failed`);
        },
        (e: unknown) => this.log.warn(`check-in photo retention pass failed: ${e instanceof Error ? e.message : String(e)}`),
      );
    };
    const first = setTimeout(tick, firstRunMs);
    first.unref();
    this.timer = setInterval(tick, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
