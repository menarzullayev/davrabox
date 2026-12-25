// Enforces docs/glossary.md where a machine can check it cheaply: one name per thing, one Uzbek apostrophe style, no old
// brand name, and the same keys in every language. Covers the web dictionaries, the Keycloak sign-in and email messages
// and the help FAQ. When a rule here is wrong, fix the glossary first, then this list.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { dictionaries } from './i18n';
import { PRIVACY_TEXT } from './privacy/legal-privacy';
import { TERMS_TEXT } from './privacy/legal-terms';

const repo = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const kc = join(repo, 'deploy/helm/davrabox/files/keycloak-theme');

type Lang = 'uz' | 'ru' | 'en';
interface Entry { where: string; lang: Lang; text: string }

function properties(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = /^([^#=\s][^=]*)=(.*)$/.exec(line);
    if (m) out[m[1]!.trim()] = m[2]!;
  }
  return out;
}

function faqStrings(): Entry[] {
  const out: Entry[] = [];
  const walk = (v: unknown, lang: Lang | null, path: string): void => {
    if (typeof v === 'string') {
      // `k` holds search keywords, where synonyms are wanted on purpose.
      if (lang && !path.endsWith('.k')) out.push({ where: `faq.json${path}`, lang, text: v });
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, lang, `${path}[${i}]`));
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v)) walk(x, k === 'uz' || k === 'ru' || k === 'en' ? k : lang, `${path}.${k}`);
  };
  walk(JSON.parse(readFileSync(join(repo, 'packages/help-content/faq.json'), 'utf8')), null, '');
  return out;
}

/** Every string in the privacy policy and terms, per language. */
function legalStrings(): Entry[] {
  const out: Entry[] = [];
  const walk = (v: unknown, lang: Lang, path: string): void => {
    if (typeof v === 'string') out.push({ where: path, lang, text: v });
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, lang, `${path}[${i}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, lang, `${path}.${k}`);
  };
  for (const [name, texts] of [['privacy', PRIVACY_TEXT], ['terms', TERMS_TEXT]] as const)
    for (const lang of ['uz', 'ru', 'en'] as const) walk(texts[lang], lang, `legal ${name} ${lang}`);
  return out;
}

const entries: Entry[] = [
  ...(['uz', 'ru', 'en'] as const).flatMap((lang) =>
    Object.entries(dictionaries[lang] as Record<string, string>).map(([k, text]) => ({ where: `web ${lang}.${k}`, lang, text })),
  ),
  ...(['login', 'email'] as const).flatMap((theme) =>
    (['uz', 'ru', 'en'] as const).flatMap((lang) =>
      Object.entries(properties(join(kc, theme, 'messages', `messages_${lang}.properties`))).map(([k, text]) => ({ where: `keycloak ${theme} ${lang}.${k}`, lang, text })),
    ),
  ),
  ...faqStrings(),
  ...legalStrings(),
];

/** Words the glossary replaced: [pattern, the glossary word to use]. Case-insensitive, matched inside the text. */
const BANNED: Record<Lang, Array<[RegExp, string]>> = {
  uz: [
    [/kutish zal/i, 'kutish xonasi'],
    [/yig‘ilish|majlis/i, 'uchrashuv'],
    [/qo‘ng‘iro[qg‘]/i, 'uchrashuv'],
    [/elektron pochta|e-mail/i, 'email'],
    [/foydalanuvchi nomi/i, 'login'],
    [/tizimga kirish/i, 'Kirish'],
    [/nusxa ol(ish|indi)/i, 'Nusxalash / Nusxalandi'],
    [/sessiya/i, 'seans'],
    [/karnay/i, 'dinamik'],
    [/[“”]/, '«…»'],
    [/cheklovsiz|cheklanmagan/i, 'cheksiz'],
    [/kelishni belgila/i, 'Davomatdan o‘tish'],
    [/\bguruh/i, 'bo‘lim'],
    [/hamtashkilotchi|boshlovchi/i, 'tashkilotchi / yordamchi tashkilotchi'],
    [/7 kunlik sinov|7 kun bepul/i, 'shaxsiy hisob bepul (no trial)'],
    [/akkaunt/i, 'hisob'],
    [/vebhuk/i, 'webhook'],
    [/konsol|administrator paneli|boshqaruv paneli/i, 'Admin panel'],
    [/\breja va cheklov|(standart|cheksiz) reja/i, 'tarif'],
  ],
  ru: [
    [/комнат\S* ожидания/i, 'зал ожидания'],
    [/совещани|звон(ок|к)/i, 'встреча'],
    [/учётн\S* запис|учетн\S* запис/i, 'аккаунт'],
    [/электронн\S* почт|эл\. почт|e-mail/i, 'email'],
    [/имя пользователя/i, 'логин'],
    [/вход в систему|войдите в систему/i, 'Вход / Войдите'],
    [/групп/i, 'отдел'],
    [/сесси[яиюей]/i, 'сеанс'],
    [/продолжить с (google|microsoft)/i, 'Продолжить через'],
    [/\bхост|ведущ(ий|его|ему|им)\b/i, 'организатор'],
    [/консол|панел\S* (администратора|управления)/i, 'Админ-панель'],
    [/7-дневн|7 дней бесплатно/i, 'личный аккаунт бесплатный (no trial)'],
  ],
  en: [
    [/e-mail/i, 'email'],
    [/\borganiz(ation|e)/i, 'organisation'],
    [/\borgani[sz]er/i, 'host'],
    [/\blobby\b/i, 'waiting room'],
    [/\blog[ -]?(in|out) (to|of|with)\b|\blog[ -](in|out)\b/i, 'sign in / sign out'],
    [/\busername\b/i, 'login'],
    [/\bgroups?\b/i, 'department'],
    [/leave the call|this call\b/i, 'meeting'],
    [/Plan & Limits/, 'Plan and limits'],
    [/\badmin console\b/i, 'Admin panel'],
    [/7-day (free )?trial/i, 'personal account is free (no trial)'],
  ],
};

describe('glossary (docs/glossary.md)', () => {
  it('has strings to check', () => {
    expect(entries.length).toBeGreaterThan(2000);
  });

  it('never shows the old brand name', () => {
    expect(entries.filter((e) => /davra ?box/i.test(e.text)).map((e) => e.where)).toEqual([]);
  });

  it('writes Uzbek with one apostrophe style: o‘ g‘ (U+2018) and the tutuq ’ (U+2019)', () => {
    const bad = entries
      .filter((e) => e.lang === 'uz')
      .filter((e) => /\p{L}['`ʻʼ]\p{L}/u.test(e.text) || /[oOgG]’/.test(e.text) || /[^oOgG\s«“(]‘/.test(e.text))
      .map((e) => `${e.where}: ${e.text}`);
    expect(bad).toEqual([]);
  });

  it.each(['uz', 'ru', 'en'] as const)('uses the glossary words in %s', (lang) => {
    const bad = entries
      .filter((e) => e.lang === lang)
      .flatMap((e) => BANNED[lang].filter(([re]) => re.test(e.text)).map(([re, use]) => `${e.where}: ${re.source} → ${use}`));
    expect(bad).toEqual([]);
  });

  it('gives every Keycloak sign-in key that English overrides an Uzbek text too', () => {
    const uz = properties(join(kc, 'login/messages/messages_uz.properties'));
    const en = properties(join(kc, 'login/messages/messages_en.properties'));
    expect(Object.keys(en).filter((k) => !(k in uz))).toEqual([]);
  });
});
