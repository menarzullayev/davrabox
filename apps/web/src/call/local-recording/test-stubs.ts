import { vi } from 'vitest';

/**
 * Test-only stand-ins for what jsdom lacks (MediaRecorder, canvas capture, WebAudio, MediaStream), recording every call so
 * the recorder can be driven end to end in unit tests. Never imported by application code.
 */
export class FakeRecorder {
  static last: FakeRecorder | null = null;
  static supported = (m: string) => m.startsWith('video/webm');
  static isTypeSupported(m: string): boolean {
    return FakeRecorder.supported(m);
  }
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onerror: (() => void) | null = null;
  timeslice: number | undefined;
  private stopFns: Array<() => void> = [];
  constructor(
    public stream: FakeStream,
    public opts: { mimeType: string; videoBitsPerSecond: number; audioBitsPerSecond: number },
  ) {
    FakeRecorder.last = this;
  }
  start(timeslice?: number) {
    this.timeslice = timeslice;
    this.state = 'recording';
  }
  pause() {
    this.state = 'paused';
  }
  resume() {
    this.state = 'recording';
  }
  /** What the browser does every `timeslice`: hands over a chunk. */
  emit(bytes: number) {
    this.ondataavailable?.({ data: new Blob([new Uint8Array(bytes)]) });
  }
  stop() {
    this.emit(10);
    this.state = 'inactive';
    for (const f of this.stopFns.splice(0)) f();
  }
  addEventListener(t: string, f: () => void) {
    if (t === 'stop') this.stopFns.push(f);
  }
}

export class FakeTrack {
  readyState = 'live';
  stopped = false;
  constructor(public id: string, public kind = 'video') {}
  stop() {
    this.stopped = true;
    this.readyState = 'ended';
  }
}

export class FakeStream {
  constructor(public tracks: FakeTrack[] = []) {}
  getTracks() {
    return this.tracks;
  }
  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video');
  }
}

export class FakeAudioContext {
  static sources: string[] = [];
  static last: FakeAudioContext | null = null;
  closed = false;
  constructor() {
    FakeAudioContext.last = this;
  }
  private out = new FakeStream([new FakeTrack('mix', 'audio')]);
  createMediaStreamDestination() {
    return { stream: this.out };
  }
  createMediaStreamSource(s: FakeStream) {
    const id = s.tracks[0]?.id ?? '?';
    FakeAudioContext.sources.push(id);
    return { connect() {}, disconnect: () => (FakeAudioContext.sources = FakeAudioContext.sources.filter((x) => x !== id)) };
  }
  resume() {
    return Promise.resolve();
  }
  close() {
    this.closed = true;
    return Promise.resolve();
  }
}

/** A 2D context whose every method is a spy; drawImage calls are kept for layout checks. */
export function fake2d() {
  const calls: Array<{ fn: string; args: unknown[] }> = [];
  const target: Record<string, unknown> = { measureText: (s: string) => ({ width: s.length * 8 }) };
  return {
    calls,
    ctx: new Proxy(target, {
      get(t, k: string) {
        if (k in t) return t[k];
        return (...args: unknown[]) => calls.push({ fn: k, args });
      },
      set(t, k: string, v) {
        t[k] = v;
        return true;
      },
    }),
  };
}

/** Installs the stand-ins; undone by vi.unstubAllGlobals / vi.restoreAllMocks. */
export function stubMedia() {
  const g = fake2d();
  FakeRecorder.last = null;
  FakeAudioContext.sources = [];
  FakeAudioContext.last = null;
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('MediaStream', FakeStream);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(g.ctx as never);
  (HTMLCanvasElement.prototype as unknown as { captureStream: unknown }).captureStream = () => new FakeStream([new FakeTrack('canvas', 'video')]);
  (HTMLMediaElement.prototype as unknown as { play: unknown }).play = () => Promise.resolve();
  const urls: Blob[] = [];
  Object.assign(URL, { createObjectURL: (b: Blob) => (urls.push(b), 'blob:x'), revokeObjectURL: () => undefined });
  return { g, urls };
}
