import { describe, expect, it } from 'vitest';
import { isOffScreen, parseWindowState, restoreBounds } from '../src/window-state';

const laptop = { workArea: { x: 0, y: 0, width: 1536, height: 824 } }; // 1920x1080 at 125%
const right = { workArea: { x: 1536, y: -200, width: 2560, height: 1400 } }; // external monitor, offset upwards

describe('window state', () => {
  it('parses a saved state and rejects garbage', () => {
    expect(parseWindowState('{"x":10.4,"y":20,"width":1200,"height":700,"maximized":true}')).toEqual({ x: 10, y: 20, width: 1200, height: 700, maximized: true });
    for (const bad of [undefined, '', 'null', '[]', '{"x":1}', '{"x":"1","y":0,"width":900,"height":600}', '{"x":0,"y":0,"width":-5,"height":600}', '{"x":0,"y":0,"width":1e9,"height":600}']) {
      expect(parseWindowState(bad)).toBeNull();
    }
  });
  it('restores on the monitor it was on, including one left or above the primary', () => {
    expect(restoreBounds({ x: 1800, y: -100, width: 1400, height: 900, maximized: false }, [laptop, right])).toEqual({ x: 1800, y: -100, width: 1400, height: 900 });
  });
  it('drops the place when that monitor is gone', () => {
    expect(restoreBounds({ x: 1800, y: -100, width: 1400, height: 900, maximized: false }, [laptop])).toBeNull();
  });
  it('shrinks and moves a window that no longer fits the work area', () => {
    expect(restoreBounds({ x: 1000, y: 300, width: 1900, height: 1000, maximized: false }, [laptop])).toEqual({ x: 0, y: 0, width: 1536, height: 824 });
  });
  it('keeps the minimum size where the screen allows it', () => {
    expect(restoreBounds({ x: 10, y: 10, width: 300, height: 200, maximized: false }, [laptop])).toEqual({ x: 10, y: 10, width: 800, height: 560 });
  });
  it('drops a window whose title bar is above the top of every screen', () => {
    expect(restoreBounds({ x: 100, y: -500, width: 1000, height: 600, maximized: false }, [laptop])).toBeNull();
  });
  it('returns null without a saved state', () => expect(restoreBounds(null, [laptop])).toBeNull());
  it('detects a window left on an unplugged monitor', () => {
    expect(isOffScreen({ x: 2000, y: 0, width: 1200, height: 800 }, [laptop])).toBe(true);
    expect(isOffScreen({ x: 100, y: 50, width: 1200, height: 700 }, [laptop])).toBe(false);
  });
});
