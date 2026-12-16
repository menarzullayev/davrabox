import { fitContain, fitCover, frameLayout, planScene, type Quality, type RecordingFormat, type Rect } from './pure';
import { isDiskFull, type Sink } from './sink';

/**
 * The recorder itself: draws the call into one canvas, mixes every voice into one audio track, and feeds both to the
 * browser's MediaRecorder, whose chunks go to the sink (a file on this computer, or memory). It works on the decrypted
 * MediaStreamTracks the browser already plays, so end-to-end encrypted meetings record the same way.
 */

export interface SourcePerson {
  id: string;
  name: string;
  camera: MediaStreamTrack | null;
  screen: MediaStreamTrack | null;
  /** Microphone and shared-screen sound (the local microphone too). */
  audio: MediaStreamTrack[];
  speaking: boolean;
}

export interface SourceSnapshot {
  people: SourcePerson[];
  sharerId: string | null;
  speakerId: string | null;
}

export interface Sources {
  snapshot(): SourceSnapshot;
  /** Tells the sources which pictures are drawn large (remote video then arrives in a sharper layer). */
  sizes?(big: Set<string>): void;
  dispose(): void;
}

export type EngineError = 'disk' | 'write' | 'recorder';

export interface EngineHooks {
  onError(kind: EngineError): void;
}

/** Colours of the recorded picture: a file, not themed UI, so they are fixed (dark stage, light labels). */
const STAGE = 'rgb(16 18 24)';
const TILE = 'rgb(34 38 48)';
const LABEL_BG = 'rgba(0 0 0 / 0.55)';
const TEXT = 'rgb(245 246 248)';
const SPEAKING = 'rgb(76 196 120)';

// --- metronome ---------------------------------------------------------------------------------------------------------

/** Ticks at `fps` from a worker (keeps going in a hidden tab); falls back to setInterval where workers are not available. */
export class Ticker {
  private worker: Worker | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly onTick: () => void) {
    try {
      if (typeof Worker === 'function') {
        this.worker = new Worker(new URL('./tick.worker.ts', import.meta.url), { type: 'module' });
        this.worker.onmessage = () => this.onTick();
      }
    } catch {
      this.worker = null;
    }
  }

  start(fps: number): void {
    this.stopTimer();
    if (this.worker) this.worker.postMessage({ fps });
    else this.timer = setInterval(this.onTick, Math.max(5, Math.round(1000 / fps)));
  }

  private stopTimer(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  dispose(): void {
    this.stopTimer();
    this.worker?.postMessage({ fps: 0 });
    this.worker?.terminate();
    this.worker = null;
  }
}

// --- pictures ----------------------------------------------------------------------------------------------------------

/** One muted, never-shown <video> per track, so the canvas can draw it. Re-created when a device switch swaps the track. */
class VideoPool {
  private els = new Map<string, HTMLVideoElement>();

  get(track: MediaStreamTrack): HTMLVideoElement {
    let el = this.els.get(track.id);
    if (!el) {
      el = document.createElement('video');
      el.muted = true;
      el.playsInline = true;
      el.autoplay = true;
      el.srcObject = new MediaStream([track]);
      void el.play?.()?.catch(() => undefined);
      this.els.set(track.id, el);
    }
    return el;
  }

  /** Drops the elements of tracks no longer drawn. */
  keep(ids: Set<string>): void {
    for (const [id, el] of this.els) {
      if (ids.has(id)) continue;
      el.srcObject = null;
      this.els.delete(id);
    }
  }

  dispose(): void {
    this.keep(new Set());
  }
}

function ready(el: HTMLVideoElement | null): el is HTMLVideoElement {
  return !!el && el.readyState >= 2 && el.videoWidth > 0 && el.videoHeight > 0;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')).toUpperCase() || '?';
}

// --- sound -------------------------------------------------------------------------------------------------------------

/** Every voice into one track. Remote tracks are also played into a muted element: Chrome gives WebAudio silence otherwise. */
export class AudioMixer {
  readonly ctx: AudioContext;
  private readonly dest: MediaStreamAudioDestinationNode;
  private nodes = new Map<string, { src: MediaStreamAudioSourceNode; el: HTMLAudioElement | null }>();

  constructor() {
    this.ctx = new AudioContext();
    this.dest = this.ctx.createMediaStreamDestination();
    void this.ctx.resume?.().catch(() => undefined);
  }

  get track(): MediaStreamTrack | null {
    return this.dest.stream.getAudioTracks()[0] ?? null;
  }

  sync(tracks: MediaStreamTrack[], local: Set<string>): void {
    const want = new Set(tracks.filter((t) => t.readyState === 'live').map((t) => t.id));
    for (const [id, n] of this.nodes) {
      if (want.has(id)) continue;
      n.src.disconnect();
      if (n.el) n.el.srcObject = null;
      this.nodes.delete(id);
    }
    for (const t of tracks) {
      if (!want.has(t.id) || this.nodes.has(t.id)) continue;
      const stream = new MediaStream([t]);
      let el: HTMLAudioElement | null = null;
      if (!local.has(t.id)) {
        el = document.createElement('audio');
        el.muted = true;
        el.srcObject = stream;
        void el.play?.()?.catch(() => undefined);
      }
      try {
        const src = this.ctx.createMediaStreamSource(stream);
        src.connect(this.dest);
        this.nodes.set(t.id, { src, el });
      } catch {
        if (el) el.srcObject = null;
      }
    }
  }

