import { dateText as langDateText } from '../ui/dates';
// The person's display choices from the profile (owner decision 2): time zone, date and time format. Defaults come from the
// browser (null = the device's own zone, the product's 24-hour clock and the language's date order). One small store, read by
// the formatting helpers, so every screen shows times the same way.
export interface DisplayChoices {
  timeZone: string | null;
  dateFormat: 'dmy' | 'mdy' | 'ymd' | null;
  timeFormat: '24h' | '12h' | null;
}

let current: DisplayChoices = { timeZone: null, dateFormat: null, timeFormat: null };
const listeners = new Set<() => void>();

export function setDisplay(d: Partial<DisplayChoices>): void {
  current = { ...current, ...d };
  for (const l of listeners) l();
}
export function getDisplay(): DisplayChoices {
  return current;
}
export function onDisplay(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The browser's own zone (the default the profile offers). */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function parts(d: Date, d2: DisplayChoices): Record<string, string> {
  const f = new Intl.DateTimeFormat('en-GB', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(d2.timeZone ? { timeZone: d2.timeZone } : {}),
  });
  const out: Record<string, string> = {};
  for (const p of f.formatToParts(d)) out[p.type] = p.value;
  return out;
}

/** The chosen zone when it is not the device's own, to be named beside a time field; null when there is nothing to explain. */
export function otherZone(): string | null {
  return current.timeZone && current.timeZone !== deviceTimeZone() ? current.timeZone : null;
}

/** `d` moved so that its local fields (getDate, getHours...) read as the wall clock of the chosen zone. For calendar fields only. */
export function zoned(d: Date): Date {
  if (!current.timeZone) return d;
  const p = parts(d, current);
  return new Date(Number(p['year']), Number(p['month']) - 1, Number(p['day']), Number(p['hour']), Number(p['minute']));
}

/** A moment as the date picker's `YYYY-MM-DDTHH:mm` text, in the chosen zone (the same one the lists show). */
export function toWall(d: Date): string {
  const p = parts(d, current);
  return `${p['year']}-${p['month']}-${p['day']}T${p['hour']}:${p['minute']}`;
}

/** The moment a picker text means in the chosen zone; null when it is not a real date there. */
export function fromWall(v: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (!m) return null;
  const [y, mo, da, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  let at: Date;
  if (!current.timeZone) at = new Date(y, mo - 1, da, h, mi);
  else {
    // The zone's offset is known only for a moment: start from the text read as UTC and correct twice (the second time for a clock change in between).
    const text = Date.UTC(y, mo - 1, da, h, mi);
    at = new Date(text);
    if (Number.isNaN(text)) return null;
    for (let i = 0; i < 2; i++) at = new Date(at.getTime() + text - Date.parse(`${toWall(at)}Z`));
  }
  return !Number.isNaN(at.getTime()) && toWall(at) === v ? at : null;
}

/** "09:05" (24 h, the default) or "9:05 AM" (12 h), in the chosen zone. */
export function clock(d: Date, c: DisplayChoices = current): string {
  const p = parts(d, c);
  const h = Number(p['hour']);
  if (c.timeFormat === '12h') return `${h % 12 || 12}:${p['minute']} ${h < 12 ? 'AM' : 'PM'}`;
  return `${p['hour']}:${p['minute']}`;
}

/** "27.11.2026", "11/27/2026" or "2026-11-27"; null format = the language's own medium date. */
export function dateText(d: Date, lang: string, c: DisplayChoices = current): string {
  if (!c.dateFormat) {
    try {
      return langDateText(lang, d, c.timeZone ? { timeZone: c.timeZone } : {});
    } catch {
      return d.toISOString().slice(0, 10);
    }
  }
  const p = parts(d, c);
  if (c.dateFormat === 'dmy') return `${p['day']}.${p['month']}.${p['year']}`;
  if (c.dateFormat === 'mdy') return `${p['month']}/${p['day']}/${p['year']}`;
  return `${p['year']}-${p['month']}-${p['day']}`;
}

export function dateTimeText(d: Date, lang: string, c: DisplayChoices = current): string {
  return `${dateText(d, lang, c)}, ${clock(d, c)}`;
}
