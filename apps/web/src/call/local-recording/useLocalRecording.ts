import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { DisconnectReason, RoomEvent, type Encryption_Type, type Participant, type RemoteParticipant, type Room } from 'livekit-client';
import { isPlaintextInE2ee } from '../../e2ee/inbound';
import { RecordingEngine, type EngineError } from './engine';
import { RoomSources } from './room-sources';
import { MEMORY_WARN_BYTES, bytesPerHour, isLive, pickFormat, pickQuality, recNext, recordingFileName, type Quality, type RecEvent, type RecState } from './pure';
import { REC_TOPIC, currentRecorders, decodeRec, encodeRec, legacyServerRecording, parseMetaRecorders, type RecWire, type Recorder } from './protocol';
import { clearCutOff, markCutOff, wasCutOff } from './cut-off';
import { leaveNotice } from '../disconnect';
import { withJournal } from './journal';
import { openSink, savePicker } from './sink';
import { isCapacitorShell } from '../../platform/capacitor';

/** What the browser offers for recording: null when it cannot record a meeting at all (the button is hidden, a hint shown). */
export function recordingSupport(): { mime: string; ext: 'mp4' | 'webm'; toDisk: boolean } | null {
  if (isCapacitorShell()) return null; // the Android WebView has nowhere to put a file of this size: the hint names a computer
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined' || typeof AudioContext === 'undefined') return null;
  if (typeof HTMLCanvasElement === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') return null;
  const fmt = pickFormat((m) => MediaRecorder.isTypeSupported(m));
  return fmt ? { ...fmt, toDisk: savePicker() !== null } : null;
}

function hardware(): { cores?: number; memoryGb?: number; mobile?: boolean } {
  const n = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } };
  const mobile = n.userAgentData?.mobile ?? (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  return { cores: n.hardwareConcurrency, memoryGb: n.deviceMemory, mobile };
}

export interface LocalRecordingOptions {
  room: Room | null;
  title: string;
  /** The meeting's code: a recording a lost connection stopped is offered again in the same meeting. */
  code: string;
  /** The host side, or a participant the host allowed to record. */
  allowed: boolean;
  /** The signed-in account (its sign-in subject): a recording that is cut off is offered to it on the home screen. */
  account?: string;
  /** Sets the server's consent flag (absent for guests, who have no account: the data channel alone tells the others). */
  setFlag?: (state: 'recording' | 'paused' | 'off') => Promise<unknown>;
  onError(key: LocalRecError): void;
  /** Said once the file is closed (saved to disk or downloaded); never when it was lost. */
  onSaved(name: string, toDisk: boolean): void;
}

export type LocalRecError = 'disk' | 'write' | 'start' | 'notAllowed' | 'revoked' | 'lost';

export interface LocalRecording {
  supported: boolean;
  /** The file goes to disk as it is recorded (File System Access); otherwise it is held in memory until Stop. */
  toDisk: boolean;
  state: RecState;
  elapsedMs: number;
  bytes: number;
  perHour: number;
  fileName: string;
  memoryWarn: boolean;
  /** The other people recording now (present in the room). */
  others: Recorder[];
  /** A recording made by the server before recordings moved to the browser (old flag only). */
  legacy: boolean;
  /** A lost connection stopped this person's recording, and they came back: say it and offer to go on. */
  cutOff: boolean;
  dismissCutOff(): void;
  /** Must be called from the click that starts it (the file picker needs that gesture). */
  start(): Promise<void>;
  pause(): void;
  resume(): void;
  stop(): Promise<void>;
}

/**
 * The call screen's local recording: the recorder (this person's own, at most one) and what everyone else is recording.
 * The recording stops and its file is closed when this person leaves, the room disconnects, the permission is taken back or
 * the page goes away; nothing of it is ever sent to the server, only the consent flag.
 */