  close(): void {
    this.sync([], new Set());
    void this.ctx.close().catch(() => undefined);
  }
}

// --- the recorder ------------------------------------------------------------------------------------------------------

export class RecordingEngine {
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private videos = new VideoPool();
  private mixer: AudioMixer;
  private rec: MediaRecorder;
  private ticker: Ticker;
  private fps: number;
  private lastAudioSync = 0;
  private drawCost: number[] = [];
  private stopped: Promise<void> | null = null;
  private activeMs = 0;
  private since: number | null = null;
  private featured: string | null = null;
  private failed = false;

  constructor(
    private readonly sources: Sources,
    private readonly q: Quality,
    fmt: RecordingFormat,
    private readonly sink: Sink,
    private readonly hooks: EngineHooks,
    /** This browser's own participant and track ids (its microphone needs no muted-element workaround, it is never featured first). */
    private readonly local: { identity: string; trackIds(): Set<string> } = { identity: '', trackIds: () => new Set() },
  ) {
    this.fps = q.fps;
    this.canvas = document.createElement('canvas');
    this.canvas.width = q.width;
    this.canvas.height = q.height;
    const g = this.canvas.getContext('2d', { alpha: false });
    if (!g) throw new Error('no 2d canvas');
    this.g = g;
    this.mixer = new AudioMixer();
    let tracks: MediaStreamTrack[] = [];
    try {
      this.draw();
      const video = this.canvas.captureStream(q.fps).getVideoTracks()[0];
      tracks = [video, this.mixer.track].filter((t): t is MediaStreamTrack => !!t);
      this.rec = new MediaRecorder(new MediaStream(tracks), { mimeType: fmt.mime, videoBitsPerSecond: q.videoBps, audioBitsPerSecond: q.audioBps });
    } catch (e) {
      // A recorder that cannot be built (format refused, no capture) must not leave the audio context, the canvas
      // capture or the sources' "watched" registrations behind.
      for (const t of tracks) t.stop();
      this.mixer.close();
      this.videos.dispose();
      this.sources.dispose();
      throw e;
    }
    this.rec.ondataavailable = (e) => {
      if (!e.data || e.data.size === 0) return;
      this.sink.write(e.data).catch((err: unknown) => this.fail(isDiskFull(err) ? 'disk' : 'write'));
    };
    this.rec.onerror = () => this.fail('recorder');
    this.ticker = new Ticker(() => this.frame());
  }

  /** Starts recording; chunks of one second are handed to the sink as they are ready. */
  start(): void {
    try {
      this.syncAudio();
      this.rec.start(1000);
    } catch (e) {
      this.release();
      throw e;
    }
    this.since = performance.now();
    this.ticker.start(this.fps);
  }

  pause(): void {
    if (this.rec.state !== 'recording') return;
    this.rec.pause();
    if (this.since !== null) this.activeMs += performance.now() - this.since;
    this.since = null;
  }

  resume(): void {
    if (this.rec.state !== 'paused') return;
    this.rec.resume();
    this.since = performance.now();
  }

  /** Recorded time, without the pauses. */
  get elapsedMs(): number {
    return this.activeMs + (this.since === null ? 0 : performance.now() - this.since);
  }

  get bytes(): number {
    return this.sink.bytes;
  }

  /** Stops, waits for the last chunk, closes the file (or downloads it) and frees everything. Safe to call twice. */
  stop(): Promise<void> {
    if (this.stopped) return this.stopped;
    this.stopped = (async () => {
      this.pause();
      this.ticker.dispose();
      if (this.rec.state !== 'inactive') {
        await new Promise<void>((resolve) => {
          const done = () => resolve();
          this.rec.addEventListener('stop', done, { once: true });
          setTimeout(done, 4000); // a recorder that never says "stop" must not keep the file open
          try {
            this.rec.stop();
          } catch {
            done();
          }
        });
      }
      // The last dataavailable is queued before "stop": let its write start, then close.
      await new Promise((r) => setTimeout(r, 0));
      try {
        await this.sink.close();
      } finally {
        // Freed also when closing the file (or offering the download) failed.
        this.release();
      }
    })();
    return this.stopped;
  }

  /** Frees the metronome, the mix, the pictures, the sources' registrations and the recorded tracks. */
  private release(): void {
    this.ticker.dispose();
    this.mixer.close();
    this.videos.dispose();
    this.sources.dispose();
    for (const t of this.rec.stream.getTracks()) t.stop();
  }

  private fail(kind: EngineError): void {
    if (this.failed) return;
    this.failed = true;
    this.hooks.onError(kind);
  }

