// Camera and location permission for the check-in screen. In the Android shell the LocationCheck plugin answers (its built-in
// checkPermissions / requestPermissions with the aliases "location" and "camera", openAppSettings and openLocationSettings); in a browser the
// Permissions API is asked where it exists, and the real prompts come from getUserMedia and geolocation themselves.
// An older app build without the "camera" alias or the settings methods still works: the answer is then 'unknown' / false.
import { isCapacitorShell } from '../platform/capacitor';

export type PermState = 'granted' | 'prompt' | 'denied' | 'unknown';
export interface PermStatus {
  camera: PermState;
  location: PermState;
}
interface LocationCheckPlugin {
  checkPermissions?: () => Promise<Record<string, string>>;
  requestPermissions?: (o?: { permissions: string[] }) => Promise<Record<string, string>>;
  openAppSettings?: () => Promise<void>;
  openLocationSettings?: () => Promise<void>;
}
export interface PermEnv {
  Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { LocationCheck?: LocationCheckPlugin } };
}
type Query = (d: { name: string }) => Promise<{ state: string }>;

const win = (): PermEnv | undefined => (typeof window === 'undefined' ? undefined : (window as unknown as PermEnv));
const browserQuery = (): Query | undefined => {
  const p = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { permissions?: { query?: Query } }).permissions;
  return p?.query ? (d) => p.query!(d) : undefined;
};

function plugin(env: PermEnv | undefined): LocationCheckPlugin | undefined {
  return env && isCapacitorShell(env) ? env.Capacitor?.Plugins?.LocationCheck : undefined;
}

export function normState(v: string | undefined): PermState {
  if (v === 'granted') return 'granted';
  if (v === 'denied') return 'denied';
  if (typeof v === 'string' && v.startsWith('prompt')) return 'prompt';
  return 'unknown';
}

/** Where both permissions stand now, without asking the person anything. */
export async function checkPermissions(env: PermEnv | undefined = win(), query: Query | undefined = browserQuery()): Promise<PermStatus> {
  const p = plugin(env);
  if (p?.checkPermissions) {
    try {
      const r = await p.checkPermissions();
      return { camera: normState(r['camera']), location: normState(r['location']) };
    } catch {
      return { camera: 'unknown', location: 'unknown' };
    }
  }
  const one = async (name: string): Promise<PermState> => {
    if (!query) return 'unknown';
    try {
      return normState((await query({ name })).state);
    } catch {
      return 'unknown'; // Firefox and older Safari do not know "camera"
    }
  };
  return { camera: await one('camera'), location: await one('geolocation') };
}

/** Shows the system prompts (Android shell) right after the explanation; in a browser the flow itself prompts, so this only checks. */
export async function requestPermissions(env: PermEnv | undefined = win(), query: Query | undefined = browserQuery()): Promise<PermStatus> {
  const p = plugin(env);
  if (p?.requestPermissions) {
    try {
      const r = await p.requestPermissions({ permissions: ['camera', 'location'] });
      return { camera: normState(r['camera']), location: normState(r['location']) };
    } catch {
      // An app build without the "camera" alias: location alone; the WebView asks for the camera when it opens.
      try {
        const r = await p.requestPermissions({ permissions: ['location'] });
        return { camera: 'unknown', location: normState(r['location']) };
      } catch {
        return { camera: 'unknown', location: 'unknown' };
      }
    }
  }
  return checkPermissions(env, query);
}

/** Opens the system screen that fixes a refusal. False when the app build cannot (a browser, an older app). */
export async function openSettings(target: 'app' | 'location', env: PermEnv | undefined = win()): Promise<boolean> {
  const p = plugin(env);
  const open = target === 'location' ? p?.openLocationSettings : p?.openAppSettings;
  if (!open) return false;
  try {
    await open.call(p);
    return true;
  } catch {
    return false;
  }
}

/** True when the app can open settings for the person (the Android shell). */
export const canOpenSettings = (env: PermEnv | undefined = win()): boolean => Boolean(plugin(env));

const EXPLAINED_KEY = 'davra.checkin.explained';
/** The explanation screen is shown before the first check-in on a device, and again whenever a permission is not granted. */
export function wasExplained(): boolean {
  try {
    return localStorage.getItem(EXPLAINED_KEY) === '1';
  } catch {
    return false;
  }
}
export function markExplained(): void {
  try {
    localStorage.setItem(EXPLAINED_KEY, '1');
  } catch {
    /* storage unavailable: the explanation shows again next time */
  }
}
