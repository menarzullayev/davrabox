import { createHmac } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';
import { SignJWT, jwtVerify } from 'jose';
import { withTenant } from '../db/tenant.js';
import { livekitClientOptions } from '../common/timeouts.js';
import type { RateLimiter } from '../rate-limit/limiter.js';
import { RateLimitService } from '../rate-limit/service.js';
import type { Config } from '../config.js';
import { joinResults } from '../metrics.js';
import { livekitUrlFor } from './public-url.js';
import { TrialLimits } from '../signup/trial.guard.js';
import { MeetingError } from './meetings.service.js';
import { effectiveGuestMode, GUEST_IDENTITY_PREFIX, type GuestMode } from './guest-types.js';
import { checkJoinRules, parseLivePerms, publishSources, roomPolicy, type MeetingPolicyHooks } from './meeting-policy.js';
import { mergeRoomMetadata, readRoomMetadata, roomClock, ROOM_WAITS } from './room-metadata.js';
import argon2 from 'argon2';
import { trackLivekit } from '../monitoring/signals.js';

export { effectiveGuestMode, GUEST_IDENTITY_PREFIX, type GuestMode } from './guest-types.js';
const CODE_RE = /^[0-9]{11,12}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PENDING_PER_MEETING = 50;
/** A day: a guest who drops out late in a long meeting comes back with this token. Every use still checks admission, bans and the end of the meeting. */
const GUEST_SESSION_SECONDS = 24 * 60 * 60;

export interface GuestJoinInput {
  code: string;
  name: string;
  passcode?: string;
  /** The guest accepted the organization's join notice. */
  acceptDisclaimer?: boolean;
}
export interface GuestRequestContext {
  /** Rate-limit key of the caller's address. */
  ipKey: string;
  requestHost?: string;
  /** Cloudflare's country of the client (CF-IPCountry). */
  country?: string;
}
export interface GuestJoined {
  status: 'joined';
  token: string;
  url: string;
  meetingId: string;
  title: string;
  isHost: false;
  e2ee: boolean;
  /** Encrypted without a key in the link: the browsers exchange the keys. */
  e2eeAuto?: true;
  /** When the room opened and, on a plan with a limit, when it is closed (ISO): the same clock and warnings as for members. */
  startedAt?: string;
  endsAt?: string;
  guest: true;
  guestToken: string;
  /** The guest session id: with the token it lets a reloaded tab ask again for its place (decision 73). */
  requestId: string;
}
export interface GuestWaiting {
  status: 'waiting';
  requestId: string;
  guestToken: string;
  /** The meeting's title, for the waiting screen (the guest already passed the passcode). */
  title: string;
}
export type GuestJoinResult = GuestJoined | GuestWaiting;

interface GuestMeetingRow {
  id: string;
  title: string;
  passcode_hash: string | null;
  locked: boolean;
  e2ee: boolean;
  e2ee_auto: boolean;
  guest_mode: GuestMode;
  policy: GuestMode;
  host_user_id: string;
  cancelled_at: Date | null;
  ended_at: Date | null;
}

const NOT_FOUND = 'meeting not found';

export class GuestService {
  /** Set by the application module: "My settings" (host settings, organization join rules, lobby emails). */
  hooks: MeetingPolicyHooks | null = null;
  private readonly rooms: RoomServiceClient;
  private readonly trial: TrialLimits;
  private readonly attempts: RateLimiter;
  private readonly misses: RateLimiter;
  private readonly passcodeFails: RateLimiter;
  private readonly polls: RateLimiter;
  private readonly hostPolls: RateLimiter;
  private readonly signingKey: Uint8Array;
  private readonly ipSecret: string;

