/**
 * Pure security policy of the desktop shell (no Electron imports, so it is unit-tested directly).
 * The shell only ever shows the DavraBox web client; everything else is refused or handed to the system browser.
 */

declare const __DAVRA_APP_URL__: string | undefined; // set by scripts/build.mjs from DAVRA_APP_URL
export const DEFAULT_APP_URL = (typeof __DAVRA_APP_URL__ === 'string' && __DAVRA_APP_URL__) || 'https://sammeet.uz';
export const DEEP_LINK_SCHEME = 'davrabox';

/** Normalises the configured app URL to its origin; only https (or http on localhost for development) is accepted. */
export function appOriginFrom(raw: string | undefined): string {
  const value = raw && raw.trim() ? raw.trim() : DEFAULT_APP_URL;
  const u = new URL(value);
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('DAVRABOX_URL must be https');
  if (u.username || u.password) throw new Error('DAVRABOX_URL must not contain credentials');
  return u.origin;
}

/** In-app navigation is limited to the app origin (login, API and signalling are same-origin behind the edge proxy). */
export function isAllowedNavigation(target: string, appOrigin: string): boolean {
  try {
    const u = new URL(target);
    return u.origin === appOrigin && !u.username && !u.password;
  } catch {
    return false;
  }
}

/** How long a sign-in may take from its start on APP_ORIGIN/auth/ until the window is back on the app origin. */
export const AUTH_FLOW_MS = 5 * 60_000;

/**
 * Sign-in is brokered by Keycloak under APP_ORIGIN/auth/ and may bounce through Google, Microsoft or a corporate IdP.
 * `flow` is the time the sign-in started (null = none). Off-origin https pages are allowed only while it is active.
 */
export function isAllowedAuthNavigation(target: string, appOrigin: string, flow: number | null, now: number): boolean {
  if (isAllowedNavigation(target, appOrigin)) return true;
  if (flow === null || now - flow > AUTH_FLOW_MS || now < flow) return false;
  try {
    const u = new URL(target);
    return u.protocol === 'https:' && !u.username && !u.password && u.hostname.length > 0;
  } catch {
    return false;
  }
}

/** The sign-in state after the window moves to `target`: starts at APP_ORIGIN/auth/, ends on any other app-origin page or on timeout. */
export function nextAuthFlow(target: string, appOrigin: string, flow: number | null, now: number): number | null {
  if (isAllowedNavigation(target, appOrigin)) return new URL(target).pathname.startsWith('/auth/') ? now : null;
  return flow !== null && now - flow <= AUTH_FLOW_MS ? flow : null;
}

/** Links that may be opened in the user's default browser: plain https without embedded credentials. */
export function isSafeExternalUrl(target: string): boolean {
  try {
    const u = new URL(target);
    return u.protocol === 'https:' && !u.username && !u.password && u.hostname.length > 0;
  } catch {
    return false;
  }
}

/** The E2EE key and passcode ride in the fragment of a meeting link (#k=<key>&pwd=<passcode>): a short, fixed alphabet. */
const LINK_HASH = /^#[A-Za-z0-9_\-=&.~%+]{1,512}$/;
const MEETING_CODE = /^[0-9]{11,12}$/;

/** davrabox://join/<11-12 digit meeting code>[#k=...&pwd=...]  ->  the code (and fragment); anything else is rejected. */
export function parseDeepLink(raw: string): { code: string; hash?: string } | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== `${DEEP_LINK_SCHEME}:` || u.hostname !== 'join' || u.username || u.password || u.port || u.search) return null;
  if (u.hash && !LINK_HASH.test(u.hash)) return null;
  const m = /^\/([0-9]{11,12})\/?$/.exec(u.pathname);
  if (!m) return null;
  return u.hash ? { code: m[1]!, hash: u.hash } : { code: m[1]! };
}

