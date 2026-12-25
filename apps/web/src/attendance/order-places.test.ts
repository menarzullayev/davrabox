import { describe, expect, it } from 'vitest';
import { dayCount, fillParts, formField, isAutomatic, KNOWN, lines, missingPlaces, parseTemplate, partsText, placesOf, toPlace, written, type KnownId } from './order-places';
import { missingSamples, samplesFor } from './order-samples';

const LANGS = ['uz', 'ru', 'en'] as const;
const names = (body: string) => placesOf(parseTemplate(body).tokens).map((p) => p.name);

describe('places of a template', () => {
  it('knows every known name in three languages, in its own language', () => {
    for (const [id, all] of Object.entries(KNOWN)) for (const lang of LANGS) expect(toPlace(all[lang]), all[lang]).toMatchObject({ id: id as KnownId, key: id, lang });
  });
  it.each([
    ['f.i.sh', 'fullName'], ['F. I. SH.', 'fullName'], ['  full   NAME ', 'fullName'], ['ФИО', 'fullName'],
    ["Bo'lim", 'department'], ['Boʻlim', 'department'], ['Bo’lim', 'department'], ['Bo`lim', 'department'], ['BO‘LIM', 'department'],
    ['tugʼilgan sana', 'birthDate'], ['Дата приема', 'hiredOn'], ['Organization', 'organisation'],
  ])('%s is %s', (name, id) => expect(toPlace(name).id).toBe(id));
  it('any other name is a question, once however it is spelled', () => {
    expect(toPlace('Oylik maosh')).toMatchObject({ id: null, name: 'Oylik maosh', date: false });
    expect(names('{Oylik maosh} {oylik  maosh} {Oylik maosh.} {Asos}')).toEqual(['Oylik maosh', 'Asos']);
    expect(names('{Lavozim} {Должность} {Position}')).toEqual(['Lavozim']);
    expect(toPlace('Yangi lavozim').id).toBeNull();
  });
  it('a date is seen by its name, as a whole word', () => {
    for (const n of ['Shartnoma sanasi', 'Sana', 'Oxirgi ish kuni', 'Qaysi kunidan', 'Дата нарушения', 'До какой даты', 'Trial end date', 'Boshlanish']) expect(toPlace(n).date, n).toBe(true);
    for (const n of ['Sanatoriy nomi', 'Kunlar soni', 'Kundalik', 'Update', 'Датский партнёр', 'Asos', 'Mandate']) expect(toPlace(n).date, n).toBe(false);
  });
});

describe('braces', () => {
  it('cuts the text and keeps all of it', () => {
    const body = 'A {Asos}\n{Lavozim}{Asos} b';
    const { tokens, errors } = parseTemplate(body);
    expect(errors).toEqual([]);
    expect(tokens.map((t) => ('text' in t ? t.text : t.raw)).join('')).toBe(body);
    expect(parseTemplate('')).toEqual({ tokens: [], errors: [] });
  });
  it('explains a brace without its pair and an empty one, by line', () => {
    expect(parseTemplate('One\nPay {Amount to').errors).toEqual([{ kind: 'open', line: 2, near: '{Amount to' }]);
    expect(parseTemplate('Amount} here').errors).toEqual([{ kind: 'close', line: 1, near: 'Amount}' }]);
    expect(parseTemplate('x { . } y').errors).toMatchObject([{ kind: 'empty', line: 1 }]);
    // A place does not go over the end of a line, and a forgotten brace does not swallow the next place.
    const { tokens, errors } = parseTemplate('{Amount\n{Asos} {a {Lavozim}');
    expect(errors.map((e) => [e.kind, e.line])).toEqual([['open', 1], ['open', 2]]);
    expect(placesOf(tokens).map((p) => p.name)).toEqual(['Asos', 'Lavozim']);
    expect(tokens.map((t) => ('text' in t ? t.text : t.raw)).join('')).toBe('{Amount\n{Asos} {a {Lavozim}');
  });
});

