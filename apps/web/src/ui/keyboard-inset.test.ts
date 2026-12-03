// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { installKeyboardInset, keyboardInset } from './keyboard-inset';

describe('keyboard inset', () => {
  it('is the height the keyboard covers', () => {
    expect(keyboardInset(800, 480, 0)).toBe(320);
    expect(keyboardInset(800, 400, 40)).toBe(360);
  });

  it('is 0 when the browser already resized the layout, and for browser bars', () => {
    expect(keyboardInset(480, 480, 0)).toBe(0);
    expect(keyboardInset(800, 740, 0)).toBe(0);
  });

  it('publishes --kb-inset and --vvh and removes them again', () => {
    const listeners: Record<string, () => void> = {};
    const vv = { height: 500, offsetTop: 0, addEventListener: (n: string, f: () => void) => (listeners[n] = f), removeEventListener: () => undefined };
    const root = document.documentElement;
    const win = { visualViewport: vv, innerHeight: 800, document } as unknown as Window;
    const stop = installKeyboardInset(win);
    expect(root.style.getPropertyValue('--kb-inset')).toBe('300px');
    expect(root.style.getPropertyValue('--vvh')).toBe('500px');
    vv.height = 800;
    listeners['resize']!();
    expect(root.style.getPropertyValue('--kb-inset')).toBe('0px');
    stop();
    expect(root.style.getPropertyValue('--kb-inset')).toBe('');
  });

  it('does nothing where there is no visual viewport', () => {
    expect(installKeyboardInset({ visualViewport: null } as unknown as Window)).toBeTypeOf('function');
  });
});
