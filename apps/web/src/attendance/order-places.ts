import type { Lang } from '../i18n';
import { dateText } from '../ui/dates';
import type { OrderKind } from './hrApi';

// The places in braces of an order template: "{F.I.SH.}" fills itself, "{Oylik maosh}" is a question with that label. Pure functions.

export const ORDER_KINDS: OrderKind[] = ['hire', 'dismiss', 'transfer', 'leave', 'trip', 'reward', 'reprimand', 'other'];
/** Leave and business trips: a period; hiring, dismissal and transfer have one day. */
export const isAway = (k: OrderKind) => k === 'leave' || k === 'trip';
export const hasStart = (k: OrderKind) => k === 'hire' || k === 'dismiss' || k === 'transfer';

export type KnownId =
  | 'fullName' | 'position' | 'department' | 'birthDate' | 'passport' | 'pinfl' | 'address' | 'hiredOn'
  | 'orderNumber' | 'orderDate' | 'from' | 'to' | 'days'
  | 'organisation' | 'head' | 'headPosition' | 'city';

/** The names the editor inserts. */
export const KNOWN: Record<KnownId, Record<Lang, string>> = {
  fullName: { uz: 'F.I.SH.', ru: 'Ф.И.О.', en: 'Full name' },
  position: { uz: 'Lavozim', ru: 'Должность', en: 'Position' },
  department: { uz: 'Bo‘lim', ru: 'Отдел', en: 'Department' },
  birthDate: { uz: 'Tug‘ilgan sana', ru: 'Дата рождения', en: 'Date of birth' },
  passport: { uz: 'Pasport', ru: 'Паспорт', en: 'Passport' },
  pinfl: { uz: 'JSHSHIR', ru: 'ПИНФЛ', en: 'PINFL' },
  address: { uz: 'Manzil', ru: 'Адрес', en: 'Address' },
  hiredOn: { uz: 'Ishga kirgan sana', ru: 'Дата приёма', en: 'Start date' },
  orderNumber: { uz: 'Buyruq raqami', ru: 'Номер приказа', en: 'Order number' },
  orderDate: { uz: 'Buyruq sanasi', ru: 'Дата приказа', en: 'Order date' },
  from: { uz: 'Boshlanish', ru: 'Начало', en: 'From' },
  to: { uz: 'Tugash', ru: 'Окончание', en: 'To' },
  days: { uz: 'Kunlar soni', ru: 'Количество дней', en: 'Number of days' },
  organisation: { uz: 'Tashkilot', ru: 'Организация', en: 'Organisation' },
  head: { uz: 'Rahbar', ru: 'Руководитель', en: 'Head' },
  headPosition: { uz: 'Rahbar lavozimi', ru: 'Должность руководителя', en: 'Head position' },
  city: { uz: 'Shahar', ru: 'Город', en: 'City' },
};
export const GROUPS: Array<{ id: 'employee' | 'order' | 'organisation'; ids: KnownId[] }> = [
  { id: 'employee', ids: ['fullName', 'position', 'department', 'birthDate', 'passport', 'pinfl', 'address', 'hiredOn'] },
  { id: 'order', ids: ['orderNumber', 'orderDate', 'from', 'to', 'days'] },
  { id: 'organisation', ids: ['organisation', 'head', 'headPosition', 'city'] },
];
/** Places about the person: what was typed there goes when another employee is chosen. */
export const isPersonal = (id: KnownId | null) => id !== null && GROUPS[0]!.ids.includes(id);

