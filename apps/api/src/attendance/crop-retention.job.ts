import { Logger } from '@nestjs/common';
import type { Pool } from 'pg';
import { withTenant } from '../db/tenant.js';
import { DEFAULT_PHOTO_RETENTION_DAYS } from './schemas.js';
import type { AttendanceStore } from './store.js';

/** Advisory-lock key: one API instance applies the check-in photo retention at a time. */
export const CROP_RETENTION_LOCK = 'davrabox.attendance_crop_retention';

/** The reference photos (and face templates) of somebody who left are deleted this many days after their last working day (owner decision 2026-12-25). */
export const LEAVER_PHOTO_DAYS = 30;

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
 * Makes "check-in photos are kept N days" true (attendance_settings.photo_retention_days; NULL = the default, one year): every check-in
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
          await this.sweepLeavers(orgId, t, rep);
        } catch (e) {
          rep.failures++;
          this.log.warn(`check-in photo retention failed for one organization: ${e instanceof Error ? e.message : 'error'}`);
        }
      }
      await this.sweepDeleted(rep);
      return rep;
    } finally {
      if (locked) await lock.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [CROP_RETENTION_LOCK]).catch(() => undefined);
      lock.release();
    }
  }

  /** The objects of deleted employee documents that nobody removed at the time: the organisation was deleted, or the storage was down (migration 073). */
  private async sweepDeleted(rep: CropRetentionReport): Promise<void> {
    if (!this.deps.store) return;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const keys = (await this.pool.query<{ object_key: string }>('SELECT object_key FROM hr_deleted_objects_list($1::uuid[], $2)', [this.deps.onlyOrgs ?? null, BATCH])).rows.map((r) => r.object_key);
      const gone: string[] = [];
      for (const k of keys) {
        try {
          await this.deps.store.delete(k); // a missing object is a success
          gone.push(k);
        } catch {
          rep.failures++;
        }
      }
      if (gone.length) await this.pool.query('SELECT hr_deleted_objects_done($1::text[])', [gone]);
      if (keys.length < BATCH || gone.length < keys.length) return;
    }
  }

  /** The reference photos of people who left: the photo is for checking arrivals, and there are none any more. */
  private async sweepLeavers(orgId: string, t: number, rep: CropRetentionReport): Promise<void> {
    const cut = new Date(t - LEAVER_PHOTO_DAYS * DAY_MS).toISOString().slice(0, 10);
    const rows = (await withTenant(this.pool, orgId, (c) =>
      c.query<{ id: string; key: string }>(
        'SELECT p.id, p.object_key AS key FROM attendance_photos p JOIN attendance_employees e ON e.id = p.employee_id WHERE e.ended_on < $1::date ORDER BY p.id LIMIT $2',
        [cut, BATCH],
      ),
    )).rows;
    if (!rows.length) return;
    if (!this.deps.store) return void (rep.failures += rows.length);
    const gone: string[] = [];
    for (const r of rows) {
      try {
        await this.deps.store.delete(r.key);
        gone.push(r.id);
      } catch {
        rep.failures++;
      }
    }
    if (!gone.length) return;
    rep.purged += gone.length;
    await withTenant(this.pool, orgId, async (c) => {
      await c.query('DELETE FROM attendance_photos WHERE id = ANY($1::uuid[])', [gone]); // the face template goes with the row
      await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, NULL, $2, $3)', [orgId, 'attendance.photo.purge', `photos=${gone.length},days=${LEAVER_PHOTO_DAYS}`]);
    });
  }

  private async sweep(orgId: string, t: number, rep: CropRetentionReport): Promise<void> {
    const s = await withTenant(this.pool, orgId, (c) => c.query<{ days: number | null }>('SELECT photo_retention_days AS days FROM attendance_settings'));
    const days = s.rows[0]?.days ?? DEFAULT_PHOTO_RETENTION_DAYS;
    const cut = new Date(t - days * DAY_MS).toISOString();
    await withTenant(this.pool, orgId, (c) => c.query('DELETE FROM attendance_frame_hashes WHERE seen_at < $1::timestamptz', [cut]));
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
