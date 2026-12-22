// Window position and size across restarts, safe on HiDPI and multi-monitor setups (no Electron import: unit-tested).
// Bounds are in Electron's device-independent pixels (DIP), so a 150% display needs no conversion here.

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface SavedWindowState extends Rect {
  maximized: boolean;
}
export interface DisplayArea {
  workArea: Rect;
}

/** At least this much of the title bar area must be on a screen, or the saved place is dropped. */
const MIN_VISIBLE = { width: 120, height: 40 };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Parses window-state.json; anything malformed is null (the window then opens centred at its default size). */
export function parseWindowState(raw: string | undefined): SavedWindowState | null {
  try {
    const v = JSON.parse(raw ?? '') as Record<string, unknown>;
    if (!v || typeof v !== 'object') return null;
    const { x, y, width, height, maximized } = v;
    if (!isNum(x) || !isNum(y) || !isNum(width) || !isNum(height)) return null;
    if (width <= 0 || height <= 0 || width > 20_000 || height > 20_000) return null;
    return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height), maximized: maximized === true };
  } catch {
    return null;
  }
}

function overlap(a: Rect, b: Rect): { width: number; height: number } {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return { width: Math.max(0, w), height: Math.max(0, h) };
}

/**
 * Where the window opens: the saved bounds when their top strip is still on a connected display (a monitor may have
 * been unplugged or rearranged), shrunk to fit that display's work area and never below the minimum size. Null = centre.
 */
export function restoreBounds(saved: SavedWindowState | null, displays: readonly DisplayArea[], min = { width: 800, height: 560 }): Rect | null {
  if (!saved) return null;
  const top: Rect = { x: saved.x, y: saved.y, width: saved.width, height: Math.min(saved.height, 48) };
  let best: DisplayArea | null = null;
  let bestArea = 0;
  for (const d of displays) {
    const o = overlap(top, d.workArea);
    const area = o.width * o.height;
    if (o.width >= Math.min(MIN_VISIBLE.width, saved.width) && o.height >= Math.min(MIN_VISIBLE.height, top.height) && area > bestArea) {
      best = d;
      bestArea = area;
    }
  }
  if (!best) return null;
  const wa = best.workArea;
  const width = Math.max(Math.min(saved.width, wa.width), Math.min(min.width, wa.width));
  const height = Math.max(Math.min(saved.height, wa.height), Math.min(min.height, wa.height));
  const x = Math.min(Math.max(saved.x, wa.x), wa.x + wa.width - width);
  const y = Math.min(Math.max(saved.y, wa.y), wa.y + wa.height - height);
  return { x, y, width, height };
}

/** True when the window's top strip is on no display any more (e.g. its monitor was unplugged): it must be moved back. */
export function isOffScreen(bounds: Rect, displays: readonly DisplayArea[]): boolean {
  return restoreBounds({ ...bounds, maximized: false }, displays, { width: 1, height: 1 }) === null;
}
