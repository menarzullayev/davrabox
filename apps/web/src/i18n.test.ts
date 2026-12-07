import { describe, expect, it } from 'vitest';
import { dictionaries, isLangLoaded, loadLang } from './i18n';

describe('i18n dictionaries', () => {
  const keys = Object.keys(dictionaries.uz).sort();
  it.each(['ru', 'en'] as const)('%s has exactly the same keys as uz', (lang) => {
    expect(Object.keys(dictionaries[lang]).sort()).toEqual(keys);
  });
  it.each(['uz', 'ru', 'en'] as const)('%s has no empty strings', (lang) => {
    for (const [k, v] of Object.entries(dictionaries[lang])) expect(v.trim(), `${lang}.${k}`).not.toBe('');
  });
});

describe('lazy languages', () => {
  it('Russian and English are their own modules, loaded once; Uzbek is built in', async () => {
    expect(isLangLoaded('uz')).toBe(true);
    // The test setup has loaded both: a second call resolves at once and keeps the same dictionary.
    const before = dictionaries.ru;
    await loadLang('ru');
    expect(dictionaries.ru).toBe(before);
    expect(dictionaries.ru.signOut).toBe('Выйти');
    expect(dictionaries.en.signOut).toBe('Sign out');
    const { ru } = await import('./i18n.ru');
    expect(Object.keys(ru).sort()).toEqual(Object.keys(dictionaries.uz).sort());
  });
});