  private frame(): void {
    if (this.rec.state === 'paused') return; // nothing is recorded while paused: save the work
    const t0 = performance.now();
    this.draw();
    if (t0 - this.lastAudioSync > 500) this.syncAudio();
    // A machine that cannot keep up gets fewer, steady frames instead of a stuttering video.
    this.drawCost.push(performance.now() - t0);
    if (this.drawCost.length >= 60) {
      const avg = this.drawCost.reduce((a, b) => a + b, 0) / this.drawCost.length;
      this.drawCost = [];
      if (avg > 0.6 * (1000 / this.fps) && this.fps > 15) {
        this.fps = 15;
        this.ticker.start(this.fps);
      }
    }
  }

  /** Voices joining, leaving, muting or switching devices: the mixer follows twice a second. */
  private syncAudio(): void {
    this.lastAudioSync = performance.now();
    this.mixer.sync(this.sources.snapshot().people.flatMap((p) => p.audio), this.local.trackIds());
  }

  /** One frame of the composite: the featured picture large, a strip of the others below, names on every tile. */
  draw(): void {
    const { g } = this;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const snap = this.sources.snapshot();
    if (snap.speakerId) this.featured = snap.speakerId;
    const ids = snap.people.map((p) => p.id);
    const byId = new Map(snap.people.map((p) => [p.id, p]));
    const sharer = snap.sharerId && byId.get(snap.sharerId)?.screen ? snap.sharerId : null;
    const plan = planScene(ids, { sharerId: sharer, featuredId: this.featured ?? ids.find((x) => x !== this.local.identity) ?? null, maxStrip: 8 });
    const layout = frameLayout(W, H, plan.strip.length);
    const used = new Set<string>();
    const big = new Set<string>();

    g.fillStyle = STAGE;
    g.fillRect(0, 0, W, H);

    const mainPerson = plan.shareOf ? byId.get(plan.shareOf) : plan.mainOf ? byId.get(plan.mainOf) : undefined;
    if (mainPerson) {
      const track = plan.shareOf ? mainPerson.screen : mainPerson.camera;
      big.add(`${mainPerson.id}:${plan.shareOf ? 'screen' : 'camera'}`);
      const el = track ? this.videos.get(track) : null;
      if (track) used.add(track.id);
      if (ready(el)) {
        const b = fitContain(el.videoWidth, el.videoHeight, layout.main);
        g.drawImage(el, b.sx, b.sy, b.sw, b.sh, b.dx, b.dy, b.dw, b.dh);
      } else this.placeholder(layout.main, mainPerson.name);
      this.label(layout.main, mainPerson.name, H, false);
    }
    plan.strip.forEach((id, i) => {
      const p = byId.get(id);
      const box = layout.strip[i];
      if (!p || !box) return;
      const el = p.camera ? this.videos.get(p.camera) : null;
      if (p.camera) used.add(p.camera.id);
      g.fillStyle = TILE;
      g.fillRect(box.x, box.y, box.w, box.h);
      if (ready(el)) {
        const b = fitCover(el.videoWidth, el.videoHeight, box);
        g.drawImage(el, b.sx, b.sy, b.sw, b.sh, b.dx, b.dy, b.dw, b.dh);
      } else this.placeholder(box, p.name);
      if (i === plan.strip.length - 1 && plan.more > 0) {
        g.fillStyle = LABEL_BG;
        g.fillRect(box.x, box.y, box.w, box.h);
        g.fillStyle = TEXT;
        g.font = `600 ${Math.round(box.h * 0.3)}px system-ui, sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(`+${plan.more}`, box.x + box.w / 2, box.y + box.h / 2);
      } else this.label(box, p.name, H, p.speaking);
    });
    this.videos.keep(used);
    this.sources.sizes?.(big);
  }

  private placeholder(box: Rect, name: string): void {
    const { g } = this;
    g.fillStyle = TILE;
    g.fillRect(box.x, box.y, box.w, box.h);
    const r = Math.round(Math.min(box.w, box.h) * 0.18);
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    g.fillStyle = STAGE;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = TEXT;
    g.font = `600 ${Math.round(r * 0.8)}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(initials(name), cx, cy);
  }

  private label(box: Rect, name: string, H: number, speaking: boolean): void {
    const { g } = this;
    const size = Math.max(10, Math.round(H * (box.h > H * 0.5 ? 0.026 : 0.02)));
    const pad = Math.round(size * 0.45);
    g.font = `500 ${size}px system-ui, sans-serif`;
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    let text = name;
    const maxW = box.w - pad * 4;
    while (text.length > 1 && g.measureText(text).width > maxW) text = text.slice(0, -2) + '…';
    const w = Math.min(box.w - pad * 2, g.measureText(text).width + pad * 2);
    const h = size + pad * 2;
    const x = box.x + pad;
    const y = box.y + box.h - h - pad;
    g.fillStyle = LABEL_BG;
    g.fillRect(x, y, w, h);
    g.fillStyle = TEXT;
    g.fillText(text, x + pad, y + h / 2);
    if (speaking) {
      g.strokeStyle = SPEAKING;
      g.lineWidth = Math.max(2, Math.round(H * 0.004));
      g.strokeRect(box.x + g.lineWidth / 2, box.y + g.lineWidth / 2, box.w - g.lineWidth, box.h - g.lineWidth);
    }
  }
}
