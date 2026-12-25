// Route decisions of the single-page build. The site has one address, "/": a signed-in browser gets the application there and
// everybody else the landing page (owner decision 2026-12-23); the application's sections live beside it ("/meetings", "/hr").
// "/app" stays as the entry the identity provider and the installed apps come back to, and every old "/app/..." address keeps
// working (canonicalPath). Pure functions (no DOM) so they can be tested; main.tsx and auth.ts use them.

import { parseKeyFromHash } from './e2ee/keys';
import { passcodeFromLocation } from './home/link-passcode';

const CODE = /^[0-9]{11,12}$/;

const trim = (p: string) => p.replace(/\/+$/, '');

/** The address without the "/app" prefix older versions had: "/app/meetings" -> "/meetings", "/app" -> "". */
const strip = (pathname: string) => {
  const p = trim(pathname);
  return p === '/app' ? '' : p.startsWith('/app/') ? p.slice('/app'.length) : p;
};

export function isLandingPath(pathname: string): boolean {
  return trim(pathname) === '';
}

/** The entry of the application: the identity provider and the installed apps open it; signed in, it becomes "/". */
export function isEntryPath(pathname: string): boolean {
  return trim(pathname) === '/app';
}

/**
 * Whether "/" shows the application instead of the landing page. A hash other than "#new" names a part of the landing page
 * (the public menu's "/#pricing") and ?lang= is a landing link in a language, so both always open the landing page.
 */
export function rootIsApp(loc: { pathname: string; search: string; hash: string }, signedInHere: boolean): boolean {
  if (!isLandingPath(loc.pathname) || !signedInHere) return false;
  return (loc.hash === '' || loc.hash === '#' || loc.hash === '#new') && !new URLSearchParams(loc.search).has('lang');
}

export function isSignupPath(pathname: string): boolean {
  return strip(pathname) === '/signup';
}

/** The invitation page ("/join-org#<token>"): a person opens an invite link from an organization administrator. */
export function isJoinOrgPath(pathname: string): boolean {
  return strip(pathname) === '/join-org';
}

/** The public legal pages ("/privacy", "/terms"): exact paths only, a trailing slash is tolerated. */
export function isPrivacyPath(pathname: string): boolean {
  return trim(pathname) === '/privacy';
}

export function isTermsPath(pathname: string): boolean {
  return trim(pathname) === '/terms';
}

/** The public help centre ("/help"): FAQ, short guides and the help assistant. */
export function isHelpPath(pathname: string): boolean {
  return trim(pathname) === '/help';
}

/** The office kiosk ("/kiosk"): a paired device checks employees in by face; it has no user sign-in. */
export function isKioskPath(pathname: string): boolean {
  return trim(pathname) === '/kiosk';
}

/** The application's sections and its two public pages; anything else is "not found". */
const APP_PAGES = ['/meetings', '/recordings', '/whiteboards', '/settings', '/devices', '/profile', '/appearance', '/signup', '/join-org'];

// The signed-in application's own screens. The URL says WHICH screen; secrets (passcode, E2EE key) never ride in it.
export type MeetingStage = 'prejoin' | 'wait' | 'call';
export type AppRoute =
  | { kind: 'page' }
  | { kind: 'meeting'; code: string; stage: MeetingStage }
  | { kind: 'admin'; section: string; tab: string }
  | { kind: 'hr'; section: string; tab: string }
  | { kind: 'platform' };

const MEETING_RE = /^\/m\/(\d{11,12})(?:\/(wait|call))?$/;
// The second part is a tab or, in the employees' files, the id of an employee.
const HR_RE = /^\/hr(?:\/([a-z-]+))?(?:\/([a-z0-9-]+))?$/;
const ADMIN_RE = /^\/admin(?:\/([a-z-]+))?(?:\/([a-z-]+))?$/;

export function parseAppRoute(pathname: string): AppRoute {
  const p = strip(pathname);
  const m = MEETING_RE.exec(p);
  if (m) return { kind: 'meeting', code: m[1]!, stage: m[2] === 'wait' ? 'wait' : m[2] === 'call' ? 'call' : 'prejoin' };
  const a = ADMIN_RE.exec(p);
  if (a) return { kind: 'admin', section: a[1] ?? '', tab: a[2] ?? '' };
  const h = HR_RE.exec(p);
  if (h) return { kind: 'hr', section: h[1] ?? '', tab: h[2] ?? '' };
  // The platform console of the super admin (PLATFORM_OWNER_SUBS); the API refuses everybody else.
  if (p === '/platform') return { kind: 'platform' };
  return { kind: 'page' };
}

