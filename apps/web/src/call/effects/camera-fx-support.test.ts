// @vitest-environment jsdom
// The light support probe must answer exactly like @livekit/track-processors (it stands in for it so that the library is
// not downloaded with the call screen), and applyCameraFx must load the effects only when one is on.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProcessorWrapper, supportsBackgroundProcessors } from '@livekit/track-processors';
import { backgroundSupported, processorWrapperSupported } from './camera-fx-support';

const realApply = vi.fn(async () => undefined);
vi.mock('./camera-fx', () => ({ applyCameraFx: realApply }));

const FEATURES = ['VideoFrame', 'OffscreenCanvas', 'createImageBitmap', 'MediaStreamTrackGenerator', 'MediaStreamTrackProcessor', 'captureStream', 'webgl2'] as const;

function stub(on: ReadonlySet<string>) {
  for (const f of ['VideoFrame', 'OffscreenCanvas', 'createImageBitmap', 'MediaStreamTrackGenerator', 'MediaStreamTrackProcessor']) vi.stubGlobal(f, on.has(f) ? function Fake() {} : undefined);
  const proto = HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
  if (on.has('captureStream')) proto['captureStream'] = () => null;
  else delete proto['captureStream'];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((kind: string) => (kind === 'webgl2' && on.has('webgl2') ? {} : null)) as never);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (HTMLCanvasElement.prototype as unknown as Record<string, unknown>)['captureStream'];
});

describe('camera effects support probe', () => {
  it('matches the library for every combination of browser features', () => {
    for (let mask = 0; mask < 1 << FEATURES.length; mask++) {
      const on = new Set(FEATURES.filter((_, i) => mask & (1 << i)));
      stub(on);
      expect([processorWrapperSupported(), backgroundSupported()], [...on].join(',')).toEqual([ProcessorWrapper.isSupported, supportsBackgroundProcessors()]);
    }
  });
});

describe('applyCameraFx loader', () => {
  const track = (processor: unknown) => ({ getProcessor: vi.fn(() => processor), stopProcessor: vi.fn(async () => undefined) });

  it('loads nothing while no effect is on, and still clears a processor left on the track', async () => {
    vi.resetModules();
    const { applyCameraFx } = await import('./camera-fx-support');
    const bare = track(undefined);
    await applyCameraFx(bare as never, { bg: { kind: 'none' }, lowLight: false });
    expect(bare.stopProcessor).not.toHaveBeenCalled();
    const left = track({});
    await applyCameraFx(left as never, { bg: { kind: 'none' }, lowLight: false });
    expect(left.stopProcessor).toHaveBeenCalledOnce();
    expect(realApply).not.toHaveBeenCalled();
  });

  it('loads the effects for the first effect and then passes every call through, in order', async () => {
    vi.resetModules();
    realApply.mockClear();
    const { applyCameraFx } = await import('./camera-fx-support');
    const t = track(undefined);
    const on = { bg: { kind: 'blur' } as const, lowLight: false };
    const off = { bg: { kind: 'none' } as const, lowLight: false };
    await Promise.all([applyCameraFx(t as never, on), applyCameraFx(t as never, off)]);
    expect(realApply.mock.calls.map((c) => (c as unknown[])[1])).toEqual([on, off]);
    expect(t.stopProcessor).not.toHaveBeenCalled(); // the "off" went to the loaded module, which owns the processor
  });
});
