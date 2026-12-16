// Server-side enforcement of "My settings" inside meetings (owner decision of 2026-11-27: every setting is enforced by the API
// or by LiveKit grants, not only hidden). The host's effective settings decide how their meetings behave.
import { TrackSource } from 'livekit-server-sdk';
import type { Effective } from '../settings/catalog.js';
import { MeetingError } from './meetings.service.js';

export interface OrgRules {
  joinDisclaimer: string;
  countryRule: string;
  countries: string[];
}

/** What MeetingsService and GuestService need from the settings and notification services (null = feature not wired). */
export interface MeetingPolicyHooks {
  hostSettings(orgId: string, hostUserId: string): Promise<Effective>;
  orgRules(orgId: string): Promise<OrgRules>;
  lobby(orgId: string, meetingId: string, who: string): Promise<unknown>;
}

/** The meeting's rules the clients apply (room metadata, written only by the server; clients never trust a sender). */
export interface RoomPolicy {
  chat: 'off' | 'host' | 'everyone';
  privateChat: boolean;
  fileSending: boolean;
  reactions: boolean;
  activities: boolean;
  rename: boolean;
  joinLeaveSound: boolean;
  muteOnJoin: boolean;
  hostVideo: boolean;
  participantVideo: boolean;
  screenShare: 'host' | 'all';
  noShareWithGuests: boolean;
  /** Who may make a local recording without being allowed one by one: the host only, the host side, or every signed-in participant. */
  record: RecordRule;
}

export type RecordRule = 'host' | 'cohost' | 'all';

export function roomPolicy(e: Effective): RoomPolicy {
  return {
    chat: (e['chat'] as RoomPolicy['chat']) ?? 'everyone',
    privateChat: e['privateChat'] !== false,
    fileSending: e['fileSending'] !== false,
    reactions: e['reactions'] !== false,
    activities: e['activities'] !== false,
    rename: e['rename'] === true,
    joinLeaveSound: e['joinLeaveSound'] === true,
    muteOnJoin: e['muteOnJoin'] === true,
    hostVideo: e['hostVideo'] !== false,
    participantVideo: e['participantVideo'] !== false,
    screenShare: e['screenShare'] === 'host' ? 'host' : 'all',
    noShareWithGuests: e['noShareWithGuests'] === true,
    record: e['whoMayRecord'] === 'host' || e['whoMayRecord'] === 'all' ? e['whoMayRecord'] : 'cohost',
  };
}

/**
 * Whether someone may make a local recording (the browser records; the server only keeps the consent flag). The host (and an
 * organization admin) always may; co-hosts unless the host's rule is "host only"; members when the rule is "everyone" or
 * when the host side allowed them during the meeting. Guests never: the consent flag needs an account.
 */
export function mayRecordLocally(rule: RecordRule, role: 'host' | 'cohost' | 'member', allowed: boolean): boolean {
  if (role === 'host' || rule === 'all' || allowed) return true;
  return role === 'cohost' && rule !== 'host';
}

/**
 * Permissions the host side changes during a meeting (room metadata key "perm", written only by this server). They win over
 * the host's settings for this meeting, and a person's own exception wins over both, so a reconnect keeps what the host
 * decided:
 * - share: who may share the screen ("host": the host side only; "all": everyone);
 * - unmute: false = participants cannot turn their microphone on by themselves (Zoom's "Allow participants to unmute");
 * - allow: per participant exceptions ("allowed to talk" / "allowed to share" / "allowed to record") granted by the host side.
 *   `record` is not a media grant: it lets a participant make a local recording in their own browser (the host side always may).
 */
export interface LivePerms {
  share?: 'host' | 'all';
  unmute?: boolean;
  allow?: Record<string, { mic?: boolean; screen?: boolean; record?: boolean }>;
}

const IDENTITY_KEY = /^[A-Za-z0-9:_-]{1,80}$/;

