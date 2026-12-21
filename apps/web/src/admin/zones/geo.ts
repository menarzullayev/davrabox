// Pure helpers for the office-zone picker: radius bounds, the slider's scale, coordinate text, the browser's geolocation
// and the OpenStreetMap address search. Kept apart from the map (ZoneMap.tsx) so they are tested without Leaflet.

/** The API's bounds for a zone radius, in metres (apps/api attendance zones DTO). */
export const RADIUS_MIN = 20;
export const RADIUS_MAX = 5000;
/** Where a new zone's map opens before a point is chosen: central Tashkent. */
export const DEFAULT_CENTER = { lat: 41.3111, lng: 69.2797 } as const;
/** Steps of the radius slider; its scale is logarithmic so 20-200 m is as easy to set as 1-5 km. */
export const SLIDER_STEPS = 1000;

export interface Point {
  lat: number;
  lng: number;
}

/** A whole number of metres inside the API's bounds; anything unreadable becomes the minimum. */
export function clampRadius(m: number): number {
  if (!Number.isFinite(m)) return RADIUS_MIN;
  return Math.min(RADIUS_MAX, Math.max(RADIUS_MIN, Math.round(m)));
}

/** Rounds to a step that reads well at that size: 5 m below 100, 10 m below 1000, 50 m above. */
function niceRadius(m: number): number {
  const step = m < 100 ? 5 : m < 1000 ? 10 : 50;
  return clampRadius(Math.round(m / step) * step);
}

/** Slider position (0…SLIDER_STEPS) → radius in metres. */
export function sliderToRadius(pos: number): number {
  const p = Math.min(SLIDER_STEPS, Math.max(0, pos)) / SLIDER_STEPS;
  if (p === 0) return RADIUS_MIN;
  if (p === 1) return RADIUS_MAX;
  return niceRadius(RADIUS_MIN * Math.pow(RADIUS_MAX / RADIUS_MIN, p));
}

/** Radius in metres → slider position (0…SLIDER_STEPS). */
export function radiusToSlider(m: number): number {
  const r = clampRadius(m);
  return Math.round((Math.log(r / RADIUS_MIN) / Math.log(RADIUS_MAX / RADIUS_MIN)) * SLIDER_STEPS);
}

/** Six decimals is about 10 cm: plenty for a zone, short enough to read and type. */
export function coordText(n: number): string {
  return String(Math.round(n * 1e6) / 1e6);
}

/** The field text as a coordinate, or null when it is empty, not a number or out of range. */
export function readPoint(lat: string, lng: string): Point | null {
  if (lat.trim() === '' || lng.trim() === '') return null;
  const a = Number(lat);
  const b = Number(lng);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < -90 || a > 90 || b < -180 || b > 180) return null;
  return { lat: a, lng: b };
}

export type LocateResult = { ok: true; point: Point; accuracyM: number } | { ok: false; reason: 'denied' | 'unavailable' | 'unsupported' };

/** One fresh, high-accuracy reading of this device's position. Never rejects. */
export function locate(geo: Geolocation | undefined = typeof navigator === 'undefined' ? undefined : navigator.geolocation): Promise<LocateResult> {
  if (!geo) return Promise.resolve({ ok: false, reason: 'unsupported' });
  return new Promise((resolve) => {
    geo.getCurrentPosition(
      (p) => resolve({ ok: true, point: { lat: p.coords.latitude, lng: p.coords.longitude }, accuracyM: Math.round(p.coords.accuracy) }),
      (e) => resolve({ ok: false, reason: e.code === 1 ? 'denied' : 'unavailable' }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

export interface Place extends Point {
  label: string;
}

/**
 * Nominatim (OpenStreetMap) address search. Its usage policy (operations.osmfoundation.org/policies/nominatim) allows
 * at most one request a second and forbids search-as-you-type, so this runs only when the admin presses Search, and
 * callers keep one second between requests (see searchGate). The page sends no Referer by default; this request sends
 * the origin so Nominatim can tell where it comes from, as the policy asks.
 */
export async function searchPlaces(q: string, lang: string, fetchFn: typeof fetch = fetch, signal?: AbortSignal): Promise<Place[]> {
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=${encodeURIComponent(q.trim())}&accept-language=${encodeURIComponent(lang)}`;
  const r = await fetchFn(url, { referrerPolicy: 'strict-origin-when-cross-origin', credentials: 'omit', signal, headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`nominatim ${r.status}`);
  const rows = (await r.json()) as Array<{ lat: string; lon: string; display_name: string }>;
  return rows
    .map((x) => ({ lat: Number(x.lat), lng: Number(x.lon), label: x.display_name }))
    .filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lng));
}

/** Milliseconds to wait before the next search may go out, keeping one second between requests. */
export function searchGate(lastAt: number, now: number): number {
  return Math.max(0, lastAt + 1000 - now);
}
