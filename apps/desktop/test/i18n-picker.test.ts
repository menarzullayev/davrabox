import { describe, expect, it } from 'vitest';
import { langFromLocale, pickerText, shellText, type Lang } from '../src/i18n';
import { chosenSource, pickerSources, thumbnailSize } from '../src/picker';

describe('shell language', () => {
  it('follows the system locale, Uzbek by default', () => {
    expect(langFromLocale('ru-RU')).toBe('ru');
    expect(langFromLocale('en-US')).toBe('en');
    expect(langFromLocale('en-GB')).toBe('en');
    expect(langFromLocale('uz-Latn-UZ')).toBe('uz');
    expect(langFromLocale('de-DE')).toBe('uz');
    expect(langFromLocale('')).toBe('uz');
    expect(langFromLocale(undefined)).toBe('uz');
  });
  it('keeps the glossary wording of the screen picker', () => {
    expect(pickerText('uz')).toEqual({ ask: 'Qaysi ekranni ulashasiz?', cancel: 'Bekor qilish' });
    expect(pickerText('ru-RU')).toEqual({ ask: 'Какой экран показать?', cancel: 'Отмена' });
    expect(pickerText('en-US')).toEqual({ ask: 'Which screen do you want to share?', cancel: 'Cancel' });
  });
  it('has every text in every language (no empty strings)', () => {
    const walk = (v: unknown, path: string): void => {
      if (typeof v === 'string') expect(v.trim(), path).not.toBe('');
      else if (typeof v === 'function') expect(String((v as (n: number) => string)(2)).trim(), path).not.toBe('');
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
    };
    for (const l of ['uz', 'ru', 'en'] as Lang[]) walk(shellText(l), l);
    expect(Object.keys(shellText('ru').menu)).toEqual(Object.keys(shellText('uz').menu));
    expect(Object.keys(shellText('en').picker)).toEqual(Object.keys(shellText('uz').picker));
  });
  it('uses the Uzbek apostrophe letters (o‘, g‘), not ASCII quotes', () => {
    expect(JSON.stringify(shellText('uz'))).not.toMatch(/[og]'/);
  });
});

describe('screen picker sources', () => {
  const raw = [
    { id: 'window:22:0', name: 'Zeta report.xlsx - Excel' },
    { id: 'screen:1:0', name: 'Screen 2' },
    { id: 'screen:0:0', name: 'Entire screen' },
    { id: 'window:11:0', name: 'Alpha - Word' },
    { id: 'window:33:0', name: '   ' },
    { id: 'window:44:0', name: 'SamMeet' },
  ];
  it('lists screens first in the person language, then titled windows by name, without our own window', () => {
    const list = pickerSources(raw, shellText('uz').picker.screen, ['window:44:0']);
    expect(list).toEqual([
      { id: 'screen:1:0', kind: 'screen', name: 'Ekran 1' },
      { id: 'screen:0:0', kind: 'screen', name: 'Ekran 2' },
      { id: 'window:11:0', kind: 'window', name: 'Alpha - Word' },
      { id: 'window:22:0', kind: 'window', name: 'Zeta report.xlsx - Excel' },
    ]);
  });
  it('accepts only an offered id as the answer', () => {
    const list = pickerSources(raw, (n) => `S${n}`);
    expect(chosenSource('screen:0:0', list)).toBe('screen:0:0');
    expect(chosenSource('window:33:0', list)).toBeNull(); // untitled, never offered
    expect(chosenSource('screen:9:0', list)).toBeNull();
    expect(chosenSource(null, list)).toBeNull();
    expect(chosenSource({ id: 'screen:0:0' }, list)).toBeNull();
  });
  it('scales thumbnails for HiDPI displays within bounds', () => {
    expect(thumbnailSize(1)).toEqual({ width: 320, height: 180 });
    expect(thumbnailSize(2)).toEqual({ width: 640, height: 360 });
    expect(thumbnailSize(1.25)).toEqual({ width: 400, height: 225 });
    expect(thumbnailSize(8)).toEqual({ width: 960, height: 540 });
    expect(thumbnailSize(Number.NaN)).toEqual({ width: 320, height: 180 });
  });
});
