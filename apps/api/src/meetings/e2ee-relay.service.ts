import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { RateLimiter } from '../rate-limit/limiter.js';
import type { HistoryService } from './history.service.js';
import { MeetingError } from './meetings.service.js';

// End-to-end encryption stage 2 (decision 185): a relay for the browsers' key exchange. A participant stores its own
// announcement (hello) and the sender keys it sealed for others; each participant reads all hellos of the meeting and the
// sealed keys addressed to it. Payloads are opaque: the server never parses them. What the server guarantees is who wrote a
// row: the identity is always the caller's own (a user id, or `guest:<session id>`), never one taken from the body.

export const E2EE_PAYLOAD_MAX = 2048;
export const E2EE_KEYS_PER_PUT = 300;
const IDENTITY_RE = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|guest:[A-Za-z0-9_-]{1,64})$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Rows committed a little after their own timestamp are not missed: an incremental read starts this much earlier. */
const SINCE_OVERLAP = '5 seconds';

export interface RelayState {
  /** The server's time of this read: the caller passes it back as `since` to get only what changed. */
  at: string;
  hellos: Array<{ identity: string; payload: string }>;
  keys: Array<{ from: string; payload: string }>;
}
type GuestClaims = { sid: string; mid: string; org: string };

export class E2eeRelayService {
  constructor(private readonly pool: Pool, private readonly limiter: RateLimiter, private readonly history: HistoryService) {}

  async helloForMember(orgId: string, userId: string, role: string, code: string, payload: string): Promise<{ ok: true }> {
    return this.hello(orgId, (await this.history.meetingOfMember(orgId, userId, role, code)).id, userId, payload);
  }
  helloForGuest(c: GuestClaims, payload: string): Promise<{ ok: true }> {
    return this.hello(c.org, c.mid, `guest:${c.sid}`, payload);
  }
  async keysForMember(orgId: string, userId: string, role: string, code: string, items: Array<{ to: string; payload: string }>): Promise<{ ok: true }> {
    return this.keys(orgId, (await this.history.meetingOfMember(orgId, userId, role, code)).id, userId, items);
  }
  keysForGuest(c: GuestClaims, items: Array<{ to: string; payload: string }>): Promise<{ ok: true }> {
    return this.keys(c.org, c.mid, `guest:${c.sid}`, items);
  }
  async stateForMember(orgId: string, userId: string, role: string, code: string, since?: string): Promise<RelayState> {
    return this.state(orgId, (await this.history.meetingOfMember(orgId, userId, role, code)).id, userId, since);
  }
  stateForGuest(c: GuestClaims, since?: string): Promise<RelayState> {
    return this.state(c.org, c.mid, `guest:${c.sid}`, since);
  }

  private async hello(orgId: string, meetingId: string, identity: string, payload: string): Promise<{ ok: true }> {
    this.check(meetingId, identity);
    if (payload.length < 1 || payload.length > E2EE_PAYLOAD_MAX) throw new MeetingError(400, 'invalid input');
    await this.hit(identity);
    return withTenant(this.pool, orgId, async (c) => {
      await this.assertLive(c, meetingId);
      await c.query(
        `INSERT INTO meeting_e2ee_hellos (org_id, meeting_id, identity, payload) VALUES ($1, $2, $3, $4)
         ON CONFLICT (meeting_id, identity) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()`,
        [orgId, meetingId, identity, payload],
      );
      return { ok: true as const };
    });
  }

  private async keys(orgId: string, meetingId: string, identity: string, items: Array<{ to: string; payload: string }>): Promise<{ ok: true }> {
    this.check(meetingId, identity);
    if (items.length < 1 || items.length > E2EE_KEYS_PER_PUT) throw new MeetingError(400, 'invalid input');
    const seen = new Set<string>();
    for (const i of items) {
      if (!IDENTITY_RE.test(i.to) || i.to === identity || seen.has(i.to) || i.payload.length < 1 || i.payload.length > E2EE_PAYLOAD_MAX) throw new MeetingError(400, 'invalid input');
      seen.add(i.to);
    }
    await this.hit(identity);
    return withTenant(this.pool, orgId, async (c) => {
      await this.assertLive(c, meetingId);
      await c.query(
        `INSERT INTO meeting_e2ee_keys (org_id, meeting_id, from_identity, to_identity, payload)
         SELECT $1, $2, $3, x.to_identity, x.payload FROM unnest($4::text[], $5::text[]) AS x(to_identity, payload)
         ON CONFLICT (meeting_id, from_identity, to_identity) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()`,
        [orgId, meetingId, identity, items.map((i) => i.to), items.map((i) => i.payload)],
      );
      return { ok: true as const };
    });
  }

  private async state(orgId: string, meetingId: string, identity: string, since?: string): Promise<RelayState> {
    this.check(meetingId, identity);
    await this.hit(identity);
    return withTenant(this.pool, orgId, async (c) => {
      await this.assertLive(c, meetingId);
      const newer = (n: number) => `AND ($${n}::timestamptz IS NULL OR updated_at > $${n}::timestamptz - interval '${SINCE_OVERLAP}')`;
      const h = await c.query(`SELECT identity, payload FROM meeting_e2ee_hellos WHERE meeting_id = $1 ${newer(2)} ORDER BY identity LIMIT 1000`, [meetingId, since ?? null]);
      const k = await c.query(`SELECT from_identity, payload FROM meeting_e2ee_keys WHERE meeting_id = $1 AND to_identity = $2 ${newer(3)} ORDER BY from_identity LIMIT 1000`, [meetingId, identity, since ?? null]);
      const at = (await c.query('SELECT now() AS at')).rows[0] as { at: Date };
      return {
        at: at.at.toISOString(),
        hellos: (h.rows as Array<{ identity: string; payload: string }>).map((r) => ({ identity: r.identity, payload: r.payload })),
        keys: (k.rows as Array<{ from_identity: string; payload: string }>).map((r) => ({ from: r.from_identity, payload: r.payload })),
      };
    });
  }

  private check(meetingId: string, identity: string): void {
    if (!UUID_RE.test(meetingId) || !IDENTITY_RE.test(identity)) throw new MeetingError(404, 'not found');
  }

  private async hit(identity: string): Promise<void> {
    if (!(await this.limiter.hit(identity)).allowed) throw new MeetingError(429, 'too many requests');
  }

  private async assertLive(c: PoolClient, meetingId: string): Promise<void> {
    const m = await c.query('SELECT ended_at, cancelled_at FROM meetings WHERE id = $1', [meetingId]);
    const row = m.rows[0] as { ended_at: Date | null; cancelled_at: Date | null } | undefined;
    if (!row) throw new MeetingError(404, 'not found');
    if (row.ended_at || row.cancelled_at) throw new MeetingError(410, 'this meeting has ended', { code: 'ended' });
  }
}
