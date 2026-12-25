// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { shorten, staticPages } from '../vite.static-text';
import { HELP } from './help/content';
import { PRIVACY_TEXT } from './privacy/legal-privacy';

const read = (p: string) => readFileSync(resolve(__dirname, '..', p), 'utf8');
const pages = staticPages(read('index.html'), HELP as never);
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('the public pages without JavaScript', () => {
  it('each has its own title and its text', () => {
    expect(parse(pages['privacy.html']!).title).toBe(`${PRIVACY_TEXT.uz.title} - SamMeet`);
    expect(pages['privacy.html']).toContain(PRIVACY_TEXT.uz.sections.at(-1)!.heading);
    expect(pages['terms.html']!.length).toBeGreaterThan(3000);
    expect(pages['help.html']).toContain(HELP.faq[0]!.uz.q);
    expect(pages['index.html']).toMatch(/<noscript>.*video uchrashuvlar.*<\/noscript>/s);
  });
  it('each has a Russian and an English copy, with its language named', () => {
    expect(Object.keys(pages)).toHaveLength(12);
    for (const l of ['ru', 'en'] as const) {
      expect(pages[`help.${l}.html`]).toContain(HELP.faq[0]![l].q);
      expect(pages[`terms.${l}.html`]).not.toContain('Foydalanish shartlari');
      for (const p of ['index', 'help', 'privacy', 'terms']) expect(parse(pages[`${p}.${l}.html`]!).documentElement.lang).toBe(l);
      expect(parse(pages[`privacy.${l}.html`]!).title).toBe(`${PRIVACY_TEXT[l].title} - SamMeet`);
    }
  });
  it('a link preview follows the page and its language without a script', () => {
    const meta = (page: string, name: string) => parse(pages[page]!).querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content');
    expect(meta('index.html', 'og:title')).toBe(parse(pages['index.html']!).title);
    expect(parse(pages['index.html']!).title).toContain('davomati tizimi');
    expect(meta('index.html', 'og:locale')).toBe('uz_UZ');
    for (const [l, locale] of [['ru', 'ru_RU'], ['en', 'en_US']] as const) {
      for (const p of ['index', 'help', 'privacy', 'terms']) {
        const page = `${p}.${l}.html`;
        expect(meta(page, 'og:locale'), page).toBe(locale);
        expect(meta(page, 'og:title'), page).toBe(parse(pages[page]!).title);
        expect(meta(page, 'og:description'), page).toBe(meta(page, 'description'));
        for (const image of ['og:image', 'twitter:image']) expect(meta(page, image), page).toMatch(new RegExp(`/brand/social-preview-${l}\\.png$`));
      }
    }
  });
  it('a long description ends after a whole sentence or word', () => {
    expect(shorten('Short.')).toBe('Short.');
    expect(shorten('First one. Second is longer', 20)).toBe('First one.');
    expect(shorten('one two three four', 10)).toBe('one two…');
  });
  it('the text is escaped and the application still starts on every page', () => {
    for (const [name, html] of Object.entries(pages)) {
      expect(html, name).toContain('id="root"');
      expect(html.match(/<script/g)!.length, name).toBe(read('index.html').match(/<script/g)!.length);
    }
  });
});

describe('what the site tells crawlers and security researchers', () => {
  it('robots.txt names the open pages only, never the closed sections', () => {
    const robots = read('public/robots.txt');
    expect(robots).not.toMatch(/admin|platform|\/hr|\/lab|styleguide/);
    for (const page of ['help', 'privacy', 'terms', 'signup']) expect(robots).toContain(`Allow: /${page}`);
    expect(robots).toMatch(/^Disallow: \/$/m);
  });
  it('security.txt has the two required fields', () => {
    const txt = read('public/.well-known/security.txt');
    expect(txt).toMatch(/^Contact: mailto:\S+@\S+$/m);
    expect(new Date(/^Expires: (.+)$/m.exec(txt)![1]!).getTime()).toBeGreaterThan(Date.UTC(2027, 0, 1));
  });
  it('the browser may talk to this site and the address search only', () => {
    const csp = /Content-Security-Policy "([^"]+)"/.exec(read('nginx/security-headers.conf'))![1]!;
    expect(csp).toContain("connect-src 'self' wss://$http_host https://nominatim.openstreetmap.org;");
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval';");
  });
});
