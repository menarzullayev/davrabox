// @vitest-environment jsdom
import { ProcessorWrapper, supportsBackgroundProcessors } from '@livekit/track-processors';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { backgroundSupported, processorSupported } from './fx-support';

// fx-support.ts copies the library's browser checks so the call screen can show the effect buttons without loading the
// library. These cases keep the copy in step with the installed version.
const GLOBALS = ['MediaStreamTrackGenerator', 'MediaStreamTrackProcessor', 'VideoFrame', 'OffscreenCanvas', 'createImageBitmap'] as const;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stub(present: readonly (typeof GLOBALS)[number][], webgl2: boolean, captureStream: boolean) {
  for (const g of GLOBALS) vi.stubGlobal(g, present.includes(g) ? function () {} : undefined);
  // vi.stubGlobal(undefined) leaves the name defined: delete it so `in globalThis` and `typeof` agree with a real browser.
  for (const g of GLOBALS) if (!present.includes(g)) delete (globalThis as Record<string, unknown>)[g];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue((webgl2 ? {} : null) as never);
  if (captureStream) Object.defineProperty(HTMLCanvasElement.prototype, 'captureStream', { value: () => null, configurable: true });
  else delete (HTMLCanvasElement.prototype as { captureStream?: unknown }).captureStream;
}

describe('camera effect support probe', () => {
  const cases: Array<[string, readonly (typeof GLOBALS)[number][], boolean, boolean]> = [
    ['nothing', [], false, false],
    ['insertable streams only', ['MediaStreamTrackGenerator', 'MediaStreamTrackProcessor'], false, false],
    ['canvas fallback without webgl2', ['VideoFrame', 'OffscreenCanvas', 'createImageBitmap'], false, true],
    ['everything (Chrome)', [...GLOBALS], true, true],
    ['canvas fallback with webgl2 (Safari)', ['VideoFrame', 'OffscreenCanvas', 'createImageBitmap'], true, true],
    ['no OffscreenCanvas', ['MediaStreamTrackGenerator', 'MediaStreamTrackProcessor', 'VideoFrame', 'createImageBitmap'], true, true],
  ];
  it.each(cases)('agrees with @livekit/track-processors: %s', (_, present, webgl2, capture) => {
    stub(present, webgl2, capture);
    expect(processorSupported()).toBe(ProcessorWrapper.isSupported);
    expect(backgroundSupported()).toBe(supportsBackgroundProcessors());
  });
});