/** Reads the "perm" key of the room metadata; anything malformed is dropped (the metadata is server-written, but be strict). */
export function parseLivePerms(v: unknown): LivePerms {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return {};
  const o = v as Record<string, unknown>;
  const out: LivePerms = {};
  if (o['share'] === 'host' || o['share'] === 'all') out.share = o['share'];
  if (typeof o['unmute'] === 'boolean') out.unmute = o['unmute'];
  if (typeof o['allow'] === 'object' && o['allow'] !== null && !Array.isArray(o['allow'])) {
    const allow: NonNullable<LivePerms['allow']> = {};
    for (const [id, g] of Object.entries(o['allow'] as Record<string, unknown>)) {
      if (!IDENTITY_KEY.test(id) || typeof g !== 'object' || g === null) continue;
      const e = g as Record<string, unknown>;
      const entry: { mic?: boolean; screen?: boolean; record?: boolean } = {};
      if (e['mic'] === true) entry.mic = true;
      if (e['screen'] === true) entry.screen = true;
      if (e['record'] === true) entry.record = true;
      if (entry.mic || entry.screen || entry.record) allow[id] = entry;
    }
    if (Object.keys(allow).length) out.allow = allow;
  }
  return out;
}

/**
 * The media a participant may publish (LiveKit grant, so LiveKit enforces it). The host side keeps everything. Otherwise:
 * screen sharing is left out when it is for the host side only (the live choice, else the host's setting, else "no sharing
 * when guests may join"), the microphone when the host turned "participants may unmute" off — unless the host allowed this
 * person to share or to talk.
 */
export function publishSources(p: RoomPolicy, manages: boolean, guestMode: string, live: LivePerms = {}, identity?: string): TrackSource[] | undefined {
  if (manages) return undefined;
  const own = identity ? live.allow?.[identity] : undefined;
  const shareRule = live.share ?? (p.screenShare === 'host' || (p.noShareWithGuests && guestMode !== 'off') ? 'host' : 'all');
  const noShare = shareRule === 'host' && !own?.screen;
  const noMic = live.unmute === false && !own?.mic;
  if (!noShare && !noMic) return undefined;
  const sources = [TrackSource.CAMERA];
  if (!noMic) sources.push(TrackSource.MICROPHONE);
  if (!noShare) sources.push(TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO);
  return sources;
}

// Data messages (chat, reactions, raised hand, polls, Q&A, whiteboard) share one LiveKit data permission, and the raised hand
// must always work, so the permission stays; every receiving client applies the server-written room policy per message kind
// (a sender cannot change that policy).

/** Country rule (Cloudflare's CF-IPCountry): allow-list or block-list. Unknown (XX) and Tor (T1) count as their own codes. */
export function countryAllowed(rules: OrgRules, country: string | undefined): boolean {
  if (rules.countryRule === 'off' || !rules.countries.length) return true;
  const c = country && /^[A-Z0-9]{2}$/.test(country) ? country : 'XX';
  return rules.countryRule === 'allow' ? rules.countries.includes(c) : !rules.countries.includes(c);
}

/**
 * Organization join rules, checked before anything else of a join (members and guests; organization admins are exempt from
 * the country rule so they can never lock themselves out). Throws 403 for a blocked country, 428 with the text when the join
 * disclaimer was not accepted.
 */
export function checkJoinRules(rules: OrgRules, ctx: { country?: string; acceptDisclaimer?: boolean; admin?: boolean }, onBlocked: () => Promise<void>): Promise<void> | void {
  if (!ctx.admin && !countryAllowed(rules, ctx.country)) {
    return onBlocked().then(() => {
      throw new MeetingError(403, 'joining from your country is not allowed by this organization', { code: 'country_blocked' });
    });
  }
  if (rules.joinDisclaimer.trim() && !ctx.acceptDisclaimer) {
    throw new MeetingError(428, 'accept the organization notice first', { code: 'disclaimer', disclaimer: rules.joinDisclaimer });
  }
}
