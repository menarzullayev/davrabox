// The meeting's rules from the host's "My settings", written into the room metadata by the server only (participants cannot
// change room metadata). Every client applies them to what it RECEIVES, so a modified sender cannot get around them on screen;
// the call history API applies the chat rules again when a line is stored, and LiveKit grants cover what LiveKit can enforce
// itself (screen sharing).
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
  /** "Who may record" (local recording): the host only, the host side, or every signed-in participant. */
  record: RecordRule;
}

export type RecordRule = 'host' | 'cohost' | 'all';

export const OPEN_POLICY: RoomPolicy = {
  chat: 'everyone',
  privateChat: true,
  fileSending: true,
  reactions: true,
  activities: true,
  rename: false,
  joinLeaveSound: false,
  muteOnJoin: false,
  hostVideo: true,
  participantVideo: true,
  screenShare: 'all',
  noShareWithGuests: false,
  record: 'cohost',
};

export function parseRoomPolicy(metadata: string | undefined | null): RoomPolicy {
  try {
    const m: unknown = metadata ? JSON.parse(metadata) : null;
    const p = (m as { policy?: Partial<RoomPolicy> } | null)?.policy;
    if (!p || typeof p !== 'object') return OPEN_POLICY;
    return {
      chat: p.chat === 'off' || p.chat === 'host' ? p.chat : 'everyone',
      privateChat: p.privateChat !== false,
      fileSending: p.fileSending !== false,
      reactions: p.reactions !== false,
      activities: p.activities !== false,
      rename: p.rename === true,
      joinLeaveSound: p.joinLeaveSound === true,
      muteOnJoin: p.muteOnJoin === true,
      hostVideo: p.hostVideo !== false,
      participantVideo: p.participantVideo !== false,
      screenShare: p.screenShare === 'host' ? 'host' : 'all',
      noShareWithGuests: p.noShareWithGuests === true,
      record: p.record === 'host' || p.record === 'all' ? p.record : 'cohost',
    };
  } catch {
    return OPEN_POLICY;
  }
}

/**
 * Whether this person may make a local recording (the same rule the server enforces on the consent flag): the host always;
 * co-hosts unless the rule is "host only"; members when the rule is "everyone" or the host side allowed them. Guests never
 * (the consent flag needs an account).
 */
export function mayRecordLocally(rule: RecordRule, role: 'host' | 'cohost' | 'member', allowed: boolean, guest: boolean): boolean {
  if (guest) return false;
  if (role === 'host' || rule === 'all' || allowed) return true;
  return role === 'cohost' && rule !== 'host';
}

export type Kind = 'chat' | 'private' | 'reaction';

/**
 * Whether a message of `kind` from a sender is accepted. The host side (host, co-hosts) is never restricted. Chat "host":
 * participants may write only privately to the host side. A private message between two participants needs private chat on.
 * Files travel as chat messages; `file` adds the file-sending rule.
 */
export function accepts(p: RoomPolicy, kind: Kind, sender: { manager: boolean }, me: { manager: boolean }, file = false): boolean {
  if (sender.manager) return true;
  if (kind === 'reaction') return p.reactions;
  if (file && !p.fileSending) return false;
  if (p.chat === 'off') return false;
  if (kind === 'chat') return p.chat === 'everyone';
  if (me.manager) return true; // private to the host side
  return p.chat === 'everyone' && p.privateChat;
}

/** What the person may send: the same rules from the sender's side (so the interface explains instead of failing silently). */
export function maySend(p: RoomPolicy, kind: Kind, me: { manager: boolean }, to?: { manager: boolean }, file = false): boolean {
  if (me.manager) return true;
  if (kind === 'reaction') return p.reactions;
  return to ? accepts(p, 'private', { manager: false }, to, file) : accepts(p, 'chat', { manager: false }, { manager: false }, file);
}

/** The camera and microphone a newcomer starts with (the server mutes the same at its first sight of them). */
export function startMedia(p: RoomPolicy, chosen: { mic: boolean; cam: boolean }, role: { host: boolean; manager: boolean }): { mic: boolean; cam: boolean } {
  const camAllowed = role.host ? p.hostVideo : role.manager ? true : p.participantVideo;
  return { mic: chosen.mic && (role.manager || !p.muteOnJoin), cam: chosen.cam && camAllowed };
}

/** The host side's live permissions (server-written room metadata `perm`): see the API's LivePerms. */
export interface LivePerms {
  share?: 'host' | 'all';
  unmute?: boolean;
  allow?: Record<string, { mic?: boolean; screen?: boolean; record?: boolean }>;
}

export function parseLivePerms(metadata: string | undefined | null): LivePerms {
  try {
    const m: unknown = metadata ? JSON.parse(metadata) : null;
    const v = (m as { perm?: unknown } | null)?.perm;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const o = v as Record<string, unknown>;
    const out: LivePerms = {};
    if (o.share === 'host' || o.share === 'all') out.share = o.share;
    if (typeof o.unmute === 'boolean') out.unmute = o.unmute;
    if (o.allow && typeof o.allow === 'object' && !Array.isArray(o.allow)) {
      const allow: NonNullable<LivePerms['allow']> = {};
      for (const [id, g] of Object.entries(o.allow as Record<string, unknown>).slice(0, 500)) {
        if (!g || typeof g !== 'object') continue;
        const x = g as Record<string, unknown>;
        allow[id] = { ...(x.mic === true ? { mic: true } : {}), ...(x.screen === true ? { screen: true } : {}), ...(x.record === true ? { record: true } : {}) };
      }
      out.allow = allow;
    }
    return out;
  } catch {
    return {};
  }
}

/** The server-written lock state in the room metadata, or null when it is not there. */
export function parseRoomLocked(metadata: string | undefined | null): boolean | null {
  try {
    const m: unknown = metadata ? JSON.parse(metadata) : null;
    const v = (m as { locked?: unknown } | null)?.locked;
    return typeof v === 'boolean' ? v : null;
  } catch {
    return null;
  }
}

/** The meeting-wide rules as the host side sees them: the live choice, else the host's settings. */
export function effectivePerms(p: RoomPolicy, live: LivePerms, guestsAllowed: boolean): { share: 'host' | 'all'; unmute: boolean } {
  return {
    share: live.share ?? (p.screenShare === 'host' || (p.noShareWithGuests && guestsAllowed) ? 'host' : 'all'),
    unmute: live.unmute !== false,
  };
}

/** What a participant who is not on the host side may switch on now: the same rule the server turns into LiveKit grants. */
export function mayPublish(p: RoomPolicy, live: LivePerms, guestsAllowed: boolean, identity: string): { mic: boolean; screen: boolean } {
  const rules = effectivePerms(p, live, guestsAllowed);
  const own = live.allow?.[identity];
  return { mic: rules.unmute || !!own?.mic, screen: rules.share === 'all' || !!own?.screen };
}
