// Dates in the person's language. Browsers have no real Uzbek (Latin) calendar data: `Intl` gives "2026 M11 23" for
// "uz", which reads as broken. Uzbek is written by hand ("23-noyabr 2026, 14:00"); Russian and English use Intl.

export const UZ_MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'] as const;
/** Indexed like Date#getDay (Sunday first). */
/** Abbreviations for tables and narrow places ("21-dek"). */
export const UZ_MONTHS_SHORT = ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avg', 'sen', 'okt', 'noy', 'dek'] as const;
export const UZ_WEEKDAYS = ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'] as const;
export const UZ_WEEKDAYS_SHORT = ['Ya', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh'] as const;

const pad = (n: number) => String(n).padStart(2, '0');
const isUz = (lang: string) => lang === 'uz' || lang.startsWith('uz-');

export interface DateTextOptions {
  /** Add the time ("14:00"). */
  time?: boolean;
  /** Add the weekday ("dushanba, 23-noyabr"). */
  weekday?: boolean;
  /** Leave the year out when it is the current one (default: always shown). */
  shortYear?: boolean;
  /** Format in this IANA zone (the profile's choice); the device zone when absent. */
  timeZone?: string;
  /** Abbreviated month ("21-dek" in Uzbek, "Dec 21" elsewhere). */
  short?: boolean;
}

/** The date's calendar fields in `timeZone` (or the device zone). */
function fields(d: Date, timeZone?: string): { y: number; m: number; d: number; h: number; min: number; wd: number } {
  if (!timeZone) return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), h: d.getHours(), min: d.getMinutes(), wd: d.getDay() };
  const parts: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(d)) parts[p.type] = p.value;
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts['weekday'] ?? '');
  return { y: Number(parts['year']), m: Number(parts['month']), d: Number(parts['day']), h: Number(parts['hour']), min: Number(parts['minute']), wd: wd < 0 ? d.getDay() : wd };
}

/** "23-noyabr 2026, 14:00" / "23 нояб. 2026 г., 14:00" / "23 Nov 2026, 14:00". */
export function dateText(lang: string, d: Date, o: DateTextOptions = {}): string {
  const showYear = !o.shortYear || fields(d, o.timeZone).y !== fields(new Date(), o.timeZone).y;
  if (isUz(lang)) {
    const f = fields(d, o.timeZone);
    let s = `${f.d}-${o.short ? UZ_MONTHS_SHORT[f.m - 1] : UZ_MONTHS[f.m - 1]}`;
    if (showYear) s += ` ${f.y}`;
    if (o.weekday) s = `${UZ_WEEKDAYS[f.wd]}, ${s}`;
    if (o.time) s += `, ${pad(f.h)}:${pad(f.min)}`;
    return s;
  }
  try {
    return new Intl.DateTimeFormat(lang, {
      day: 'numeric',
      month: 'short',
      ...(showYear ? { year: 'numeric' } : {}),
      ...(o.weekday ? { weekday: 'long' } : {}),
      ...(o.time ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}),
      ...(o.timeZone ? { timeZone: o.timeZone } : {}),
    }).format(d);
  } catch {
    return d.toISOString().slice(0, o.time ? 16 : 10).replace('T', ' ');
  }
}

/** 24-hour "18:05" in every language (the clock is not translated). */
export function timeText(_lang: string, d: Date, o: { timeZone?: string } = {}): string {
  const f = fields(d, o.timeZone);
  return `${pad(f.h)}:${pad(f.min)}`;
}

/** "noyabr 2026" / "ноябрь 2026 г." / "November 2026" (calendar headers). */
export function monthYearText(lang: string, d: Date): string {
  if (isUz(lang)) return `${UZ_MONTHS[d.getMonth()]![0]!.toUpperCase()}${UZ_MONTHS[d.getMonth()]!.slice(1)} ${d.getFullYear()}`;
  return new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric' }).format(d);
}

/** Short weekday name ("Du" / "пн" / "Mon"). */
export function weekdayShort(lang: string, d: Date): string {
  if (isUz(lang)) return UZ_WEEKDAYS_SHORT[d.getDay()]!;
  return new Intl.DateTimeFormat(lang, { weekday: 'short' }).format(d);
}
