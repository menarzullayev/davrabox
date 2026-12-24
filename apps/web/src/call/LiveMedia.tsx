import { useEffect, useReducer, useRef, useState } from 'react';
import { Track, type Participant, type RemoteTrack } from 'livekit-client';
import { readMirror, shouldMirror } from '../platform/camera';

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

/** What changes which track a tile shows or plays. A tile is not re-rendered for speaking changes, so it listens itself. */
const TRACK_EVENTS = ['trackPublished', 'trackUnpublished', 'trackSubscribed', 'trackUnsubscribed', 'trackMuted', 'trackUnmuted', 'localTrackPublished', 'localTrackUnpublished'] as const;

/**
 * The only place where a LiveKit track meets a DOM element. It renders the `<video>` of a participant's camera or
 * screen (when there is something to show) and, for remote participants, the `<audio>` that plays their microphone (or the sound shared with a screen).
 * The presentational tile decides everything else (avatar fallback, labels, layout).
 */
export function LiveMedia({ p, kind, local }: { p: Participant; kind: 'camera' | 'share'; local: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  // Re-reads the participant's tracks when they change (the call screen above is memoised and may not re-render then).
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (typeof p.on !== 'function') return undefined;
    for (const e of TRACK_EVENTS) p.on(e, bump);
    return () => {
      for (const e of TRACK_EVENTS) p.off(e, bump);
    };
  }, [p]);

  const pub = p.getTrackPublication(kind === 'camera' ? Track.Source.Camera : Track.Source.ScreenShare);
  const track = pub?.track;
  const showVideo = !!track && (kind === 'share' || !pub?.isMuted);
  // Your own camera is shown like a mirror when the saved preference says so, the back camera never (decision 49); others see it unmirrored.
  const mirrored = kind === 'camera' && local && shouldMirror(track?.mediaStreamTrack?.getSettings?.().facingMode, readMirror());
  // A switched camera keeps its track object but may face the other way: the mirror follows.
  useEffect(() => {
    if (!local || kind !== 'camera' || !track || typeof track.on !== 'function') return undefined;
    track.on('restarted', bump);
    return () => void track.off('restarted', bump);
  }, [local, kind, track]);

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

  // Remote audio must be attached to an element to play.
  // The camera tile plays the microphone; the shared-screen tile plays the tab or system sound shared with it.
  const audioSource = kind === 'camera' ? Track.Source.Microphone : Track.Source.ScreenShareAudio;
  const audioTrack = !local ? (p.getTrackPublication(audioSource)?.track as RemoteTrack | undefined) : undefined;
  useEffect(() => {
    const el = audioRef.current;
    if (el && audioTrack) {
      audioTrack.attach(el);
      return () => void audioTrack.detach(el);
    }
    return undefined;
  }, [audioTrack]);

  return (
    <>
      {showVideo ? <video ref={videoRef} className={kind === 'share' || wholeFrame ? 'fit-contain' : undefined} data-mirror={mirrored ? '' : undefined} autoPlay playsInline muted={local} /> : null}
      {!local ? <audio ref={audioRef} autoPlay /> : null}
    </>
  );
}
