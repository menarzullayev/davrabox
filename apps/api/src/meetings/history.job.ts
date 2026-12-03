import { Logger } from '@nestjs/common';
import type { Pool } from 'pg';

/** Advisory-lock key: one API instance purges at a time. */
export const HISTORY_RETENTION_LOCK = 'davrabox.meeting_history_retention';
export const HISTORY_KEEP_MS = 24 * 3_600_000;

/** Deletes call history older than 24 hours (decision 76), hourly. The clock is injected so a test can move the cutoff. */
export class HistoryRetentionJob {
  private timer: NodeJS.Timeout | null = null;
  private readonly log = new Logger('HistoryRetention');

  constructor(private readonly pool: Pool, private readonly now: () => number = Date.now) {}

  async runOnce(): Promise<{ skipped: boolean; deleted: number }> {
    const c = await this.pool.connect();
    try {
      const lock = await c.query<{ ok: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok', [HISTORY_RETENTION_LOCK]);
      if (!lock.rows[0]?.ok) return { skipped: true, deleted: 0 };
      try {
        const r = await c.query<{ n: number }>('SELECT meeting_history_purge($1) AS n', [new Date(this.now() - HISTORY_KEEP_MS)]);
        return { skipped: false, deleted: r.rows[0]?.n ?? 0 };
      } finally {
        await c.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [HISTORY_RETENTION_LOCK]);
      }
    } finally {
      c.release();
    }
  }

  start(intervalMs = 3_600_000): void {
    if (this.timer) return;
    const tick = () => {
      this.runOnce().then(
        (r) => {
          if (r.deleted) this.log.log(`deleted ${r.deleted} call history item(s) past 24 hours`);
        },
        (e: unknown) => this.log.warn(`call history purge failed: ${e instanceof Error ? e.message : String(e)}`),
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