export function meetingPath(code: string, stage: MeetingStage): string {
  return `/m/${code}${stage === 'prejoin' ? '' : `/${stage}`}`;
}

/** `/admin/audit`, `/admin/settings/security`; no section gives the overview address. */
export function adminPath(section = '', tab = ''): string {
  return `/admin${section ? `/${section}` : ''}${section && tab ? `/${tab}` : ''}`;
}

/** `/hr/people`, `/hr/settings/zones`; no section gives the section's own first page. */
export function hrPath(section = '', tab = ''): string {
  return `/hr${section ? `/${section}` : ''}${section && tab ? `/${tab}` : ''}`;
}

/** Sections that moved from the admin console to HR (owner decision 2026-12-23), under their old names. */
const MOVED: Record<string, string> = { '/attendance': '/hr', '/admin/users': '/hr/people', '/admin/departments': '/hr/departments', '/admin/attendance': '/hr/settings', '/admin/privacy': '/hr/people' };

/**
 * Today's address of an in-app page: drops the old "/app" prefix and follows the sections that moved. The entry "/app" itself
 * is kept (the sign-in comes back to it).
 */
export function canonicalPath(pathname: string): string {
  if (isEntryPath(pathname)) return '/app';
  const p = strip(pathname);
  return MOVED[p] ?? (p || '/');
}

/** The addresses of the retired admin console ("/admin#users", "/admin#settings/security") on the new ones; null for anything else. */
export function legacyAdminRedirect(loc: { pathname: string; hash?: string }): string | null {
  if (strip(loc.pathname) !== '/admin') return null;
  const [section = '', tab = ''] = (loc.hash ?? '').replace(/^#/, '').split('/');
  return section ? canonicalPath(adminPath(section, tab)) : null;
}

/**
 * Whether the site has a page at this address. Unknown addresses get the "not found" page instead of the application
 * quietly showing its home screen under a wrong URL. Labs and the style guide are checked by main.tsx before this.
 */
export function isKnownPath(pathname: string): boolean {
  if (/^\/j\/[^/]+$/.test(trim(pathname))) return true;
  const p = canonicalPath(pathname);
  if (p === '/' || p === '/app' || p === '/help' || p === '/kiosk' || p === '/privacy' || p === '/terms') return true;
  return parseAppRoute(p).kind !== 'page' || APP_PAGES.includes(p);
}

/** The sign-in entry with a query or fragment: `appUrl('?join=1')` -> "/app?join=1". */
export function appUrl(path = ''): string {
  return `/app${path}`;
}

/**
 * What of a link's fragment survives the redirect: the E2EE key and the passcode, each rebuilt from its validated value, so nothing
 * else rides along (decision 60: the short link `/j/<code>#k=<key>&pwd=<passcode>`).
 */
export function joinFragment(hash: string | undefined): string {
  const key = hash ? parseKeyFromHash(hash) : null;
  const pwd = hash ? passcodeFromLocation('', hash) : null;
  const parts = [key ? `k=${key}` : '', pwd ? `pwd=${encodeURIComponent(pwd)}` : ''].filter(Boolean);
  return parts.length ? `#${parts.join('&')}` : '';
}

/**
 * Old meeting links keep working: `/j/<code>`, `/?code=<code>` and the pre-/app `/?join=<code>` (also what the desktop
 * deep link opens) map to `/app?join=<code>`, the parameter the application already understands. Only well-formed
 * 11-12 digit codes are mapped, so the result can never be an open redirect. An OIDC callback (`code` together with
 * `state`) is never a join link.
 */
export function legacyJoinRedirect(loc: { pathname: string; search: string; hash?: string }): string | null {
  const p = trim(loc.pathname);
  const m = /^\/j\/([^/]+)$/.exec(p);
  const keep = joinFragment(loc.hash);
  if (m) return CODE.test(m[1]!) ? appUrl(`?join=${m[1]}`) + keep : null;
  if (p !== '') return null;
  const q = new URLSearchParams(loc.search);
  if (q.has('state')) return null;
  const code = q.get('join') ?? q.get('code');
  return code !== null && CODE.test(code) ? appUrl(`?join=${code}`) + keep : null;
}
