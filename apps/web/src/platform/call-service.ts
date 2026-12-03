// Android shell (Capacitor): tells the app that a call is on, so it keeps the microphone and the camera working while the app
// is in the background or the screen is off (CallServicePlugin.java, decision 123). Outside the shell, or in an older shell
// without the plugin, this does nothing. Nothing from the page is sent: the shell decides what to keep alive itself.
import { isCapacitorShell } from './capacitor';

interface CallServicePlugin {
  start?: () => unknown;
  stop?: () => unknown;
}
export interface CallServiceWindow {
  Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { CallService?: CallServicePlugin } };
}

const current = (): CallServiceWindow | undefined => (typeof window === 'undefined' ? undefined : (window as unknown as CallServiceWindow));

function send(method: 'start' | 'stop', win: CallServiceWindow | undefined): void {
  if (!win || !isCapacitorShell(win)) return;
  try {
    const r = win.Capacitor?.Plugins?.CallService?.[method]?.();
    if (r && typeof (r as Promise<unknown>).catch === 'function') void (r as Promise<unknown>).catch(() => undefined);
  } catch {
    /* an older shell without the plugin: the call works as before, only not in the background */
  }
}

export const startCallService = (win: CallServiceWindow | undefined = current()): void => send('start', win);
export const stopCallService = (win: CallServiceWindow | undefined = current()): void => send('stop', win);

interface BackgroundAwareTrack {
  handleAppVisibilityChanged: () => Promise<void>;
  readonly isMuted: boolean;
  readonly mediaStreamTrack: MediaStreamTrack;
}
const kept = new WeakSet<object>();

/**
 * livekit-client turns a phone's camera track off 5 s after the page is hidden (LocalVideoTrack.handleAppVisibilityChanged).
 * In the Android app the owner chose that the camera keeps going with the screen off (decision 123), so after the SDK's
 * own handling the picture is switched back on, unless the person turned the camera off. Browsers keep the SDK default.
 */
export function keepCameraInBackground(track: unknown, win: CallServiceWindow | undefined = current()): void {
  const t = track as BackgroundAwareTrack | undefined;
  if (!t || typeof t.handleAppVisibilityChanged !== 'function' || kept.has(t) || !win || !isCapacitorShell(win)) return;
  kept.add(t);
  const original = t.handleAppVisibilityChanged.bind(t);
  t.handleAppVisibilityChanged = async () => {
    await original();
    if (!t.isMuted && t.mediaStreamTrack) t.mediaStreamTrack.enabled = true;
  };
}
