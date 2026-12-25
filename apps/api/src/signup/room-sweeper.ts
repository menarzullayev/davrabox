import type { Pool } from 'pg';
import { withTenant } from '../db/tenant.js';
import { mergeRoomMetadata } from '../meetings/room-metadata.js';
import { STANDARD_MINUTES } from './limits.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The part of the media-server client the watchdog uses (RoomServiceClient implements it; tests inject a fake). */
export interface RoomsApi {
  listRooms(names?: string[]): Promise<Array<{ name: string; creationTime: bigint; metadata?: string }>>;
  deleteRoom(name: string): Promise<unknown>;
  updateRoomMetadata?(name: string, metadata: string): Promise<unknown>;
}

type Rule = { meeting_id: string; org_id: string; code: string; plan: string; max_minutes: number | null; suspended: boolean };

/** Why the server closes a room; written into its metadata first, so the call screen can say it (web `call/disconnect.ts`). */
export type Closing = 'time_limit' | 'suspended';
const AUDIT: Record<Closing, string> = { time_limit: 'meeting.time_limit', suspended: 'meeting.suspended' };

/**
 * Closes rooms that may not go on: a meeting on the standard plan longer than its limit (org_licenses.max_meeting_minutes, else
 * STANDARD_MINUTES), and every meeting of a suspended organisation. The media server has no maximum duration, so this watchdog
 * lists its rooms. Stateless on purpose: the age comes from the room's own creation time, so an API restart loses nothing.
 * Accuracy is the sweep interval (30 s by default); a suspension calls it at once. The access-token lifetime is bounded too (see
 * MeetingsService), so nobody can reconnect with an old token into a room that has just been closed.
 */
export class TrialRoomSweeper {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly pool: Pool,
    private readonly rooms: RoomsApi,
    private readonly now: () => number = Date.now,
    /** Time for the reason to reach the people in the room before it closes. */
    private readonly noticeMs = 1500,
  ) {}

  /** One pass; returns the names of the rooms it closed. Never throws (a media-server outage must not crash the API). */
  async sweepOnce(): Promise<string[]> {
    try {
      const rooms = (await this.rooms.listRooms()).filter((r) => UUID_RE.test(r.name));
      if (rooms.length === 0) return [];
      const r = await this.pool.query('SELECT meeting_id, org_id, code, plan, max_minutes, suspended FROM meeting_room_rules($1::uuid[])', [rooms.map((x) => x.name)]);
      const byId = new Map<string, Rule>((r.rows as Rule[]).map((x) => [x.meeting_id, x]));
      const due: Array<{ name: string; rule: Rule; why: Closing }> = [];
      for (const room of rooms) {
        const rule = byId.get(room.name);
        if (!rule) continue;
        const over = rule.plan !== 'max' && this.now() >= Number(room.creationTime) * 1000 + (rule.max_minutes ?? STANDARD_MINUTES) * 60_000;
        if (rule.suspended || over) due.push({ name: room.name, rule, why: rule.suspended ? 'suspended' : 'time_limit' });
      }
      if (due.length === 0) return [];
      await Promise.all(due.map((d) => this.announce(d.name, d.why)));
      if (this.noticeMs) await new Promise((done) => setTimeout(done, this.noticeMs));
      const closed: string[] = [];
      for (const { name, rule, why } of due) {
        try {
          await this.rooms.deleteRoom(name);
        } catch {
          continue; // gone already, or the media server refused: the next pass looks again, the other rooms still close now
        }
        closed.push(name);
        await withTenant(this.pool, rule.org_id, (c) =>
          c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, NULL, $2, $3)', [rule.org_id, AUDIT[why], rule.code]),
        ).catch(() => undefined);
      }
      return closed;
    } catch {
      return [];
    }
  }

  private async announce(room: string, why: Closing): Promise<void> {
    if (!this.rooms.updateRoomMetadata) return;
    await mergeRoomMetadata(this.rooms as unknown as Parameters<typeof mergeRoomMetadata>[0], room, { closing: why }).catch(() => undefined);
  }

  start(intervalMs = 30_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.running) return;
      this.running = true;
      void this.sweepOnce().finally(() => {
        this.running = false;
      });
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