  constructor(private readonly pool: Pool, private readonly cfg: Config, rate: RateLimitService = RateLimitService.memory()) {
    this.rooms = new RoomServiceClient(cfg.LIVEKIT_API_URL, cfg.LIVEKIT_API_KEY, cfg.LIVEKIT_API_SECRET, livekitClientOptions());
    this.trial = new TrialLimits(pool);
    // Every attempt from one address, then the attempts that named a code that does not exist (or does not take guests), then wrong passcodes.
    this.attempts = rate.limiter({ name: 'guest-attempt', max: 60, windowMs: 15 * 60_000 });
    this.misses = rate.limiter({ name: 'guest-miss', max: 10, windowMs: 15 * 60_000 });
    this.passcodeFails = rate.limiter({ name: 'guest-pass', max: 5, windowMs: 15 * 60_000 });
    this.polls = rate.limiter({ name: 'guest-poll', max: 240, windowMs: 60_000 });
    // Guests of one office share an address, and each asks every five seconds.
    this.hostPolls = rate.limiter({ name: 'guest-host-poll', max: 600, windowMs: 60_000 });
    this.signingKey = createHmac('sha256', cfg.LIVEKIT_API_SECRET).update('davrabox guest session v1').digest();
    this.ipSecret = createHmac('sha256', cfg.LIVEKIT_API_SECRET).update('davrabox guest ip hash v1').digest('hex');
  }

  /** Keyed hash of the caller's address key: what a ban stores, never the address. */
  ipHash(ipKey: string): string {
    return createHmac('sha256', this.ipSecret).update(ipKey).digest('hex');
  }

  async join(input: GuestJoinInput, ctx: GuestRequestContext): Promise<GuestJoinResult> {
    try {
      const r = await this.joinInner(input, ctx);
      joinResults.inc({ outcome: r.status === 'joined' ? 'guest_ok' : 'guest_waiting' });
      return r;
    } catch (e) {
      joinResults.inc({ outcome: e instanceof MeetingError ? `guest_${e.status}` : 'guest_error' });
      throw e;
    }
  }