/**
 * A meeting link from outside the window (command line, "open with", macOS open-url): the app's own short link
 * <appOrigin>/j/<code>[#k=...&pwd=...] or davrabox://join/<code>[#...]. Returns the app address to open, always on
 * the app origin, or null. Other hosts, paths, queries and credentials are rejected.
 */
export function resolveJoinLink(raw: string | undefined, appOrigin: string): { code: string; url: string } | null {
  if (!raw || raw.length > 2048) return null;
  const deep = parseDeepLink(raw);
  if (deep) return { code: deep.code, url: `${appOrigin}/j/${deep.code}${deep.hash ?? ''}` };
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.origin !== appOrigin || u.username || u.password || u.search) return null;
  if (u.hash && !LINK_HASH.test(u.hash)) return null;
  const code = /^\/j\/([0-9]+)\/?$/.exec(u.pathname)?.[1];
  if (!code || !MEETING_CODE.test(code)) return null;
  return { code, url: `${appOrigin}/j/${code}${u.hash}` };
}

/** The first command-line argument that is a meeting link (Windows and Linux pass the link to a new instance this way). */
export function joinLinkFromArgv(argv: readonly string[], appOrigin: string): { code: string; url: string } | null {
  for (const a of argv) {
    const link = resolveJoinLink(a, appOrigin);
    if (link) return link;
  }
  return null;
}

// notifications: meeting and check-in reminders shown by the page; geolocation: the attendance check-in position;
// fileSystem: the save picker a local recording writes to (the person picks the file).
const ALLOWED_PERMISSIONS = new Set(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write', 'notifications', 'geolocation', 'fileSystem']);

/** Camera, microphone, screen capture, notifications, location and the save picker go to the app origin only; everything else is denied. */
export function isAllowedPermission(permission: string, requestingUrl: string, appOrigin: string): boolean {
  if (!ALLOWED_PERMISSIONS.has(permission)) return false;
  try {
    return new URL(requestingUrl).origin === appOrigin;
  } catch {
    return false;
  }
}

/** Downloads the shell accepts: files the app page itself produces (same origin or its blob: URLs, e.g. a recording or an export). */
export function isAllowedDownload(url: string, appOrigin: string): boolean {
  if (url.startsWith('blob:')) return isAllowedNavigation(url.slice('blob:'.length), appOrigin);
  if (url.startsWith('data:')) return false;
  return isAllowedNavigation(url, appOrigin);
}

/**
 * Whether a failed load should show the offline page: the main frame of an app-origin page, not a load the window
 * itself aborted (ERR_ABORTED -3, e.g. a navigation replaced by another) and not a blocked navigation (-20, ERR_BLOCKED_BY_CLIENT).
 */
export function shouldShowOffline(errorCode: number, isMainFrame: boolean, url: string, appOrigin: string): boolean {
  if (!isMainFrame || errorCode === -3 || errorCode === -20 || errorCode >= 0) return false;
  return isAllowedNavigation(url, appOrigin);
}

/** Whether the app's address answered with a server or tunnel error (5xx) in the main frame. */
export function shouldShowOfflineForStatus(status: number, url: string, appOrigin: string): boolean {
  if (status < 500 || status > 599) return false;
  try {
    return new URL(url).origin === appOrigin;
  } catch {
    return false;
  }
}

/** The shell's own pages (screen picker, offline page) are served from the package under this scheme, never file://. */
export const SHELL_SCHEME = 'sammeet-shell';
const SHELL_FILES = new Set(['picker.html', 'picker.js', 'offline.html', 'offline.js', 'shell.css', 'mark.svg']);

/** The packaged file a sammeet-shell://app/<name> request may read: one of a fixed list, nothing else (no paths, no traversal). */
export function shellFileFor(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== `${SHELL_SCHEME}:` || u.hostname !== 'app' || u.username || u.password || u.port) return null;
  const name = u.pathname.replace(/^\//, '');
  return SHELL_FILES.has(name) ? name : null;
}
