import { ConnectionQuality, Track, type Participant } from 'livekit-client';
import type { Quality } from '../types';
import { createStore, shallowEqual, type Store } from './store';

const QUALITY: Record<string, Quality> = {
  [ConnectionQuality.Excellent]: 'excellent',
  [ConnectionQuality.Good]: 'good',
  [ConnectionQuality.Poor]: 'poor',
  [ConnectionQuality.Lost]: 'lost',
};
export const qualityOf = (q: string): Quality => QUALITY[q] ?? 'unknown';

/** What changes many times a minute for one participant. Only that participant's tile follows it. */
export interface ParticipantLive {
  speaking: boolean;
  micMuted: boolean;
  camOn: boolean;
  /** A screen share is published (muted or not). */
  sharing: boolean;
  /** The screen share has a track to show: this person is the sharer. */
  sharerLive: boolean;
  /** Other people's connection (your own is in the top bar); absent while unknown. */
  quality: Quality | undefined;
}

export function liveOf(p: Participant): ParticipantLive {
  const cam = p.getTrackPublication(Track.Source.Camera);
  const share = p.getTrackPublication(Track.Source.ScreenShare);
  return {
    speaking: p.isSpeaking,
    micMuted: p.getTrackPublication(Track.Source.Microphone)?.isMuted !== false,
    camOn: !!cam?.track && !cam.isMuted,
    sharing: !!share,
    sharerLive: !!share?.track,
    quality: !p.isLocal ? QUALITY[p.connectionQuality] : undefined,
  };
}

/** Participant events that change a tile (a join or leave is the roster's business, not this one's). */
const EVENTS = [
  'trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackUnmuted',
  'localTrackPublished', 'localTrackUnpublished', 'isSpeakingChanged', 'connectionQualityChanged',
] as const;

/** The part of a participant's event emitter used to follow it by event names held in a list. */
export interface Emitter {
  on(event: string, fn: () => void): unknown;
  off(event: string, fn: () => void): unknown;
}

/** Subscribes `refresh` to everything that changes what a participant's media looks like. Returns the unsubscribe. */
export function watchParticipant(p: Participant, refresh: () => void, events: readonly string[] = EVENTS): () => void {
  const em = p as unknown as Emitter;
  for (const e of events) em.on(e, refresh);
  return () => {
    for (const e of events) em.off(e, refresh);
  };
}

export const IDLE_LIVE: ParticipantLive = { speaking: false, micMuted: true, camOn: false, sharing: false, sharerLive: false, quality: undefined };
/** The store of a participant nobody follows (never changes). */
export const IDLE_STORE: Store<ParticipantLive> = createStore(IDLE_LIVE);

/** One small store per participant, kept up to date from that participant's own events. */
export class LiveRegistry {
  private readonly entries = new Map<string, { store: Store<ParticipantLive>; off: () => void }>();

  /** `onShareChange` runs when somebody starts or stops being the sharer. */
  constructor(private readonly onShareChange: () => void) {}

  /** Follows exactly these participants: new ones are watched, gone ones are released. */
  sync(participants: readonly Participant[]): void {
    const keep = new Set(participants.map((p) => p.identity));
    for (const [id, e] of this.entries) {
      if (!keep.has(id)) {
        e.off();
        this.entries.delete(id);
      }
    }
    for (const p of participants) {
      if (this.entries.has(p.identity)) continue;
      const store = createStore(liveOf(p));
      const refresh = () => {
        const next = liveOf(p);
        const before = store.get();
        if (shallowEqual(before, next)) return;
        store.set(next);
        if (before.sharerLive !== next.sharerLive) this.onShareChange();
      };
      this.entries.set(p.identity, { store, off: watchParticipant(p, refresh) });
    }
  }

  store(id: string): Store<ParticipantLive> {
    return this.entries.get(id)?.store ?? IDLE_STORE;
  }

  dispose(): void {
    for (const e of this.entries.values()) e.off();
    this.entries.clear();
  }
}
