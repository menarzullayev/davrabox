import { describe, expect, it, vi } from 'vitest';
import { startCallService, stopCallService } from './call-service';

const shell = (CallService?: { start?: () => unknown; stop?: () => unknown }, native = true) => ({ Capacitor: { isNativePlatform: () => native, Plugins: { CallService } } });

describe('call service bridge (decision 123)', () => {
  it('starts and stops the Android call service, sending nothing from the page', () => {
    const start = vi.fn(async () => undefined);
    const stop = vi.fn(async () => undefined);
    startCallService(shell({ start, stop }));
    stopCallService(shell({ start, stop }));
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('does nothing in a browser, in an older shell without the plugin, or without a window', () => {
    const start = vi.fn();
    startCallService(shell({ start }, false));
    expect(start).not.toHaveBeenCalled();
    expect(() => startCallService(shell(undefined))).not.toThrow();
    expect(() => stopCallService(undefined)).not.toThrow();
  });

  it('a failing plugin never breaks the call', async () => {
    const start = vi.fn(() => Promise.reject(new Error('no service')));
    const stop = vi.fn(() => {
      throw new Error('gone');
    });
    expect(() => startCallService(shell({ start, stop }))).not.toThrow();
    expect(() => stopCallService(shell({ start, stop }))).not.toThrow();
    await Promise.resolve();
  });
});

