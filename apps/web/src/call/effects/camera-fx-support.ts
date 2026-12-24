/**
 * The light half of the camera effects: the support probe and a loader for camera-fx.ts. The effects pull in
 * @livekit/track-processors and MediaPipe (about 200 KB of script), which are fetched only once someone turns an effect on.
 */
import type { LocalVideoTrack } from 'livekit-client';
import { lowLightSupported } from './lowlight';
import type { FxOptions } from './camera-fx';

/** ProcessorWrapper.isSupported of @livekit/track-processors (kept equal by camera-fx-support.test.ts). */
export function processorWrapperSupported(): boolean {
  const g = globalThis as unknown as Record<string, unknown>; // the insertable-streams classes are not in the DOM typings
  const streams = typeof g['MediaStreamTrackGenerator'] !== 'undefined' && typeof g['MediaStreamTrackProcessor'] !== 'undefined';
  const fallback = typeof HTMLCanvasElement !== 'undefined' && typeof VideoFrame !== 'undefined' && 'captureStream' in HTMLCanvasElement.prototype;
  return streams || fallback;
}

/** supportsBackgroundProcessors() of @livekit/track-processors (kept equal by camera-fx-support.test.ts). */
export function backgroundSupported(): boolean {
  const transformer =
    typeof OffscreenCanvas !== 'undefined' && typeof VideoFrame !== 'undefined' && typeof createImageBitmap !== 'undefined' && !!document.createElement('canvas').getContext('webgl2');
  return transformer && processorWrapperSupported();
}

export const cameraFxSupport = () => ({ background: backgroundSupported(), lowLight: lowLightSupported() && processorWrapperSupported() });

let loading: Promise<typeof import('./camera-fx')> | null = null;

/**
 * applyCameraFx of camera-fx.ts, loading that module on first use. With no effect on and the module never loaded there is
 * nothing of ours on the track, so nothing is fetched. Once a load has started every call goes through it, so the calls
 * still reach the processor in the order they were made.
 */
export async function applyCameraFx(track: LocalVideoTrack, opts: FxOptions): Promise<void> {
  const needed = opts.bg.kind !== 'none' || opts.lowLight;
  if (!needed && !loading) {
    if (track.getProcessor()) await track.stopProcessor();
    return;
  }
  loading ??= import('./camera-fx');
  const m = await loading.catch((e: unknown) => {
    loading = null; // a failed download is tried again next time
    throw e;
  });
  await m.applyCameraFx(track, opts);
}
