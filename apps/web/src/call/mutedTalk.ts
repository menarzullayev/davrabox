import { useEffect, useState } from 'react';

/** Loudness (RMS, 0..1) of one block of 8-bit time-domain samples centred on 128. */
export function levelOf(samples: Uint8Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const v of samples) {
    const x = (v - 128) / 128;
    sum += x * x;
  }
  return Math.sqrt(sum / samples.length);
}

/** Above this the person is talking, not breathing or typing (a quiet room stays near 0.005). */
export const TALK_LEVEL = 0.04;
/** Samples are taken every TICK ms; this many loud ones in a row (with one quiet one forgiven) count as talking. */
export const TICK = 150;
export const TALK_TICKS = 4;
/** How long the hint stays, and the quiet time before it may come back. */
export const SHOW_MS = 4000;
export const AGAIN_MS = 30_000;

/**
 * Counts loud samples into a "talking" decision: true once the level stayed above TALK_LEVEL for TALK_TICKS samples
 * (one quiet sample costs one step instead of starting over, so the pauses between words do not reset it).
 */
export function talkDetector(): (level: number) => boolean {
  let loud = 0;
  return (level) => {
    loud = level > TALK_LEVEL ? loud + 1 : Math.max(0, loud - 1);
    if (loud >= TALK_TICKS) {
      loud = 0;
      return true;
    }
    return false;
  };
}

/**
 * "You are muted" while the person talks with the microphone off. The muted microphone track stays open (LiveKit only
 * disables it), so a clone of it is enabled and measured locally; nothing of it is sent anywhere. Without a track (the
 * person joined with the microphone off) or without Web Audio there is simply no hint.
 */
export function useTalkingWhileMuted(track: MediaStreamTrack | undefined, muted: boolean): [boolean, () => void] {
  const [show, setShow] = useState(false);
  useEffect(() => {
    setShow(false);
    if (!muted || !track || track.readyState !== 'live') return undefined;
    const Ctx = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
    if (!Ctx) return undefined;
    let clone: MediaStreamTrack | null = null;
    let ctx: AudioContext | null = null;
    let tick: ReturnType<typeof setInterval> | undefined;
    let hide: ReturnType<typeof setTimeout> | undefined;
    try {
      clone = track.clone();
      clone.enabled = true;
      ctx = new Ctx();
      void ctx.resume?.().catch(() => undefined);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(new MediaStream([clone])).connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      const talking = talkDetector();
      let last = 0;
      tick = setInterval(() => {
        analyser.getByteTimeDomainData(buf);
        if (!talking(levelOf(buf))) return;
        const now = Date.now();
        if (now - last < AGAIN_MS) return;
        last = now;
        setShow(true);
        clearTimeout(hide);
        hide = setTimeout(() => setShow(false), SHOW_MS);
      }, TICK);
    } catch {
      /* no measurement on this device: no hint */
    }
    return () => {
      clearInterval(tick);
      clearTimeout(hide);
      clone?.stop();
      void ctx?.close().catch(() => undefined);
    };
  }, [track, muted]);
  return [show, () => setShow(false)];
}
