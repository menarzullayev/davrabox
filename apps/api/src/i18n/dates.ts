// Dates people read in API texts (emails). Mirrors the web's ui/dates.ts dateText(): Uzbek is written by hand because ICU has
// no usable Uzbek (Latin) calendar data ("2026 M12 23"); Russian and English go through Intl. 24-hour clock everywhere.

export type DateLang = 'uz' | 'ru' | 'en';

/** The zone every person-facing API date is shown in (the product works in Uzbekistan). */
export const APP_TIME_ZONE = 'Asia/Tashkent';

export const UZ_MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'] as const;

const LOCALE: Record<Exclude<DateLang, 'uz'>, string> = { ru: 'ru', en: 'en-GB' };
const pad = (n: number) => String(n).padStart(2, '0');

function fields(d: Date, timeZone: string): { y: number; m: number; d: number; h: number; min: number } {
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d)) p[x.type] = x.value;
  return { y: Number(p['year']), m: Number(p['month']), d: Number(p['day']), h: Number(p['hour']), min: Number(p['minute']) };
}

function format(lang: DateLang, d: Date, time: boolean, timeZone: string): string {
  if (lang === 'uz') {
    const f = fields(d, timeZone);
    const s = `${f.d}-${UZ_MONTHS[f.m - 1]} ${f.y}`;
    return time ? `${s}, ${pad(f.h)}:${pad(f.min)}` : s;
  }
  return new Intl.DateTimeFormat(LOCALE[lang], {
    timeZone,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(time ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' as const } : {}),
  }).format(d);
}

/** A moment with its time, in Tashkent: "23-dekabr 2026, 14:00" / "23 дек. 2026 г., 14:00" / "23 Dec 2026, 14:00". */
export function dateTimeText(lang: DateLang, d: Date): string {
  return format(lang, d, true, APP_TIME_ZONE);
}

/**
 * A calendar day given as "YYYY-MM-DD" (already a local date, so no zone shift): "23-dekabr 2026" / "23 дек. 2026 г." /
 * "23 Dec 2026". Anything that is not such a date is returned unchanged.
 */
export function dayText(lang: DateLang, day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime()) || d.getUTCDate() !== Number(m[3])) return day;
  return format(lang, d, false, 'UTC');
}
