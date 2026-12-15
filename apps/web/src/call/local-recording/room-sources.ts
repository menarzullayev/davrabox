import { Track, type Participant, type RemoteVideoTrack, type Room } from 'livekit-client';
import type { SourcePerson, SourceSnapshot, Sources } from './engine';

/**
 * The recorder's view of a LiveKit room: every participant's camera, shared screen and sound as plain MediaStreamTracks
 * (decrypted already in an E2EE meeting), read fresh on every frame so joins, leaves, mutes, device switches and screen
 * shares are followed without wiring each event.
 *
 * Adaptive stream: LiveKit pauses a remote picture nobody looks at (a hidden tab, a tile that is not on screen) and sends a
 * small layer for a small tile. While recording, each remote picture is registered with LiveKit as "watched" through the
 * ElementInfo hook (marked picture-in-picture, which LiveKit keeps flowing in a background tab too), sized for how large
 * it is drawn. The registrations are dropped when the recording stops.
 */
interface Watch {
  track: RemoteVideoTrack;
  info: {
    element: object;
    width(): number;
    height(): number;
    visible: boolean;
    pictureInPicture: boolean;
    visibilityChangedAt: number | undefined;
    handleResize?: () => void;
    handleVisibilityChanged?: () => void;
    observe(): void;
    stopObserving(): void;
  };
  big: boolean;
}

const SMALL = { w: 384, h: 216 };

function live(t: MediaStreamTrack | undefined | null): MediaStreamTrack | null {
  return t && t.readyState === 'live' ? t : null;
}

export class RoomSources implements Sources {
  private watches = new Map<string, Watch>();
  private lastSpeaker: string | null = null;

  constructor(
    private readonly room: Room,
    private readonly big = { w: 1920, h: 1080 },
  ) {}

  private people(): Participant[] {
    return [this.room.localParticipant, ...Array.from(this.room.remoteParticipants.values())];
  }

  snapshot(): SourceSnapshot {
    const people: SourcePerson[] = [];
    let sharerId: string | null = null;
    const seen = new Set<string>();
    for (const p of this.people()) {
      const cam = p.getTrackPublication(Track.Source.Camera);
      const scr = p.getTrackPublication(Track.Source.ScreenShare);
      const camera = cam?.track && !cam.isMuted ? live(cam.track.mediaStreamTrack) : null;
      const screen = scr?.track ? live(scr.track.mediaStreamTrack) : null;
      if (screen && !sharerId) sharerId = p.identity;
      const audio: MediaStreamTrack[] = [];
      for (const src of [Track.Source.Microphone, Track.Source.ScreenShareAudio]) {
        const a = live(p.getTrackPublication(src)?.track?.mediaStreamTrack);
        if (a) audio.push(a);
      }
      if (!p.isLocal) {
        for (const [kind, pub] of [['camera', cam], ['screen', scr]] as const) {
          const t = pub?.track as RemoteVideoTrack | undefined;
          if (t && typeof t.observeElementInfo === 'function') {
            this.watch(`${p.identity}:${kind}`, t);
            seen.add(`${p.identity}:${kind}`);
          }
        }
      }
      people.push({ id: p.identity, name: p.name || p.identity, camera, screen, audio, speaking: p.isSpeaking });
    }
    for (const key of [...this.watches.keys()]) if (!seen.has(key)) this.unwatch(key);
    const speaker = this.room.activeSpeakers?.[0]?.identity ?? null;
    if (speaker) this.lastSpeaker = speaker;
    return { people, sharerId, speakerId: this.lastSpeaker };
  }

  /** The MediaStreamTrack ids that are this browser's own (no muted-element workaround needed for them). */
  localTrackIds(): Set<string> {
    const lp = this.room.localParticipant;
    const ids = new Set<string>();
    for (const pub of lp.trackPublications?.values() ?? []) {
      const t = pub.track?.mediaStreamTrack;
      if (t) ids.add(t.id);
    }
    return ids;
  }

  sizes(big: Set<string>): void {
    for (const [key, w] of this.watches) {
      const want = big.has(key);
      if (w.big === want) continue;
      w.big = want;
      w.info.handleResize?.();
    }
  }

  private watch(key: string, track: RemoteVideoTrack): void {
    const cur = this.watches.get(key);
    if (cur?.track === track) return;
    if (cur) this.unwatch(key);
    const w: Watch = {
      track,
      big: false,
      info: {
        element: {},
        width: () => (w.big ? this.big.w : SMALL.w),
        height: () => (w.big ? this.big.h : SMALL.h),
        visible: true,
        pictureInPicture: true,
        visibilityChangedAt: Date.now(),
        observe: () => undefined,
        stopObserving: () => undefined,
      },
    };
    this.watches.set(key, w);
    try {
      track.observeElementInfo(w.info);
    } catch {
      /* not adaptive: nothing to keep alive */
    }
  }

  private unwatch(key: string): void {
    const w = this.watches.get(key);
    if (!w) return;
    this.watches.delete(key);
    try {
      w.track.stopObservingElementInfo(w.info);
    } catch {
      /* the track is gone already */
    }
  }

  dispose(): void {
    for (const key of [...this.watches.keys()]) this.unwatch(key);
  }
}
