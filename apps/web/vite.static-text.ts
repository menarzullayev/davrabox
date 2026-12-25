import { readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { PRIVACY_TEXT } from './src/privacy/legal-privacy';
import { TERMS_TEXT } from './src/privacy/legal-terms';
import type { LegalDoc } from './src/privacy/legal-types';

// The public pages are drawn by JavaScript, so a reader without it (and a crawler that does not run it) saw only a spinner. The
// build writes help.html, privacy.html and terms.html: the same page with its own title and description and the text in <noscript>.
// The text comes from the files the application itself shows, in Uzbek (the default language), so the two cannot differ.

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const p = (s: string) => `<p>${esc(s)}</p>`;
const list = (items: string[] | undefined, tag = 'ul') => (items?.length ? `<${tag}>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</${tag}>` : '');

interface HelpFile {
  categories: { id: string; uz: string }[];
  guides: { uz: { title: string; steps: string[] } }[];
  faq: { cat: string; uz: { q: string; a: string } }[];
}

const NAV = '<nav><a href="/">SamMeet</a> · <a href="/help">Yordam</a> · <a href="/privacy">Maxfiylik siyosati</a> · <a href="/terms">Foydalanish shartlari</a></nav>';
const NEEDS_JS = 'Uchrashuv va davomat bo‘limlari ishlashi uchun brauzerda JavaScript yoqilgan bo‘lishi kerak.';
/* The boot spinner gives way to the text; colours for both themes, since the saved one cannot be read without a script. */
const STYLE = '<style>.boot{display:none!important}.nojs{max-width:46rem;margin:0 auto;padding:2rem 1.25rem;color:#eef0fc;font:1rem/1.6 system-ui,sans-serif}.nojs a{color:#3ad6ca}</style>';

export const legalHtml = (d: LegalDoc) =>
  `<h1>${esc(d.title)}</h1>${p(d.updated)}${d.sections.map((s) => `<h2>${esc(s.heading)}</h2>${(s.paragraphs ?? []).map(p).join('')}${list(s.items)}`).join('')}`;

export const helpHtml = (h: HelpFile) =>
  `<h1>Yordam markazi</h1>${h.guides.map((g) => `<h2>${esc(g.uz.title)}</h2>${list(g.uz.steps, 'ol')}`).join('')}${h.categories
    .map((c) => `<h2>${esc(c.uz)}</h2>${h.faq.filter((f) => f.cat === c.id).map((f) => `<h3>${esc(f.uz.q)}</h3>${p(f.uz.a)}`).join('')}`)
    .join('')}`;

/** The page with `body` for readers without JavaScript; `title` and `description` replace the general ones when given. Pure. */
export function withText(html: string, body: string, title?: string, description?: string): string {
  let out = html;
  if (title) out = out.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)} - SamMeet</title>`);
  if (description) out = out.replace(/(<meta name="description" content=")[^"]*/, (_m, a: string) => a + esc(description));
  return out.replace('</body>', () => `<noscript>${STYLE}<div class="nojs">${NAV}<main>${body}</main></div></noscript></body>`);
}

export function staticPages(html: string, help: HelpFile): Record<string, string> {
  const about = /<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? '';
  const first = (d: LegalDoc) => (d.sections[0]?.paragraphs?.[0] ?? d.title).slice(0, 200);
  const privacy = PRIVACY_TEXT.uz;
  const terms = TERMS_TEXT.uz;
  return {
    // `about` is already escaped: it is copied from the page's own attribute.
    'index.html': withText(html, `<h1>SamMeet</h1><p>${about}</p>${p(NEEDS_JS)}`),
    'help.html': withText(html, helpHtml(help), 'Yordam markazi', 'SamMeet bo‘yicha qisqa qo‘llanmalar va savol-javoblar.'),
    'privacy.html': withText(html, legalHtml(privacy), privacy.title, first(privacy)),
    'terms.html': withText(html, legalHtml(terms), terms.title, first(terms)),
  };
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
