import { describe, expect, it, vi } from 'vitest';
import { pauseCameraInBackground } from './background-camera';

// A stand-in for livekit-client's LocalVideoTrack: `phone` decides whether its visibility handler turns the picture off.
function fakeTrack(phone: boolean) {
  const mst = { enabled: true };
  const t = {
    isInBackground: false,
    isMuted: false,
    mediaStreamTrack: mst,
    mute: vi.fn(async () => {
      t.isMuted = true;
    }),
    unmute: vi.fn(async () => {
      t.isMuted = false;
      mst.enabled = true;
    }),
    handleAppVisibilityChanged: vi.fn(async () => {
      if (phone && t.isInBackground) mst.enabled = false;
    }),
  };
  return t;
}

describe('camera of a phone in the background', () => {
  it('is muted while the page is hidden and comes back when it is visible again', async () => {
    const t = fakeTrack(true);
    pauseCameraInBackground(t);
    t.isInBackground = true;
    await t.handleAppVisibilityChanged();
    expect(t.mute).toHaveBeenCalledTimes(1);
    t.isInBackground = false;
    await t.handleAppVisibilityChanged();
    expect(t.unmute).toHaveBeenCalledTimes(1);
    expect(t.isMuted).toBe(false);
  });

  it('a camera the person had turned off stays off after returning', async () => {
    const t = fakeTrack(true);
    t.isMuted = true;
    pauseCameraInBackground(t);
    t.isInBackground = true;
    await t.handleAppVisibilityChanged();
    t.isInBackground = false;
    await t.handleAppVisibilityChanged();
    expect(t.mute).not.toHaveBeenCalled();
    expect(t.unmute).not.toHaveBeenCalled();
  });

  it('a desktop camera keeps running when the tab is hidden; wrapping twice changes nothing', async () => {
    const t = fakeTrack(false);
    pauseCameraInBackground(t);
    const once = t.handleAppVisibilityChanged;
    pauseCameraInBackground(t);
    expect(t.handleAppVisibilityChanged).toBe(once);
    t.isInBackground = true;
    await t.handleAppVisibilityChanged();
    expect(t.mute).not.toHaveBeenCalled();
    expect(() => pauseCameraInBackground(undefined)).not.toThrow();
  });
});