/** Two spellings of one name give the same key: case, apostrophes, dots, spaces and ё do not count. */
export const placeKey = (name: string) => name.toLowerCase().replace(/ё/g, 'е').replace(/[‘’ʻʼ'`´.\s]/g, '');

const BY_KEY = new Map<string, { id: KnownId; lang: Lang }>();
for (const [id, names] of Object.entries(KNOWN) as Array<[KnownId, Record<Lang, string>]>)
  for (const lang of ['uz', 'ru', 'en'] as const) BY_KEY.set(placeKey(names[lang]), { id, lang });
BY_KEY.set('organization', { id: 'organisation', lang: 'en' });

export interface Place {
  /** Two places with one key are one question. */
  key: string;
  /** As it is written in the template: the label of the question. */
  name: string;
  id: KnownId | null;
  date: boolean;
  /** The language the name is written in, so that a Russian text gets Russian dates; null when it cannot be told. */
  lang: Lang | null;
}

const DATES: ReadonlySet<KnownId> = new Set(['birthDate', 'hiredOn', 'orderDate', 'from', 'to']);
const UZ_DATE = /^(?:sana|kun)(?:i|si)(?:dan|gacha|da|ga)?$|^sana(?:dan|gacha|da|ga)?$/;
const RU_DATE = /^дат(?:а|ы|у|е|ой)$/;
export function toPlace(raw: string): Place {
  const name = raw.trim().replace(/\s+/g, ' ');
  const known = BY_KEY.get(placeKey(name));
  const words = name.toLowerCase().split(/[^\p{L}]+/u);
  const uz = words.some((w) => UZ_DATE.test(w));
  const ru = words.some((w) => RU_DATE.test(w));
  const en = words.includes('date');
  return {
    key: known ? known.id : `~${placeKey(name)}`,
    name,
    id: known?.id ?? null,
    date: known ? DATES.has(known.id) : uz || ru || en,
    lang: known?.lang ?? (/[а-яё]/i.test(name) ? 'ru' : uz ? 'uz' : en ? 'en' : null),
  };
}

export type Token = { text: string } | { place: Place; raw: string };
export interface BraceError {
  kind: 'open' | 'close' | 'empty';
  line: number;
  /** The text around the brace, to find it by. */
  near: string;
}

/** Cuts a template into text and places. A brace without its pair stays text and is reported. A place is on one line. */
export function parseTemplate(body: string): { tokens: Token[]; errors: BraceError[] } {
  const tokens: Token[] = [];
  const errors: BraceError[] = [];
  let plain = '';
  const flush = () => {
    if (plain) tokens.push({ text: plain });
    plain = '';
  };
  const report = (kind: BraceError['kind'], at: number) => {
    const line = body.slice(0, at).split('\n').length;
    const from = Math.max(body.lastIndexOf('\n', at - 1) + 1, kind === 'close' ? at - 24 : at);
    errors.push({ kind, line, near: body.slice(from, kind === 'close' ? at + 1 : at + 24).split('\n')[0]!.trim() });
  };
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c === '}') report('close', i);
    if (c !== '{') {
      plain += c;
      continue;
    }
    const m = /^\{([^{}\r\n]*)\}/.exec(body.slice(i, i + 20_000));
    if (!m) {
      report('open', i);
      plain += c;
    } else if (!m[1]!.replace(/[\s.]/g, '')) {
      report('empty', i);
      plain += m[0];
      i += m[0].length - 1;
    } else {
      flush();
      tokens.push({ place: toPlace(m[1]!), raw: m[0] });
      i += m[0].length - 1;
    }
  }
  flush();
  return { tokens, errors };
}

/** Every place once, in the order of the text. */
export function placesOf(tokens: Token[]): Place[] {
  const seen = new Map<string, Place>();
  for (const t of tokens) if ('place' in t && !seen.has(t.place.key)) seen.set(t.place.key, t.place);
  return [...seen.values()];
}

/** Which field of the order form gives this place its value; null: the place is filled or asked by itself. */
export function formField(id: KnownId | null, kind: OrderKind): 'number' | 'date' | 'from' | 'to' | null {
  if (id === 'orderNumber') return 'number';
  if (id === 'orderDate') return 'date';
  if (id === 'from' && (isAway(kind) || hasStart(kind))) return 'from';
  if (id === 'to' && isAway(kind)) return 'to';
  return null;
}
/** Whether a place fills itself in orders of this kind (as far as the employee's details are written down). */
export const isAutomatic = (p: Place, kind: OrderKind) => p.id !== null && ((p.id !== 'from' && p.id !== 'to' && p.id !== 'days') || formField(p.id, kind) !== null || (p.id === 'days' && isAway(kind)));

const YMD = /^\d{4}-\d{2}-\d{2}$/;
/** Days from the first to the last, both counted; '' when a date is missing or they are the wrong way round. */
export function dayCount(from: string | null, to: string | null): string {
  if (!from || !to || !YMD.test(from) || !YMD.test(to)) return '';
  const n = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  return n > 0 ? String(n) : '';
}
/** A date is stored as YYYY-MM-DD and written in the language of its place; anything else is written as it is. */
export function written(p: Place, value: string, lang: Lang): string {
  const v = value.trim();
  return p.date && YMD.test(v) ? dateText(p.lang ?? lang, new Date(`${v}T00:00:00Z`), { timeZone: 'UTC' }) : v;
}

export interface Part {
  text: string;
  /** A place that has no value yet. */
  missing?: boolean;
}
/** Puts the values in, in one pass: braces inside a value are text, never places again. */
export function fillParts(tokens: Token[], valueOf: (p: Place) => string): Part[] {
  return tokens.map((t) => {
    if ('text' in t) return { text: t.text };
    const v = valueOf(t.place);
    return v ? { text: v } : { text: t.raw, missing: true };
  });
}
export const partsText = (parts: Part[]) => parts.map((p) => p.text).join('');
export const missingPlaces = (places: Place[], valueOf: (p: Place) => string) => places.filter((p) => !valueOf(p));

/** Cuts parts into the lines of the text (the paragraphs of the sheet). */
export function lines(parts: Part[]): Part[][] {
  const out: Part[][] = [[]];
  for (const p of parts) {
    p.text.split(/\r?\n/).forEach((text, i) => {
      if (i) out.push([]);
      if (text) out[out.length - 1]!.push({ ...p, text });
    });
  }
  return out;
}
