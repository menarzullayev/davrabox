/**
 * Local recording (owner decision 2026-12-15): the meeting is recorded in the recorder's own browser and the file is saved on
 * their computer; SamMeet never receives or stores it. This file holds the pure parts (no DOM, no LiveKit), unit-tested in
 * local-recording.test.ts: the container choice, the file name, the picture layout, the quality tier, the state machine and
 * the numbers shown while recording.
 */

// --- container / codec -------------------------------------------------------------------------------------------------

export interface RecordingFormat {
  mime: string;
  ext: 'mp4' | 'webm';
}

/**
 * Preferred first: MP4 (H.264 + AAC) plays everywhere without converting — Chrome/Edge 126+ and Safari record it. Then WebM
 * (VP9, then VP8, with Opus) for Firefox and older Chromium. A bare type is the last resort: the browser picks the codecs.
 */
export const MIME_CANDIDATES: readonly string[] = [
  'video/mp4;codecs=avc1,mp4a',
  'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
  'video/mp4;codecs="avc1.42E01F, mp4a.40.2"',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/mp4',
  'video/webm',
];

/** The first candidate the browser can record, or null when it cannot record video at all (no MediaRecorder). */
export function pickFormat(isTypeSupported: ((mime: string) => boolean) | null | undefined): RecordingFormat | null {
  if (!isTypeSupported) return null;
  for (const mime of MIME_CANDIDATES) {
    let ok = false;
    try {
      ok = isTypeSupported(mime);
    } catch {
      ok = false;
    }
    if (ok) return { mime, ext: mime.startsWith('video/mp4') ? 'mp4' : 'webm' };
  }
  return null;
}

// --- file name -----------------------------------------------------------------------------------------------------------

/**
 * `SamMeet <meeting title> <YYYY-MM-DD HH-mm>.<ext>` in local time. Characters that no file system accepts (and control
 * characters) are removed, spaces are collapsed, and the title is cut so the whole name stays short.
 */
export function recordingFileName(title: string, at: Date, ext: string): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const when = `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())} ${p(at.getHours())}-${p(at.getMinutes())}`;
  // eslint-disable-next-line no-control-regex
  const clean = title.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+|\.+$/g, '').slice(0, 80).trim();
  return `${['SamMeet', clean, when].filter(Boolean).join(' ')}.${ext}`;
}

// --- picture layout ------------------------------------------------------------------------------------------------------

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FrameLayout {
  main: Rect;
  strip: Rect[];
}

/**
 * The recorded picture: the featured person (or the shared screen) large on top, everyone else as a strip of 16:9 tiles
 * along the bottom, centred. Without a strip the featured picture fills the frame. Whole pixels only.
 */
export function frameLayout(w: number, h: number, stripCount: number): FrameLayout {
  const n = Math.max(0, Math.floor(stripCount));
  if (n === 0) return { main: { x: 0, y: 0, w, h }, strip: [] };
  const gap = Math.max(2, Math.round(h * 0.012));
  let th = Math.round(h * 0.2);
  let tw = Math.round((th * 16) / 9);
  const room = w - 2 * gap;
  if (n * tw + (n - 1) * gap > room) {
    tw = Math.floor((room - (n - 1) * gap) / n);
    th = Math.round((tw * 9) / 16);
  }
  const total = n * tw + (n - 1) * gap;
  const x0 = Math.round((w - total) / 2);
  const y = h - gap - th;
  const strip = Array.from({ length: n }, (_, i) => ({ x: x0 + i * (tw + gap), y, w: tw, h: th }));
  return { main: { x: 0, y: 0, w, h: y - gap }, strip };
}

