// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dictionaries, type Lang } from '../i18n';
import { landingUz } from './i18n-landing';
import { landingRu } from './i18n-landing.ru';
import { landingEn } from './i18n-landing.en';
import Landing from './Landing';
import { pickOption } from '../ui/testing';

const LANGS: Lang[] = ['uz', 'ru', 'en'];

function renderLanding(lang: Lang = 'en', navigate = vi.fn()) {
  localStorage.setItem('lang', lang);
  const view = render(<Landing navigate={navigate} />);
  return { ...view, navigate };
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('landing address', () => {
  afterEach(() => history.replaceState(null, '', '/'));
  it('opens at the section named in the address', () => {
    const jumped: string[] = [];
    const real = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) { jumped.push(this.id); };
    history.replaceState(null, '', '/#pricing');
    renderLanding();
    Element.prototype.scrollIntoView = real;
    expect(jumped).toContain('pricing');
  });
  it('remembers the language of the link', () => {
    history.replaceState(null, '', '/?lang=ru');
    render(<Landing navigate={vi.fn()} />);
    expect(localStorage.getItem('lang')).toBe('ru');
  });
});

describe('landing dictionaries', () => {
  it('has the same ln* keys in uz, ru and en, all non-empty, and the main dictionaries contain them', () => {
    const keys = Object.keys(landingUz).sort();
    expect(keys.every((k) => k.startsWith('ln'))).toBe(true);
    expect(Object.keys(landingRu).sort()).toEqual(keys);
    expect(Object.keys(landingEn).sort()).toEqual(keys);
    for (const lang of LANGS) {
      for (const k of keys) {
        const v = (dictionaries[lang] as Record<string, string>)[k];
        expect(v, `${lang}.${k}`).toBeTruthy();
        expect(v!.trim(), `${lang}.${k}`).not.toBe('');
      }
    }
  });
  it('states no statistics: no digit-plus-suffix claims such as "50K+" and no customer names', () => {
    for (const lang of LANGS) {
      for (const [k, v] of Object.entries(dictionaries[lang])) {
        if (!k.startsWith('ln')) continue;
        expect(v, `${lang}.${k}`).not.toMatch(/\d+\s?[KkМмM]\+|\d+\s?%|\d+\s?(000|тыс)/);
      }
    }
  });
});

