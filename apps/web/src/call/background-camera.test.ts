import { describe, expect, it, vi } from 'vitest';
import { pauseCameraInBackground } from './background-camera';

// A stand-in for the page: visibility plus its event.
function fakeDoc() {
  const target = new EventTarget() as EventTarget & { visibilityState: 'visible' | 'hidden'; show: (v: 'visible' | 'hidden') => void };
  target.visibilityState = 'visible';
  target.show = (v) => {
    target.visibilityState = v;
    target.dispatchEvent(new Event('visibilitychange'));
  };
  return target;
}

// A stand-in for livekit-client's LocalVideoTrack: `phone` decides whether its visibility handler turns the picture off.
// Like the SDK, it stops hearing about visibility once muted (its <video> is gone, so it is detached).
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

// What the SDK does 5 s after the page is hidden (only while the track is attached, i.e. not muted).
async function sdkHides(t: ReturnType<typeof fakeTrack>, doc: ReturnType<typeof fakeDoc>) {
  doc.show('hidden');
  t.isInBackground = true;
  if (!t.isMuted) await t.handleAppVisibilityChanged();
}

describe('camera of a phone in the background', () => {
  it('is muted while the page is hidden and comes back when it is visible again, without the SDK hearing it', async () => {
    const t = fakeTrack(true);
    const doc = fakeDoc();
    pauseCameraInBackground(t, doc as unknown as Document);
    await sdkHides(t, doc);
    expect(t.mute).toHaveBeenCalledTimes(1);
    t.isInBackground = false;
    doc.show('visible'); // the SDK's own handler is not called: the muted camera has no <video>
    await vi.waitFor(() => expect(t.unmute).toHaveBeenCalledTimes(1));
    expect(t.isMuted).toBe(false);
  });

  it('a camera the person had turned off stays off after returning', async () => {
    const t = fakeTrack(true);
    t.isMuted = true;
    const doc = fakeDoc();
    pauseCameraInBackground(t, doc as unknown as Document);
    t.isInBackground = true;
    await t.handleAppVisibilityChanged();
    doc.show('hidden');
    doc.show('visible');
    expect(t.mute).not.toHaveBeenCalled();
    expect(t.unmute).not.toHaveBeenCalled();
  });

  it('after the call ends (stop function) a later return never turns the camera on', async () => {
    const t = fakeTrack(true);
    const doc = fakeDoc();
    const stop = pauseCameraInBackground(t, doc as unknown as Document);
    await sdkHides(t, doc);
    stop();
    doc.show('visible');
    expect(t.unmute).not.toHaveBeenCalled();
  });

  it('a desktop camera keeps running when the tab is hidden; wrapping twice changes nothing', async () => {
    const t = fakeTrack(false);
    const doc = fakeDoc();
    pauseCameraInBackground(t, doc as unknown as Document);
    const once = t.handleAppVisibilityChanged;
    pauseCameraInBackground(t, doc as unknown as Document);
    expect(t.handleAppVisibilityChanged).toBe(once);
    await sdkHides(t, doc);
    doc.show('visible');
    expect(t.mute).not.toHaveBeenCalled();
    expect(t.unmute).not.toHaveBeenCalled();
    expect(() => pauseCameraInBackground(undefined)).not.toThrow();
  });

  it('a track stopped and published again is wrapped afresh, once (not on top of the old wrapper)', async () => {
    const t = fakeTrack(true);
    const sdk = t.handleAppVisibilityChanged;
    const doc = fakeDoc();
    const stop = pauseCameraInBackground(t, doc as unknown as Document);
    expect(t.handleAppVisibilityChanged).not.toBe(sdk);
    stop();
    expect(t.handleAppVisibilityChanged).toBe(sdk); // the SDK's own handler is back
    pauseCameraInBackground(t, doc as unknown as Document);
    await sdkHides(t, doc);
    expect(t.mute).toHaveBeenCalledTimes(1);
    expect(sdk).toHaveBeenCalledTimes(1);
  });
});
