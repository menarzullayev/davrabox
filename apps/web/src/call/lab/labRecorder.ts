import { useEffect, useReducer, useRef, useState } from 'react';
import { RecordingEngine, type SourceSnapshot, type Sources } from '../local-recording/engine';
import { isLive, pickQuality, recNext, recordingFileName, type RecEvent, type RecState } from '../local-recording/pure';
import { openSink } from '../local-recording/sink';
import { recordingSupport } from '../local-recording/useLocalRecording';
import type { ParticipantView } from '../types';
import { cameraStream, screenStream } from './FakeMedia';

/**
 * The real local recorder in the call lab: the same engine, picker and file as in a call, fed with the lab's fake cameras,
 * shared screen and a quiet test tone for whoever "speaks", so the composite and the file can be checked without LiveKit.
 */
class LabSources implements Sources {
  private tone: { ctx: AudioContext; track: MediaStreamTrack } | null = null;

  constructor(private readonly read: () => { people: ParticipantView[]; sharerId: string | null; speakerId: string | null }) {
    try {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.03;
      osc.frequency.value = 440;
      const dest = ctx.createMediaStreamDestination();
      osc.connect(gain).connect(dest);
      osc.start();
      const track = dest.stream.getAudioTracks()[0];
      if (track) this.tone = { ctx, track };
    } catch {
      this.tone = null;
    }
  }

  snapshot(): SourceSnapshot {
    const { people, sharerId, speakerId } = this.read();
    const cam = cameraStream()?.getVideoTracks()[0] ?? null;
    const scr = screenStream()?.getVideoTracks()[0] ?? null;
    return {
      sharerId,
      speakerId,
      people: people.map((p) => ({
        id: p.id,
        name: p.name,
        camera: p.camOn ? cam : null,
        screen: p.id === sharerId ? scr : null,
        audio: p.id === speakerId && this.tone ? [this.tone.track] : [],
        speaking: p.speaking,
      })),
    };
  }

  dispose(): void {
    this.tone?.track.stop();
    void this.tone?.ctx.close().catch(() => undefined);
  }
}

export function useLabRecording(title: string, read: () => { people: ParticipantView[]; sharerId: string | null; speakerId: string | null }) {
  const [support] = useState(recordingSupport);
  const [state, dispatch] = useReducer((s: RecState, e: RecEvent) => recNext(s, e), 'idle');
  const engine = useRef<RecordingEngine | null>(null);
  const [file, setFile] = useState({ name: '', disk: false });
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const readRef = useRef(read);
  readRef.current = read;

  useEffect(() => {
    if (!isLive(state)) return;
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [state]);

  const start = async () => {
    if (!support || engine.current) return;
    dispatch('start');
    const sink = await openSink(recordingFileName(title, new Date(), support.ext), support.mime);
    if (!sink) return dispatch('fail');
    const q = pickQuality({ cores: navigator.hardwareConcurrency });
    engine.current = new RecordingEngine(new LabSources(() => readRef.current()), q, support, sink, { onError: () => void stop() }, { identity: 'p0', trackIds: () => new Set() });
    engine.current.start();
    setFile({ name: sink.name, disk: sink.kind === 'file' });
    dispatch('started');
  };
  const stop = async () => {
    const e = engine.current;
    if (!e) return;
    dispatch('stop');
    await e.stop();
    engine.current = null;
    dispatch('stopped');
  };
  return {
    supported: !!support,
    state,
    elapsedMs: engine.current?.elapsedMs ?? 0,
    bytes: engine.current?.bytes ?? 0,
    file,
    start: () => void start(),
    stop: () => void stop(),
    pause: () => {
      engine.current?.pause();
      dispatch('pause');
    },
    resume: () => {
      engine.current?.resume();
      dispatch('resume');
    },
  };
}