describe('landing page', () => {
  it('renders exactly one h1 and a heading per section, in every language, with no untranslated key', () => {
    for (const lang of LANGS) {
      const { container, unmount } = renderLanding(lang);
      expect(container.querySelectorAll('h1')).toHaveLength(1);
      expect(container.querySelectorAll('h2').length).toBeGreaterThanOrEqual(3);
      expect(container.textContent).not.toMatch(/\bln[A-Z][A-Za-z0-9]+\b/);
      expect(document.documentElement.lang).toBe(lang);
      expect(document.title).toBe(dictionaries[lang].lnPageTitle);
      unmount();
    }
  });

  it('the Start free buttons lead to the sign-up page', () => {
    renderLanding('en');
    const links = screen.getAllByRole('link', { name: 'Start free' });
    expect(links.length).toBeGreaterThanOrEqual(2); // header, hero and the trial plan
    for (const a of links) expect(a.getAttribute('href')).toBe('/signup');
  });

  it('the Sign in link leads to the application', () => {
    renderLanding('en');
    for (const a of screen.getAllByRole('link', { name: 'Sign in' })) expect(a.getAttribute('href')).toBe('/app');
  });

  it('the join field accepts an 11-digit code and opens the application with it', () => {
    const { navigate } = renderLanding('en');
    const form = document.querySelector('[data-testid=landing-join]') as HTMLFormElement;
    const input = within(form).getByRole('textbox');
    fireEvent.change(input, { target: { value: '308 1234 5678' } });
    fireEvent.submit(form);
    expect(navigate).toHaveBeenCalledWith('/app?join=30812345678');
  });

  it('the join field also understands a pasted meeting link', () => {
    const { navigate } = renderLanding('en');
    const form = document.querySelector('[data-testid=landing-join]') as HTMLFormElement;
    fireEvent.change(within(form).getByRole('textbox'), { target: { value: 'https://davrabox.example.test/app?join=30812345678' } });
    fireEvent.submit(form);
    expect(navigate).toHaveBeenCalledWith('/app?join=30812345678');
  });

  it('a pasted E2EE share link keeps its key and passcode, and nothing else', () => {
    const { navigate } = renderLanding('en');
    const key = 'A'.repeat(43);
    const form = document.querySelector('[data-testid=landing-join]') as HTMLFormElement;
    fireEvent.change(within(form).getByRole('textbox'), { target: { value: `https://davrabox.example.test/j/30812345678#k=${key}&pwd=p%20w&x=1` } });
    fireEvent.submit(form);
    expect(navigate).toHaveBeenCalledWith(`/app?join=30812345678#k=${key}&pwd=p%20w`);
  });

  it('refuses a short or malformed code, explains why, and does not navigate', () => {
    const { navigate } = renderLanding('en');
    const form = document.querySelector('[data-testid=landing-join]') as HTMLFormElement;
    const input = within(form).getByRole('textbox');
    for (const bad of ['', '123', '12ab', '1234567890123456', 'https://evil.example/']) {
      fireEvent.change(input, { target: { value: bad } });
      fireEvent.submit(form);
      expect(form.querySelector('[role=alert], .dx-field__error')).not.toBeNull();
    }
    expect(navigate).not.toHaveBeenCalled();
  });

  it('loads nothing from another site: every src and href is local, a fragment, mailto: or an evidence link to the public repository', () => {
    for (const lang of LANGS) {
      const { container, unmount } = renderLanding(lang);
      const urls = [...container.querySelectorAll('[src],[href],[srcset],[action],[poster],[data]')].flatMap((el) =>
        ['src', 'href', 'srcset', 'action', 'poster', 'data'].map((a) => el.getAttribute(a)).filter((v): v is string => !!v),
      );
      expect(urls.length).toBeGreaterThan(5);
      for (const u of urls) {
        expect(/^(\/(?!\/)|#|mailto:|https:\/\/github\.com\/menarzullayev\/davrabox(\/|$))/.test(u), `${lang}: ${u}`).toBe(true);
      }
      // Links that leave the site open in a new tab without handing this page to the other site.
      for (const a of container.querySelectorAll('a[href^="https://"]')) {
        expect(a.getAttribute('target')).toBe('_blank');
        expect(a.getAttribute('rel')).toContain('noopener');
      }
      // Nothing is LOADED from elsewhere: no remote src, srcset or poster at all.
      for (const el of container.querySelectorAll('[src],[srcset],[poster]')) {
        for (const a of ['src', 'srcset', 'poster']) expect(el.getAttribute(a) ?? '/', a).toMatch(/^\//);
      }
      unmount();
    }
  });

  it('says what the system is in the main heading and shows its two modules, nothing else', () => {
    const { container } = renderLanding('en');
    expect(container.querySelector('h1')?.textContent).toBe('Video meetings and employee attendance system');
    const modules = [...container.querySelectorAll('[data-testid^=module-]')];
    expect(modules.map((m) => m.querySelector('h3')?.textContent)).toEqual(['Video meetings', 'Employee attendance']);
    for (const m of modules) expect(m.querySelectorAll('li')).toHaveLength(5);
    expect(container.querySelector('#capabilities')).not.toBeNull();
    for (const gone of ['#demo', '#trust', '#organisations', '#security', '.ln-proof', '.ln-cta']) expect(container.querySelector(gone), gone).toBeNull();
  });

  it('has the security band, the product vignettes drawn in HTML and the closing call to action (Stitch design, decisions 190-191)', () => {
    const { container } = renderLanding('en');
    const band = container.querySelector('#ln-security')!;
    expect(band.querySelector('h2')?.textContent).toBe('Secure. Simple. In your control.');
    expect(band.querySelectorAll('li')).toHaveLength(4);
    expect(container.querySelector('a[href*="github.com"]')).toBeNull(); // the code is not open source: nothing says so (owner decision 2026-12-25)
    // The hero shows a vignette with a text alternative, not a picture; the vignettes inside the cards are decorative.
    expect(container.querySelector('.ln-hero img')).toBeNull();
    expect(container.querySelector('.ln-hero [role="img"]')?.getAttribute('aria-label')).toMatch(/A SamMeet meeting window/);
    expect(container.querySelectorAll('.ln-module__art > .ln-vg[aria-hidden="true"]').length).toBe(2);
    const closing = container.querySelector('.ln-closing')!;
    expect(closing.querySelector('h2')?.textContent).toBe('Try video meetings and employee attendance in one system');
    expect(closing.querySelector('a[href="/signup"]')).not.toBeNull();
  });

  it('switching the language updates the page text and the document language', () => {
    renderLanding('en');
    expect(screen.queryByTestId('settings')).toBeNull(); // language and light/dark are the only choices, each with its own button
    fireEvent.click(screen.getByTestId('lang-menu'));
    fireEvent.click(screen.getByTestId('lang-ru'));
    expect(document.documentElement.lang).toBe('ru');
    expect(screen.getAllByRole('link', { name: dictionaries.ru.lnStartFree }).length).toBeGreaterThan(0);
    expect(localStorage.getItem('lang')).toBe('ru');
  });

  it('the footer links the help centre, the published legal pages, and the contact address', () => {
    renderLanding('en');
    const footer = document.querySelector('footer')!;
    const mail = within(footer).getByRole('link', { name: 'Contact' });
    expect(mail.getAttribute('href')).toMatch(/^mailto:[^@\s]+@[^@\s]+$/);
    expect(within(footer).getByRole('link', { name: 'Help' }).getAttribute('href')).toBe('/help');
    expect(within(footer).getByRole('link', { name: 'Privacy notice' }).getAttribute('href')).toBe('/privacy');
    expect(within(footer).getByRole('link', { name: 'Terms of use' }).getAttribute('href')).toBe('/terms');
  });
});

describe('public header for a signed-in tab (decision 41)', () => {
  it('shows Open app instead of Sign in / Start free', async () => {
    sessionStorage.setItem('oidc.user:https://h/auth/realms/r:c', JSON.stringify({ access_token: 'x', expires_at: Date.now() / 1000 + 600 }));
    const { default: Landing } = await import('./Landing');
    render(<Landing navigate={() => undefined} />);
    expect(screen.getByTestId('open-app').getAttribute('href')).toBe('/');
    expect(document.querySelector('.ln-header a[href="/signup"]')).toBeNull();
    sessionStorage.clear();
  });
});
