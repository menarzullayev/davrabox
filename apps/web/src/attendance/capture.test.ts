import { describe, expect, it, vi } from 'vitest';
import { captureSequence, CaptureError, GIVE_UP_MS, type CaptureEnv } from './capture';
import { assess, blazeKps, BRIGHT_ABOVE, createDetector, DARK_BELOW, estimatePose, meanLuma, poseIssue, type Point } from './face-guide';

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

describe('head pose guidance (unmirrored frames, left/right = the person\'s own side)', () => {
  // Eyes 40 px apart; nose_dx moves the nose sideways in IMAGE pixels, nose_y is its place between eye line (0) and mouth (1).
  const kps = (noseDx: number, noseY = 0.6) => ({ eyes: [{ x: 80, y: 100 }, { x: 120, y: 100 }] as [Point, Point], nose: { x: 100 + noseDx, y: 100 + 40 * noseY }, mouth: { x: 100, y: 140 } });
  it('estimates yaw in image terms', () => {
    expect(estimatePose(kps(0)).yaw).toBeCloseTo(0);
    expect(estimatePose(kps(10)).yaw).toBeGreaterThan(20); // nose toward image right
  });
  it('a turn to the person\'s own left puts the nose on the image right', () => {
    expect(poseIssue('left', kps(12))).toBeNull();
    expect(poseIssue('right', kps(12))).toBe('turn_more');
    expect(poseIssue('right', kps(-12))).toBeNull();
    expect(poseIssue('left', kps(3))).toBe('turn_more'); // too small a turn
  });
  it('front needs a straight head, up needs the chin raised', () => {
    expect(poseIssue('front', kps(0))).toBeNull();
    expect(poseIssue('front', kps(12))).toBe('look_straight');
    expect(poseIssue('up', kps(0, 0.3))).toBeNull();
    expect(poseIssue('up', kps(0))).toBe('turn_more');
  });
  it('assess checks the pose, then that the face has stopped moving', () => {
    const face = (x: number, noseDx = 0) => ({ boundingBox: { x, y: 50, width: 200, height: 200 }, kps: kps(noseDx) });
    const base = { frameWidth: 640, luma: 120, front: true, item: 'front' };
    expect(assess({ ...base, faces: [face(100, 12)], prevBox: null })).toBe('look_straight');
    expect(assess({ ...base, faces: [face(100)], prevBox: null })).toBe('hold_still'); // first good sight
    expect(assess({ ...base, faces: [face(160)], prevBox: face(100).boundingBox })).toBe('hold_still'); // still moving
    expect(assess({ ...base, faces: [face(104)], prevBox: face(100).boundingBox })).toBeNull();
    expect(assess({ ...base, faces: [{ boundingBox: face(100).boundingBox }] })).toBeNull(); // no landmarks: size and count only
  });
  it('BlazeFace keypoints become image-side landmarks in pixels', () => {
    const k = blazeKps([{ x: 0.6, y: 0.4 }, { x: 0.4, y: 0.4 }, { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.6 }], 640, 480)!;
    expect(k.eyes[0].x).toBeCloseTo(256);
    expect(k.eyes[1].x).toBeCloseTo(384);
    expect(k.nose).toEqual({ x: 320, y: 240 });
    expect(blazeKps(undefined, 640, 480)).toBeUndefined();
  });
  it('native FaceDetector landmarks are adapted', async () => {
    class FD {
      async detect() {
        return [{ boundingBox: { x: 0, y: 0, width: 10, height: 10 }, landmarks: [
          { type: 'eye', locations: [{ x: 6, y: 4 }] }, { type: 'eye', locations: [{ x: 2, y: 4 }] },
          { type: 'nose', locations: [{ x: 4, y: 6 }] }, { type: 'mouth', locations: [{ x: 3, y: 8 }, { x: 5, y: 8 }] },
        ] }];
      }
    }
    const d = createDetector({ FaceDetector: FD as never })!;
    const [f] = await d.detect({} as HTMLVideoElement);
    expect(f!.kps).toEqual({ eyes: [{ x: 2, y: 4 }, { x: 6, y: 4 }], nose: { x: 4, y: 6 }, mouth: { x: 4, y: 8 } });
  });
});
