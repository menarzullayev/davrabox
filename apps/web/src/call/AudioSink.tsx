import { memo, useEffect, useRef } from 'react';
import { Track, type Participant, type RemoteTrack } from 'livekit-client';
import { useTrackEvents } from './LiveMedia';

/** Plays one remote audio track (a microphone, or the sound shared with a screen) through an element of its own. */
function TrackAudio({ p, source }: { p: Participant; source: Track.Source }) {
  const ref = useRef<HTMLAudioElement>(null);
  useTrackEvents(p);
  const track = p.getTrackPublication(source)?.track as RemoteTrack | undefined;
  useEffect(() => {
    const el = ref.current;
    if (el && track) {
      track.attach(el);
      return () => void track.detach(el);
    }
    return undefined;
  }, [track]);
  return <audio ref={ref} autoPlay />;
}

/**
 * The sound of every remote participant, whether or not their tile is drawn: a gallery page, a speaker strip or a hidden
 * panel never decides who can be heard. Two people on different pages talk to each other as before.
 */
export const AudioSink = memo(function AudioSink({ participants }: { participants: readonly Participant[] }) {
  return (
    <div hidden data-testid="audio-sink">
      {participants
        .filter((p) => !p.isLocal)
        .map((p) => (
          <span key={p.identity}>
            <TrackAudio p={p} source={Track.Source.Microphone} />
            <TrackAudio p={p} source={Track.Source.ScreenShareAudio} />
          </span>
        ))}
    </div>
  );
});
