import { describe, expect, it } from 'vitest';
import { crossOrientation } from './LiveMedia';

describe('crossOrientation', () => {
  it('shows a phone portrait camera whole in a landscape tile', () => {
    expect(crossOrientation(360, 640, 830, 467)).toBe(true);
  });
  it('shows a landscape camera whole in a portrait phone tile', () => {
    expect(crossOrientation(1280, 720, 680, 946)).toBe(true);
  });
  it('keeps cover when both have the same orientation', () => {
    expect(crossOrientation(1280, 720, 830, 467)).toBe(false);
    expect(crossOrientation(720, 1280, 680, 946)).toBe(false);
  });
  it('keeps cover in a near-square tile (the round self view) and before the size is known', () => {
    expect(crossOrientation(1280, 720, 134, 134)).toBe(false);
    expect(crossOrientation(0, 0, 830, 467)).toBe(false);
  });
});
