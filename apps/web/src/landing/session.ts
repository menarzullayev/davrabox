/**
 * Whether this tab holds a live sign-in (the OIDC library keeps the user in sessionStorage). Read only: no network call, nothing
 * is shown but "signed in or not", so the public pages (landing, /help, legal) can offer "Open app" instead of "Sign in / Start free".
 * A tab opened later has its own, empty sessionStorage: that tab really is signed out.
 */
export function hasLiveSession(storage: Pick<Storage, 'length' | 'key' | 'getItem'> | null = typeof sessionStorage === 'undefined' ? null : sessionStorage, nowMs: number = Date.now()): boolean {
  if (!storage) return false;
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k?.startsWith('oidc.user:')) continue;
      const u = JSON.parse(storage.getItem(k) ?? 'null') as { access_token?: unknown; expires_at?: unknown } | null;
      if (u && typeof u.access_token === 'string' && typeof u.expires_at === 'number' && u.expires_at * 1000 > nowMs) return true;
    }
  } catch {
    /* unreadable storage or a broken value: treat as signed out */
  }
  return false;
}

/** "This browser has signed in before": a flag in localStorage, no token (auth.ts sets and clears it). */
export const SSO_HINT = 'davra.signedIn';

/**
 * Whether "/" should open the application: a live sign-in in this tab, or a browser that signed in before (the application then
 * restores the session without a page, and comes back to the landing page when it is over).
 */
export function signedInHere(): boolean {
  if (hasLiveSession()) return true;
  try {
    return localStorage.getItem(SSO_HINT) === '1';
  } catch {
    return false;
  }
}
