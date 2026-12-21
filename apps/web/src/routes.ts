// Route decisions of the single-page build: the landing page lives at "/", the application at "/app", the admin
// console at "/admin". Pure functions (no DOM) so they can be tested; main.tsx and auth.ts use them.

import { parseKeyFromHash } from './e2ee/keys';
import { passcodeFromLocation } from './home/link-passcode';

const CODE = /^[0-9]{11,12}$/;

const trim = (p: string) => p.replace(/\/+$/, '');

/** True for /app and everything below it (not for look-alikes such as /application). */
export function isAppPath(pathname: string): boolean {
  const p = trim(pathname);
  return p === '/app' || p.startsWith('/app/');
}

export function isLandingPath(pathname: string): boolean {
  return trim(pathname) === '';
}

export function isSignupPath(pathname: string): boolean {
  return trim(pathname) === '/app/signup';
}

/** The invitation page ("/app/join-org#<token>"): a person opens an invite link from an organization administrator. */
export function isJoinOrgPath(pathname: string): boolean {
  return trim(pathname) === '/app/join-org';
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

/** The addresses under /app the application has (its sections and the two public pages); anything else is "not found". */
const APP_PAGES = ['', 'meetings', 'recordings', 'whiteboards', 'attendance', 'settings', 'devices', 'profile', 'appearance', 'signup', 'join-org'];

// The signed-in application's own screens. The URL says WHICH screen; secrets (passcode, E2EE key) never ride in it.
export type MeetingStage = 'prejoin' | 'wait' | 'call';
export type AppRoute =
  | { kind: 'page' }
  | { kind: 'meeting'; code: string; stage: MeetingStage }
  | { kind: 'admin'; section: string; tab: string }
  | { kind: 'platform' };

const MEETING_RE = /^\/app\/m\/(\d{11,12})(?:\/(wait|call))?$/;
const ADMIN_RE = /^\/app\/admin(?:\/([a-z-]+))?(?:\/([a-z-]+))?$/;

export function parseAppRoute(pathname: string): AppRoute {
  const p = trim(pathname);
  const m = MEETING_RE.exec(p);
  if (m) return { kind: 'meeting', code: m[1]!, stage: m[2] === 'wait' ? 'wait' : m[2] === 'call' ? 'call' : 'prejoin' };
  const a = ADMIN_RE.exec(p);
  if (a) return { kind: 'admin', section: a[1] ?? '', tab: a[2] ?? '' };
  // The platform console of the super admin (PLATFORM_OWNER_SUBS); the API refuses everybody else.
  if (p === '/app/platform') return { kind: 'platform' };
  return { kind: 'page' };
}

export function meetingPath(code: string, stage: MeetingStage): string {
  return `/app/m/${code}${stage === 'prejoin' ? '' : `/${stage}`}`;
}

/** `/app/admin/users`, `/app/admin/settings/security`; no section gives the overview address. */
export function adminPath(section = '', tab = ''): string {
  return `/app/admin${section ? `/${section}` : ''}${section && tab ? `/${tab}` : ''}`;
}

/** The addresses of the retired admin console ("/admin#users", "/admin#settings/security") on the new ones; null for anything else. */
export function legacyAdminRedirect(loc: { pathname: string; hash?: string }): string | null {
  const p = trim(loc.pathname);
  if (p !== '/admin' && !p.startsWith('/admin/')) return null;
  const [section = '', tab = ''] = (loc.hash ?? '').replace(/^#/, '').split('/');
  const sub = p.slice('/admin'.length).replace(/^\//, '');
  return adminPath(section || sub.split('/')[0] || '', tab);
}

/**
 * Whether the site has a page at this address. Unknown addresses get the "not found" page instead of the application
 * quietly showing its home screen under a wrong URL. Labs and the style guide are checked by main.tsx before this.
 */
export function isKnownPath(pathname: string): boolean {
  const p = trim(pathname);
  if (p === '' || p === '/help' || p === '/kiosk' || p === '/privacy' || p === '/terms') return true;
  if (p === '/admin' || p.startsWith('/admin/')) return true;
  if (/^\/j\/[^/]+$/.test(p)) return true;
  if (!isAppPath(p)) return false;
  if (parseAppRoute(p).kind !== 'page') return true;
  return APP_PAGES.includes(p.slice('/app/'.length)) || p === '/app';
}

/** `appUrl()` -> "/app"; `appUrl('signup')` -> "/app/signup"; `appUrl('?join=1')` -> "/app?join=1". */
export function appUrl(path = ''): string {
  if (!path) return '/app';
  if (path.startsWith('?') || path.startsWith('#')) return `/app${path}`;
  return `/app/${path.replace(/^\/+/, '')}`;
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
