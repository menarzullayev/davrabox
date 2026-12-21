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

/** Returns a stop function: call it when the camera is unpublished or the call ends, so a later return never turns the camera on. */
export function pauseCameraInBackground(track: unknown, doc: Document | undefined = typeof document === 'undefined' ? undefined : document): () => void {
  const t = track as BackgroundAwareTrack | undefined;
  if (!t || typeof t.handleAppVisibilityChanged !== 'function' || wrapped.has(t)) return () => undefined;
  wrapped.add(t);
  const prior = t.handleAppVisibilityChanged;
  const original = prior.bind(t);
  let pausedByUs = false;
  const ours = async () => {
    await original();
    // The SDK switched the picture off: that only happens on phones, in the background.
    if (t.isInBackground && !t.isMuted && t.mediaStreamTrack && !t.mediaStreamTrack.enabled) {
      pausedByUs = true;
      await t.mute().catch((e: unknown) => console.warn('camera pause failed', e));
    }
  };
  t.handleAppVisibilityChanged = ours;
  // The way back is watched here, not through the SDK: a muted camera has no <video>, and the SDK only listens for
  // visibility while its track is attached to one, so it would never hear that the page is visible again.
  const onVisibility = () => {
    if (doc?.visibilityState !== 'visible' || !pausedByUs) return;
    pausedByUs = false;
    void t.unmute().catch((e: unknown) => console.warn('camera resume failed', e)); // re-acquires the camera the browser released
  };
  doc?.addEventListener('visibilitychange', onVisibility);
  // Stopping undoes everything, so the same track published again is wrapped afresh (never twice).
  return () => {
    pausedByUs = false;
    doc?.removeEventListener('visibilitychange', onVisibility);
    if (t.handleAppVisibilityChanged === ours) t.handleAppVisibilityChanged = prior;
    wrapped.delete(t);
  };
}
