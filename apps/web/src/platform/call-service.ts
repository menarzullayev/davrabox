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
