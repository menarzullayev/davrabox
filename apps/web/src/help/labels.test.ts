import { describe, expect, it } from 'vitest';
import { FILES_WORDS } from '../attendance/i18n-files';
import { dictionaries } from '../i18n';
import { HELP } from './content';

/** Names of buttons outside SamMeet (Android, Windows, the browser, the sign-in page of Keycloak). */
const OUTSIDE = new Set([
  'Parolni unutdingizmi?', 'Забыли пароль?', 'Forgot password?',
  'Noma’lum manbalardan o‘rnatish', 'Noma’lum ilovalarni o‘rnatish', 'O‘rnatish', 'Baribir o‘rnatish', 'Baribir ishga tushirish',
  'Установку из неизвестных источников', 'Установку неизвестных приложений', 'Установить', 'Всё равно установить', 'Выполнить в любом случае',
  'Allow', 'Install unknown apps', 'Install', 'Install anyway', 'More info', 'Run anyway',
]);

// The help and the assistant say «press X»: a renamed button or page left them pointing at nothing (review 2026-12-25).
describe('names quoted in the help', () => {
  it.each(['uz', 'ru', 'en'] as const)('exist in the interface (%s)', (lang) => {
    // The employees' files keep their words with their own page, outside the common dictionary.
    const known = new Set([...Object.values(dictionaries[lang] as Record<string, string>), ...Object.values(FILES_WORDS[lang])].map((s) => s.trim()));
    const texts = [...HELP.faq.map((f) => [f.id, f[lang].a]), ...HELP.guides.map((g) => [g.id, g[lang].steps.join(' ')])] as [string, string][];
    const missing = texts.flatMap(([id, text]) => [...text.matchAll(/«([^»]+)»|“([^”]+)”/g)].map((m) => (m[1] ?? m[2])!).filter((q) => !known.has(q) && !OUTSIDE.has(q)).map((q) => `${id}: ${q}`));
    expect(missing).toEqual([]);
  });
});
