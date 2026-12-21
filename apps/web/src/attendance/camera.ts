import { assess, createDetector, meanLuma, type Assessment } from './face-guide';

export interface CameraSession {
  assess(item: string): Promise<Assessment>;
  /** One JPEG frame as base64 (no data: prefix), unmirrored. */
  grab(): Promise<string>;
  stop(): void;
}

const MAX_W = 640;

/** Opens the front camera into `video` (the preview) and returns what the capture needs. Throws what getUserMedia throws. */
export async function openCamera(video: HTMLVideoElement): Promise<CameraSession> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
  try {
    // The page may have gone while the permission prompt was open: then `video` is detached or missing and the stream must not leak.
    video.srcObject = stream;
    video.muted = true;
    await video.play().catch(() => undefined);
  } catch (e) {
    stream.getTracks().forEach((t) => t.stop());
    throw e;
  }
  const detector = createDetector();
  const canvas = document.createElement('canvas');
  const small = document.createElement('canvas');
  small.width = small.height = 32;
  const sizeTo = () => {
    const w = video.videoWidth || MAX_W;
    const h = video.videoHeight || Math.round((MAX_W * 3) / 4);
    const k = Math.min(1, MAX_W / w);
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
      const faces = detector ? await detector.detect(video).catch(() => null) : null;
      return assess({ faces, frameWidth: video.videoWidth, luma, front: item === 'front' });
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
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
}
