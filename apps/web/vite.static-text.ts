import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { PRIVACY_TEXT } from './src/privacy/legal-privacy';
import { TERMS_TEXT } from './src/privacy/legal-terms';
import type { LegalDoc } from './src/privacy/legal-types';
import { landingUz } from './src/landing/i18n-landing';
import { landingEn } from './src/landing/i18n-landing.en';
import { landingRu } from './src/landing/i18n-landing.ru';
import { OG_LOCALE, SOCIAL_PREVIEW } from './src/landing/seo';

// The public pages are drawn by JavaScript, so a reader without it (and a crawler that does not run it) saw only a spinner. The
// build writes help.html, privacy.html and terms.html: the same page with its own title and description and the text in <noscript>.
// The text comes from the files the application itself shows, so the two cannot differ. Each page has a Russian and an English copy
// (help.ru.html), which nginx sends for ?lang=ru and ?lang=en: the addresses the hreflang links name.

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const p = (s: string) => `<p>${esc(s)}</p>`;
const list = (items: string[] | undefined, tag = 'ul') => (items?.length ? `<${tag}>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</${tag}>` : '');

interface HelpFile {
  categories: ({ id: string } & Record<Lang, string>)[];
  guides: Record<Lang, { title: string; steps: string[] }>[];
  faq: ({ cat: string } & Record<Lang, { q: string; a: string }>)[];
}
type Lang = 'uz' | 'ru' | 'en';

const WORDS: Record<Lang, { help: string; helpAbout: string; privacy: string; terms: string; needsJs: string }> = {
  uz: { help: 'Yordam markazi', helpAbout: 'SamMeet bo‘yicha qisqa qo‘llanmalar va savol-javoblar.', privacy: 'Maxfiylik siyosati', terms: 'Foydalanish shartlari', needsJs: 'Uchrashuv va davomat bo‘limlari ishlashi uchun brauzerda JavaScript yoqilgan bo‘lishi kerak.' },
  ru: { help: 'Центр помощи', helpAbout: 'Короткие инструкции и ответы на вопросы о SamMeet.', privacy: 'Политика конфиденциальности', terms: 'Условия использования', needsJs: 'Чтобы работали встречи и учёт посещаемости, включите JavaScript в браузере.' },
  en: { help: 'Help centre', helpAbout: 'Short guides and answers about SamMeet.', privacy: 'Privacy notice', terms: 'Terms of use', needsJs: 'Meetings and attendance need JavaScript to be turned on in the browser.' },
};
const nav = (l: Lang) => {
  const q = l === 'uz' ? '' : `?lang=${l}`;
  const w = WORDS[l];
  return `<nav><a href="/${q}">SamMeet</a> · <a href="/help${q}">${w.help}</a> · <a href="/privacy${q}">${w.privacy}</a> · <a href="/terms${q}">${w.terms}</a></nav>`;
};
/* The boot spinner gives way to the text; colours for both themes, since the saved one cannot be read without a script. */
const STYLE = '<style>.boot{display:none!important}.nojs{max-width:46rem;margin:0 auto;padding:2rem 1.25rem;color:#eef0fc;font:1rem/1.6 system-ui,sans-serif}.nojs a{color:#3ad6ca}</style>';

export const legalHtml = (d: LegalDoc) =>
  `<h1>${esc(d.title)}</h1>${p(d.updated)}${d.sections.map((s) => `<h2>${esc(s.heading)}</h2>${(s.paragraphs ?? []).map(p).join('')}${list(s.items)}`).join('')}`;

export const helpHtml = (h: HelpFile, l: Lang = 'uz') =>
  `<h1>${WORDS[l].help}</h1>${h.guides.map((g) => `<h2>${esc(g[l].title)}</h2>${list(g[l].steps, 'ol')}`).join('')}${h.categories
    .map((c) => `<h2>${esc(c[l])}</h2>${h.faq.filter((f) => f.cat === c.id).map((f) => `<h3>${esc(f[l].q)}</h3>${p(f[l].a)}`).join('')}`)
    .join('')}`;

const LANDING = { uz: landingUz, ru: landingRu, en: landingEn };

/** The page with `body` for readers without JavaScript; `title` and `description` replace the general ones when given. Pure. */
export function withText(html: string, l: Lang, body: string, title?: string, description?: string): string {
  let out = html.replace(/<html lang="[a-z]+"/, `<html lang="${l}"`);
  const meta = (name: string, value: string) => {
    out = out.replace(new RegExp(`(<meta (?:name|property)="${name}" content=")[^"]*`), (_m, a: string) => a + esc(value));
  };
  // The link preview of a messenger is made from these tags without running a script, so they follow the page and its language too.
  if (title) {
    out = out.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>`);
    meta('og:title', title);
  }
  if (description) {
    meta('description', description);
    meta('og:description', description);
  }
  meta('og:locale', OG_LOCALE[l]);
  meta('og:image:alt', LANDING[l].lnPageTitle);
  out = out.replaceAll(`${SOCIAL_PREVIEW.uz}"`, `${SOCIAL_PREVIEW[l]}"`);
  return out.replace('</body>', () => `<noscript>${STYLE}<div class="nojs">${nav(l)}<main>${body}</main></div></noscript></body>`);
}

/** At most 200 characters, ending after a whole sentence, or after a whole word when the first sentence is longer. */
export function shorten(s: string, max = 200): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const end = cut.lastIndexOf('. ');
  return end > 0 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:]$/, '')}…`;
}

export function staticPages(html: string, help: HelpFile): Record<string, string> {
  const first = (d: LegalDoc) => shorten(d.sections[0]?.paragraphs?.[0] ?? d.title);
  const out: Record<string, string> = {};
  for (const l of ['uz', 'ru', 'en'] as const) {
    const w = WORDS[l];
    const ext = l === 'uz' ? '.html' : `.${l}.html`;
    const home = LANDING[l];
    const legal = (d: LegalDoc) => withText(html, l, legalHtml(d), `${d.title} - SamMeet`, first(d));
    out[`index${ext}`] = withText(html, l, `<h1>SamMeet</h1><p>${esc(home.lnPageDesc)}</p>${p(w.needsJs)}`, home.lnPageTitle, home.lnPageDesc);
    out[`help${ext}`] = withText(html, l, helpHtml(help, l), `${w.help} - SamMeet`, w.helpAbout);
    out[`privacy${ext}`] = legal(PRIVACY_TEXT[l]);
    out[`terms${ext}`] = legal(TERMS_TEXT[l]);
  }
  return out;
}

export function staticTextPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'sammeet-static-text',
    apply: 'build',
    configResolved(c) {
      outDir = /^(\/|[A-Za-z]:)/.test(c.build.outDir) ? c.build.outDir : join(c.root, c.build.outDir);
    },
    // writeBundle: after Vite wrote index.html, before the precompress plugin's closeBundle makes the .br and .gz copies.
    async writeBundle() {
      const help = JSON.parse(readFileSync(fileURLToPath(new URL('../../packages/help-content/faq.json', import.meta.url)), 'utf8')) as HelpFile;
      const html = await readFile(join(outDir, 'index.html'), 'utf8');
      await Promise.all(Object.entries(staticPages(html, help)).map(([name, body]) => writeFile(join(outDir, name), body)));
    },
  };
}
