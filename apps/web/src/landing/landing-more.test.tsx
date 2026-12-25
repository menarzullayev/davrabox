// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dictionaries, type Lang } from '../i18n';
import { HELP } from '../help/content';
import { parseManifest, sizeMb } from './downloads';
import { lnMoreUz } from './i18n-landing-more';
import { lnMoreRu } from './i18n-landing-more.ru';
import { lnMoreEn } from './i18n-landing-more.en';
import { MENU, REPO_URL } from './menu';
import { MegaMenu, MenuSheet } from './sections/MegaMenu';
import { Downloads, Pricing } from './sections/More';

const SHA = 'a'.repeat(64);
const RUN = `${REPO_URL}/actions/runs/45838432442`;
const good = {
  items: [
    { platform: 'android', file: 'davrabox-0.1.0-beta.apk', url: '/downloads/davrabox-0.1.0-beta.apk', size: 3_805_566, sha256: SHA, version: '0.1.0-beta', commit: 'e5ac17d0', runUrl: RUN, builtAt: '2026-11-26T14:22:56Z' },
    { platform: 'windows', file: 'SamMeet-Setup-0.1.0.exe', url: '/downloads/SamMeet-Setup-0.1.0.exe', size: 98_000_000, sha256: SHA.replace(/a/g, 'b'), version: '0.1.0', commit: '329f9ce', runUrl: RUN, builtAt: '2026-11-26T14:22:56Z' },
  ],
};

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('landing package dictionaries', () => {
  it('has the same keys in uz, ru and en, all non-empty', () => {
    const keys = Object.keys(lnMoreUz).sort();
    expect(Object.keys(lnMoreRu).sort()).toEqual(keys);
    expect(Object.keys(lnMoreEn).sort()).toEqual(keys);
    for (const d of [lnMoreUz, lnMoreRu, lnMoreEn]) for (const k of keys) expect((d as Record<string, string>)[k]!.trim(), k).not.toBe('');
  });

  it('every menu label and description exists in every language', () => {
    for (const lang of ['uz', 'ru', 'en'] as Lang[]) {
      for (const it of MENU) {
        expect(dictionaries[lang][it.title], `${lang}.${it.title}`).toBeTruthy();
        expect(dictionaries[lang][it.desc], `${lang}.${it.desc}`).toBeTruthy();
      }
    }
  });
});

describe('header menu (desktop)', () => {
  it('is four plain links: features, apps, pricing and help', () => {
    render(<MegaMenu lang="ru" />);
    const nav = screen.getByRole('navigation');
    const links = within(nav).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/#capabilities', '/#download', '/#pricing', '/help']);
    expect(screen.getByTestId('menu-pricing').textContent).toBe('Тарифы');
    expect(nav.querySelector('button')).toBeNull();
  });
});

describe('menu sheet (narrow screens)', () => {
  it('is a modal dialog with every link, closes with Escape and gives focus back to the menu button', async () => {
    render(<MenuSheet lang="uz" />);
    const open = screen.getByTestId('menu-open');
    fireEvent.click(open);
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const hrefs = within(dialog).getAllByRole('link').map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(MENU.map((i) => i.href));
    expect(document.body.style.overflow).toBe('hidden');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(open));
    expect(document.body.style.overflow).toBe('');
  });
});

describe('pricing', () => {
  it('shows the personal account, Business and Enterprise; the personal plan lists the real limits, paid plans say "Contact us"', () => {
    render(<Pricing lang="en" />);
    const plans = screen.getAllByTestId('plan');
    expect(plans.map((p) => p.getAttribute('data-plan'))).toEqual(['trial', 'business', 'enterprise']);
    const trial = plans[0]!;
    // the personal-account limits of apps/api/src/signup/limits.ts (PERSONAL = 100 participants, 60 minutes per meeting, no end date)
    expect(trial.textContent).toMatch(/Personal account/);
    expect(trial.textContent).toMatch(/No end date/);
    expect(trial.textContent).toMatch(/Up to 100 participants/);
    expect(trial.textContent).toMatch(/Meetings up to 60 minutes/);
    expect(trial.textContent).not.toMatch(/25 MB/); // new meetings are encrypted: no file sharing in them
    expect(within(trial).getByRole('link', { name: 'Start free' }).getAttribute('href')).toBe('/signup');
    for (const p of plans.slice(1)) {
      const a = within(p).getByRole('link', { name: 'Contact us' });
      expect(a.getAttribute('href')).toMatch(/^mailto:sammeeet\.uz@gmail\.com\?subject=/);
      expect(p.textContent).toMatch(/Price on agreement/);
      expect(p.textContent).not.toMatch(/\$|сум|so‘m|\d+\s?(participants|accounts)/);
    }
  });
});

