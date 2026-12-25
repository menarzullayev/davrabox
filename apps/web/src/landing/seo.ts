import type { Lang } from '../i18n';

const LANGS: Lang[] = ['uz', 'ru', 'en'];

/** Language URLs of the landing page: the page renders the language named by ?lang= (see detectLang). */
export function languageUrl(origin: string, lang: Lang): string {
  return `${origin}/?lang=${lang}`;
}

/** schema.org description of the product and its publisher, built only from facts the page itself states. */
export function structuredData(origin: string, name: string, description: string, lang: Lang): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': `${origin}/#site`, url: `${origin}/`, name, inLanguage: lang },
      {
        '@type': 'SoftwareApplication',
        '@id': `${origin}/#app`,
        name,
        description,
        url: `${origin}/`,
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web',
        inLanguage: LANGS,
      },
    ],
  };
}

/** Social preview image of each language (public/brand, rendered by scripts/build-brand.mjs); index.html ships the Uzbek one. */
export const SOCIAL_PREVIEW: Record<Lang, string> = {
  uz: '/brand/social-preview.png',
  ru: '/brand/social-preview-ru.png',
  en: '/brand/social-preview-en.png',
};
export const OG_LOCALE: Record<Lang, string> = { uz: 'uz_UZ', ru: 'ru_RU', en: 'en_US' };

/** Adds (or refreshes) the canonical, hreflang alternates and JSON-LD of the landing page. Idempotent. Returns a cleanup. */
export function applyLandingSeo(doc: Document, origin: string, lang: Lang, name: string, description: string): () => void {
  const added: Element[] = [];
  const add = (el: Element) => {
    doc.head.appendChild(el);
    added.push(el);
  };
  const link = (rel: string, href: string, hreflang?: string) => {
    const el = doc.createElement('link');
    el.rel = rel;
    el.href = href;
    if (hreflang) el.hreflang = hreflang;
    el.dataset.seo = 'landing';
    add(el);
  };
  link('canonical', languageUrl(origin, lang));
  for (const l of LANGS) link('alternate', languageUrl(origin, l), l);
  link('alternate', `${origin}/`, 'x-default');
  const s = doc.createElement('script');
  s.type = 'application/ld+json';
  s.dataset.seo = 'landing';
  s.textContent = JSON.stringify(structuredData(origin, name, description, lang));
  add(s);
  // Social meta follows the language (link previews made from a rendered page, e.g. by a messenger's in-app browser).
  const restore: Array<() => void> = [];
  const meta = (selector: string, value: string) => {
    const el = doc.head.querySelector<HTMLMetaElement>(selector);
    if (!el) return;
    const before = el.getAttribute('content');
    el.setAttribute('content', value);
    restore.push(() => (before === null ? el.removeAttribute('content') : el.setAttribute('content', before)));
  };
  const image = `${origin}${SOCIAL_PREVIEW[lang]}`;
  meta('meta[property="og:image"]', image);
  meta('meta[name="twitter:image"]', image);
  meta('meta[property="og:locale"]', OG_LOCALE[lang]);
  meta('meta[property="og:description"]', description);
  return () => {
    added.forEach((e) => e.remove());
    restore.reverse().forEach((r) => r());
  };
}
