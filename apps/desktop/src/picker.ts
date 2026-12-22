// Screen picker helpers (no Electron import: unit-tested). The picker window itself is static/picker.html.

export interface RawSource {
  id: string; // "screen:<n>:0" or "window:<handle>:0"
  name: string;
  display_id?: string;
}
export interface PickerSource {
  id: string;
  kind: 'screen' | 'window';
  name: string;
}

/** Thumbnail size in physical pixels: sharp on HiDPI (scale 1.5 / 2) without sending huge images to the picker. */
export function thumbnailSize(scaleFactor: number): { width: number; height: number } {
  const s = Number.isFinite(scaleFactor) && scaleFactor > 0 ? Math.min(scaleFactor, 3) : 1;
  return { width: Math.round(320 * s), height: Math.round(180 * s) };
}

/**
 * What the picker lists: screens first (named "Screen 1", "Screen 2" in the person's language, since the system names
 * are English), then windows by name. The picker itself and windows without a title are left out.
 */
export function pickerSources(raw: readonly RawSource[], screenLabel: (n: number) => string, excludeIds: readonly string[] = []): PickerSource[] {
  const skip = new Set(excludeIds);
  const screens = raw.filter((s) => s.id.startsWith('screen:') && !skip.has(s.id));
  const windows = raw
    .filter((s) => s.id.startsWith('window:') && !skip.has(s.id) && s.name.trim() !== '')
    .sort((a, b) => a.name.localeCompare(b.name));
  return [
    ...screens.map((s, i) => ({ id: s.id, kind: 'screen' as const, name: screenLabel(i + 1) })),
    ...windows.map((s) => ({ id: s.id, kind: 'window' as const, name: s.name.trim().slice(0, 120) })),
  ];
}

/** The picker may only answer with one of the ids it was given (or null = cancel). */
export function chosenSource(answer: unknown, offered: readonly PickerSource[]): string | null {
  return typeof answer === 'string' && offered.some((s) => s.id === answer) ? answer : null;
}
