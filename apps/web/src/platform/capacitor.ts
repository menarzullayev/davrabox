// Detection of the Android (Capacitor) shell. The shell injects `window.Capacitor` into the hosted web client.
// Pure and DOM-free apart from the optional `win` argument, so it can be tested.
import type { Lang } from '../i18n';
import { t } from '../i18n';

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
}

export function isCapacitorShell(win: { Capacitor?: CapacitorGlobal } | undefined = typeof window === 'undefined' ? undefined : (window as unknown as { Capacitor?: CapacitorGlobal })): boolean {
  const cap = win?.Capacitor;
  if (!cap) return false;
  return typeof cap.isNativePlatform === 'function' ? cap.isNativePlatform() === true : true;
}

/** The installed apps (Android, Windows, macOS): they have no use for the landing page, so "/" is always the application there. */
export function isInstalledApp(win: unknown = typeof window === 'undefined' ? undefined : window): boolean {
  const w = win as { Capacitor?: CapacitorGlobal; davraDesktop?: { isDesktop?: boolean } } | undefined;
  return isCapacitorShell(w) || w?.davraDesktop !== undefined;
}

/** The desktop app's window object (apps/desktop/src/preload.ts), or undefined in a browser. */
export function desktopShell(win: unknown = typeof window === 'undefined' ? undefined : window): { isDesktop?: boolean; platform?: string } | undefined {
  return (win as { davraDesktop?: { isDesktop?: boolean; platform?: string } } | undefined)?.davraDesktop;
}

/** Shown when camera or microphone access fails. In the app the user must enable it in Android settings. */
export function mediaErrorText(lang: Lang, win?: Parameters<typeof isCapacitorShell>[0], err?: unknown): string {
  // NotReadableError / AbortError: the device exists and is allowed but could not start (another app or another open stream
  // holds it). Telling the person "access was denied" sent them to settings that were already right (device test 2026-12-02).
  if (isBusyError(err)) return t(lang, 'errMediaBusy');
  // No device at all (a desktop without a webcam or microphone): "access was denied" sent people to settings that were fine.
  if (isMissingError(err)) return t(lang, 'errMediaNone');
  return t(lang, isCapacitorShell(win) ? 'errMediaApp' : 'errMedia');
}

export function isMissingError(err: unknown): boolean {
  const n = typeof err === 'object' && err !== null ? (err as { name?: unknown }).name : undefined;
  return n === 'NotFoundError' || n === 'DevicesNotFoundError' || n === 'OverconstrainedError';
}

export function isBusyError(err: unknown): boolean {
  const n = typeof err === 'object' && err !== null ? (err as { name?: unknown }).name : undefined;
  return n === 'NotReadableError' || n === 'AbortError' || n === 'TrackStartError';
}
