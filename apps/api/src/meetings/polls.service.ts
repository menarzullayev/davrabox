import type { PoolClient, Pool } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { RateLimiter } from '../rate-limit/limiter.js';
import type { HistoryService } from './history.service.js';
import { MeetingError } from './meetings.service.js';

// Call polls held by the server. The poll definition is opaque text (JSON in a plain meeting, ciphertext in an end-to-end
// encrypted one): the server validates and counts ballots by option index and never reads a question or an option.

export const MAX_POLLS_PER_MEETING = 50;
const POLL_ID_RE = /^[a-z0-9-]{6,40}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PollInput {
  id: string;
  def: string;
  optionCount: number;
  multi: boolean;
  anon: boolean;
}
export interface PollView {
  id: string;
  def: string;
  open: boolean;
  multi: boolean;
  anon: boolean;
  optionCount: number;
  by: string | null;
  at: string;
  counts: number[];
  voters: number;
  /** The caller's own choices, or null before they voted. */
  mine: number[] | null;
  /** Named ballots: managers only, and never for an anonymous poll. */
  ballots?: Array<{ voter: string; choices: number[] }>;
}

export class PollsService {
  constructor(private readonly pool: Pool, private readonly limiter: RateLimiter, private readonly history: HistoryService) {}

  async createForMember(orgId: string, userId: string, role: string, code: string, input: PollInput): Promise<{ ok: true }> {
    const m = await this.history.meetingOfMember(orgId, userId, role, code);
    if (!m.manager) throw new MeetingError(403, 'only the host side manages polls');
    if (!POLL_ID_RE.test(input.id) || !Number.isInteger(input.optionCount) || input.optionCount < 2 || input.optionCount > 10) throw new MeetingError(400, 'invalid input');
    await this.hit(userId);
    return withTenant(this.pool, orgId, async (c) => {
      await this.assertLive(c, m.id);
      const n = await c.query('SELECT count(*)::int AS n FROM meeting_polls WHERE meeting_id = $1', [m.id]);
      if ((n.rows[0] as { n: number }).n >= MAX_POLLS_PER_MEETING) throw new MeetingError(429, 'too many polls in this meeting');
      const r = await c.query(
        `INSERT INTO meeting_polls (org_id, meeting_id, poll_id, def, option_count, multi, anon, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING`,
        [orgId, m.id, input.id, input.def, input.optionCount, input.multi, input.anon, userId],
      );
      if (!r.rowCount) throw new MeetingError(409, 'poll exists');
      await this.audit(c, orgId, userId, 'meeting.poll.create', `${code}:${input.id}`);
      return { ok: true as const };
    });
  }

  async closeForMember(orgId: string, userId: string, role: string, code: string, pollId: string): Promise<{ ok: true }> {
    const m = await this.history.meetingOfMember(orgId, userId, role, code);
    if (!m.manager) throw new MeetingError(403, 'only the host side manages polls');
    await this.hit(userId);
    return withTenant(this.pool, orgId, async (c) => {
      const r = await c.query(`UPDATE meeting_polls SET status = 'closed', closed_at = now() WHERE meeting_id = $1 AND poll_id = $2 AND status = 'open'`, [m.id, pollId]);
      if (!r.rowCount) {
        const exists = await c.query('SELECT 1 FROM meeting_polls WHERE meeting_id = $1 AND poll_id = $2', [m.id, pollId]);
        if (!exists.rowCount) throw new MeetingError(404, 'not found');
      } else await this.audit(c, orgId, userId, 'meeting.poll.close', `${code}:${pollId}`);
      return { ok: true as const };
    });
  }

  async voteForMember(orgId: string, userId: string, role: string, code: string, pollId: string, choices: number[]): Promise<{ ok: true }> {
    const m = await this.history.meetingOfMember(orgId, userId, role, code);
    return this.vote(orgId, m.id, userId, pollId, choices);
  }
  voteForGuest(claims: { sid: string; mid: string; org: string }, pollId: string, choices: number[]): Promise<{ ok: true }> {
    return this.vote(claims.org, claims.mid, `guest:${claims.sid}`, pollId, choices);
  }

  async listForMember(orgId: string, userId: string, role: string, code: string): Promise<{ polls: PollView[] }> {
    const m = await this.history.meetingOfMember(orgId, userId, role, code);
    return this.list(orgId, m.id, userId, m.manager);
  }
  listForGuest(claims: { sid: string; mid: string; org: string }): Promise<{ polls: PollView[] }> {
    return this.list(claims.org, claims.mid, `guest:${claims.sid}`, false);
  }

  private async hit(identity: string): Promise<void> {
    if (!(await this.limiter.hit(identity)).allowed) throw new MeetingError(429, 'too many requests');
  }

