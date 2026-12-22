// On-device guidance for the capture (decision 155): is there one face, is it big, lit and still enough, and is the head turned
// the way the prompt asks. This only helps the person; the server decides. Detection: the browser's built-in FaceDetector where
// it exists, otherwise MediaPipe's BlazeFace short-range model served from /mediapipe/ (see camera.ts); with neither, detection
// is "unknown" and the capture falls back to timed frames.

export type FrameIssue = 'no_face' | 'many_faces' | 'too_small' | 'too_dark' | 'too_bright' | 'look_straight' | 'turn_more' | 'hold_still';
/** null = fine, 'unknown' = this device cannot judge. */
export type Assessment = FrameIssue | null | 'unknown';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}
/** Landmarks in frame pixels, image sides (as the camera sees it, unmirrored): the eye on the image left first. */
export interface FaceKps {
  eyes: [Point, Point];
  nose: Point;
  mouth: Point;
}
export interface DetectedFace {
  boundingBox: Box;
  kps?: FaceKps;
}
export interface FaceDetectorLike {
  detect(source: HTMLVideoElement): Promise<DetectedFace[]>;
}

export const MIN_FACE_SHARE = 0.18; // face width as a share of the frame width, for the front view
export const DARK_BELOW = 50;
export const BRIGHT_ABOVE = 215;
/** Between two polls the face box may move this share of its width and still count as "held still". */
export const STILL_SHARE = 0.06;
// Head pose in the server's rough degrees (apps/face/app/logic.py estimate_pose), with a margin over the server's limits
// (front within 12, turn at least 15 yaw / 10 pitch) so a frame the device accepts is one the server accepts too.
export const FRONT_MAX = 9;
export const TURN_MIN = 20;
export const UP_MIN = 14;

type NativeCtor = new (o?: { fastMode?: boolean; maxDetectedFaces?: number }) => {
  detect(s: CanvasImageSource): Promise<Array<{ boundingBox: Box; landmarks?: Array<{ type: string; locations: Point[] }> }>>;
};

/** The browser's own FaceDetector (Chrome on Android with the flag, some recent builds), adapted; null where it does not exist. */
export function createDetector(win: { FaceDetector?: NativeCtor } | undefined = typeof window === 'undefined' ? undefined : (window as never)): FaceDetectorLike | null {
  try {
    if (!win?.FaceDetector) return null;
    const d = new win.FaceDetector({ fastMode: true, maxDetectedFaces: 2 });
    return {
      async detect(source) {
        const found = await d.detect(source);
        return found.map((f) => ({ boundingBox: f.boundingBox, kps: nativeKps(f.landmarks) }));
      },
    };
  } catch {
    return null;
  }
}

function nativeKps(lm: Array<{ type: string; locations: Point[] }> | undefined): FaceKps | undefined {
  if (!lm) return undefined;
  const at = (type: string) => lm.filter((l) => l.type === type).map((l) => centre(l.locations));
  const eyes = at('eye').sort((a, b) => a.x - b.x);
  const nose = at('nose')[0];
  const mouth = at('mouth')[0];
  return eyes.length === 2 && nose && mouth ? { eyes: [eyes[0]!, eyes[1]!], nose, mouth } : undefined;
}

function centre(ps: Point[]): Point {
  const n = Math.max(1, ps.length);
  return { x: ps.reduce((s, p) => s + p.x, 0) / n, y: ps.reduce((s, p) => s + p.y, 0) / n };
}

/** BlazeFace keypoints (normalised 0..1: right eye, left eye, nose tip, mouth, ears) to frame-pixel landmarks, image sides. */
export function blazeKps(kp: Array<{ x: number; y: number }> | undefined, w: number, h: number): FaceKps | undefined {
  if (!kp || kp.length < 4) return undefined;
  const p = (i: number) => ({ x: kp[i]!.x * w, y: kp[i]!.y * h });
  const eyes = [p(0), p(1)].sort((a, b) => a.x - b.x);
  return { eyes: [eyes[0]!, eyes[1]!], nose: p(2), mouth: p(3) };
}

