import type { Reaction } from '../signals';

/** What the presentational call UI knows about one participant. LiveKit objects never cross this boundary. */
export interface ParticipantView {
  id: string;
  /** The LiveKit session id: changes when the same identity rejoins, so live media is rebuilt for the new connection. */
  sid?: string;
  name: string;
  local: boolean;
  speaking: boolean;
  micMuted: boolean;
  camOn: boolean;
  handUp: boolean;
  reaction: Reaction | null;
  isCohost: boolean;
  /** The meeting's own host: nobody can remove them or change their role. */
  owner?: boolean;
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
  /** A personal exception the host side gave this person ("Allow to talk" / "Allow to share" / "Allow to record" on them). */
  allowed?: { mic: boolean; screen: boolean; record?: boolean };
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

/**
 * Recording as the call screen sees it. Recordings are made in the recorder's browser and saved on their computer; `on` is
 * the consent truth shown to EVERY participant (someone in the room records, or a server recording from before the switch).
 */
export interface RecordingView {
  on: boolean;
  /** Who records (people in the room), for the badge: "Recording: Aziz". */
  by?: Array<{ name: string; paused: boolean }>;
  /** This person is recording now (the record control then stops it). */
  mine?: boolean;
  /** A start or stop is in flight. */
  busy: boolean;
  /** Present when this person may record (host side, or allowed by the host) and the browser can. */
  onToggle?(): void;
  /** This person may record but the browser cannot (no MediaRecorder): no button, a hint in the More menu. */
  unsupported?: boolean;
  /**
   * Signed in but not allowed to record here (the host's "Who may record" and no personal permission): the record control
   * shows a lock and, when pressed, says to ask the host instead of doing nothing. Absent for guests (nobody can allow them).
   */
  onLocked?(): void;
}

export interface JoinRequestView {
  id: string;
  name: string;
}

/** What a manager (host or co-host) may do to another participant. Absent for plain members. */
/** Somebody the host side removed, who may not come back until they are let. */
export interface RemovedPerson {
  id: string;
  name: string;
  guest: boolean;
}

export interface ManageActions {
  isHost: boolean;
  onMute(id: string): void;
  onRemove(id: string): void;
  /** The removed people, and letting one of them back in (true when it was done). */
  removed?: { list(): Promise<RemovedPerson[]>; allow(id: string): Promise<boolean> };
  onToggleCohost(id: string): void;
  /** Feature this participant for everyone (null clears it). */
  onSpotlight?(id: string | null): void;
  /** Mute everyone except the host side (asks first). */
  onMuteAll?(): void;
  onStopVideo?(id: string): void;
  onStopShare?(id: string): void;
  /** Personal exception: allow (or take back) talking or screen sharing for one person. */
  onAllow?(id: string, what: 'mic' | 'screen' | 'record', allow: boolean): void;
  /** Ask one person to unmute (they decide; nobody's microphone is switched on remotely). */
  onAskUnmute?(id: string): void;
  onLowerHand?(id: string): void;
  onLowerAllHands?(): void;
  /** The host's "Who may record": a personal "allow to record" is offered only where it changes something. */
  recordRule?: 'host' | 'cohost' | 'all';
  /** The meeting-wide rules and how to change them. */
  perms?: MeetingPerms;
  onPerms?(patch: Partial<MeetingPerms>): void;
}