describe('filling', () => {
  const { tokens } = parseTemplate('{Full name}: {Salary}, {Full name}. {Grounds}');
  it('never fills a value again and leaves an empty place as it is written', () => {
    const v: Record<string, string> = { fullName: '{Salary} $& $1', '~salary': '100' };
    const parts = fillParts(tokens, (p) => v[p.key] ?? '');
    expect(partsText(parts)).toBe('{Salary} $& $1: 100, {Salary} $& $1. {Grounds}');
    expect(parts.filter((p) => p.missing).map((p) => p.text)).toEqual(['{Grounds}']);
    expect(missingPlaces(placesOf(tokens), (p) => v[p.key] ?? '').map((p) => p.name)).toEqual(['Grounds']);
  });
  it('makes a paragraph of every line', () => {
    expect(lines([{ text: 'a\r\n\nb ' }, { text: '{X}', missing: true }, { text: '\n' }])).toEqual([[{ text: 'a' }], [], [{ text: 'b ' }, { text: '{X}', missing: true }], []]);
  });
  it('writes a date in the language of its place, and leaves words alone', () => {
    expect(written(toPlace('Boshlanish'), '2026-12-28', 'en')).toBe('28-dekabr 2026');
    expect(written(toPlace('Начало'), '2026-12-28', 'uz')).toMatch(/^28 дек\. 2026/);
    expect(written(toPlace('Trial end date'), '2027-03-01', 'uz')).toBe('Mar 1, 2027');
    expect(written(toPlace('Boshlanish'), ' keyingi hafta ', 'uz')).toBe('keyingi hafta');
    expect(written(toPlace('Asos'), '2026-12-28', 'uz')).toBe('2026-12-28');
  });
  it('counts both the first and the last day', () => {
    expect(dayCount('2026-12-28', '2026-12-28')).toBe('1');
    expect(dayCount('2026-12-28', '2027-01-10')).toBe('14');
    expect(dayCount('2028-02-28', '2028-03-01')).toBe('3');
    expect(dayCount('2026-12-28', '2026-12-27')).toBe('');
    expect(dayCount(null, '2026-12-27')).toBe('');
    expect(dayCount('soon', '2026-12-27')).toBe('');
  });
  it('knows what the order form itself asks', () => {
    expect([formField('from', 'hire'), formField('to', 'hire'), formField('to', 'trip'), formField('from', 'reward'), formField('orderDate', 'other'), formField('position', 'hire')]).toEqual(['from', null, 'to', null, 'date', null]);
    expect(isAutomatic(toPlace('Kunlar soni'), 'leave')).toBe(true);
    expect(isAutomatic(toPlace('Kunlar soni'), 'hire')).toBe(false);
    expect(isAutomatic(toPlace('Lavozim'), 'other')).toBe(true);
    expect(isAutomatic(toPlace('Asos'), 'hire')).toBe(false);
  });
});

describe('samples', () => {
  it.each(LANGS)('%s: whole, for every subject, without article numbers', (lang) => {
    const all = samplesFor(lang);
    expect(all.map((s) => s.kind)).toEqual(['hire', 'dismiss', 'transfer', 'leave', 'leave', 'leave', 'leave', 'trip', 'reward', 'reprimand']);
    expect(new Set(all.map((s) => s.name)).size).toBe(all.length);
    for (const s of all) {
      const { tokens, errors } = parseTemplate(s.body);
      expect(errors, s.name).toEqual([]);
      expect(s.name.length).toBeLessThanOrEqual(120);
      const places = placesOf(tokens);
      expect(places.map((p) => p.id), s.name).toContain('fullName');
      expect(places.map((p) => p.name)).toContain({ uz: 'Asos', ru: 'Основание', en: 'Grounds' }[lang]);
      for (const p of places) if (p.id) expect(p.name).toBe(KNOWN[p.id][lang]);
      expect(s.body).not.toMatch(/modda|стать|article|['ʻʼ`]/i);
    }
  });
  it('offers only what is missing', () => {
    const all = samplesFor('uz');
    expect(missingSamples('uz', [])).toHaveLength(all.length);
    expect(missingSamples('uz', [{ name: ` ${all[0]!.name.toUpperCase()}` }]).map((s) => s.name)).toEqual(all.slice(1).map((s) => s.name));
  });
});
