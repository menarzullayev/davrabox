// Phones: Chromium (Chrome and the Android WebView) releases the camera when the app or tab goes to the background, and
// livekit-client turns the camera track off 5 s after the page is hidden. Others would keep seeing the last frame,
// frozen, with nothing to tell them why. So when the SDK has turned the picture off for the background, the camera is
// muted (others see the avatar) and switched back on when the page is visible again. Desktops are not touched: the SDK
// keeps their camera running when hidden. Audio is not affected (the Android app keeps it going, decision 123).
interface BackgroundAwareTrack {
  handleAppVisibilityChanged: () => Promise<void>;
  readonly isInBackground: boolean;
  readonly isMuted: boolean;
  readonly mediaStreamTrack: MediaStreamTrack | undefined;
  mute: () => Promise<unknown>;
  unmute: () => Promise<unknown>;
}
const wrapped = new WeakSet<object>();

export function pauseCameraInBackground(track: unknown): void {
  const t = track as BackgroundAwareTrack | undefined;
  if (!t || typeof t.handleAppVisibilityChanged !== 'function' || wrapped.has(t)) return;
  wrapped.add(t);
  const original = t.handleAppVisibilityChanged.bind(t);
  let pausedByUs = false;
  t.handleAppVisibilityChanged = async () => {
    await original();
    try {
      // The SDK switched the picture off: that only happens on phones, in the background.
      if (t.isInBackground && !t.isMuted && t.mediaStreamTrack && !t.mediaStreamTrack.enabled) {
        pausedByUs = true;
        await t.mute();
      } else if (!t.isInBackground && pausedByUs) {
        pausedByUs = false;
        await t.unmute(); // re-acquires the camera the browser released
      }
    } catch {
      /* the camera comes back with the person's own camera button */
    }
  };
}
