import { describe, expect, it } from 'vitest';
import { nextCameraId, shouldMirror } from './DevicesPage';

describe('shouldMirror', () => {
  it('mirrors the front camera and webcams when the person wants it, never the back camera', () => {
    expect(shouldMirror('user', true)).toBe(true);
    expect(shouldMirror(undefined, true)).toBe(true);
    expect(shouldMirror('user', false)).toBe(false);
    expect(shouldMirror('environment', true)).toBe(false);
    expect(shouldMirror('environment', false)).toBe(false);
  });
});

describe('nextCameraId (Flip)', () => {
  it('cycles through the cameras and offers nothing with fewer than two', () => {
    expect(nextCameraId(['f', 'b'], 'f')).toBe('b');
    expect(nextCameraId(['f', 'b'], 'b')).toBe('f');
    expect(nextCameraId(['a', 'b', 'c'], 'c')).toBe('a');
    expect(nextCameraId(['a'], 'a')).toBeNull();
    expect(nextCameraId([], '')).toBeNull();
  });
});
