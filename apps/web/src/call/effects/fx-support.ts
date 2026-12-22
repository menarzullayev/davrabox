import { lowLightSupported } from './lowlight';

/*
 * What the browser can do for camera effects, probed without loading the effects themselves: camera-fx.ts pulls in
 * @livekit/track-processors and MediaPipe (~45 kB gzip), which the call screen now loads only when an effect is switched
 * on. The checks mirror the library's own (@livekit/track-processors 0.9: BackgroundProcessor.isSupported and
 * ProcessorWrapper.isSupported); fx-support.test.ts keeps them in step.
 */
export function processorSupported(): boolean {
  const hasStreamProcessor = 'MediaStreamTrackGenerator' in globalThis && 'MediaStreamTrackProcessor' in globalThis;
  const hasFallback = typeof HTMLCanvasElement !== 'undefined' && 'VideoFrame' in globalThis && 'captureStream' in HTMLCanvasElement.prototype;
  return hasStreamProcessor || hasFallback;
}

export function backgroundSupported(): boolean {
  return (
    processorSupported() &&
    'OffscreenCanvas' in globalThis &&
    'VideoFrame' in globalThis &&
    'createImageBitmap' in globalThis &&
    !!document.createElement('canvas').getContext('webgl2')
  );
}

export const cameraFxSupport = () => ({ background: backgroundSupported(), lowLight: lowLightSupported() && processorSupported() });
