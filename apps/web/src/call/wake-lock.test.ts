// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepScreenOn } from './wake-lock';

const settle = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => void Reflect.deleteProperty(navigator, 'wakeLock'));

describe('screen during a call', () => {
  it('is kept on, asked for again when the page comes back, and released at the end', async () => {
    const release = vi.fn(async () => undefined);
    const request = vi.fn(async () => ({ release }));
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    const stop = keepScreenOn();
    await settle();
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(request).toHaveBeenCalledTimes(2);
    stop();
    expect(release).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('changes nothing where the browser has no such thing, or refuses', async () => {
    expect(() => keepScreenOn()()).not.toThrow();
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => Promise.reject(new Error('battery')) }, configurable: true });
    const stop = keepScreenOn();
    await settle();
    expect(stop).not.toThrow();
  });
});