/** (yaw, pitch) in the server's rough degrees, image terms: yaw > 0 = nose toward image right; pitch > 0 = looking up. */
export function estimatePose(k: FaceKps): { yaw: number; pitch: number } {
  const [le, re] = k.eyes;
  const eyeMid = { x: (le.x + re.x) / 2, y: (le.y + re.y) / 2 };
  const eyeDist = Math.max(Math.hypot(re.x - le.x, re.y - le.y), 1e-6);
  const s = Math.max(-1, Math.min(1, (k.nose.x - eyeMid.x) / (0.5 * eyeDist)));
  const faceH = Math.max(k.mouth.y - eyeMid.y, 1e-6);
  return { yaw: (Math.asin(s) * 180) / Math.PI, pitch: (0.6 - (k.nose.y - eyeMid.y) / faceH) * 60 };
}

/** Does the head pose fit the prompt? left/right are the person's own directions; the frames are unmirrored, so turning to
 * your own left moves the nose toward image right (yaw > 0). 'look_straight' / 'turn_more' say what to do; null = fits. */
export function poseIssue(item: string, k: FaceKps): FrameIssue | null {
  const { yaw, pitch } = estimatePose(k);
  const own = -yaw; // > 0: turned to the person's own right
  if (item === 'front') return Math.abs(yaw) <= FRONT_MAX && Math.abs(pitch) <= FRONT_MAX ? null : 'look_straight';
  if (item === 'left') return own <= -TURN_MIN && Math.abs(own) >= 1.5 * Math.abs(pitch) ? null : 'turn_more';
  if (item === 'right') return own >= TURN_MIN && Math.abs(own) >= 1.5 * Math.abs(pitch) ? null : 'turn_more';
  if (item === 'up') return pitch >= UP_MIN && pitch >= Math.abs(yaw) * (10 / 15) ? null : 'turn_more';
  if (item === 'down') return pitch <= -UP_MIN ? null : 'turn_more';
  return null;
}

/** Mean luma (0-255) of RGBA pixels. */
export function meanLuma(rgba: Uint8ClampedArray): number {
  let sum = 0;
  const n = Math.floor(rgba.length / 4);
  for (let i = 0; i < n; i++) sum += 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!;
  return n ? sum / n : 0;
}

/**
 * Judges one frame. `faces` is null when there is no detector; `luma` is null when pixels cannot be read. Turned views (non-front)
 * skip the size rule. With `item`, a face that carries landmarks must also be turned as asked; with `prevBox` (the face box of the
 * previous poll for the same item) it must have stopped moving, so the frame taken is not a blur in mid-turn.
 */
export function assess(o: { faces: DetectedFace[] | null; frameWidth: number; luma: number | null; front: boolean; item?: string; prevBox?: Box | null }): Assessment {
  if (o.luma !== null) {
    if (o.luma < DARK_BELOW) return 'too_dark';
    if (o.luma > BRIGHT_ABOVE) return 'too_bright';
  }
  if (o.faces === null) return 'unknown';
  if (o.faces.length === 0) return 'no_face';
  if (o.faces.length > 1) return 'many_faces';
  const f = o.faces[0]!;
  if (o.front && o.frameWidth > 0 && f.boundingBox.width / o.frameWidth < MIN_FACE_SHARE) return 'too_small';
  if (o.item && f.kps) {
    const p = poseIssue(o.item, f.kps);
    if (p) return p;
  }
  if (o.prevBox !== undefined) {
    if (o.prevBox === null) return 'hold_still'; // first sight of a good pose: wait one poll to see that it stays
    const b = f.boundingBox;
    const moved = Math.hypot(b.x + b.width / 2 - (o.prevBox.x + o.prevBox.width / 2), b.y + b.height / 2 - (o.prevBox.y + o.prevBox.height / 2));
    if (moved > STILL_SHARE * Math.max(b.width, 1)) return 'hold_still';
  }
  return null;
}
