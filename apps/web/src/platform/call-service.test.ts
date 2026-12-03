import { describe, expect, it, vi } from 'vitest';
import { keepCameraInBackground, startCallService, stopCallService } from './call-service';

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

describe('camera in the background (decision 123)', () => {
  const track = (muted = false) => {
    const mst = { enabled: true };
    const t = {
      isMuted: muted,
      mediaStreamTrack: mst,
      // what livekit-client does on a phone 5 s after the page is hidden
      handleAppVisibilityChanged: vi.fn(async () => {
        mst.enabled = false;
      }),
    };
    return t;
  };

  it('in the Android app the camera picture is switched back on after the SDK turned it off', async () => {
    const t = track();
    keepCameraInBackground(t, shell({}));
    await t.handleAppVisibilityChanged();
    expect(t.mediaStreamTrack.enabled).toBe(true);
  });

  it('a camera the person turned off stays off', async () => {
    const t = track(true);
    keepCameraInBackground(t, shell({}));
    await t.handleAppVisibilityChanged();
    expect(t.mediaStreamTrack.enabled).toBe(false);
  });

  it('a browser keeps the SDK default, and wrapping twice changes nothing', async () => {
    const t = track();
    keepCameraInBackground(t, shell({}, false));
    await t.handleAppVisibilityChanged();
    expect(t.mediaStreamTrack.enabled).toBe(false);
    const u = track();
    keepCameraInBackground(u, shell({}));
    const once = u.handleAppVisibilityChanged;
    keepCameraInBackground(u, shell({}));
    expect(u.handleAppVisibilityChanged).toBe(once);
    expect(() => keepCameraInBackground(undefined, shell({}))).not.toThrow();
  });
});
