// Google and Microsoft sign-in of the Android app happens in the phone's browser (they refuse embedded pages). The identity
// provider then ends on /app in that browser, but the request (state, PKCE verifier) lives in the app: the browser hands the
// answer back. The code alone opens nothing without the app's verifier.
import { isCapacitorShell } from './capacitor';

export const APP_PACKAGE = 'uz.davrabox.app';

type Win = Pick<Window, 'location' | 'localStorage' | 'navigator'> & { Capacitor?: object };

function answer(u: { pathname: string; search: string }): { state: string } | null {
  if (!/^\/app\/?$/.test(u.pathname)) return null;
  const q = new URLSearchParams(u.search);
  const state = q.get('state');
  return q.get('code') && state ? { state } : null;
}

/** Whether this browser started the sign-in the answer belongs to (oidc-client-ts keeps "oidc.<id>"; the state is "<id>[;url_state]"). */
function startedHere(state: string, win: Win): boolean {
  try {
    return win.localStorage.getItem(`oidc.${state.split(';')[0]}`) !== null;
  } catch {
    return true; // unknown: the ordinary way decides
  }
}

/** On an Android browser holding an answer it never asked for: the address that opens the app with it. Null everywhere else. */
export function appReturnUrl(win: Win | undefined = typeof window === 'undefined' ? undefined : window): string | null {
  if (!win || isCapacitorShell(win as Parameters<typeof isCapacitorShell>[0]) || !/Android/.test(win.navigator.userAgent)) return null;
  const a = answer(win.location);
  if (!a || startedHere(a.state, win)) return null;
  const { host, pathname, search, origin } = win.location;
  return `intent://${host}${pathname}${search}#Intent;scheme=https;package=${APP_PACKAGE};S.browser_fallback_url=${encodeURIComponent(`${origin}/app`)};end`;
}

/** In the app: the finished sign-in arrives as a link; only an answer to a request of this app is followed. Returns the stop function. */
export function watchSignInAnswer(go: (path: string) => void = (p) => location.assign(p), win: (Window & { Capacitor?: object }) | undefined = typeof window === 'undefined' ? undefined : window): () => void {
  if (!win) return () => undefined;
  const on = (e: Event) => {
    try {
      const u = new URL(String((e as CustomEvent<{ url?: unknown }>).detail?.url));
      const a = u.origin === win.location.origin ? answer(u) : null;
      if (a && startedHere(a.state, win)) go(u.pathname + u.search);
    } catch {
      /* not an address */
    }
  };
  win.addEventListener('sammeet:join', on);
  return () => win.removeEventListener('sammeet:join', on);
}