describe('downloads', () => {
  it('parseManifest keeps only well-formed entries served from /downloads/ and tied to a CI run of this repository', () => {
    expect(parseManifest(good)).toHaveLength(2);
    expect(parseManifest(null)).toEqual([]);
    expect(parseManifest({ items: 'x' })).toEqual([]);
    const bad = (patch: Record<string, unknown>) => parseManifest({ items: [{ ...good.items[0], ...patch }] });
    expect(bad({ url: 'https://evil.example/x.apk' })).toEqual([]);
    expect(bad({ file: '../x.apk', url: '/downloads/../x.apk' })).toEqual([]);
    expect(bad({ file: 'x.exe', url: '/downloads/x.exe' })).toEqual([]); // wrong extension for android
    expect(bad({ sha256: 'zz' })).toEqual([]);
    expect(bad({ runUrl: 'https://github.com/someone/else/actions/runs/1' })).toEqual([]);
    expect(bad({ size: -1 })).toEqual([]);
    expect(bad({ commit: 'not-a-sha' })).toEqual([]);
    expect(parseManifest({ items: [good.items[0], { ...good.items[0], file: 'b.apk', url: '/downloads/b.apk' }] })).toHaveLength(1);
  });

  it('shows the files with size, a folded SHA-256 and a one-line unsigned-beta note with the install guides', async () => {
    render(<Downloads lang="en" fetchManifest={() => Promise.resolve(good)} />);
    const android = await screen.findByTestId('download-link-android');
    expect(android.getAttribute('href')).toBe('/downloads/davrabox-0.1.0-beta.apk');
    expect(android.getAttribute('download')).toBe('davrabox-0.1.0-beta.apk');
    expect(screen.getByTestId('sha-android').textContent).toBe(SHA);
    const card = screen.getByTestId('download-android');
    expect(card.textContent).toContain(`${sizeMb(3_805_566, 'en')} MB`);
    expect(within(card).queryByRole('link', { name: /CI build/ })).toBeNull();
    expect(screen.getByTestId('sha-android').closest('details')).not.toBeNull();
    const warn = screen.getByTestId('beta-warning');
    expect(warn.textContent).toMatch(/not signed yet/);
    expect(warn.tagName).toBe('P');
    const guide = within(warn).getByRole('link', { name: 'Android install guide' }).getAttribute('href')!;
    const verify = within(warn).getByRole('link', { name: 'How to check the SHA-256' }).getAttribute('href')!;
    expect(HELP.guides.some((g) => guide === `/help#guide-${g.id}`)).toBe(true);
    expect(HELP.faq.some((e) => verify === `/help#faq-${e.id}`)).toBe(true);
  });

  it('says so when no files are published (manifest missing), never shows a dead link', async () => {
    render(<Downloads lang="uz" fetchManifest={() => Promise.reject(new Error('404'))} />);
    await waitFor(() => expect(screen.getAllByText(dictionaries.uz.lnDlUnavailable)).toHaveLength(2));
    expect(screen.queryByTestId('download-link-android')).toBeNull();
    await act(async () => undefined);
  });

  it('copies the checksum', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.assign(navigator, { clipboard: { writeText } });
    render(<Downloads lang="en" fetchManifest={() => Promise.resolve(good)} />);
    const card = await screen.findByTestId('download-windows');
    fireEvent.click(await within(card).findByRole('button', { name: 'Copy' })); // the card exists while the manifest still loads
    expect(writeText).toHaveBeenCalledWith('b'.repeat(64));
    await within(card).findByRole('button', { name: 'Copied' });
  });
});