export interface DrawBox {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/** The whole source inside the box, letterboxed (shared screens, the featured camera). */
export function fitContain(srcW: number, srcH: number, box: Rect): DrawBox {
  if (srcW <= 0 || srcH <= 0) return { sx: 0, sy: 0, sw: 0, sh: 0, dx: box.x, dy: box.y, dw: 0, dh: 0 };
  const s = Math.min(box.w / srcW, box.h / srcH);
  const dw = Math.round(srcW * s);
  const dh = Math.round(srcH * s);
  return { sx: 0, sy: 0, sw: srcW, sh: srcH, dx: box.x + Math.round((box.w - dw) / 2), dy: box.y + Math.round((box.h - dh) / 2), dw, dh };
}

/** The box filled, the source cropped around its centre (the small strip tiles). */
export function fitCover(srcW: number, srcH: number, box: Rect): DrawBox {
  if (srcW <= 0 || srcH <= 0) return { sx: 0, sy: 0, sw: 0, sh: 0, dx: box.x, dy: box.y, dw: box.w, dh: box.h };
  const s = Math.max(box.w / srcW, box.h / srcH);
  const sw = box.w / s;
  const sh = box.h / s;
  return { sx: (srcW - sw) / 2, sy: (srcH - sh) / 2, sw, sh, dx: box.x, dy: box.y, dw: box.w, dh: box.h };
}

export interface ScenePlan {
  /** The participant whose shared screen is the main picture, if anybody shares. */
  shareOf: string | null;
  /** The participant whose camera is the main picture (null while a screen is shared). */
  mainOf: string | null;
  /** Cameras in the strip, in order. */
  strip: string[];
  /** People left out of a full strip ("+N" on the last tile). */
  more: number;
}

/**
 * Who goes where. A shared screen wins the main picture and every camera goes to the strip; otherwise the featured person
 * (the active speaker, kept while everyone is silent) is large and the others are in the strip. Ids keep the room order.
 */
export function planScene(ids: readonly string[], o: { sharerId?: string | null; featuredId?: string | null; maxStrip?: number }): ScenePlan {
  const max = Math.max(1, o.maxStrip ?? 8);
  const sharer = o.sharerId && ids.includes(o.sharerId) ? o.sharerId : null;
  let mainOf: string | null = null;
  let rest: string[];
  if (sharer) rest = [...ids];
  else {
    mainOf = o.featuredId && ids.includes(o.featuredId) ? o.featuredId : (ids[0] ?? null);
    rest = ids.filter((x) => x !== mainOf);
  }
  if (rest.length <= max) return { shareOf: sharer, mainOf, strip: rest, more: 0 };
  return { shareOf: sharer, mainOf, strip: rest.slice(0, max), more: rest.length - max };
}

// --- quality -------------------------------------------------------------------------------------------------------------

export interface Quality {
  width: number;
  height: number;
  fps: number;
  videoBps: number;
  audioBps: number;
}

export const QUALITY_TIERS: readonly Quality[] = [
  { width: 1920, height: 1080, fps: 30, videoBps: 5_000_000, audioBps: 128_000 },
  { width: 1280, height: 720, fps: 30, videoBps: 2_500_000, audioBps: 128_000 },
  { width: 854, height: 480, fps: 24, videoBps: 1_200_000, audioBps: 96_000 },
];

/**
 * 1080p on a strong computer (8+ cores and 8+ GB, not a phone), 720p on an ordinary one, 480p on a weak one or a phone.
 * Unknown values count as ordinary. `step` moves down while recording when frames are being dropped.
 */
export function pickQuality(hw: { cores?: number; memoryGb?: number; mobile?: boolean }, step = 0): Quality {
  const cores = hw.cores ?? 4;
  const mem = hw.memoryGb ?? 4;
  let i = 1;
  if (!hw.mobile && cores >= 8 && mem >= 8) i = 0;
  else if (hw.mobile || cores <= 2 || mem < 2) i = 2;
  return QUALITY_TIERS[Math.min(QUALITY_TIERS.length - 1, i + Math.max(0, step))]!;
}

// --- state machine -------------------------------------------------------------------------------------------------------

export type RecState = 'idle' | 'starting' | 'recording' | 'paused' | 'stopping';
export type RecEvent = 'start' | 'started' | 'pause' | 'resume' | 'stop' | 'stopped' | 'fail';

const MOVES: Record<RecState, Partial<Record<RecEvent, RecState>>> = {
  idle: { start: 'starting' },
  starting: { started: 'recording', fail: 'idle', stop: 'idle' },
  recording: { pause: 'paused', stop: 'stopping', fail: 'stopping' },
  paused: { resume: 'recording', stop: 'stopping', fail: 'stopping' },
  stopping: { stopped: 'idle', fail: 'idle' },
};

/** The next state, or the same state when the event does not apply (a second Stop, Pause while paused...). */
export function recNext(state: RecState, ev: RecEvent): RecState {
  return MOVES[state][ev] ?? state;
}

/** Recording or paused: the file is open and the others see the badge. */
export function isLive(s: RecState): boolean {
  return s === 'recording' || s === 'paused';
}

// --- numbers on screen ---------------------------------------------------------------------------------------------------

/** H:MM:SS (or M:SS under an hour). */
export function formatElapsed(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
}

/** 950 KB, 12.4 MB, 1.25 GB. */
export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(0, Math.round(n / 1024))} KB`;
}

/**
 * Bytes per hour at the current pace, from what was written so far (after the first 10 s; before that, from the bitrates
 * the recorder was asked for). Drives "about 1.1 GB per hour" next to the timer.
 */
export function bytesPerHour(bytes: number, elapsedMs: number, q: Pick<Quality, 'videoBps' | 'audioBps'>): number {
  if (elapsedMs >= 10_000 && bytes > 0) return Math.round((bytes / elapsedMs) * 3_600_000);
  return Math.round(((q.videoBps + q.audioBps) / 8) * 3600);
}

/** In-memory recordings (no File System Access) above this size get a warning: the browser holds the whole file in RAM. */
export const MEMORY_WARN_BYTES = 1024 ** 3;
