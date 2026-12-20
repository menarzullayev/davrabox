// One position fix for a check-in. In the Android shell the LocationCheck plugin answers (it also knows whether the position
// comes from a mock provider); in a browser it is navigator.geolocation (mock is unknown, null) and the server decides.
import { isCapacitorShell } from '../platform/capacitor';

export interface Fix {
  lat: number;
  lng: number;
  accuracy_m: number;
  mock: boolean | null;
  source: 'android' | 'browser';
}
export type LocationFailure = 'permission_denied' | 'unavailable' | 'timeout' | 'unsupported';
export class LocationError extends Error {
  constructor(public readonly code: LocationFailure) {
    super(code);
  }
}

interface Env {
  Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { LocationCheck?: { getLocation?: () => Promise<{ lat: number; lng: number; accuracy: number; mock: boolean }> } } };
}
const TIMEOUT_MS = 20_000;

export async function getFix(win: Env | undefined = typeof window === 'undefined' ? undefined : (window as unknown as Env), geo: Geolocation | undefined = typeof navigator === 'undefined' ? undefined : navigator.geolocation): Promise<Fix> {
  const plugin = win && isCapacitorShell(win) ? win.Capacitor?.Plugins?.LocationCheck : undefined;
  if (plugin?.getLocation) {
    try {
      const r = await plugin.getLocation();
      return { lat: r.lat, lng: r.lng, accuracy_m: r.accuracy, mock: r.mock, source: 'android' };
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      throw new LocationError(m === 'permission_denied' ? 'permission_denied' : m === 'timeout' ? 'timeout' : 'unavailable');
    }
  }
  if (!geo) throw new LocationError('unsupported');
  return new Promise<Fix>((resolve, reject) => {
    geo.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy_m: p.coords.accuracy, mock: null, source: 'browser' }),
      (e) => reject(new LocationError(e.code === 1 ? 'permission_denied' : e.code === 3 ? 'timeout' : 'unavailable')),
      { enableHighAccuracy: true, timeout: TIMEOUT_MS, maximumAge: 0 },
    );
  });
}
