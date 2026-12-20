import type { Pool } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { RateLimiter } from '../rate-limit/limiter.js';
import { MeetingError } from './meetings.service.js';

// Call history that survives a reload (owner decisions 74-77): chat, polls, Q&A and whiteboard events, kept 24 hours.
// "Everyone" items go to everybody in the meeting, private items only to the sender and the recipient. In end-to-end
// encrypted meetings the payload is ciphertext made in the browser: the server stores it and cannot read or replay it.

export const HISTORY_KINDS = ['chat', 'private', 'activity', 'board'] as const;
export type HistoryKind = (typeof HISTORY_KINDS)[number];

export interface HistoryInput {
  kind: HistoryKind;
  /** Recipient identity of a private message. */
  to?: string;
  enc?: boolean;
  payload: string;
}
export interface HistoryItem {
  id: string;
  seq: number;
  kind: HistoryKind;
  sender: string;
  to: string | null;
  enc: boolean;
  payload: string;
  at: string;
  /** The sender's name as the server knows it (member or guest record), so a restored message never trusts a name from its payload. */
  name: string | null;
}

/** The most items kept per meeting and returned in one answer: a runaway client cannot fill the table. */
export const HISTORY_MAX_PER_MEETING = 20_000;
export const HISTORY_PAGE = 5_000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE_RE = /^\d{11,12}$/;

export class HistoryService {
  constructor(private readonly pool: Pool, private readonly limiter: RateLimiter) {}

  /** A member: the meeting is found by its code inside the member's organization. */
  async addForMember(orgId: string, userId: string, role: string, code: string, input: HistoryInput): Promise<{ id: string }> {
    const m = await this.meetingOfMember(orgId, userId, role, code);
    return this.add(orgId, m.id, userId, input, m.manager);
  }
  async listForMember(orgId: string, userId: string, role: string, code: string): Promise<{ items: HistoryItem[] }> {
    return this.list(orgId, (await this.meetingOfMember(orgId, userId, role, code)).id, userId);
  }
  /** A guest: the claims come from a verified, admitted guest session (GuestService.sessionFor). */
  addForGuest(claims: { sid: string; mid: string; org: string }, input: HistoryInput): Promise<{ id: string }> {
    return this.add(claims.org, claims.mid, `guest:${claims.sid}`, input, false);
  }
  listForGuest(claims: { sid: string; mid: string; org: string }): Promise<{ items: HistoryItem[] }> {
    return this.list(claims.org, claims.mid, `guest:${claims.sid}`);
  }

  /**
   * The meeting and whether this person manages it (host, co-host or organization admin): only they keep polls and the board.
   * Anyone else must have entered the meeting (a meeting_access row, written when the join token is issued).
   */
  private async meetingOfMember(orgId: string, userId: string, role: string, code: string): Promise<{ id: string; manager: boolean }> {
    if (!CODE_RE.test(code)) throw new MeetingError(404, 'not found');
    return withTenant(this.pool, orgId, async (c) => {
      const m = await c.query(
        `SELECT id, host_user_id,
                EXISTS (SELECT 1 FROM meeting_access a WHERE a.meeting_id = meetings.id AND a.user_id = $2) AS entered
         FROM meetings WHERE code = $1`,
        [code, userId],
      );
      if (!m.rows[0]) throw new MeetingError(404, 'not found');
      const { id, host_user_id, entered } = m.rows[0] as { id: string; host_user_id: string; entered: boolean };
      const banned = await c.query('SELECT 1 FROM meeting_bans WHERE meeting_id = $1 AND user_id = $2', [id, userId]);
      if (banned.rowCount) throw new MeetingError(403, 'removed from this meeting');
      const cohost = await c.query('SELECT 1 FROM meeting_cohosts WHERE meeting_id = $1 AND user_id = $2', [id, userId]);
      const manager = host_user_id === userId || role === 'org_admin' || (cohost.rowCount ?? 0) > 0;
      if (!manager && !entered) throw new MeetingError(403, 'join the meeting first');
      return { id, manager };
    });
  }

  private async add(orgId: string, meetingId: string, identity: string, input: HistoryInput, manager: boolean): Promise<{ id: string }> {
    if (!UUID_RE.test(meetingId)) throw new MeetingError(404, 'not found');
    const snapshot = input.kind === 'activity' || input.kind === 'board';
    if (snapshot && !manager) throw new MeetingError(403, 'only the host side keeps polls and the whiteboard');
    if (!(await this.limiter.hit(identity)).allowed) throw new MeetingError(429, 'too many requests');
    if ((input.kind === 'private') !== (input.to !== undefined)) throw new MeetingError(400, 'invalid input');
    return withTenant(this.pool, orgId, async (c) => {
      const m = await c.query('SELECT ended_at, cancelled_at FROM meetings WHERE id = $1', [meetingId]);
      const row = m.rows[0] as { ended_at: Date | null; cancelled_at: Date | null } | undefined;
      if (!row) throw new MeetingError(404, 'not found');
      if (row.ended_at || row.cancelled_at) throw new MeetingError(410, 'this meeting has ended', { code: 'ended' });
      const n = await c.query('SELECT count(*)::int AS n FROM meeting_history WHERE meeting_id = $1', [meetingId]);
      if ((n.rows[0] as { n: number }).n >= HISTORY_MAX_PER_MEETING) throw new MeetingError(429, 'history is full for this meeting');
      // A snapshot replaces the older one of the same kind: the table does not grow with every stroke or vote.
      if (snapshot) await c.query('DELETE FROM meeting_history WHERE meeting_id = $1 AND kind = $2', [meetingId, input.kind]);
      const r = await c.query(
        'INSERT INTO meeting_history (org_id, meeting_id, kind, sender, recipient, enc, payload) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
        [orgId, meetingId, input.kind, identity, input.to ?? null, input.enc === true, input.payload],
      );
      return { id: (r.rows[0] as { id: string }).id };
    });
  }

  private async list(orgId: string, meetingId: string, identity: string): Promise<{ items: HistoryItem[] }> {
    if (!UUID_RE.test(meetingId)) throw new MeetingError(404, 'not found');
    return withTenant(this.pool, orgId, async (c) => {
      const r = await c.query(
        `SELECT h.id, h.seq::int AS seq, h.kind, h.sender, h.recipient, h.enc, h.payload, h.created_at,
                COALESCE(NULLIF(u.display_name, ''), g.display_name) AS name
         FROM meeting_history h
         LEFT JOIN users u ON u.id::text = h.sender
         LEFT JOIN guest_sessions g ON 'guest:' || g.id::text = h.sender
         WHERE h.meeting_id = $1 AND (h.kind <> 'private' OR h.sender = $2 OR h.recipient = $2)
         ORDER BY h.seq DESC LIMIT ${HISTORY_PAGE}`,
        [meetingId, identity],
      );
      type Row = { id: string; seq: number; kind: HistoryKind; sender: string; recipient: string | null; enc: boolean; payload: string; created_at: Date; name: string | null };
      const items = (r.rows as Row[])
        .reverse()
        .map((x) => ({ id: x.id, seq: x.seq, kind: x.kind, sender: x.sender, to: x.recipient, enc: x.enc, payload: x.payload, at: x.created_at.toISOString(), name: x.name }));
      return { items };
    });
  }
}
