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

/** davrabox://join/<11-12 digit meeting code>  ->  the code; anything else is rejected. */
export function parseDeepLink(raw: string): { code: string } | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== `${DEEP_LINK_SCHEME}:` || u.hostname !== 'join' || u.username || u.password || u.port || u.search || u.hash) return null;
  const m = /^\/([0-9]{11,12})\/?$/.exec(u.pathname);
  return m ? { code: m[1]! } : null;
}

const ALLOWED_PERMISSIONS = new Set(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write']);

/** Camera, microphone and screen capture are granted to the app origin only; everything else is denied. */
export function isAllowedPermission(permission: string, requestingUrl: string, appOrigin: string): boolean {
  if (!ALLOWED_PERMISSIONS.has(permission)) return false;
  try {
    return new URL(requestingUrl).origin === appOrigin;
  } catch {
    return false;
  }
}
