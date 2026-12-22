// One position fix for a check-in. In the Android shell the LocationCheck plugin answers (it also knows whether the position
// comes from a mock provider); in a browser it is navigator.geolocation (mock is unknown, null) and the server decides.
import { isCapacitorShell } from '../platform/capacitor';

export interface Fix {
  lat: number;
  lng: number;
  accuracy_m: number;
  mock: boolean | null;
  source: 'android' | 'browser' | 'desktop';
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
const TIMEOUT_MS = 20_000;

/** A browser on a computer (no phone or tablet in its user agent): such a check-in is "desktop" to the server, which applies the office-network rule. */
export function isComputerBrowser(ua: string = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  return !/Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(ua);
}

export async function getFix(win: Env | undefined = typeof window === 'undefined' ? undefined : (window as unknown as Env), geo: Geolocation | undefined = typeof navigator === 'undefined' ? undefined : navigator.geolocation, computer: boolean = isComputerBrowser()): Promise<Fix> {
  const plugin = win && isCapacitorShell(win) ? win.Capacitor?.Plugins?.LocationCheck : undefined;
  if (plugin?.getLocation) {
    try {
      const r = await plugin.getLocation();
      return { lat: r.lat, lng: r.lng, accuracy_m: r.accuracy, mock: r.mock, source: 'android' };
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      const codes: Record<string, LocationFailure> = { permission_denied: 'permission_denied', approximate_only: 'approximate', location_disabled: 'disabled', timeout: 'timeout' };
      throw new LocationError(codes[m] ?? 'unavailable');
    }
  }
  if (!geo) throw new LocationError('unsupported');
  return new Promise<Fix>((resolve, reject) => {
    geo.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy_m: p.coords.accuracy, mock: null, source: computer ? 'desktop' : 'browser' }),
      (e) => reject(new LocationError(e.code === 1 ? 'permission_denied' : e.code === 3 ? 'timeout' : 'unavailable')),
      { enableHighAccuracy: true, timeout: TIMEOUT_MS, maximumAge: 0 },
    );
  });
}
