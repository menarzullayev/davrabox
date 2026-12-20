import { useEffect, useReducer, useRef, useState } from 'react';
import { Track, type Participant } from 'livekit-client';
import { readMirror, shouldMirror } from '../platform/camera';
import { watchParticipant } from './session/live';

/**
 * A camera picture whose orientation is the opposite of its tile's (a phone's portrait camera in a landscape tile, or a
 * laptop's landscape camera in a phone's portrait tile) is shown whole: cover would cut most of it away and blow up the
 * small layer LiveKit picks for it. Near-square tiles (the round self view) keep cover.
 */
export function crossOrientation(videoW: number, videoH: number, boxW: number, boxH: number): boolean {
  if (!videoW || !videoH || !boxW || !boxH) return false;
  const v = videoW / videoH;
  const b = boxW / boxH;
  return (b > 1.15 && v < 0.87) || (b < 0.87 && v > 1.15);
}

/** Participant events after which the picture of a track may be a different one (not speaking or connection quality: those never touch it). */
const TRACK_EVENTS = ['trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackUnmuted', 'localTrackPublished', 'localTrackUnpublished'] as const;

/** Re-renders the calling component when one of this participant's tracks appears, goes or is muted. */
export function useTrackEvents(p: Participant, events: readonly string[] = TRACK_EVENTS): void {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => (typeof p.on === 'function' ? watchParticipant(p, bump, events) : undefined), [p, events]);
}

/**
 * The only place where a LiveKit video track meets a DOM element: the `<video>` of a participant's camera or shared screen,
 * when there is something to show. It follows only this participant's track events. Sound is not played here: a tile may be
 * off the page or not drawn at all, and nobody may go silent for that (see AudioSink).
 * The presentational tile decides everything else (avatar fallback, labels, layout).
 */
export function LiveMedia({ p, kind, local }: { p: Participant; kind: 'camera' | 'share'; local: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  useTrackEvents(p);

  const pub = p.getTrackPublication(kind === 'camera' ? Track.Source.Camera : Track.Source.ScreenShare);
  const track = pub?.track;
  const showVideo = !!track && (kind === 'share' || !pub?.isMuted);
  // Your own camera is shown like a mirror when the saved preference says so, the back camera never (decision 49); others see it unmirrored.
  const mirrored = kind === 'camera' && local && shouldMirror(track?.mediaStreamTrack?.getSettings?.().facingMode, readMirror());

  useEffect(() => {
    const el = videoRef.current;
    if (el && track && showVideo) {
      track.attach(el);
      return () => void track.detach(el);
    }
    return undefined;
  }, [track, showVideo]);

  const [wholeFrame, setWholeFrame] = useState(false);
  useEffect(() => {
    const el = videoRef.current;
    if (!el || kind !== 'camera' || !showVideo) return undefined;
    const check = () => setWholeFrame(crossOrientation(el.videoWidth, el.videoHeight, el.clientWidth, el.clientHeight));
    el.addEventListener('resize', check); // the sender rotated the phone or changed layer
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check);
    ro?.observe(el);
    check();
    return () => {
      el.removeEventListener('resize', check);
      ro?.disconnect();
    };
  }, [kind, showVideo, track]);


  return (
    <>
      {showVideo ? <video ref={videoRef} className={kind === 'share' || wholeFrame ? 'fit-contain' : undefined} data-mirror={mirrored ? '' : undefined} autoPlay playsInline muted={local} /> : null}
    </>
  );
}
