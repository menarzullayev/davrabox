import type { Reaction } from '../signals';

/** What the presentational call UI knows about one participant. LiveKit objects never cross this boundary. */
export interface ParticipantView {
  id: string;
  name: string;
  local: boolean;
  speaking: boolean;
  micMuted: boolean;
  camOn: boolean;
  handUp: boolean;
  reaction: Reaction | null;
  isCohost: boolean;
  /** Pinned by this person (local choice, featured on their own stage only). */
  pinned?: boolean;
  /** Featured for everyone by the host (server-set room metadata). */
  spotlit?: boolean;
  /** The person's profile picture (server-set join-token attribute), if any. */
  avatarUrl?: string;
  /** Job title and department, for members of the same organization only (owner decision 5). */
  subtitle?: string;
  /** Joined without an account (cannot be made a co-host). */
  guest?: boolean;
  /** Publishing a screen share right now. */
  sharing?: boolean;
  /**
   * What the person may switch on now, from the server-written permissions (shown to the host side only). Absent for the
   * host side itself: they are never restricted.
   */
  may?: { mic: boolean; screen: boolean };
  /** A personal exception the host side gave this person ("Allow to talk" / "Allow to share" on them). */
  allowed?: { mic: boolean; screen: boolean };
  /** The person's connection as LiveKit measures it; the tile marks it only when it is poor or lost. */
  quality?: Quality;
}

/** The meeting-wide rules for everyone who is not on the host side (Zoom's "Allow participants to …"). */
export interface MeetingPerms {
  /** Who may share the screen. */
  share: 'host' | 'all';
  /** Participants may unmute themselves. */
  unmute: boolean;
}

export interface ChatLineView {
  id: number;
  from: string;
  text: string;
  mine: boolean;
  file?: { id: string; name: string; size: number };
  /** Private messages: the recipient's name for sent ones. */
  to?: string;
  priv: boolean;
}

export type Quality = 'excellent' | 'good' | 'poor' | 'lost' | 'unknown';
export type PanelId = 'chat' | 'people' | 'polls' | 'qa' | 'board' | null;
export type Role = 'host' | 'cohost' | 'member';

export interface RecordingItem {
  id: string;
  status: string;
  startedAt: string;
  sizeBytes: number | null;
}

/** Recording as the call screen sees it. `on` is the consent truth (server-set room metadata), shown to EVERY participant. */
export interface RecordingView {
  on: boolean;
  /** The meeting is end-to-end encrypted: recording is refused. */
  e2ee: boolean;
  /** A start or stop request is in flight. */
  busy: boolean;
  /** Present only for the host or a co-host while recording is available. */
  onToggle?(): void;
  items?: RecordingItem[];
  onDownload?(id: string): void;
}

export interface JoinRequestView {
  id: string;
  name: string;
}

/** What a manager (host or co-host) may do to another participant. Absent for plain members. */
export interface ManageActions {
  isHost: boolean;
  onMute(id: string): void;
  onRemove(id: string): void;
  onToggleCohost(id: string): void;
  /** Feature this participant for everyone (null clears it). */
  onSpotlight?(id: string | null): void;
  /** Mute everyone except the host side (asks first). */
  onMuteAll?(): void;
  onStopVideo?(id: string): void;
  onStopShare?(id: string): void;
  /** Personal exception: allow (or take back) talking or screen sharing for one person. */
  onAllow?(id: string, what: 'mic' | 'screen', allow: boolean): void;
  /** Ask one person to unmute (they decide; nobody's microphone is switched on remotely). */
  onAskUnmute?(id: string): void;
  onLowerHand?(id: string): void;
  onLowerAllHands?(): void;
  /** The meeting-wide rules and how to change them. */
  perms?: MeetingPerms;
  onPerms?(patch: Partial<MeetingPerms>): void;
}