  private audit(c: PoolClient, orgId: string, actor: string, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [orgId, actor, action, target]);
  }

  private async assertLive(c: PoolClient, meetingId: string): Promise<void> {
    const m = await c.query('SELECT ended_at, cancelled_at FROM meetings WHERE id = $1', [meetingId]);
    const row = m.rows[0] as { ended_at: Date | null; cancelled_at: Date | null } | undefined;
    if (!row) throw new MeetingError(404, 'not found');
    if (row.ended_at || row.cancelled_at) throw new MeetingError(410, 'this meeting has ended', { code: 'ended' });
  }

  /** One ballot per identity; it may be changed while the poll is open. */
  private async vote(orgId: string, meetingId: string, voter: string, pollId: string, choices: number[]): Promise<{ ok: true }> {
    if (!UUID_RE.test(meetingId) || !POLL_ID_RE.test(pollId)) throw new MeetingError(404, 'not found');
    await this.hit(voter);
    return withTenant(this.pool, orgId, async (c) => {
      await this.assertLive(c, meetingId);
      // FOR SHARE: a close that runs at the same moment waits for this ballot or is seen by it.
      const p = await c.query('SELECT status, option_count, multi FROM meeting_polls WHERE meeting_id = $1 AND poll_id = $2 FOR SHARE', [meetingId, pollId]);
      const poll = p.rows[0] as { status: string; option_count: number; multi: boolean } | undefined;
      if (!poll) throw new MeetingError(404, 'not found');
      if (poll.status !== 'open') throw new MeetingError(409, 'poll is closed');
      const distinct = new Set(choices);
      if (distinct.size !== choices.length || choices.length < 1 || choices.some((x) => !Number.isInteger(x) || x < 0 || x >= poll.option_count) || (!poll.multi && choices.length !== 1)) {
        throw new MeetingError(400, 'invalid input');
      }
      const sorted = [...choices].sort((a, b) => a - b);
      await c.query(
        `INSERT INTO meeting_poll_ballots (org_id, meeting_id, poll_id, voter, choices) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (meeting_id, poll_id, voter) DO UPDATE SET choices = EXCLUDED.choices, updated_at = now()`,
        [orgId, meetingId, pollId, voter, sorted],
      );
      return { ok: true as const };
    });
  }

  private async list(orgId: string, meetingId: string, identity: string, manager: boolean): Promise<{ polls: PollView[] }> {
    if (!UUID_RE.test(meetingId)) throw new MeetingError(404, 'not found');
    return withTenant(this.pool, orgId, async (c) => {
      const polls = await c.query(
        'SELECT poll_id, def, status, option_count, multi, anon, created_by, created_at FROM meeting_polls WHERE meeting_id = $1 ORDER BY created_at, poll_id',
        [meetingId],
      );
      const tally = await c.query(
        `SELECT b.poll_id, o AS opt, count(*)::int AS n FROM meeting_poll_ballots b, unnest(b.choices) o WHERE b.meeting_id = $1 GROUP BY b.poll_id, o`,
        [meetingId],
      );
      const voters = await c.query('SELECT poll_id, count(*)::int AS n FROM meeting_poll_ballots WHERE meeting_id = $1 GROUP BY poll_id', [meetingId]);
      const mine = await c.query('SELECT poll_id, choices FROM meeting_poll_ballots WHERE meeting_id = $1 AND voter = $2', [meetingId, identity]);
      const named = manager
        ? await c.query(
            `SELECT b.poll_id, b.voter, b.choices FROM meeting_poll_ballots b JOIN meeting_polls p USING (meeting_id, poll_id) WHERE b.meeting_id = $1 AND NOT p.anon ORDER BY b.created_at`,
            [meetingId],
          )
        : null;
      const voterCount = new Map((voters.rows as Array<{ poll_id: string; n: number }>).map((r) => [r.poll_id, r.n]));
      const myChoices = new Map((mine.rows as Array<{ poll_id: string; choices: number[] }>).map((r) => [r.poll_id, r.choices]));
      return {
        polls: (polls.rows as Array<{ poll_id: string; def: string; status: string; option_count: number; multi: boolean; anon: boolean; created_by: string | null; created_at: Date }>).map((p) => {
          const counts = Array.from({ length: p.option_count }, () => 0);
          for (const t of tally.rows as Array<{ poll_id: string; opt: number; n: number }>) if (t.poll_id === p.poll_id) counts[t.opt] = t.n;
          const view: PollView = {
            id: p.poll_id,
            def: p.def,
            open: p.status === 'open',
            multi: p.multi,
            anon: p.anon,
            optionCount: p.option_count,
            by: p.created_by,
            at: p.created_at.toISOString(),
            counts,
            voters: voterCount.get(p.poll_id) ?? 0,
            mine: myChoices.get(p.poll_id) ?? null,
          };
          if (named && !p.anon) view.ballots = (named.rows as Array<{ poll_id: string; voter: string; choices: number[] }>).filter((r) => r.poll_id === p.poll_id).map((r) => ({ voter: r.voter, choices: r.choices }));
          return view;
        }),
      };
    });
  }
}