  private async joinInner(input: GuestJoinInput, ctx: GuestRequestContext): Promise<GuestJoinResult> {
    const name = cleanName(input.name);
    if (!name) throw new MeetingError(400, 'enter a name of 1 to 60 characters');
    if (!(await this.attempts.hit(ctx.ipKey)).allowed) throw new MeetingError(429, 'too many attempts, try again later');
    if (await this.misses.isBlocked(ctx.ipKey)) throw new MeetingError(429, 'too many attempts, try again later');

    const miss = async (): Promise<never> => {
      await this.misses.hit(ctx.ipKey);
      throw new MeetingError(404, NOT_FOUND);
    };
    if (!CODE_RE.test(input.code)) return miss();
    const found = await this.pool.query('SELECT org_id, meeting_id FROM guest_meeting_lookup($1)', [input.code]);
    const loc = found.rows[0] as { org_id: string; meeting_id: string } | undefined;
    if (!loc) return miss();

    await this.trial.assertTrialActive(loc.org_id);
    // Organization rules (country allow/block, join notice) apply to guests too; a blocked attempt is audited.
    if (this.hooks) {
      const rules = await this.hooks.orgRules(loc.org_id);
      await checkJoinRules(rules, { country: ctx.country, acceptDisclaimer: input.acceptDisclaimer }, () =>
        withTenant(this.pool, loc.org_id, (c) => this.audit(c, loc.org_id, null, 'join.country.blocked', `${input.code}:${ctx.country ?? 'XX'}:guest`)).then(() => undefined),
      );
    }
    const ipHash = this.ipHash(ctx.ipKey);
    const state = await withTenant(this.pool, loc.org_id, async (c) => {
      const meeting = await this.meetingRow(c, loc.meeting_id);
      const banned = await c.query('SELECT 1 FROM meeting_guest_bans WHERE meeting_id = $1 AND ip_hash = $2', [loc.meeting_id, ipHash]);
      const pending = await c.query("SELECT count(*)::int AS n FROM guest_sessions WHERE meeting_id = $1 AND status = 'pending'", [loc.meeting_id]);
      return { meeting, banned: (banned.rowCount ?? 0) > 0, pending: (pending.rows[0] as { n: number }).n };
    });
    const { meeting } = state;
    const mode = effectiveGuestMode(meeting.guest_mode, meeting.policy);
    // Guests off = "only for my organisation" (owner decision 2026-12-22): a clear refusal, so a person from outside knows
    // why. It still counts as a miss, so probing codes stays as slow as for unknown ones.
    if (mode === 'off') {
      await this.misses.hit(ctx.ipKey);
      throw new MeetingError(403, 'this meeting is only for members of its organisation', { code: 'org_only' });
    }
    if (state.banned) throw new MeetingError(403, 'removed from this meeting');
    if (meeting.cancelled_at) throw new MeetingError(410, 'this meeting was cancelled', { code: 'cancelled' });
    if (meeting.ended_at) throw new MeetingError(410, 'this meeting has ended', { code: 'ended' });
    if (meeting.locked) throw new MeetingError(403, 'meeting is locked');
    // "Join before host" off: guests wait outside until the host side is connected.
    const hs = this.hooks ? await this.hooks.hostSettings(loc.org_id, meeting.host_user_id) : null;
    if (hs?.['joinBeforeHost'] === false && !(await this.hostPresent(loc.org_id, meeting))) {
      // The title only when no passcode guards it (this check runs before the passcode one).
      throw new MeetingError(409, 'the host has not started this meeting yet', { code: 'host_absent', ...(meeting.passcode_hash ? {} : { title: meeting.title }) });
    }

    if (meeting.passcode_hash) {
      const key = `${ctx.ipKey}:${input.code}`;
      // Counted before the hash is checked, atomically (see MeetingsService.joinInner for why).
      if (!(await this.passcodeFails.hit(key)).allowed) throw new MeetingError(429, 'too many attempts, try again later');
      // Always verified (an empty guess simply fails): the cost does not depend on whether a passcode was sent.
      const ok = await argon2.verify(meeting.passcode_hash, input.passcode ?? '');
      if (!ok) throw new MeetingError(403, 'wrong passcode');
      await this.passcodeFails.reset(key);
    }
    if (mode === 'waiting_room' && state.pending >= MAX_PENDING_PER_MEETING) throw new MeetingError(429, 'the waiting room is full');

    const session = await withTenant(this.pool, loc.org_id, async (c) => {
      const r = await c.query(
        `INSERT INTO guest_sessions (org_id, meeting_id, display_name, status, ip_hash) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [loc.org_id, loc.meeting_id, name, mode === 'open' ? 'joined' : 'pending', ipHash],
      );
      const id = (r.rows[0] as { id: string }).id;
      await this.audit(c, loc.org_id, null, 'guest.join', `${input.code}:${id}:${mode}`);
      return id;
    });
    const guestToken = await this.signSession(session, loc.meeting_id, loc.org_id);
    if (mode === 'waiting_room') {
      void this.hooks?.lobby(loc.org_id, loc.meeting_id, name).catch(() => undefined);
      return { status: 'waiting', requestId: session, guestToken, title: meeting.title };
    }
    return this.issue(session, name, loc.org_id, meeting, guestToken, ctx.requestHost);
  }

  /**
   * Whether the host side is still absent, for a guest who was refused with host_absent: asked every few seconds, so it does not
   * count as a join attempt (sixty of those ended the wait after five minutes). It answers "no longer" for everything else too;
   * the join that follows gives the real answer.
   */
  async hostWait(code: string, ctx: GuestRequestContext): Promise<{ waiting: boolean }> {
    if (!(await this.hostPolls.hit(ctx.ipKey)).allowed) throw new MeetingError(429, 'too many requests');
    if (await this.misses.isBlocked(ctx.ipKey)) throw new MeetingError(429, 'too many attempts, try again later');
    const found = CODE_RE.test(code) ? await this.pool.query('SELECT org_id, meeting_id FROM guest_meeting_lookup($1)', [code]) : null;
    const loc = found?.rows[0] as { org_id: string; meeting_id: string } | undefined;
    const meeting = loc ? await withTenant(this.pool, loc.org_id, (c) => this.meetingRow(c, loc.meeting_id)) : null;
    if (!loc || !meeting || effectiveGuestMode(meeting.guest_mode, meeting.policy) === 'off') {
      await this.misses.hit(ctx.ipKey); // probing codes here is as slow as through join
      throw new MeetingError(404, NOT_FOUND);
    }
    if (meeting.cancelled_at || meeting.ended_at || meeting.locked) return { waiting: false };
    const hs = this.hooks ? await this.hooks.hostSettings(loc.org_id, meeting.host_user_id) : null;
    return { waiting: hs?.['joinBeforeHost'] === false && !(await this.hostPresent(loc.org_id, meeting)) };
  }

  /** A waiting guest polls this until a host decides. Re-checks the policy: lowering it ends the guest's chance at once. */
  async requestStatus(guestToken: string, requestId: string, ctx: GuestRequestContext): Promise<{ status: 'waiting' } | GuestJoined> {
    if (!UUID_RE.test(requestId)) throw new MeetingError(404, 'not found');
    if (!(await this.polls.hit(ctx.ipKey)).allowed) throw new MeetingError(429, 'too many requests');
    const claims = await this.verifySession(guestToken);
    if (claims.sid !== requestId) throw new MeetingError(404, 'not found');
    const res = await withTenant(this.pool, claims.org, async (c) => {
      const s = await c.query('SELECT status, display_name, ip_hash FROM guest_sessions WHERE id = $1 AND meeting_id = $2', [requestId, claims.mid]);
      if (!s.rows[0]) throw new MeetingError(404, 'not found');
      const meeting = await this.meetingRow(c, claims.mid);
      const banned = await c.query('SELECT 1 FROM meeting_guest_bans WHERE meeting_id = $1 AND ip_hash = $2', [claims.mid, (s.rows[0] as { ip_hash: string }).ip_hash]);
      return { row: s.rows[0] as { status: string; display_name: string }, meeting, banned: (banned.rowCount ?? 0) > 0 };
    });
    // A ban is on the address, which a whole office shares: it stops new guests, never somebody who was already let in.
    if (res.banned && res.row.status === 'pending') throw new MeetingError(403, 'removed from this meeting');
    if (res.row.status === 'denied') throw new MeetingError(403, 'the host declined your request');
    // Cancelled or ended while the guest waited: the waiting screen closes instead of polling forever.
    if (res.meeting.cancelled_at) throw new MeetingError(410, 'this meeting was cancelled', { code: 'cancelled' });
    if (res.meeting.ended_at) throw new MeetingError(410, 'this meeting has ended', { code: 'ended' });
    if (res.row.status === 'pending') return { status: 'waiting' };
    if (effectiveGuestMode(res.meeting.guest_mode, res.meeting.policy) === 'off') throw new MeetingError(403, 'guests are no longer allowed in this meeting', { code: 'org_only' });
    if (res.meeting.locked) throw new MeetingError(403, 'meeting is locked');
    return this.issue(requestId, res.row.display_name, claims.org, res.meeting, guestToken, ctx.requestHost);
  }

  /**
   * The waiting guest left: the session is closed (marked denied, the only closed state the table has) so the host's list
   * drops it. Only a pending session of this guest token changes; an admitted or joined one is left alone.
   */
  async withdraw(guestToken: string, requestId: string): Promise<{ ok: true }> {
    if (!UUID_RE.test(requestId)) throw new MeetingError(404, 'not found');
    const claims = await this.verifySession(guestToken);
    if (claims.sid !== requestId) throw new MeetingError(404, 'not found');
    await withTenant(this.pool, claims.org, (c) =>
      c.query("UPDATE guest_sessions SET status = 'denied' WHERE id = $1 AND meeting_id = $2 AND status = 'pending'", [requestId, claims.mid]),
    );
    return { ok: true };
  }

  // --- helpers -----------------------------------------------------------------------------------------------

  private async hostPresent(orgId: string, meeting: GuestMeetingRow): Promise<boolean> {
    let present: Array<{ identity: string }> = [];
    try {
      present = await this.rooms.listParticipants(meeting.id);
    } catch {
      return false;
    }
    if (present.some((p) => p.identity === meeting.host_user_id)) return true;
    const co = await withTenant(this.pool, orgId, (c) => c.query('SELECT user_id FROM meeting_cohosts WHERE meeting_id = $1', [meeting.id]));
    const ids = new Set(co.rows.map((x: { user_id: string }) => x.user_id));
    return present.some((p) => ids.has(p.identity));
  }

  private async meetingRow(c: PoolClient, meetingId: string): Promise<GuestMeetingRow> {
    const r = await c.query(
      // A personal room belongs to the person, not the organisation (decision 102): the organisation's guest policy does not apply,
      // guests follow the room's own waiting room, and the passcode the owner set still guards it.
      `SELECT m.id, m.title, m.passcode_hash, m.locked, m.e2ee, m.e2ee_auto, m.host_user_id, m.cancelled_at, m.ended_at,
              CASE WHEN m.personal_owner IS NOT NULL THEN (CASE WHEN m.waiting_room THEN 'waiting_room' ELSE 'open' END) ELSE m.guest_mode END AS guest_mode,
              CASE WHEN m.personal_owner IS NOT NULL THEN 'open'
                   ELSE (SELECT CASE WHEN o.kind = 'personal' THEN coalesce(nullif(p.guest_policy, 'off'), CASE WHEN p.org_id IS NULL THEN 'open' ELSE 'waiting_room' END)
                                    ELSE coalesce(p.guest_policy, 'off') END
                           FROM organizations o LEFT JOIN org_policies p ON p.org_id = o.id WHERE o.id = m.org_id) END AS policy
       FROM meetings m WHERE m.id = $1`,
      [meetingId],
    );
    if (!r.rows[0]) throw new MeetingError(404, NOT_FOUND);
    return r.rows[0] as GuestMeetingRow;
  }

  private async issue(sessionId: string, name: string, orgId: string, meeting: GuestMeetingRow, guestToken: string, requestHost?: string): Promise<GuestJoined> {
    const limits = await this.trial.effectiveLimits(orgId);
    const identity = `${GUEST_IDENTITY_PREFIX}${sessionId}`;
    if (limits.trial) {
      let present: Array<{ identity: string }> = [];
      try {
        present = await this.rooms.listParticipants(meeting.id);
      } catch {
        /* the room does not exist yet */
      }
      if (present.length >= limits.maxParticipants && !present.some((p) => p.identity === identity)) throw new MeetingError(403, 'meeting is full');
    }
    const room = await trackLivekit('create_room', this.rooms.createRoom({ name: meeting.id, ...ROOM_WAITS, maxParticipants: limits.maxParticipants }));
    // The host's settings decide what a guest may publish (screen share) like for members.
    const hs = this.hooks ? await this.hooks.hostSettings(orgId, meeting.host_user_id) : null;
    const policy = hs ? roomPolicy(hs) : null;
    // Written here too: in a meeting that guests open before the host (join before host), the clients would otherwise apply
    // the open defaults (chat, reactions, screen share button) until a member joined (live test 2026-12-04).
    if (policy) await mergeRoomMetadata(this.rooms, meeting.id, { policy }).catch(() => undefined);
    // The host side's in-meeting choices (who may share / unmute, personal exceptions) apply to guests as well.
    const live = parseLivePerms((await readRoomMetadata(this.rooms, meeting.id))['perm']);
    const sources = publishSources(policy ?? roomPolicy({} as never), false, meeting.guest_mode, live, identity);
    const at = new AccessToken(this.cfg.LIVEKIT_API_KEY, this.cfg.LIVEKIT_API_SECRET, {
      identity,
      name,
      metadata: JSON.stringify({ guest: true }),
      attributes: { role: 'guest' },
      ttl: limits.maxMinutes ? Math.min(this.cfg.MEETING_TOKEN_TTL_SECONDS, limits.maxMinutes * 60) : this.cfg.MEETING_TOKEN_TTL_SECONDS,
    });
    // Guests talk and show themselves; they never administer the room (no roomAdmin, no recorder rights).
    at.addGrant({ roomJoin: true, room: meeting.id, canSubscribe: true, canPublish: true, canPublishData: true, roomAdmin: false, canUpdateOwnMetadata: false, ...(sources ? { canPublishSources: sources } : {}) });
    const url = this.cfg.LIVEKIT_URL_FIXED ? this.cfg.LIVEKIT_URL : livekitUrlFor(requestHost, this.cfg.CORS_ORIGINS.split(',').map((o) => o.trim()), this.cfg.LIVEKIT_URL);
    return { status: 'joined', token: await at.toJwt(), url, meetingId: meeting.id, title: meeting.title, isHost: false, e2ee: meeting.e2ee, ...(meeting.e2ee_auto ? { e2eeAuto: true as const } : {}), ...roomClock(room, limits.maxMinutes), guest: true, guestToken, requestId: sessionId };
  }

  /**
   * Who a guest session token is, for the endpoints a guest may use inside the call (call history): the token must be valid,
   * the guest admitted and not removed, the meeting open. Nothing is decided by anything the browser sends besides the token.
   */
  async sessionFor(token: string): Promise<{ sid: string; mid: string; org: string }> {
    const claims = await this.verifySession(token);
    const ok = await withTenant(this.pool, claims.org, async (c) => {
      const s = await c.query('SELECT status FROM guest_sessions WHERE id = $1 AND meeting_id = $2', [claims.sid, claims.mid]);
      const row = s.rows[0] as { status: string } | undefined;
      // 'joined': came straight in (open mode); 'admitted': let in from the waiting room. Both are in the call (BUG-001).
      // A removed guest's own session is closed ('denied'); the ban on their address is not asked here, because colleagues in the
      // same office share it and would lose the encryption keys, and with them sound and picture.
      return row?.status === 'admitted' || row?.status === 'joined';
    });
    if (!ok) throw new MeetingError(403, 'not admitted');
    return claims;
  }

  private signSession(sid: string, mid: string, org: string): Promise<string> {
    return new SignJWT({ sid, mid, org })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setAudience('davrabox-guest')
      .setExpirationTime(`${GUEST_SESSION_SECONDS}s`)
      .sign(this.signingKey);
  }

  private async verifySession(token: string): Promise<{ sid: string; mid: string; org: string }> {
    try {
      const { payload } = await jwtVerify(token, this.signingKey, { algorithms: ['HS256'], audience: 'davrabox-guest' });
      const { sid, mid, org } = payload as { sid?: unknown; mid?: unknown; org?: unknown };
      if (typeof sid !== 'string' || typeof mid !== 'string' || typeof org !== 'string' || !UUID_RE.test(sid) || !UUID_RE.test(mid) || !UUID_RE.test(org)) throw new Error('claims');
      return { sid, mid, org };
    } catch {
      throw new MeetingError(401, 'invalid guest session');
    }
  }

  private audit(c: PoolClient, orgId: string, actor: string | null, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [orgId, actor, action, target]);
  }
}

/** 1-60 characters after trimming, no control characters; internal whitespace collapsed. */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/.test(raw)) return null;
  const s = raw.trim().replace(/\s+/g, ' ');
  return s.length >= 1 && s.length <= 60 ? s : null;
}
