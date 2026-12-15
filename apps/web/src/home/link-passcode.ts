// "Put the passcode in the link" (host setting): the passcode is known in the browser only when the meeting is created (the
// server keeps a hash), so the host's tab remembers it for the share link of that meeting, and a joiner's tab takes it from the
// link. Kept in this page's memory only: a reload forgets it. The one exception is a joiner's sign-in redirect, during which
// the link's passcode waits in this tab's sessionStorage (carryPasscode below) and is removed when the page is back.
const mem = new Map<string, string>();

export function rememberPasscode(code: string, passcode: string): void {
  mem.set(code, passcode);
}

/** Forgets every remembered passcode (tests: each one starts from an empty tab). */
export function forgetPasscodes(): void {
  mem.clear();
}

export function storedPasscode(code: string): string | null {
  return mem.get(code) ?? null;
}

/**
 * Adds the passcode to a join link as `pwd=` in the FRAGMENT (`#pwd=...`, after an E2EE key as `#k=...&pwd=...`), like the key: a
 * fragment never reaches the server, the tunnel or their logs (decision 59). Older links carry it in the query (`?pwd=`); both are read.
 */
export function withPasscode(link: string, passcode: string | null): string {
  if (!passcode) return link;
  const at = link.indexOf('#');
  const head = at < 0 ? link : link.slice(0, at);
  const frag = at < 0 ? '' : link.slice(at + 1);
  return `${head}#${frag ? `${frag}&` : ''}pwd=${encodeURIComponent(passcode)}`;
}

const wellFormed = (v: string): boolean => v.length >= 1 && v.length <= 64 && !/[\u0000-\u001F\u007F]/.test(v);

/** The passcode of a join link in the older query form (?pwd=), if well formed. */
export function passcodeFromSearch(search: string): string | null {
  const v = new URLSearchParams(search).get('pwd');
  return v && wellFormed(v) ? v : null;
}

/** The passcode of a join link: from the fragment (`#pwd=`) first, else from the older query form. Two `pwd` in the fragment are ambiguous: none. */
export function passcodeFromLocation(search: string, hash: string): string | null {
  const body = hash.startsWith('#') ? hash.slice(1) : hash;
  const found = body.split('&').filter((part) => part.startsWith('pwd='));
  if (found.length > 1) return null;
  if (found.length === 1) {
    let v: string;
    try {
      v = decodeURIComponent(found[0]!.slice(4));
    } catch {
      return null;
    }
    return wellFormed(v) ? v : null;
  }
  return passcodeFromSearch(search);
}

const CARRY_KEY = 'davra.linkPasscode';

/**
 * Keeps a link's passcode in this tab while the sign-in redirect is away. It used to ride in the OIDC `state` (`url_state`),
 * but the state is a query parameter: it reached the identity provider and came back in the request line of the callback to
 * the web server, so the passcode that the fragment had kept away from every server ended up in their logs. sessionStorage
 * stays in the browser, is scoped to this tab and is cleared as soon as the page is back (takeCarriedPasscode).
 */
export function carryPasscode(passcode: string | null | undefined, store: Pick<Storage, 'setItem'> = sessionStorage): void {
  if (!passcode || !wellFormed(passcode)) return;
  try {
    store.setItem(CARRY_KEY, passcode);
  } catch {
    /* storage unavailable: the passcode is simply asked for again after sign-in */
  }
}

/** Returns and forgets the passcode carried across the sign-in redirect, if a well-formed one is there. */
export function takeCarriedPasscode(store: Pick<Storage, 'getItem' | 'removeItem'> = sessionStorage): string | null {
  try {
    const v = store.getItem(CARRY_KEY);
    store.removeItem(CARRY_KEY);
    return v && wellFormed(v) ? v : null;
  } catch {
    return null;
  }
}
