// On-device guidance for the capture (decision 155): is there a face, is it big and lit enough. This only helps the person; the
// server decides. The browser's built-in FaceDetector is used where it exists (Chrome on Android with the flag or a recent
// build); everywhere else detection is "unknown" and the capture falls back to timed frames.

export type FrameIssue = 'no_face' | 'many_faces' | 'too_small' | 'too_dark' | 'too_bright';
/** null = fine, 'unknown' = this device cannot judge. */
export type Assessment = FrameIssue | null | 'unknown';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface FaceDetectorLike {
  detect(source: CanvasImageSource): Promise<Array<{ boundingBox: Box }>>;
}

export const MIN_FACE_SHARE = 0.18; // face width as a share of the frame width, for the front view
export const DARK_BELOW = 50;
export const BRIGHT_ABOVE = 215;

export function createDetector(win: { FaceDetector?: new (o?: { fastMode?: boolean; maxDetectedFaces?: number }) => FaceDetectorLike } | undefined = typeof window === 'undefined' ? undefined : (window as never)): FaceDetectorLike | null {
  try {
    return win?.FaceDetector ? new win.FaceDetector({ fastMode: true, maxDetectedFaces: 2 }) : null;
  } catch {
    return null;
  }
}

/** Mean luma (0-255) of RGBA pixels. */
export function meanLuma(rgba: Uint8ClampedArray): number {
  let sum = 0;
  const n = Math.floor(rgba.length / 4);
  for (let i = 0; i < n; i++) sum += 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!;
  return n ? sum / n : 0;
}

/** Judges one frame. `faces` is null when there is no detector; `luma` is null when pixels cannot be read. Turned views (non-front) skip the size rule. */
export function assess(o: { faces: Array<{ boundingBox: Box }> | null; frameWidth: number; luma: number | null; front: boolean }): Assessment {
  if (o.luma !== null) {
    if (o.luma < DARK_BELOW) return 'too_dark';
    if (o.luma > BRIGHT_ABOVE) return 'too_bright';
  }
  if (o.faces === null) return 'unknown';
  if (o.faces.length === 0) return 'no_face';
  if (o.faces.length > 1) return 'many_faces';
  if (o.front && o.frameWidth > 0 && o.faces[0]!.boundingBox.width / o.frameWidth < MIN_FACE_SHARE) return 'too_small';
  return null;
}
