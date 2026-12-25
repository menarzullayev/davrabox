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

/** The passcode of a pasted join link (`...#pwd=`, or the older `?pwd=`), null when the text has none. */
export function passcodeFromText(text: string): string | null {
  const s = text.trim();
  const at = s.indexOf('#');
  const head = at < 0 ? s : s.slice(0, at);
  const q = head.indexOf('?');
  return passcodeFromLocation(q < 0 ? '' : head.slice(q), at < 0 ? '' : s.slice(at));
}

const CARRY_KEY = 'davra.linkPasscode';

const b64u = (b: Uint8Array): string => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

/**
 * Keeps a link's passcode across the sign-in redirect as a split secret. The passcode is encrypted (AES-GCM) with a fresh
 * one-time key; only the ciphertext waits in this tab's sessionStorage, and only the key rides in the OIDC state (returned
 * here, to pass as `url_state`). The state is a query parameter that the identity provider and the web server's request log
 * see, but a key alone opens nothing; the storage alone holds no passcode either. Returns undefined when there is nothing to
 * carry or the browser cannot do it (the passcode is then simply asked for again after sign-in).
 */
export async function carryPasscode(passcode: string | null | undefined, store: Pick<Storage, 'setItem'> = sessionStorage): Promise<string | undefined> {
  if (!passcode || !wellFormed(passcode)) return undefined;
  try {
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(passcode)));
    store.setItem(CARRY_KEY, `${b64u(iv)}.${b64u(sealed)}`);
    return b64u(raw);
  } catch {
    return undefined;
  }
}

/** Opens and forgets the carried passcode with the key that came back in the OIDC state; null when anything does not match. */
export async function takeCarriedPasscode(keyText: string | null | undefined, store: Pick<Storage, 'getItem' | 'removeItem'> = sessionStorage): Promise<string | null> {
  let stored: string | null = null;
  try {
    stored = store.getItem(CARRY_KEY);
    store.removeItem(CARRY_KEY);
  } catch {
    return null;
  }
  if (!stored || !keyText) return null;
  try {
    const [iv, sealed] = stored.split('.');
    const key = await crypto.subtle.importKey('raw', unb64u(keyText), 'AES-GCM', false, ['decrypt']);
    const v = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv ?? '') }, key, unb64u(sealed ?? '')));
    return wellFormed(v) ? v : null;
  } catch {
    return null;
  }
}
