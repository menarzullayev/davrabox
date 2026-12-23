// One position fix for a check-in. In the Android shell the LocationCheck plugin answers (it also knows whether the position
// comes from a mock provider). A browser never checks in (owner decision 2026-12-23): its position is easily faked.
import { isCapacitorShell } from '../platform/capacitor';

export interface Fix {
  lat: number;
  lng: number;
  accuracy_m: number;
  mock: boolean;
  source: 'android';
}
/** disabled = the phone's location switch is off; approximate = Android 12+ gave only "Approximate" location (both Android shell only). */
export type LocationFailure = 'permission_denied' | 'approximate' | 'disabled' | 'unavailable' | 'timeout' | 'unsupported';
export class LocationError extends Error {
  constructor(public readonly code: LocationFailure) {
    super(code);
  }
}

interface Env {
  Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { LocationCheck?: { getLocation?: () => Promise<{ lat: number; lng: number; accuracy: number; mock: boolean }> } } };
}

/** Whether this device can check in: only the Android app can. The others are told what to do instead (AppOnlyNotice). */
export type CheckinDevice = 'ready' | 'update' | 'android' | 'iphone' | 'computer';
const own = (): Env | undefined => (typeof window === 'undefined' ? undefined : (window as unknown as Env));
export function checkinDevice(win: Env | undefined = own(), ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): CheckinDevice {
  if (win && isCapacitorShell(win)) return win.Capacitor?.Plugins?.LocationCheck?.getLocation ? 'ready' : 'update';
  if (/Android/i.test(ua)) return 'android';
  return /iPhone|iPad|iPod/i.test(ua) ? 'iphone' : 'computer';
}

export async function getFix(win: Env | undefined = own()): Promise<Fix> {
  const plugin = win && isCapacitorShell(win) ? win.Capacitor?.Plugins?.LocationCheck : undefined;
  if (!plugin?.getLocation) throw new LocationError('unsupported');
  try {
    const r = await plugin.getLocation();
    return { lat: r.lat, lng: r.lng, accuracy_m: r.accuracy, mock: r.mock, source: 'android' };
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    const codes: Record<string, LocationFailure> = { permission_denied: 'permission_denied', approximate_only: 'approximate', location_disabled: 'disabled', timeout: 'timeout' };
    throw new LocationError(codes[m] ?? 'unavailable');
  }
}
