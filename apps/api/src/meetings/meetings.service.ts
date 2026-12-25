import { randomInt, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import type { Pool, PoolClient } from 'pg';
import { AccessToken, RoomServiceClient, TrackSource, TrackType } from 'livekit-server-sdk';
import { withTenant } from '../db/tenant.js';
import { livekitClientOptions } from '../common/timeouts.js';
import type { RateLimiter } from '../rate-limit/limiter.js';
import { RateLimitService } from '../rate-limit/service.js';
import type { Config } from '../config.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { joinResults, meetingsCreated } from '../metrics.js';
import { livekitUrlFor } from './public-url.js';
import { loadPolicies } from '../admin/policies.js';
import { TrialLimits } from '../signup/trial.guard.js';
import { GUEST_IDENTITY_PREFIX, type GuestMode } from './guest-types.js';
import { checkJoinRules, mayRecordLocally, parseLivePerms, publishSources, roomPolicy, type LivePerms, type MeetingPolicyHooks, type RoomPolicy } from './meeting-policy.js';
import { mergeRoomMetadata, type MetadataPatch, parseLocalRecorders, readRoomMetadata, roomClock, ROOM_WAITS } from './room-metadata.js';
import { trackLivekit } from '../monitoring/signals.js';
import type { Effective } from '../settings/catalog.js';
import { openPasscode, passcodeKeyFrom, sealPasscode, type PasscodeKey } from './passcode-crypto.js';

export class MeetingError extends Error {
  /** `extra`: machine-readable details for the client (a code, the organization's join notice). */
  constructor(public readonly status: number, message: string, public readonly extra?: Record<string, unknown>) {
    super(message);
  }
}

export interface CreateMeetingInput {
  title: string;
  passcode?: string;
  scheduledAt?: string;
  waitingRoom?: boolean;
  /** End-to-end encryption, fixed at creation: 'auto' (the browsers exchange the keys; what the HTTP API makes when the client
   *  says nothing), true (the key is in the link), false (plain). */
  e2ee?: boolean | 'auto';
  /** Guests (people without an account): the host's choice, never more than the organization's policy allows. Default off. */
  guests?: GuestMode;
}

export interface JoinedResult {
  status: 'joined';
  token: string;
  url: string;
  meetingId: string;
  title: string;
  isHost: boolean;
  /** The media is end-to-end encrypted with keys the server never sees. */
  e2ee: boolean;
  /** Present on an automatic one: the browsers exchange the keys themselves. Without it the client needs the key from the link fragment. */
  e2eeAuto?: true;
  /** When the room was opened (ISO): the call screen's meeting timer counts from here. */
  startedAt?: string;
  /** Standard plan only: when the room is closed (opened + the time limit). The call screen warns before it. */
  endsAt?: string;
  /** Host side only: whether the meeting is locked now (the lock button shows the real state after a reload). */
  locked?: boolean;
}

/** What the host side may mute on someone else: their microphone, their camera or their screen share. */
export type MuteKind = 'audio' | 'video' | 'screen';
export interface WaitingResult {
  status: 'waiting';
  requestId: string;
  /** The meeting's title, so the waiting screen can say which meeting this is (the person already passed the passcode). */
  title: string;
}
export type JoinResult = JoinedResult | WaitingResult;

/** A row of the meetings list (GET /v1/meetings). */
export interface ListedMeeting {
  id: string;
  code: string;
  title: string;
  waiting_room: boolean;
  locked: boolean;
  scheduled_at: Date | null;
  created_at: Date;
  ended_at: Date | null;
  e2ee: boolean;
  /** Encrypted without a key in the link (see CreateMeetingInput.e2ee). */
  e2ee_auto: boolean;
  guest_mode: GuestMode;
  is_host: boolean;
  is_cohost: boolean;
  has_passcode: boolean;
  /** The plain passcode for the meeting's host and co-hosts when it is stored recoverably; null otherwise. */
  passcode: string | null;
}

interface MeetingRow {
  id: string;
  code: string;
  title: string;
  host_user_id: string;
  passcode_hash: string | null;
  passcode_enc: string | null;
  locked: boolean;
  waiting_room: boolean;
  e2ee: boolean;
  e2ee_auto: boolean;
  guest_mode: GuestMode;
  is_cohost: boolean;
  cancelled_at: Date | null;
  ended_at: Date | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Events the call screen reports for the audit log (content-free). */
export const ACTIVITY_EVENTS = ['poll.open', 'poll.close', 'qa.anon.on', 'qa.anon.off', 'board.draw.grant', 'board.draw.revoke'] as const;
export type ActivityEvent = (typeof ACTIVITY_EVENTS)[number];
const CODE_RE = /^[0-9]{11,12}$/;

/** A LiveKit participant identity this API manages: a member's user id or a guest's `guest:<id>`. */
function isParticipantIdentity(identity: string): boolean {
  return UUID_RE.test(identity) || (identity.startsWith(GUEST_IDENTITY_PREFIX) && UUID_RE.test(identity.slice(GUEST_IDENTITY_PREFIX.length)));
}

/**
 * The join token's participant attributes about a member. Job title and department are for members only (owner decision 5):
 * a participant's attributes reach everyone in the room, so they are left out while guests may join this meeting.
 */
export function tokenCard(card: { avatar: string | null; title: string | null; dept: string | null } | null | undefined, membersOnly: boolean): Record<string, string> {
  if (!card) return {};
  return {
    ...(card.avatar ? { avatar: card.avatar } : {}),
    ...(membersOnly && card.title ? { title: card.title.slice(0, 80) } : {}),
    ...(membersOnly && card.dept ? { dept: card.dept.slice(0, 80) } : {}),
  };
}

export function newCode(): string {
  // 11 digits, first digit non-zero, from a CSPRNG.
  return String(randomInt(1, 10)) + String(randomInt(0, 10 ** 10)).padStart(10, '0');
}

/** What "Edit meeting" may change; `scheduledAt: null` makes it an instant meeting, `passcode: null` removes the passcode. */
export interface MeetingEdit {
  title?: string;
  scheduledAt?: string | null;
  waitingRoom?: boolean;
  passcode?: string | null;
}
export interface EditedMeeting {
  code: string;
  title: string;
  scheduled_at: Date | null;
  waiting_room: boolean;
  has_passcode: boolean;
  passcode: string | null;
}

/** Inside a tenant transaction: whether the organisation is a personal workspace (migration 049). */
export async function isPersonalWorkspace(c: PoolClient): Promise<boolean> {
  const r = await c.query("SELECT kind FROM organizations");
  return (r.rows[0] as { kind?: string } | undefined)?.kind === 'personal';
}

export class MeetingsService {
  private readonly limiter: RateLimiter;
  private readonly rooms: RoomServiceClient;
  private readonly trial: TrialLimits;
  private readonly testLimiter: RateLimiter;
  /** Encrypts the recoverable copy of passcodes (null: hash only). */
  private readonly passcodeKey: PasscodeKey | null;
  /** Set by the application module: the "Recent activity" tracker closes the run when the host ends the meeting. */
  onEnded: ((orgId: string, meetingId: string) => Promise<void>) | null = null;
  /** Set by the application module: picture id, job title and department go into the join token, so the call screen needs no per-person lookups. */
  cardOf: ((orgId: string, userId: string) => Promise<{ avatar: string | null; title: string | null; dept: string | null }>) | null = null;
  /** Set by the application module: "My settings" (host settings, organization join rules, lobby emails). */
  hooks: MeetingPolicyHooks | null = null;
  /** Set by the application module: email about a cancelled meeting. */
  onCancelled: ((orgId: string, meetingId: string, actorId: string, actorName: string) => Promise<unknown>) | null = null;

  private hostSettings(orgId: string, hostUserId: string): Promise<Effective | null> {
    return this.hooks ? this.hooks.hostSettings(orgId, hostUserId) : Promise.resolve(null);
  }

  constructor(private readonly pool: Pool, private readonly cfg: Config, rate: RateLimitService = RateLimitService.memory()) {
    // The device check page opens a throw-away media room: a handful per person and hour is plenty.
    this.testLimiter = rate.limiter({ name: 'connection-test', max: 20, windowMs: 60 * 60 * 1000 });
    // Join/passcode failures: 5 per user and meeting code in 15 minutes, shared between API instances when Redis is configured.
    this.limiter = rate.limiter({ name: 'join', max: 5, windowMs: 15 * 60 * 1000 });
    this.rooms = new RoomServiceClient(cfg.LIVEKIT_API_URL, cfg.LIVEKIT_API_KEY, cfg.LIVEKIT_API_SECRET, livekitClientOptions());
    this.trial = new TrialLimits(pool);
    this.passcodeKey = passcodeKeyFrom(cfg);
  }

  /** The plain passcode of a meeting for its host or a co-host; null for everybody else (org admins included). */
  private passcodeFor(userId: string, m: { id: string; host_user_id: string; is_cohost?: boolean; passcode_enc: string | null }): string | null {
    if (m.host_user_id !== userId && !m.is_cohost) return null;
    return openPasscode(this.passcodeKey, m.id, m.passcode_enc);
  }

  /** `also` runs in the same transaction as the insert: what it writes is there exactly when the meeting is. */
  async create(user: AuthedUser, input: CreateMeetingInput, also?: (c: PoolClient, created: { id: string; code: string }) => Promise<void>) {
    await this.trial.assertTrialActive(user.orgId); // 402 once the organization's trial is over
    // Organization policies (admin console): a required passcode is enforced, the waiting-room default applies when the client is silent.
    const { policy, personal } = await withTenant(this.pool, user.orgId, async (c) => ({ policy: await loadPolicies(c), personal: await isPersonalWorkspace(c) }));
    if (policy.requirePasscode && !input.passcode) throw new MeetingError(400, 'this organization requires a meeting passcode');
    // The creator's "My settings" fill what the client left out; "require a passcode" is enforced like the policy.
    const mine = await this.hostSettings(user.orgId, user.userId);
    if (mine?.['requirePasscode'] === true && !input.passcode) throw new MeetingError(400, 'your settings require a meeting passcode', { code: 'passcode_required' });
    const rank = { off: 0, waiting_room: 1, open: 2 };
    const wantedGuests = (input.guests ?? (mine?.['guestMode'] as GuestMode | undefined) ?? 'off') as GuestMode;
    // A default above the organization's limit is lowered to the limit (an explicit choice above it is refused below).
    let guests: GuestMode = input.guests === undefined && rank[wantedGuests] > rank[policy.guestPolicy] ? policy.guestPolicy : wantedGuests;
    // A personal workspace has nobody else in it: its meetings are always "for everyone" (migration 049), through the
    // waiting room unless the host lets people straight in.
    if (personal && guests === 'off') guests = 'waiting_room';
    const waitingRoom = input.waitingRoom ?? (typeof mine?.['waitingRoom'] === 'boolean' ? (mine['waitingRoom'] as boolean) : policy.waitingRoomDefault);
    const e2ee = input.e2ee === true || input.e2ee === 'auto';
    const e2eeAuto = input.e2ee === 'auto';
    if (rank[guests] > rank[policy.guestPolicy]) throw new MeetingError(400, 'this organization does not allow that guest setting');
    const passcodeHash = input.passcode ? await argon2.hash(input.passcode, { type: argon2.argon2id }) : null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = newCode();
      const id = randomUUID();
      const passcodeEnc = input.passcode && this.passcodeKey ? sealPasscode(this.passcodeKey, id, input.passcode) : null;
      try {
        return await withTenant(this.pool, user.orgId, async (c) => {
          const r = await c.query(
            `INSERT INTO meetings (id, org_id, code, title, host_user_id, passcode_hash, passcode_enc, scheduled_at, waiting_room, e2ee, e2ee_auto, guest_mode)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
             RETURNING id, code, title, waiting_room, locked, scheduled_at, created_at, e2ee, e2ee_auto, guest_mode, (passcode_hash IS NOT NULL) AS has_passcode`,
            [id, user.orgId, code, input.title, user.userId, passcodeHash, passcodeEnc, input.scheduledAt ?? null, waitingRoom, e2ee, e2eeAuto, guests],
          );
          await this.audit(c, user, 'meeting.create', code);
          await also?.(c, r.rows[0]);
          meetingsCreated.inc();
          // The creator is the host: the passcode they chose comes back, as it does in the list afterwards.
          return { ...r.rows[0], passcode: input.passcode ?? null };
        });
      } catch (err) {
        if ((err as { code?: string }).code === '23505') continue; // code collision, retry
        throw err;
      }
    }
    throw new MeetingError(503, 'could not allocate a meeting code');
  }

  /** What the caller's organization allows hosts to choose (the new-meeting dialog shows only that much). */
  async settings(user: AuthedUser): Promise<{ guestPolicy: GuestMode }> {
    const p = await withTenant(this.pool, user.orgId, (c) => loadPolicies(c));
    return { guestPolicy: p.guestPolicy };
  }

  /**
   * The newest 100 the caller may see, and with them always their own newest 100 and everything still to come (or started in the
   * last day): in a busy organisation those used to fall off the end of the list. A meeting's code lets anybody in the
   * organisation join it, so a member sees only the meetings they host, co-host or have entered (by an invitation link or a
   * code); administrators see all of them (owner decision 2026-12-25).
   */
  async list(user: AuthedUser): Promise<ListedMeeting[]> {
    return withTenant(this.pool, user.orgId, async (c) => {
      const mine = `($2 OR x.host_user_id = $1 OR EXISTS (SELECT 1 FROM meeting_cohosts h WHERE h.meeting_id = x.id AND h.user_id = $1)
                    OR EXISTS (SELECT 1 FROM meeting_access a WHERE a.meeting_id = x.id AND a.user_id = $1))`;
      const r = await c.query(
        `SELECT m.id, m.code, m.title, m.waiting_room, m.locked, m.scheduled_at, m.created_at, m.ended_at, m.e2ee, m.e2ee_auto, m.guest_mode,
                m.host_user_id = $1 AS is_host, (m.passcode_hash IS NOT NULL) AS has_passcode, m.host_user_id, m.passcode_enc,
                EXISTS (SELECT 1 FROM meeting_cohosts ch WHERE ch.meeting_id = m.id AND ch.user_id = $1) AS is_cohost,
                EXISTS (SELECT 1 FROM meeting_sessions s WHERE s.meeting_id = m.id AND s.ended_at IS NULL) AS live
         FROM meetings m WHERE m.id IN (
           (SELECT x.id FROM meetings x WHERE x.personal_owner IS NULL AND x.cancelled_at IS NULL AND ${mine} ORDER BY x.created_at DESC LIMIT 100)
           UNION (SELECT id FROM meetings WHERE personal_owner IS NULL AND cancelled_at IS NULL AND host_user_id = $1 ORDER BY created_at DESC LIMIT 100)
           UNION (SELECT x.id FROM meetings x WHERE x.personal_owner IS NULL AND x.cancelled_at IS NULL AND x.ended_at IS NULL AND x.scheduled_at > now() - interval '1 day' AND ${mine} ORDER BY x.scheduled_at LIMIT 200))
         ORDER BY m.created_at DESC`,
        [user.userId, user.role === 'org_admin'],
      );
      // `passcode`: the plain passcode, only on meetings the caller hosts or co-hosts (null elsewhere, and for meetings
      // created before it was stored). The stored ciphertext and the host id never leave the API.
      return (r.rows as Array<ListedMeeting & { host_user_id: string; passcode_enc: string | null }>).map((row) => {
        const { host_user_id: _h, passcode_enc: _e, ...rest } = row;
        return { ...rest, passcode: this.passcodeFor(user.userId, row) };
      });
    });
  }

  /**
   * Joins a meeting. Same-organization members only; guests come in a later phase. Hosts and organization admins
   * manage the meeting; everybody else is subject to ban, lock, passcode and waiting room, in that order.
   */
  async join(user: AuthedUser, code: string, passcode?: string, requestHost?: string, ctx: { country?: string; acceptDisclaimer?: boolean } = {}): Promise<JoinResult> {
    try {
      const result = await this.joinInner(user, code, passcode, requestHost, ctx);
      joinResults.inc({ outcome: result.status === 'joined' ? 'ok' : 'waiting' });
      return result;
    } catch (e) {
      joinResults.inc({ outcome: e instanceof MeetingError ? String(e.status) : 'error' });
      throw e;
    }
  }

  private async joinInner(user: AuthedUser, code: string, passcode?: string, requestHost?: string, ctx: { country?: string; acceptDisclaimer?: boolean } = {}): Promise<JoinResult> {
    if (!CODE_RE.test(code)) throw new MeetingError(404, 'meeting not found');
    await this.trial.assertTrialActive(user.orgId);
    // Organization rules first (decision 2: country allow/block from CF-IPCountry, the join notice). Admins skip the country rule.
    if (this.hooks) {
      const rules = await this.hooks.orgRules(user.orgId);
      await checkJoinRules(rules, { ...ctx, admin: user.role === 'org_admin' }, () =>
        withTenant(this.pool, user.orgId, (c) => this.audit(c, user, 'join.country.blocked', `${code}:${ctx.country ?? 'XX'}`)).then(() => undefined),
      );
    }
    const key = `${user.userId}:${code}`;
    if (await this.limiter.isBlocked(key)) throw new MeetingError(429, 'too many attempts, try again later');

    const decision = await withTenant(this.pool, user.orgId, async (c) => {
      const meeting = await this.meetingByCode(c, code, user.userId);
      const banned = await c.query('SELECT 1 FROM meeting_bans WHERE meeting_id = $1 AND user_id = $2', [meeting.id, user.userId]);
      return { meeting, banned: (banned.rowCount ?? 0) > 0 };
    });
    const { meeting } = decision;
    if (meeting.cancelled_at) throw new MeetingError(410, 'this meeting was cancelled', { code: 'cancelled' });
    const manages = this.canManage(user, meeting);
    // An ended meeting is closed to everybody but the host side, who reopen it by joining (decision 62).
    if (meeting.ended_at && !manages) throw new MeetingError(410, 'this meeting has ended', { code: 'ended' });

    if (decision.banned && !manages) throw new MeetingError(403, 'removed from this meeting');
    if (meeting.locked && !manages) throw new MeetingError(403, 'meeting is locked');
    if (meeting.passcode_hash && !manages) {
      // The attempt is counted atomically BEFORE the hash is checked. Checking "is blocked" first and recording the failure
      // afterwards leaves a gap in which any number of parallel guesses all pass the check (measured: 40 of 40).
      if (!(await this.limiter.hit(key)).allowed) throw new MeetingError(429, 'too many attempts, try again later');
      // Always verified, as for guests: an empty guess simply fails, and the answer time does not show whether one was sent.
      const ok = await argon2.verify(meeting.passcode_hash, passcode ?? '');
      if (!ok) throw new MeetingError(403, 'wrong passcode');
    }
    await this.limiter.reset(key);

    // "Join before host" off: nobody but the host side gets in while no host or co-host is connected.
    if (!manages) {
      const hs = await this.hostSettings(user.orgId, meeting.host_user_id);
      if (hs?.['joinBeforeHost'] === false && !(await this.hostPresent(user.orgId, meeting))) {
        // The title (after the passcode check above) lets the waiting screen say which meeting this is.
        throw new MeetingError(409, 'the host has not started this meeting yet', { code: 'host_absent', title: meeting.title });
      }
    }

    if (meeting.waiting_room && !manages) {
      const state = await withTenant(this.pool, user.orgId, async (c) => {
        // A personal room is one address for years: what the host answered counts for the meeting it was answered in (a reload
        // or a lost connection does not ask again), not for the next one.
        await c.query(
          `DELETE FROM join_requests j USING meetings m
            WHERE j.meeting_id = $1 AND j.user_id = $2 AND m.id = j.meeting_id AND m.personal_owner IS NOT NULL
              AND j.status <> 'pending' AND j.decided_at < now() - interval '10 minutes'
              AND NOT EXISTS (SELECT 1 FROM meeting_sessions s WHERE s.meeting_id = j.meeting_id AND s.ended_at IS NULL AND s.started_at <= j.decided_at)`,
          [meeting.id, user.userId],
        );
        // "Decline" sits beside "Admit": a slip must not shut a member out for good, so after a minute they may ask again
        // (guests always could). A removal is a ban and was refused above.
        await c.query(
          "DELETE FROM join_requests WHERE meeting_id = $1 AND user_id = $2 AND status = 'denied' AND decided_at < now() - interval '1 minute'",
          [meeting.id, user.userId],
        );
        const r = await c.query(
          `INSERT INTO join_requests (org_id, meeting_id, user_id) VALUES ($1, $2, $3)
           ON CONFLICT (meeting_id, user_id) DO UPDATE SET meeting_id = EXCLUDED.meeting_id
           RETURNING id, status, (xmax = 0) AS created`,
          [user.orgId, meeting.id, user.userId],
        );
        return r.rows[0] as { id: string; status: string; created: boolean };
      });
      if (state.created) void this.hooks?.lobby(user.orgId, meeting.id, user.name).catch(() => undefined);
      if (state.status === 'denied') throw new MeetingError(403, 'the host declined your request');
      if (state.status === 'pending') return { status: 'waiting', requestId: state.id, title: meeting.title };
      // admitted earlier: fall through and issue a token
    }
    return this.issueToken(user, meeting, manages, requestHost);
  }

  /** The waiting participant polls this until the host decides; an admission returns the token. */
  async requestStatus(user: AuthedUser, code: string, requestId: string, requestHost?: string) {
    if (!CODE_RE.test(code) || !UUID_RE.test(requestId)) throw new MeetingError(404, 'not found');
    await this.trial.assertTrialActive(user.orgId);
    const found = await withTenant(this.pool, user.orgId, async (c) => {
      const meeting = await this.meetingByCode(c, code, user.userId);
      const r = await c.query('SELECT status FROM join_requests WHERE id = $1 AND meeting_id = $2 AND user_id = $3', [
        requestId,
        meeting.id,
        user.userId,
      ]);
      const banned = await c.query('SELECT 1 FROM meeting_bans WHERE meeting_id = $1 AND user_id = $2', [meeting.id, user.userId]);
      return { meeting, status: r.rows[0]?.status as string | undefined, banned: (banned.rowCount ?? 0) > 0 };
    });
    if (!found.status) throw new MeetingError(404, 'not found');
    if (found.banned) throw new MeetingError(403, 'removed from this meeting');
    // Cancelled or ended while the person waited (or after they were admitted): the waiting screen closes, no token.
    if (found.meeting.cancelled_at) throw new MeetingError(410, 'this meeting was cancelled', { code: 'cancelled' });
    if (found.meeting.ended_at) throw new MeetingError(410, 'this meeting has ended', { code: 'ended' });
    if (found.status === 'pending') return { status: 'waiting' as const };
    if (found.status === 'denied') throw new MeetingError(403, 'the host declined your request');
    if (found.meeting.locked && !this.canManage(user, found.meeting)) throw new MeetingError(403, 'meeting is locked');
    return this.issueToken(user, found.meeting, false, requestHost);
  }

  /** The waiting person left ("Cancel" on the waiting screen): the request goes, so the host no longer sees them as waiting. */
  async withdrawRequest(user: AuthedUser, code: string, requestId: string): Promise<{ ok: true }> {
    if (!CODE_RE.test(code) || !UUID_RE.test(requestId)) throw new MeetingError(404, 'not found');
    await withTenant(this.pool, user.orgId, async (c) => {
      const meeting = await this.meetingByCode(c, code, user.userId);
      await c.query("DELETE FROM join_requests WHERE id = $1 AND meeting_id = $2 AND user_id = $3 AND status = 'pending'", [requestId, meeting.id, user.userId]);
    });
    return { ok: true };
  }

  async listRequests(user: AuthedUser, code: string) {
    return withTenant(this.pool, user.orgId, async (c) => {
      const meeting = await this.meetingByCode(c, code, user.userId);
      this.mustManage(user, meeting);
      const members = await c.query(
        `SELECT jr.id, jr.user_id, u.display_name, u.email, jr.created_at, false AS guest
         FROM join_requests jr JOIN users u ON u.id = jr.user_id
         WHERE jr.meeting_id = $1 AND jr.status = 'pending' ORDER BY jr.created_at`,
        [meeting.id],
      );
      // Guests (no account): the id is the guest session id; the client labels them and the person decides.
      const guests = await c.query(
        `SELECT g.id, NULL::uuid AS user_id, g.display_name, NULL::text AS email, g.created_at, true AS guest
         FROM guest_sessions g WHERE g.meeting_id = $1 AND g.status = 'pending' ORDER BY g.created_at`,
        [meeting.id],
      );
      return [...members.rows, ...guests.rows].sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at));
    });
  }

  async decide(user: AuthedUser, code: string, requestId: string, admit: boolean) {
    if (!UUID_RE.test(requestId)) throw new MeetingError(404, 'not found');
    return withTenant(this.pool, user.orgId, async (c) => {
      const meeting = await this.meetingByCode(c, code, user.userId);
      this.mustManage(user, meeting);
      const r = await c.query(
        `UPDATE join_requests SET status = $1, decided_at = now(), decided_by = $2
         WHERE id = $3 AND meeting_id = $4 AND status = 'pending' RETURNING user_id`,
        [admit ? 'admitted' : 'denied', user.userId, requestId, meeting.id],
      );
      if (!r.rowCount) {
        // Not a member's request: it may be a guest's.
        const g = await c.query(
          `UPDATE guest_sessions SET status = $1, decided_at = now(), decided_by = $2
           WHERE id = $3 AND meeting_id = $4 AND status = 'pending' RETURNING id`,
          [admit ? 'admitted' : 'denied', user.userId, requestId, meeting.id],
        );
        if (!g.rowCount) throw new MeetingError(404, 'no pending request');
        await this.audit(c, user, admit ? 'guest.admit' : 'guest.deny', `${code}:${requestId}`);
        return { status: admit ? 'admitted' : 'denied' };
      }
      await this.audit(c, user, admit ? 'meeting.admit' : 'meeting.deny', `${code}:${r.rows[0].user_id}`);
      return { status: admit ? 'admitted' : 'denied' };
    });
  }

  /**
   * Changes a meeting after creation. Only the guest setting can change (host, co-host or organization admin), and never
   * above what the organization allows; asking to change `e2ee` is an explicit, audited 409; anything else is a 400.
   */
  async update(user: AuthedUser, code: string, patch: Record<string, unknown>): Promise<{ guest_mode: GuestMode }> {
    // The audit row must be committed, so a refusal is thrown after the transaction, not inside it.
    const out = await withTenant(this.pool, user.orgId, async (c) => {
      const meeting = await this.meetingByCode(c, code, user.userId);
      this.mustManage(user, meeting);
      if (Object.prototype.hasOwnProperty.call(patch, 'e2ee')) {
        await this.audit(c, user, 'meeting.e2ee.change.denied', code);
        return { refused: 409 as const };
      }
      const keys = Object.keys(patch);
      const guests = patch['guests'];
      if (keys.length !== 1 || keys[0] !== 'guests' || (guests !== 'off' && guests !== 'waiting_room' && guests !== 'open')) return { refused: 400 as const };
      const policy = await loadPolicies(c);
      const rank = { off: 0, waiting_room: 1, open: 2 };
      if (rank[guests] > rank[policy.guestPolicy]) return { refused: 'policy' as const };
      if (guests === 'off' && (await isPersonalWorkspace(c))) return { refused: 'policy' as const };
      await c.query('UPDATE meetings SET guest_mode = $1 WHERE id = $2', [guests, meeting.id]);
      await this.audit(c, user, 'meeting.guests.change', `${code}:${guests}`);
      return { guest_mode: guests as GuestMode };
    });
    if ('guest_mode' in out && out.guest_mode) return { guest_mode: out.guest_mode };
    if ('refused' in out && out.refused === 409) throw new MeetingError(409, 'end-to-end encryption cannot be changed after the meeting is created');
    if ('refused' in out && out.refused === 'policy') throw new MeetingError(400, 'this organization does not allow that guest setting');
    throw new MeetingError(400, 'only the guest setting can be changed');
  }

  /**
   * Edits a meeting after it was created (Zoom's "Edit meeting"): title, start time, passcode and waiting room. Host or
   * organization admin only; a cancelled meeting cannot be edited. A passcode cannot be removed while the organization or
   * the host's own settings require one. The passcode is stored like at creation (argon2 hash plus the sealed copy).
   */
  async edit(user: AuthedUser, code: string, patch: MeetingEdit): Promise<EditedMeeting> {
    const meeting = await this.managedMeeting(user, code);
    if (!(meeting.host_user_id === user.userId || user.role === 'org_admin')) throw new MeetingError(403, 'only the host can edit a meeting');
    if (meeting.cancelled_at) throw new MeetingError(409, 'this meeting was cancelled');
    if (patch.passcode === null) {
      const policy = await withTenant(this.pool, user.orgId, (c) => loadPolicies(c));
      if (policy.requirePasscode) throw new MeetingError(400, 'this organization requires a meeting passcode');
      const mine = await this.hostSettings(user.orgId, meeting.host_user_id);
      if (mine?.['requirePasscode'] === true) throw new MeetingError(400, 'your settings require a meeting passcode', { code: 'passcode_required' });
    }
    const sets: string[] = [];
    const vals: unknown[] = [];
    const set = (col: string, v: unknown) => {
      vals.push(v);
      sets.push(col + ' = $' + vals.length);
    };
    if (patch.title !== undefined) set('title', patch.title);
    if (patch.scheduledAt !== undefined) set('scheduled_at', patch.scheduledAt);
    if (patch.waitingRoom !== undefined) set('waiting_room', patch.waitingRoom);
    if (patch.passcode !== undefined) {
      set('passcode_hash', patch.passcode === null ? null : await argon2.hash(patch.passcode, { type: argon2.argon2id }));
      set('passcode_enc', patch.passcode !== null && this.passcodeKey ? sealPasscode(this.passcodeKey, meeting.id, patch.passcode) : null);
    }
    if (sets.length === 0) throw new MeetingError(400, 'nothing to change');
    vals.push(meeting.id);
    return withTenant(this.pool, user.orgId, async (c) => {
      const r = await c.query(
        'UPDATE meetings SET ' + sets.join(', ') + ' WHERE id = $' + vals.length +
          ' RETURNING id, code, title, scheduled_at, waiting_room, host_user_id, passcode_enc, (passcode_hash IS NOT NULL) AS has_passcode',
        vals,
      );
      await this.audit(c, user, 'meeting.edit', code + ':' + Object.keys(patch).sort().join(','));
      const row = r.rows[0] as { id: string; code: string; title: string; scheduled_at: Date | null; waiting_room: boolean; host_user_id: string; passcode_enc: string | null; has_passcode: boolean };
      return {
        code: row.code,
        title: row.title,
        scheduled_at: row.scheduled_at,
        waiting_room: row.waiting_room,
        has_passcode: row.has_passcode,
        passcode: this.passcodeFor(user.userId, { ...row, is_cohost: meeting.is_cohost }),
      };
    });
  }

  async setLocked(user: AuthedUser, code: string, locked: boolean) {
    return withTenant(this.pool, user.orgId, async (c) => {
      const meeting = await this.meetingByCode(c, code, user.userId);
      this.mustManage(user, meeting);
      await c.query('UPDATE meetings SET locked = $1 WHERE id = $2', [locked, meeting.id]);
      await this.audit(c, user, locked ? 'meeting.lock' : 'meeting.unlock', code);
      return { meetingId: meeting.id };
    }).then(async ({ meetingId }) => {
      // Every host-side screen follows at once (room metadata), not only the one that pressed the button.
      await this.mergeRoomMetadata(meetingId, { locked }).catch(() => undefined);
      return { locked };
    });
  }

  /**
   * Ends the meeting for everyone (host side): the media room is closed, which disconnects every participant and guest.
   * The meeting itself stays, so it can be started again later. Audited.
   */
  async end(user: AuthedUser, code: string): Promise<{ ended: true }> {
    const meeting = await this.managedMeeting(user, code);
    await withTenant(this.pool, user.orgId, async (c) => {
      await this.audit(c, user, 'meeting.end', code);
      await c.query('UPDATE meetings SET ended_at = now() WHERE id = $1 AND personal_owner IS NULL', [meeting.id]); // closes the link (decision 62)
    });
    await this.onEnded?.(user.orgId, meeting.id);
    // The host must not be told "ended" while people still talk in the room; pressing the button again is safe.
    if (!(await this.closeRoom(meeting.id))) throw new MeetingError(503, 'the meeting room could not be closed');
    return { ended: true };
  }

  /** Closes the media room, trying twice. True when it is closed or was not there; false when the media server did not do it. */
  async closeRoom(room: string): Promise<boolean> {
    for (let i = 0; i < 2; i++) {
      try {
        await this.rooms.deleteRoom(room);
        return true;
      } catch (e) {
        const x = e as { code?: unknown; status?: unknown } | null;
        if (x?.code === 'not_found' || x?.status === 404) return true;
      }
    }
    return false;
  }

  /**
   * Mutes a participant's microphone (default), camera or screen share. The person can turn it on again unless the host
   * side took that right away (setMeetingPermissions / setParticipantPermissions). Audited.
   */
  async muteParticipant(user: AuthedUser, code: string, identity: string, kind: MuteKind = 'audio') {
    const meeting = await this.managedMeeting(user, code);
    if (!isParticipantIdentity(identity)) throw new MeetingError(404, 'participant not found');
    const muted = await this.stopTracks(meeting.id, identity, kind);
    if (muted === null) throw new MeetingError(404, 'participant not found');
    await withTenant(this.pool, user.orgId, (c) => this.audit(c, user, kind === 'audio' ? 'meeting.mute' : `meeting.mute.${kind}`, `${code}:${identity}`));
    return { muted };
  }

  /** Mutes one kind of a participant's published tracks; null when the participant is not in the room. Not audited. */
  private async stopTracks(room: string, identity: string, kind: MuteKind): Promise<number | null> {
    let participant;
    try {
      participant = await this.rooms.getParticipant(room, identity);
    } catch {
      return null;
    }
    const pick = (t: (typeof participant.tracks)[number]): boolean =>
      kind === 'audio'
        ? t.type === TrackType.AUDIO && t.source !== TrackSource.SCREEN_SHARE_AUDIO
        : kind === 'video'
          ? t.type === TrackType.VIDEO && t.source !== TrackSource.SCREEN_SHARE
          : t.source === TrackSource.SCREEN_SHARE || t.source === TrackSource.SCREEN_SHARE_AUDIO;
    const tracks = participant.tracks.filter((t) => pick(t) && !t.muted);
    for (const t of tracks) await this.rooms.mutePublishedTrack(room, identity, t.sid, true);
    return tracks.length;
  }

  /**
   * Host "mute all": mutes every published microphone (never the sound of a shared screen) of everyone except the host, the co-hosts and the caller. People can
   * unmute themselves afterwards (a request, not a lock). Audited as one event.
   */
  async muteAll(user: AuthedUser, code: string): Promise<{ muted: number }> {
    const meeting = await this.managedMeeting(user, code);
    const managers = await withTenant(this.pool, user.orgId, async (c) => {
      const r = await c.query('SELECT user_id FROM meeting_cohosts WHERE meeting_id = $1', [meeting.id]);
      return new Set<string>([meeting.host_user_id, user.userId, ...r.rows.map((x: { user_id: string }) => x.user_id)]);
    });
    let present: Awaited<ReturnType<RoomServiceClient['listParticipants']>> = [];
    try {
      present = await this.rooms.listParticipants(meeting.id);
    } catch {
      present = []; // no active room: nobody to mute
    }
    let muted = 0;
    for (const p of present) {
      if (managers.has(p.identity) || !isParticipantIdentity(p.identity)) continue;
      for (const t of p.tracks.filter((x) => x.type === TrackType.AUDIO && x.source !== TrackSource.SCREEN_SHARE_AUDIO && !x.muted)) {
        try {
          await this.rooms.mutePublishedTrack(meeting.id, p.identity, t.sid, true);
          muted++;
        } catch {
          /* the participant left meanwhile */
        }
      }
    }
    await withTenant(this.pool, user.orgId, (c) => this.audit(c, user, 'meeting.mute_all', code));
    return { muted };
  }

  /**
   * In-meeting permissions for everyone who is not on the host side (Zoom's "Allow participants to: unmute themselves /
   * share screen"). Written to the room metadata (so late joiners and reconnects get them) and applied at once to the
   * LiveKit grants of everyone present: LiveKit then refuses — and stops — a microphone or a screen share that is no longer
   * allowed. Audited.
   */
  async setMeetingPermissions(user: AuthedUser, code: string, patch: { share?: 'host' | 'all'; unmute?: boolean }): Promise<LivePerms> {
    const meeting = await this.managedMeeting(user, code);
    let live: LivePerms = {};
    const change = (meta: Record<string, unknown>) => {
      live = parseLivePerms(meta['perm']);
      if (patch.share) live.share = patch.share;
      if (patch.unmute !== undefined) live.unmute = patch.unmute;
      // Back to "everyone may share / unmute": the personal exceptions of that kind have nothing left to grant.
      if (live.allow && (patch.share === 'all' || patch.unmute === true)) {
        const kept = Object.entries(live.allow)
          .map(([id, g]) => [id, { ...(patch.unmute === true ? {} : g.mic ? { mic: true } : {}), ...(patch.share === 'all' ? {} : g.screen ? { screen: true } : {}), ...(g.record ? { record: true } : {}) }] as const)
          .filter(([, g]) => g.mic || g.screen || g.record);
        live.allow = Object.fromEntries(kept);
      }
      return { perm: live };
    };
    try {
      await this.mergeRoomMetadata(meeting.id, change);
    } catch {
      throw new MeetingError(409, 'the meeting is not running');
    }
    const grants = await this.applyPermissions(user.orgId, meeting, live);
    // "Host only" sharing stops the shares that are running now (Zoom does the same); a microphone stays as it is.
    if (patch.share === 'host') {
      for (const [id, sources] of grants) {
        if (sources && !sources.includes(TrackSource.SCREEN_SHARE)) await this.stopTracks(meeting.id, id, 'screen').catch(() => undefined);
      }
    }
    const what = [patch.share ? `share=${patch.share}` : '', patch.unmute !== undefined ? `unmute=${patch.unmute}` : ''].filter(Boolean).join(',');
    await withTenant(this.pool, user.orgId, (c) => this.audit(c, user, 'meeting.permissions', `${code}:${what}`));
    return live;
  }

  /**
   * One participant's exception (Zoom's "Allow to talk" / "Allow to share" on a person): true grants it although the
   * meeting-wide rule says no, false takes it back. Applied at once and kept for reconnects. Audited.
   */
  async setParticipantPermissions(user: AuthedUser, code: string, identity: string, patch: { mic?: boolean; screen?: boolean; record?: boolean }): Promise<{ mic: boolean; screen: boolean; record: boolean }> {
    if (!isParticipantIdentity(identity)) throw new MeetingError(404, 'participant not found');
    const meeting = await this.managedMeeting(user, code);
    // "Only the host may record": a co-host cannot hand out (or give themselves) the right to record.
    if (patch.record === true && this.meetingRole(user, meeting) !== 'host' && (await this.meetingPolicy(user.orgId, meeting)).record === 'host') {
      throw new MeetingError(403, 'only the host may allow recording in this meeting', { code: 'record_host_only' });
    }
    try {
      await this.rooms.getParticipant(meeting.id, identity);
    } catch {
      throw new MeetingError(404, 'participant not found');
    }
    let live: LivePerms = {};
    // A Map, not an object keyed by the identity: no property name ever comes from the request.
    let allow = new Map<string, { mic?: boolean; screen?: boolean; record?: boolean }>();
    const change = (meta: Record<string, unknown>) => {
      live = parseLivePerms(meta['perm']);
      allow = new Map(Object.entries(live.allow ?? {}));
      const cur = { ...(allow.get(identity) ?? {}) };
      if (patch.mic !== undefined) cur.mic = patch.mic || undefined;
      if (patch.screen !== undefined) cur.screen = patch.screen || undefined;
      if (patch.record !== undefined) cur.record = patch.record || undefined;
      if (cur.mic || cur.screen || cur.record) allow.set(identity, { ...(cur.mic ? { mic: true } : {}), ...(cur.screen ? { screen: true } : {}), ...(cur.record ? { record: true } : {}) });
      else allow.delete(identity);
      live.allow = Object.fromEntries(allow);
      return { perm: live };
    };
    try {
      await this.mergeRoomMetadata(meeting.id, change);
    } catch {
      throw new MeetingError(409, 'the meeting is not running');
    }
    const grants = await this.applyPermissions(user.orgId, meeting, live, identity);
    // Taking a right away also stops what is running now, but only when the meeting-wide rule does not allow it anyway.
    const left = grants.get(identity);
    if (patch.mic === false && left && !left.includes(TrackSource.MICROPHONE)) await this.stopTracks(meeting.id, identity, 'audio').catch(() => undefined);
    if (patch.screen === false && left && !left.includes(TrackSource.SCREEN_SHARE)) await this.stopTracks(meeting.id, identity, 'screen').catch(() => undefined);
    const what = [patch.mic !== undefined ? `mic=${patch.mic}` : '', patch.screen !== undefined ? `screen=${patch.screen}` : '', patch.record !== undefined ? `record=${patch.record}` : ''].filter(Boolean).join(',');
    await withTenant(this.pool, user.orgId, (c) => this.audit(c, user, 'meeting.participant.permissions', `${code}:${identity}:${what}`));
    return { mic: Boolean(allow.get(identity)?.mic), screen: Boolean(allow.get(identity)?.screen), record: Boolean(allow.get(identity)?.record) };
  }

  /**
   * Local recording (owner decision 2026-12-15): the file is made in the recorder's own browser and saved on their computer;
   * the server never receives or stores it. The server only keeps the consent flag honest: it writes who is recording into
   * the room metadata (`rec`: identity -> { n: name, p: paused }, plus the old `recording` flag while anybody is), so every
   * participant — also a late joiner, and an older app — sees the red badge with the recorder's name, and nobody can forge
   * or hide it over the data channel. Who may set it follows the host's "Who may record" setting (mayRecordLocally) plus the
   * people the host side allowed during the meeting; entries
   * of people who already left are dropped on every write. Start and stop are audited (no content, ever).
   */
  async setLocalRecording(user: AuthedUser, code: string, state: 'recording' | 'paused' | 'off'): Promise<{ state: string }> {
    if (!CODE_RE.test(code)) throw new MeetingError(404, 'meeting not found');
    const meeting = await withTenant(this.pool, user.orgId, (c) => this.meetingByCode(c, code, user.userId));
    const meta = await readRoomMetadata(this.rooms, meeting.id);
    if (state !== 'off') {
      const rule = (await this.meetingPolicy(user.orgId, meeting)).record;
      const allowed = Boolean(parseLivePerms(meta['perm']).allow?.[user.userId]?.record);
      if (!mayRecordLocally(rule, this.meetingRole(user, meeting), allowed)) throw new MeetingError(403, 'the host has not allowed you to record', { code: 'record_not_allowed' });
    }
    // Who is in the room right now (and under which name): the recorder must be, and the name shown is the one LiveKit has.
    let present: Map<string, string> | null = null;
    try {
      present = new Map((await this.rooms.listParticipants(meeting.id)).map((p) => [p.identity, p.name || p.identity]));
    } catch {
      present = null; // no running room: nothing is pruned
    }
    if (state !== 'off' && !present?.has(user.userId)) throw new MeetingError(409, 'join the meeting first');
    let was = false;
    const change = (now: Record<string, unknown>) => {
      const cur = parseLocalRecorders(now['rec']);
      was = cur.has(user.userId);
      const next = new Map<string, { n: string; p?: true }>();
      for (const [id, e] of cur) if (id !== user.userId && (!present || present.has(id))) next.set(id, e);
      if (state !== 'off') next.set(user.userId, { n: (present!.get(user.userId) ?? '').slice(0, 80), ...(state === 'paused' ? { p: true as const } : {}) });
      return { rec: next.size ? Object.fromEntries(next) : null, recording: next.size ? true : null };
    };
    try {
      await this.mergeRoomMetadata(meeting.id, change);
    } catch {
      if (state === 'off') return { state }; // the room is gone: nothing to clear
      throw new MeetingError(409, 'the meeting is not running');
    }
    const action = state === 'off' ? (was ? 'meeting.recording.local.stop' : null) : !was ? 'meeting.recording.local.start' : null;
    if (action) await withTenant(this.pool, user.orgId, (c) => this.audit(c, user, action, code));
    return { state };
  }

  /** The meeting rules the grants are computed from: the host's settings, or the open defaults when settings are not wired. */
  private async meetingPolicy(orgId: string, meeting: MeetingRow): Promise<RoomPolicy> {
    const hs = await this.hostSettings(orgId, meeting.host_user_id);
    return roomPolicy(hs ?? ({} as Effective));
  }

  /**
   * Re-computes the publish grant of everyone present (or of one identity) from the rules, the live permissions and their
   * role attribute (written only by this server: host / cohost / member / guest). Best effort per person: someone who left
   * meanwhile is skipped.
   */
  private async applyPermissions(orgId: string, meeting: MeetingRow, live: LivePerms, only?: string): Promise<Map<string, TrackSource[] | undefined>> {
    const out = new Map<string, TrackSource[] | undefined>();
    const policy = await this.meetingPolicy(orgId, meeting);
    let present: Awaited<ReturnType<RoomServiceClient['listParticipants']>> = [];
    try {
      present = await this.rooms.listParticipants(meeting.id);
    } catch {
      return out; // no running room: the next join token carries the rules
    }
    for (const p of present) {
      if (!isParticipantIdentity(p.identity) || (only && p.identity !== only)) continue;
      const role = p.attributes?.['role'];
      const manages = role === 'host' || role === 'cohost';
      const sources = publishSources(policy, manages, meeting.guest_mode, live, p.identity);
      out.set(p.identity, sources);
      await this.setGrant(meeting.id, p.identity, sources);
    }
    return out;
  }

  /** Replaces a connected participant's publish grant (all other rights stay as the join token gave them). */
  private async setGrant(room: string, identity: string, sources: TrackSource[] | undefined): Promise<void> {
    await this.rooms
      .updateParticipant(room, identity, {
        permission: { canSubscribe: true, canPublish: true, canPublishData: true, canUpdateMetadata: false, canPublishSources: sources ?? [] },
      })
      .catch(() => undefined);
  }

  /**
   * Spotlight: the host features one participant on everyone's stage (or clears it with null). It is written to the room
   * metadata by the server, so nobody can forge it over the data channel and late joiners see it too. Audited.
   */
  async setSpotlight(user: AuthedUser, code: string, identity: string | null): Promise<{ spotlight: string | null }> {
    if (identity !== null && !isParticipantIdentity(identity)) throw new MeetingError(404, 'participant not found');
    const meeting = await this.managedMeeting(user, code);
    if (identity !== null) {
      try {
        await this.rooms.getParticipant(meeting.id, identity);
      } catch {
        throw new MeetingError(404, 'participant not found');
      }
    }
    try {
      await this.mergeRoomMetadata(meeting.id, { spotlight: identity });
    } catch {
      throw new MeetingError(409, 'the meeting is not running');
    }
    await withTenant(this.pool, user.orgId, (c) => this.audit(c, user, identity ? 'meeting.spotlight' : 'meeting.spotlight.clear', identity ? `${code}:${identity}` : code));
    return { spotlight: identity };
  }

  /**
   * In-meeting activity events (polls, Q&A settings, whiteboard drawing rights). Their content never reaches the server
   * (owner decision 10: ephemeral, end-to-end encrypted in E2EE meetings); only the fact that the event happened is audited.
   */
  async recordActivity(user: AuthedUser, code: string, event: ActivityEvent): Promise<{ recorded: true }> {
    if (!ACTIVITY_EVENTS.includes(event)) throw new MeetingError(400, 'unknown event');
    await this.managedMeeting(user, code);
    await withTenant(this.pool, user.orgId, (c) => this.audit(c, user, `meeting.${event}`, code));
    return { recorded: true };
  }

  /** Read-modify-write of the room metadata JSON: other keys (the recording flags) are kept; a null value removes the key. */
  private async mergeRoomMetadata(room: string, patch: MetadataPatch): Promise<void> {
    await mergeRoomMetadata(this.rooms, room, patch);
  }

  /** Removes a participant and bans them from rejoining this meeting. The host cannot be removed. */
  async removeParticipant(user: AuthedUser, code: string, identity: string) {
    if (!isParticipantIdentity(identity)) throw new MeetingError(404, 'participant not found');
    const meeting = await this.managedMeeting(user, code);
    if (identity.startsWith(GUEST_IDENTITY_PREFIX)) return this.removeGuest(user, code, meeting, identity.slice(GUEST_IDENTITY_PREFIX.length));
    if (identity === meeting.host_user_id || identity === user.userId) throw new MeetingError(400, 'cannot remove the host or yourself');
    await withTenant(this.pool, user.orgId, async (c) => {
      const target = await c.query('SELECT 1 FROM users WHERE id = $1', [identity]); // RLS: same organization only
      if (!target.rowCount) throw new MeetingError(404, 'participant not found');
      const targetIsCohost = await c.query('SELECT 1 FROM meeting_cohosts WHERE meeting_id = $1 AND user_id = $2', [meeting.id, identity]);
      const callerIsHostOrAdmin = meeting.host_user_id === user.userId || user.role === 'org_admin';
      if (targetIsCohost.rowCount && !callerIsHostOrAdmin) throw new MeetingError(403, 'only the host can remove a co-host');
      // The co-host role goes with them: a manager passes the ban, so they would be back at once with the host's controls.
      if (targetIsCohost.rowCount) await c.query('DELETE FROM meeting_cohosts WHERE meeting_id = $1 AND user_id = $2', [meeting.id, identity]);
      // "Removed participant may rejoin" (host setting): removed from the call now, but not banned from the meeting.
      const hs = await this.hostSettings(user.orgId, meeting.host_user_id);
      if (hs?.['rejoinAfterRemoval'] !== true) {
        await c.query(
          'INSERT INTO meeting_bans (meeting_id, user_id, org_id, banned_by) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
          [meeting.id, identity, user.orgId, user.userId],
        );
      }
      await this.audit(c, user, 'meeting.remove', `${code}:${identity}`);
    });
    try {
      await this.rooms.removeParticipant(meeting.id, identity);
    } catch {
      /* not connected right now: the ban still applies */
    }
    return { removed: true };
  }

  /**
   * Removes a guest: the session is closed, the room connection dropped and the guest's network address (keyed hash, this
   * meeting only) banned. A guest who changes address gets in again if the policy allows: the host can lock the meeting.
   */
  private async removeGuest(user: AuthedUser, code: string, meeting: MeetingRow, sessionId: string) {
    await withTenant(this.pool, user.orgId, async (c) => {
      const g = await c.query("UPDATE guest_sessions SET status = 'denied', decided_at = now(), decided_by = $1 WHERE id = $2 AND meeting_id = $3 RETURNING ip_hash", [
        user.userId,
        sessionId,
        meeting.id,
      ]);
      if (!g.rowCount) throw new MeetingError(404, 'participant not found');
      const hs = await this.hostSettings(user.orgId, meeting.host_user_id);
      if (hs?.['rejoinAfterRemoval'] !== true) {
        await c.query('INSERT INTO meeting_guest_bans (meeting_id, ip_hash, org_id, banned_by) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [
          meeting.id,
          (g.rows[0] as { ip_hash: string }).ip_hash,
          user.orgId,
          user.userId,
        ]);
      }
      await this.audit(c, user, 'guest.remove', `${code}:${sessionId}`);
    });
    try {
      await this.rooms.removeParticipant(meeting.id, `${GUEST_IDENTITY_PREFIX}${sessionId}`);
    } catch {
      /* not connected right now: the ban still applies */
    }
    return { removed: true };
  }

  /**
   * Takes out whoever is in the room and must not be: a member removed from this meeting (unless they are on its host side), a
   * member whose account was disabled, a guest whose session was closed. Their media token lives up to ten minutes, and the media
   * server would let them back in with it. Called with the people seen in the room, at once when the media server reports a join.
   */
  async removeBarred(orgId: string, meetingId: string, identities: string[]): Promise<number> {
    const members = identities.filter((i) => UUID_RE.test(i));
    const guests = identities.filter((i) => i.startsWith(GUEST_IDENTITY_PREFIX)).map((i) => i.slice(GUEST_IDENTITY_PREFIX.length)).filter((i) => UUID_RE.test(i));
    if (!members.length && !guests.length) return 0;
    const out = await withTenant(this.pool, orgId, async (c) => {
      const r = await c.query(
        `SELECT u.id::text AS identity FROM users u JOIN meetings m ON m.id = $1
          WHERE u.id = ANY($2::uuid[])
            AND (u.disabled OR (u.role <> 'org_admin' AND u.id <> m.host_user_id
                 AND EXISTS (SELECT 1 FROM meeting_bans b WHERE b.meeting_id = m.id AND b.user_id = u.id)
                 AND NOT EXISTS (SELECT 1 FROM meeting_cohosts ch WHERE ch.meeting_id = m.id AND ch.user_id = u.id)))
         UNION ALL
         SELECT $4 || g.id::text FROM guest_sessions g WHERE g.meeting_id = $1 AND g.id = ANY($3::uuid[]) AND g.status = 'denied'`,
        [meetingId, members, guests, GUEST_IDENTITY_PREFIX],
      );
      return (r.rows as Array<{ identity: string }>).map((x) => x.identity);
    });
    for (const identity of out) await this.rooms.removeParticipant(meetingId, identity).catch(() => undefined);
    return out.length;
  }

  /** Who was removed from this meeting and may not come back (host side). A guest is known by their last closed session. */
  async listBans(user: AuthedUser, code: string): Promise<Array<{ id: string; name: string; guest: boolean }>> {
    const meeting = await this.managedMeeting(user, code);
    return withTenant(this.pool, user.orgId, async (c) => {
      const r = await c.query(
        `SELECT u.id::text AS id, u.display_name AS name, false AS guest, b.created_at AS at FROM meeting_bans b JOIN users u ON u.id = b.user_id WHERE b.meeting_id = $1
         UNION ALL
         SELECT $2 || g.id::text, g.display_name, true, b.created_at FROM meeting_guest_bans b
           JOIN LATERAL (SELECT s.id, s.display_name FROM guest_sessions s WHERE s.meeting_id = b.meeting_id AND s.ip_hash = b.ip_hash AND s.status = 'denied' ORDER BY s.decided_at DESC NULLS LAST LIMIT 1) g ON true
          WHERE b.meeting_id = $1
         ORDER BY at DESC LIMIT 200`,
        [meeting.id, GUEST_IDENTITY_PREFIX],
      );
      return (r.rows as Array<{ id: string; name: string; guest: boolean }>).map(({ id, name, guest }) => ({ id, name, guest }));
    });
  }

  /** Lets a removed person come back: the ban goes, and an earlier "declined" with it, so they can ask again. Audited. */
  async unban(user: AuthedUser, code: string, identity: string): Promise<{ ok: true }> {
    if (!isParticipantIdentity(identity)) throw new MeetingError(404, 'participant not found');
    const meeting = await this.managedMeeting(user, code);
    await withTenant(this.pool, user.orgId, async (c) => {
      const guest = identity.startsWith(GUEST_IDENTITY_PREFIX);
      const r = guest
        ? await c.query('DELETE FROM meeting_guest_bans WHERE meeting_id = $1 AND ip_hash = (SELECT ip_hash FROM guest_sessions WHERE id = $2 AND meeting_id = $1)', [meeting.id, identity.slice(GUEST_IDENTITY_PREFIX.length)])
        : await c.query('DELETE FROM meeting_bans WHERE meeting_id = $1 AND user_id = $2', [meeting.id, identity]);
      if (!r.rowCount) throw new MeetingError(404, 'participant not found');
      if (!guest) await c.query("DELETE FROM join_requests WHERE meeting_id = $1 AND user_id = $2 AND status = 'denied'", [meeting.id, identity]);
      await this.audit(c, user, 'meeting.unban', `${code}:${identity}`);
    });
    return { ok: true };
  }

  /** Removes a user from every live room (used when an admin disables them; their token would otherwise outlive the call). */
  async ejectEverywhere(userId: string): Promise<number> {
    let names: string[];
    try {
      names = (await this.rooms.listRooms()).map((r) => r.name);
    } catch {
      return 0; // media server down: the disable itself must still succeed
    }
    let removed = 0;
    for (const name of names) {
      try {
        await this.rooms.removeParticipant(name, userId);
        removed++;
      } catch {
        /* not in this room */
      }
    }
    return removed;
  }

  /** The caller's role in this meeting, so a client can follow promotions and demotions while connected. */
  async myRole(user: AuthedUser, code: string): Promise<{ role: 'host' | 'cohost' | 'member'; passcode?: string; hostId?: string; guestMode?: GuestMode }> {
    return withTenant(this.pool, user.orgId, async (c) => {
      const m = await this.meetingByCode(c, code, user.userId);
      // The passcode goes to the meeting's own host and co-hosts only (not to org admins, who manage without it).
      const passcode = this.passcodeFor(user.userId, m);
      // The host side also learns whose meeting it is (that person cannot be removed) and the guest setting it may change.
      const extra = { ...(passcode ? { passcode } : {}), ...(this.canManage(user, m) ? { hostId: m.host_user_id, guestMode: m.guest_mode } : {}) };
      if (m.host_user_id === user.userId || user.role === 'org_admin') return { role: 'host' as const, ...extra };
      return { role: m.is_cohost ? ('cohost' as const) : ('member' as const), ...extra };
    });
  }

  async listCohosts(user: AuthedUser, code: string): Promise<string[]> {
    return withTenant(this.pool, user.orgId, async (c) => {
      const m = await this.meetingByCode(c, code, user.userId);
      this.mustManage(user, m);
      const r = await c.query('SELECT user_id FROM meeting_cohosts WHERE meeting_id = $1', [m.id]);
      return r.rows.map((x: { user_id: string }) => x.user_id);
    });
  }

  /** Only the host or an org admin can appoint or dismiss co-hosts; a co-host cannot promote anyone. */
  async setCohost(user: AuthedUser, code: string, identity: string, grant: boolean) {
    if (!UUID_RE.test(identity)) throw new MeetingError(404, 'participant not found');
    return withTenant(this.pool, user.orgId, async (c) => {
      const meeting = await this.meetingByCode(c, code, user.userId);
      if (!(meeting.host_user_id === user.userId || user.role === 'org_admin')) throw new MeetingError(403, 'only the host can do this');
      if (identity === meeting.host_user_id) throw new MeetingError(400, 'the host is already in charge');
      const target = await c.query('SELECT 1 FROM users WHERE id = $1', [identity]); // RLS: same organization only
      if (!target.rowCount) throw new MeetingError(404, 'participant not found');
      if (grant) {
        await c.query('INSERT INTO meeting_cohosts (meeting_id, user_id, org_id, granted_by) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [
          meeting.id,
          identity,
          user.orgId,
          user.userId,
        ]);
      } else {
        await c.query('DELETE FROM meeting_cohosts WHERE meeting_id = $1 AND user_id = $2', [meeting.id, identity]);
      }
      await this.audit(c, user, grant ? 'meeting.cohost.grant' : 'meeting.cohost.revoke', `${code}:${identity}`);
      return { meetingId: meeting.id };
    }).then(async ({ meetingId }) => {
      // The live role attribute follows at once (clients check it for host-only data-channel messages); best effort when
      // the person is not connected: the next join token carries the role anyway.
      try {
        await this.rooms.updateParticipant(meetingId, identity, { attributes: { role: grant ? 'cohost' : 'member' } });
      } catch {
        /* not connected right now */
      }
      // A co-host may share and unmute whatever the meeting rule says; a revoked one falls back to the participants' rule.
      const m = await this.managedMeeting(user, code).catch(() => null);
      if (m) {
        const live = parseLivePerms((await readRoomMetadata(this.rooms, m.id))['perm']);
        const policy = await this.meetingPolicy(user.orgId, m);
        await this.setGrant(m.id, identity, publishSources(policy, grant, m.guest_mode, live, identity));
      }
      return { cohost: grant };
    });
  }

  /** True when the host or a co-host is connected to the meeting's room now. */
  private async hostPresent(orgId: string, meeting: MeetingRow): Promise<boolean> {
    let present: Array<{ identity: string }> = [];
    try {
      present = await this.rooms.listParticipants(meeting.id);
    } catch {
      return false; // no room yet: nobody is there
    }
    if (present.some((p) => p.identity === meeting.host_user_id)) return true;
    const co = await withTenant(this.pool, orgId, (c) => c.query('SELECT user_id FROM meeting_cohosts WHERE meeting_id = $1', [meeting.id]));
    const ids = new Set(co.rows.map((x: { user_id: string }) => x.user_id));
    return present.some((p) => ids.has(p.identity));
  }

  /**
   * Cancels a meeting (host or organization admin): it can no longer be joined, it leaves the list, the room is closed, and the
   * host side is told by email when they asked for that ("My settings"). Audited.
   */
  async cancel(user: AuthedUser, code: string): Promise<{ cancelled: true }> {
    const meeting = await this.managedMeeting(user, code);
    if (!(meeting.host_user_id === user.userId || user.role === 'org_admin')) throw new MeetingError(403, 'only the host can cancel a meeting');
    const refused = await withTenant(this.pool, user.orgId, async (c) => {
      const r = await c.query('UPDATE meetings SET cancelled_at = now() WHERE id = $1 AND personal_owner IS NULL AND cancelled_at IS NULL RETURNING id', [meeting.id]);
      if (r.rowCount) await this.audit(c, user, 'meeting.cancel', code);
      return !r.rowCount;
    });
    if (refused) throw new MeetingError(409, 'this meeting cannot be cancelled');
    try {
      await this.rooms.deleteRoom(meeting.id);
    } catch {
      /* not running */
    }
    if (this.onCancelled) void this.onCancelled(user.orgId, meeting.id, user.userId, user.name).catch(() => undefined);
    return { cancelled: true };
  }

  /** "Participants may rename themselves" (host setting): the server changes the name; nobody may change their own attributes. */
  async rename(user: AuthedUser, code: string, name: string): Promise<{ name: string }> {
    const clean = name.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 60);
    if (!clean) throw new MeetingError(400, 'enter a name');
    const m = await withTenant(this.pool, user.orgId, (c) => this.meetingByCode(c, code, user.userId));
    const hs = await this.hostSettings(user.orgId, m.host_user_id);
    if (!this.canManage(user, m) && hs?.['rename'] !== true) throw new MeetingError(403, 'renaming is turned off in this meeting', { code: 'rename_off' });
    try {
      await this.rooms.updateParticipant(m.id, user.userId, { name: clean });
    } catch {
      throw new MeetingError(409, 'you are not in this meeting');
    }
    await withTenant(this.pool, user.orgId, (c) => this.audit(c, user, 'meeting.rename', code));
    return { name: clean };
  }

  /**
   * Start state of a newcomer (host settings "mute on join", host/participant video): the media server mutes what the person
   * published when the API first sees them in the room. The client starts the same way; this makes it hold for any client.
   */
  async enforceStartState(orgId: string, meetingId: string, identity: string): Promise<number> {
    const m = await withTenant(this.pool, orgId, async (c) => {
      const r = await c.query(
        `SELECT m.host_user_id, EXISTS (SELECT 1 FROM meeting_cohosts ch WHERE ch.meeting_id = m.id AND ch.user_id::text = $2) AS cohost FROM meetings m WHERE m.id = $1`,
        [meetingId, identity],
      );
      return r.rows[0] as { host_user_id: string; cohost: boolean } | undefined;
    });
    if (!m) return 0;
    const hs = await this.hostSettings(orgId, m.host_user_id);
    if (!hs) return 0;
    const isHost = identity === m.host_user_id;
    const muteAudio = !isHost && !m.cohost && hs['muteOnJoin'] === true;
    const muteVideo = isHost ? hs['hostVideo'] === false : hs['participantVideo'] === false;
    if (!muteAudio && !muteVideo) return 0;
    let p;
    try {
      p = await this.rooms.getParticipant(meetingId, identity);
    } catch {
      return 0;
    }
    let n = 0;
    for (const t of p.tracks) {
      if (t.muted) continue;
      if ((muteAudio && t.type === TrackType.AUDIO) || (muteVideo && t.type === TrackType.VIDEO && t.source !== TrackSource.SCREEN_SHARE)) {
        await this.rooms.mutePublishedTrack(meetingId, identity, t.sid, true).catch(() => undefined);
        n++;
      }
    }
    return n;
  }

  /**
   * "Test your devices" (owner decision 6): a short-lived token for a throw-away room of this person alone, so the page can
   * check the signalling connection, WebRTC over UDP and TCP, TURN and publishing against the real media server. The room
   * name is not a meeting id, so it never shows up in meetings, activity or trial limits.
   */
  async connectionTest(user: AuthedUser, requestHost?: string): Promise<{ url: string; token: string; room: string }> {
    if (!(await this.testLimiter.hit(user.userId)).allowed) throw new MeetingError(429, 'too many attempts, try again later');
    const room = `conntest-${user.userId}-${String(randomInt(0, 2 ** 31)).padStart(10, '0')}`;
    await trackLivekit('create_room', this.rooms.createRoom({ name: room, emptyTimeout: 30, maxParticipants: 2 })); // 2: one check may still be leaving while the next connects
    const at = new AccessToken(this.cfg.LIVEKIT_API_KEY, this.cfg.LIVEKIT_API_SECRET, { identity: `conntest:${user.userId}`, name: user.name, ttl: 300 });
    at.addGrant({ roomJoin: true, room, canSubscribe: true, canPublish: true, canPublishData: false, canUpdateOwnMetadata: false });
    const url = this.cfg.LIVEKIT_URL_FIXED ? this.cfg.LIVEKIT_URL : livekitUrlFor(requestHost, this.cfg.CORS_ORIGINS.split(',').map((o) => o.trim()), this.cfg.LIVEKIT_URL);
    return { url, token: await at.toJwt(), room };
  }

  // --- helpers -----------------------------------------------------------------------------------------------

  /** The role this server gives a signed-in participant (the same as the token's role attribute). */
  private meetingRole(user: AuthedUser, m: MeetingRow): 'host' | 'cohost' | 'member' {
    return m.host_user_id === user.userId || user.role === 'org_admin' ? 'host' : m.is_cohost ? 'cohost' : 'member';
  }

  private canManage(user: AuthedUser, m: MeetingRow): boolean {
    return m.host_user_id === user.userId || user.role === 'org_admin' || m.is_cohost;
  }

  private mustManage(user: AuthedUser, m: MeetingRow): void {
    if (!this.canManage(user, m)) throw new MeetingError(403, 'only the host can do this');
  }

  private async managedMeeting(user: AuthedUser, code: string): Promise<MeetingRow> {
    if (!CODE_RE.test(code)) throw new MeetingError(404, 'meeting not found');
    const meeting = await withTenant(this.pool, user.orgId, (c) => this.meetingByCode(c, code, user.userId));
    this.mustManage(user, meeting);
    return meeting;
  }

  private async meetingByCode(c: PoolClient, code: string, userId: string): Promise<MeetingRow> {
    if (!CODE_RE.test(code)) throw new MeetingError(404, 'meeting not found');
    const r = await c.query(
      `SELECT m.id, m.code, m.title, m.host_user_id, m.passcode_hash, m.passcode_enc, m.locked, m.waiting_room, m.e2ee, m.e2ee_auto, m.guest_mode, m.cancelled_at, m.ended_at,
              EXISTS (SELECT 1 FROM meeting_cohosts ch WHERE ch.meeting_id = m.id AND ch.user_id = $2) AS is_cohost
       FROM meetings m WHERE m.code = $1`,
      [code, userId],
    );
    if (!r.rows[0]) throw new MeetingError(404, 'meeting not found');
    return r.rows[0] as MeetingRow;
  }

  /** Friendly early refusal for a trial room that is full (the media server enforces the cap too, at connect time). */
  private async assertRoomNotFull(roomName: string, userId: string, max: number): Promise<void> {
    let present: Array<{ identity: string }> = [];
    try {
      present = await this.rooms.listParticipants(roomName);
    } catch {
      return; // the room does not exist yet (or the server is unreachable): nothing to count
    }
    if (present.length >= max && !present.some((p) => p.identity === userId)) throw new MeetingError(403, 'meeting is full');
  }

  private audit(c: PoolClient, user: AuthedUser, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [
      user.orgId,
      user.userId,
      action,
      target,
    ]);
  }

  private async issueToken(user: AuthedUser, meeting: MeetingRow, manages: boolean, requestHost?: string): Promise<JoinedResult> {
    // Record that this user really passed passcode, lock and waiting room: shared files are tied to this record.
    // The host side joining an ended meeting reopens it.
    if (meeting.ended_at && manages) await withTenant(this.pool, user.orgId, (c) => c.query('UPDATE meetings SET ended_at = NULL WHERE id = $1', [meeting.id]));
    await withTenant(this.pool, user.orgId, (c) =>
      c.query('INSERT INTO meeting_access (meeting_id, user_id, org_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [meeting.id, user.userId, user.orgId]),
    );
    // Participant cap and (for trials) the meeting time limit: the room is closed by TrialRoomSweeper, and the token
    // never outlives the limit.
    const limits = await this.trial.effectiveLimits(user.orgId);
    if (limits.trial) await this.assertRoomNotFull(meeting.id, user.userId, limits.maxParticipants);
    const room = await trackLivekit('create_room', this.rooms.createRoom({ name: meeting.id, ...ROOM_WAITS, maxParticipants: limits.maxParticipants }));
    // The room's own creation time is what the trial watchdog counts from, so the screen shows the same clock (decision 56).
    const clock = roomClock(room, limits.maxMinutes);
    // The meeting role as a participant attribute, set only by this server (no one may update their own attributes), so
    // clients can trust it for host-only data-channel messages (polls, whiteboard permissions, Q&A moderation).
    const role = this.meetingRole(user, meeting);
    const card = await this.cardOf?.(user.orgId, user.userId).catch(() => null);
    // The host's settings become the meeting's rules: LiveKit grants where LiveKit can enforce them, the server-written room
    // policy for the rest (every client applies it to what it receives).
    const hs = await this.hostSettings(user.orgId, meeting.host_user_id);
    const policy = hs ? roomPolicy(hs) : null;
    if (policy) await this.mergeRoomMetadata(meeting.id, { policy }).catch(() => undefined);
    // What the host side changed during this meeting (who may share, unmute, personal exceptions) wins over the settings.
    const live = parseLivePerms((await readRoomMetadata(this.rooms, meeting.id))['perm']);
    const sources = publishSources(policy ?? roomPolicy({} as Effective), manages, meeting.guest_mode, live, user.userId);
    const at = new AccessToken(this.cfg.LIVEKIT_API_KEY, this.cfg.LIVEKIT_API_SECRET, {
      identity: user.userId,
      name: user.name,
      attributes: { role, ...tokenCard(card, meeting.guest_mode === 'off') },
      ttl: limits.maxMinutes ? Math.min(this.cfg.MEETING_TOKEN_TTL_SECONDS, limits.maxMinutes * 60) : this.cfg.MEETING_TOKEN_TTL_SECONDS,
    });
    at.addGrant({
      roomJoin: true,
      room: meeting.id,
      canSubscribe: true,
      canPublish: true,
      canPublishData: true,
      canUpdateOwnMetadata: false,
      // No LiveKit admin rights in a browser token, not even for the host: with them a client could rewrite the room policy
      // and other participants' role attributes through LiveKit's server API (SEC-001). Moderation goes through this API.
      roomAdmin: false,
      ...(sources ? { canPublishSources: sources } : {}),
    });
    const url = this.cfg.LIVEKIT_URL_FIXED ? this.cfg.LIVEKIT_URL : livekitUrlFor(requestHost, this.cfg.CORS_ORIGINS.split(',').map((o) => o.trim()), this.cfg.LIVEKIT_URL);
    // The host side also gets the meeting's guest setting, so the call screen can show and change it.
    return { status: 'joined', token: await at.toJwt(), url, meetingId: meeting.id, title: meeting.title, isHost: manages, e2ee: meeting.e2ee, ...(meeting.e2ee_auto ? { e2eeAuto: true as const } : {}), ...clock, ...(manages ? { guestMode: meeting.guest_mode, locked: meeting.locked } : {}) };
  }
}