export function useLocalRecording(o: LocalRecordingOptions): LocalRecording {
  const { room } = o;
  const [support] = useState(recordingSupport);
  const [state, dispatch] = useReducer((s: RecState, e: RecEvent) => recNext(s, e), 'idle');
  const stateRef = useRef<RecState>('idle');
  stateRef.current = state;
  const engine = useRef<RecordingEngine | null>(null);
  const quality = useRef<Quality | null>(null);
  const [fileName, setFileName] = useState('');
  const [toDisk, setToDisk] = useState(support?.toDisk ?? false);
  const [cutOff, setCutOff] = useState(() => wasCutOff(o.code));
  const dismissCutOff = useCallback(() => {
    clearCutOff();
    setCutOff(false);
  }, []);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const opts = useRef(o);
  opts.current = o;
  // Bumped when the call is left or the room goes away: a start still waiting for the file picker or the consent flag
  // must not begin recording a call that is already over.
  const gen = useRef(0);

  // What the others say (data channel) and what the server wrote (room metadata).
  const [live, setLive] = useState<Map<string, RecWire>>(new Map());
  const [meta, setMeta] = useState<{ map: Map<string, boolean>; legacy: boolean }>({ map: new Map(), legacy: false });

  const send = useCallback(
    (s: RecWire, to?: string[]) => {
      void room?.localParticipant.publishData(encodeRec(s), { reliable: true, topic: REC_TOPIC, destinationIdentities: to }).catch(() => undefined);
    },
    [room],
  );
  const flag = useCallback((s: 'recording' | 'paused' | 'off') => opts.current.setFlag?.(s), []);

  const finish = useCallback(
    async (why?: EngineError | 'revoked') => {
      const e = engine.current;
      if (!e || stateRef.current === 'stopping' || stateRef.current === 'idle') return;
      dispatch('stop');
      stateRef.current = 'stopping';
      send('off');
      void Promise.resolve(flag('off')).catch(() => undefined);
      let saved = true;
      try {
        await e.stop();
      } catch {
        saved = false; // closing the file or offering the download failed: there is no file; everything else is freed by stop()
      }
      engine.current = null;
      dispatch('stopped');
      stateRef.current = 'idle';
      if (!saved) return opts.current.onError('lost'); // the other messages say that the recording so far is saved
      if (why) opts.current.onError(why === 'recorder' ? 'write' : why);
      opts.current.onSaved(fileName || '', toDisk);
    },
    [send, flag, fileName, toDisk],
  );
  const finishRef = useRef(finish);
  finishRef.current = finish;

  const start = useCallback(async () => {
    if (!room || !support || stateRef.current !== 'idle' || !opts.current.allowed) return;
    dispatch('start');
    stateRef.current = 'starting';
    const myGen = gen.current;
    const gone = () => gen.current !== myGen || !opts.current.allowed;
    const name = recordingFileName(opts.current.title, new Date(), support.ext);
    // The picker first, while the click still counts as a user gesture.
    const opened = await openSink(name, support.mime).catch(() => null);
    const { account } = opts.current;
    const sink = opened && account ? await withJournal(opened, { name: opened.name, mime: support.mime, owner: account, startedAt: Date.now() }) : opened;
    if (!sink || gone()) {
      await sink?.abort();
      dispatch('fail');
      stateRef.current = 'idle';
      return;
    }
    // The consent flag before the first frame: nobody is recorded before the badge can be shown.
    try {
      await flag('recording');
    } catch (err) {
      if ((err as { status?: number })?.status === 403) {
        await sink.abort();
        dispatch('fail');
        stateRef.current = 'idle';
        opts.current.onError('notAllowed');
        return;
      }
      // Any other failure (network): the data channel still tells everyone, so recording goes on.
    }
    if (gone()) {
      await sink.abort();
      void Promise.resolve(flag('off')).catch(() => undefined);
      dispatch('fail');
      stateRef.current = 'idle';
      return;
    }
    try {
      const q = pickQuality(hardware());
      quality.current = q;
      const sources = new RoomSources(room, { w: q.width, h: q.height });
      const e = new RecordingEngine(sources, q, support, sink, { onError: (k) => void finishRef.current(k) }, { identity: room.localParticipant.identity, trackIds: () => sources.localTrackIds() });
      e.start();
      engine.current = e;
    } catch {
      await sink.abort();
      void Promise.resolve(flag('off')).catch(() => undefined);
      dispatch('fail');
      stateRef.current = 'idle';
      opts.current.onError('start');
      return;
    }
    setFileName(sink.name);
    setToDisk(sink.kind === 'file');
    dismissCutOff();
    dispatch('started');
    stateRef.current = 'recording';
    send('on');
  }, [room, support, flag, send, dismissCutOff]);

  const pause = useCallback(() => {
    if (stateRef.current !== 'recording' || !engine.current) return;
    engine.current.pause();
    dispatch('pause');
    send('paused');
    void Promise.resolve(flag('paused')).catch(() => undefined);
  }, [send, flag]);

  const resume = useCallback(() => {
    if (stateRef.current !== 'paused' || !engine.current) return;
    engine.current.resume();
    dispatch('resume');
    send('on');
    void Promise.resolve(flag('recording')).catch(() => undefined);
  }, [send, flag]);

  const stop = useCallback(() => finish(), [finish]);

  // Others' recordings: the data channel (sender verified by the SFU), joins and leaves, the server-written metadata.
  useEffect(() => {
    if (!room) return;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const onData = (payload: Uint8Array, p?: RemoteParticipant, _k?: unknown, topic?: string, encryptionType?: Encryption_Type) => {
      if (topic !== REC_TOPIC || !p || isPlaintextInE2ee(room, encryptionType)) return;
      const s = decodeRec(payload);
      if (s) setLive((m) => new Map(m).set(p.identity, s));
    };
    const onJoin = (p: RemoteParticipant) => {
      tick();
      // A newcomer is told at once (after a moment, so their listener exists); the metadata covers them as well.
      const s = stateRef.current;
      if (!isLive(s)) return;
      const id = setTimeout(() => {
        timers.delete(id);
        send(s === 'paused' ? 'paused' : 'on', [p.identity]);
      }, 800);
      timers.add(id);
    };
    const onLeave = (p: RemoteParticipant) =>
      setLive((m) => {
        if (!m.has(p.identity)) return m;
        const n = new Map(m);
        n.delete(p.identity);
        return n;
      });
    const onMeta = (md: string) => setMeta({ map: parseMetaRecorders(md), legacy: legacyServerRecording(md) });
    const onGone = (reason?: DisconnectReason) => {
      if (isLive(stateRef.current) && leaveNotice(reason) === 'callLost') markCutOff(opts.current.code);
    };
    const onName = (_n: string, _p: Participant) => tick();
    onMeta(room.metadata ?? '');
    room
      .on(RoomEvent.DataReceived, onData)
      .on(RoomEvent.ParticipantConnected, onJoin)
      .on(RoomEvent.ParticipantDisconnected, onLeave)
      .on(RoomEvent.RoomMetadataChanged, onMeta)
      .on(RoomEvent.Disconnected, onGone)
      .on(RoomEvent.ParticipantNameChanged, onName);
    return () => {
      timers.forEach(clearTimeout); // nothing is sent into a room this screen has left
      room
        .off(RoomEvent.DataReceived, onData)
        .off(RoomEvent.ParticipantConnected, onJoin)
        .off(RoomEvent.ParticipantDisconnected, onLeave)
        .off(RoomEvent.RoomMetadataChanged, onMeta)
        .off(RoomEvent.Disconnected, onGone)
        .off(RoomEvent.ParticipantNameChanged, onName);
    };
  }, [room, send]);

  // The server still lists this person as recording (a reload or a crash mid-recording): clear it.
  const myId = room?.localParticipant?.identity;
  useEffect(() => {
    if (myId && meta.map.has(myId) && stateRef.current === 'idle') void Promise.resolve(flag('off')).catch(() => undefined);
  }, [meta, myId, flag]);

  // Permission taken back while recording: stop and keep the file.
  useEffect(() => {
    if (!o.allowed && isLive(stateRef.current)) void finishRef.current('revoked');
  }, [o.allowed]);

  // Timer and size while recording.
  useEffect(() => {
    if (!isLive(state)) return;
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [state]);

  // Leaving the page while recording: ask first; if it goes anyway, close the file with what was written.
  useEffect(() => {
    if (!isLive(state)) return;
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    const gone = () => void finishRef.current();
    window.addEventListener('beforeunload', ask);
    window.addEventListener('pagehide', gone);
    return () => {
      window.removeEventListener('beforeunload', ask);
      window.removeEventListener('pagehide', gone);
    };
  }, [state]);

  // Leaving the call (or the room going away): the recording stops and the file is finished.
  useEffect(
    () => () => {
      gen.current++;
      void finishRef.current();
    },
    [room],
  );

  const e = engine.current;
  const elapsedMs = e?.elapsedMs ?? 0;
  const bytes = e?.bytes ?? 0;
  const nameOf = (id: string): string | undefined => {
    if (!room || id === myId) return undefined;
    const p = room.remoteParticipants.get(id);
    return p ? p.name || p.identity : undefined;
  };
  return {
    supported: support !== null,
    toDisk,
    state,
    elapsedMs,
    bytes,
    perHour: quality.current ? bytesPerHour(bytes, elapsedMs, quality.current) : 0,
    fileName,
    memoryWarn: !toDisk && bytes >= MEMORY_WARN_BYTES,
    others: currentRecorders(meta.map, live, nameOf),
    legacy: meta.legacy,
    cutOff: cutOff && state === 'idle' && support !== null && o.allowed,
    dismissCutOff,
    start,
    pause,
    resume,
    stop,
  };
}
