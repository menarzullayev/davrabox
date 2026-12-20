import { describe, expect, it, vi } from 'vitest';
import { captureSequence, CaptureError, GIVE_UP_MS, type CaptureEnv } from './capture';
import { assess, BRIGHT_ABOVE, createDetector, DARK_BELOW, meanLuma } from './face-guide';

const box = (width: number) => ({ boundingBox: { x: 0, y: 0, width, height: width } });

describe('assess', () => {
  it('no detector: unknown (timed capture), but darkness is still caught', () => {
    expect(assess({ faces: null, frameWidth: 640, luma: 120, front: true })).toBe('unknown');
    expect(assess({ faces: null, frameWidth: 640, luma: DARK_BELOW - 1, front: true })).toBe('too_dark');
    expect(assess({ faces: null, frameWidth: 640, luma: null, front: true })).toBe('unknown');
  });
  it('presence, count, size and light', () => {
    const f = { frameWidth: 640, luma: 120, front: true };
    expect(assess({ ...f, faces: [] })).toBe('no_face');
    expect(assess({ ...f, faces: [box(300), box(300)] })).toBe('many_faces');
    expect(assess({ ...f, faces: [box(60)] })).toBe('too_small');
    expect(assess({ ...f, faces: [box(300)] })).toBeNull();
    expect(assess({ ...f, faces: [box(300)], luma: BRIGHT_ABOVE + 1 })).toBe('too_bright');
  });
  it('a turned view is not held to the front size rule', () => {
    expect(assess({ faces: [box(60)], frameWidth: 640, luma: 120, front: false })).toBeNull();
  });
});
describe('helpers', () => {
  it('meanLuma of grey pixels', () => {
    expect(Math.round(meanLuma(new Uint8ClampedArray([100, 100, 100, 255, 200, 200, 200, 255])))).toBe(150);
    expect(meanLuma(new Uint8ClampedArray())).toBe(0);
  });
  it('createDetector: none without FaceDetector, none when it throws', () => {
    expect(createDetector({})).toBeNull();
    expect(createDetector({ FaceDetector: class { constructor() { throw new Error('no'); } } as never })).toBeNull();
  });
});

function env(over: Partial<CaptureEnv> = {}): CaptureEnv & { prompts: string[] } {
  const prompts: string[] = [];
  let n = 0;
  return { prompts, onPrompt: (item) => prompts.push(item), onHint: () => undefined, assess: async () => 'unknown', grab: async () => `frame${n++}`, sleep: async () => undefined, aborted: () => false, ...over };
}

describe('captureSequence', () => {
  it('takes one frame per item in order, prompting each', async () => {
    const e = env();
    expect(await captureSequence(['front', 'left', 'front'], e)).toEqual(['frame0', 'frame1', 'frame2']);
    expect(e.prompts).toEqual(['front', 'left', 'front']);
  });
  it('waits for a usable frame, hinting meanwhile', async () => {
    const answers = ['no_face', 'too_small', null] as const;
    let i = 0;
    const hints: unknown[] = [];
    const e = env({ assess: async () => answers[Math.min(i++, 2)]!, onHint: (h) => hints.push(h) });
    expect(await captureSequence(['front'], e)).toEqual(['frame0']);
    expect(hints).toEqual(['no_face', 'too_small', null]);
  });
  it('gives up with the issue when the frame stays unusable', async () => {
    const sleep = vi.fn(async () => undefined);
    await expect(captureSequence(['front'], env({ assess: async () => 'no_face', sleep }))).rejects.toMatchObject({ issue: 'no_face' });
    expect(sleep.mock.calls.length).toBeGreaterThan(GIVE_UP_MS / 250 - 1);
  });
  it('stops when the panel is gone', async () => {
    await expect(captureSequence(['front'], env({ aborted: () => true, assess: async () => null }))).rejects.toBeInstanceOf(CaptureError);
  });
});
