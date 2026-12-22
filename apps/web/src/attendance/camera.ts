import { assess, blazeKps, createDetector, meanLuma, type Assessment, type Box, type FaceDetectorLike } from './face-guide';

export interface CameraSession {
  assess(item: string): Promise<Assessment>;
  /** One JPEG frame as base64 (no data: prefix), unmirrored. */
  grab(): Promise<string>;
  stop(): void;
}

/** Longest side of a frame sent to the server (it detects at 640 anyway): small uploads on slow mobile networks. */
const MAX_SIDE = 640;
/** How long opening the camera waits for the on-device detector before starting without it (it is still used once ready). */
const DETECTOR_WAIT_MS = 4000;

/** MediaPipe BlazeFace short-range (front-camera selfies), from our own origin (CSP, no CDN). CPU: works on every phone. */
async function mediapipeDetector(): Promise<(FaceDetectorLike & { close(): void }) | null> {
  try {
    const { FaceDetector, FilesetResolver } = await import('@mediapipe/tasks-vision');
    const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
    const det = await FaceDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: '/mediapipe/blaze_face_short_range.tflite', delegate: 'CPU' },
      runningMode: 'VIDEO',
      minDetectionConfidence: 0.5,
    });
    let last = 0;
    return {
      async detect(video) {
        const ts = Math.max(performance.now(), last + 1); // VIDEO mode needs strictly increasing timestamps
        last = ts;
        const r = det.detectForVideo(video, ts);
        return r.detections
          .filter((d) => d.boundingBox)
          .map((d) => {
            const b = d.boundingBox!;
            return { boundingBox: { x: b.originX, y: b.originY, width: b.width, height: b.height }, kps: blazeKps(d.keypoints, video.videoWidth, video.videoHeight) };
          });
      },
      close: () => det.close(),
    };
  } catch {
    return null; // no WebAssembly, blocked asset, very old browser: timed capture
  }
}

/** Opens the front camera into `video` (the preview) and returns what the capture needs. Throws what getUserMedia throws. */
export async function openCamera(video: HTMLVideoElement): Promise<CameraSession> {
  // 640x480 is enough for a face and cheap for low-end phones; 15-30 fps keeps the CPU free for the detector.
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 30 } },
    audio: false,
  });
  try {
    // The page may have gone while the permission prompt was open: then `video` is detached or missing and the stream must not leak.
    video.srcObject = stream;
    video.muted = true;
    await video.play().catch(() => undefined);
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    throw e;
  }
  let detector: FaceDetectorLike | null = createDetector();
  let mp: Awaited<ReturnType<typeof mediapipeDetector>> = null;
  let stopped = false;
  if (!detector) {
    const loading = mediapipeDetector().then((d) => {
      if (stopped) {
        d?.close();
      } else {
        mp = d;
        detector = d;
      }
      return d;
    });
    await Promise.race([loading, new Promise((r) => setTimeout(r, DETECTOR_WAIT_MS))]);
  }
  const canvas = document.createElement('canvas');
  const small = document.createElement('canvas');
  small.width = small.height = 32;
  // The face box seen at the previous poll of the same item, once the frame was otherwise fine ("hold still" check).
  let still: { item: string; box: Box | null } = { item: '', box: null };
  const sizeTo = () => {
    const w = video.videoWidth || MAX_SIDE;
    const h = video.videoHeight || Math.round((MAX_SIDE * 3) / 4);
    const k = Math.min(1, MAX_SIDE / Math.max(w, h));
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
  };
  return {
    async assess(item) {
      let luma: number | null = null;
      const sctx = small.getContext('2d', { willReadFrequently: true });
      if (sctx) {
        sctx.drawImage(video, 0, 0, 32, 32);
        luma = meanLuma(sctx.getImageData(0, 0, 32, 32).data);
      }
      const faces = detector && video.videoWidth ? await detector.detect(video).catch(() => null) : null;
      if (still.item !== item) still = { item, box: null };
      const a = assess({ faces, frameWidth: video.videoWidth, luma, front: item === 'front', item, prevBox: faces ? still.box : undefined });
      still.box = (a === null || a === 'hold_still') && faces?.length === 1 ? faces[0]!.boundingBox : null;
      return a;
    },
    async grab() {
      sizeTo();
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
      if (!blob) throw new Error('frame capture failed');
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(bin);
    },
    stop() {
      stopped = true;
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      mp?.close();
      mp = null;
    },
  };
}
