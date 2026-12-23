// Meeting links that reach a RUNNING page from the shells: the desktop app (davraDesktop.onJoinLink, a meeting code) and the
// Android app (window event "sammeet:join" with the link). Both are heard once, here; the app decides what to do (never a reload).
import { parseKeyFromHash } from '../e2ee/keys';
import { passcodeFromLocation } from '../home/link-passcode';

const CODE = /^[0-9]{11,12}$/;

export interface JoinLink {
  code: string;
  /** The E2EE key of the link (#k=), when it has one. */
  key?: string;
  passcode?: string;
}

/** The meeting a same-origin link names (/j/<code>, /app?join=<code>, /m/<code>[/...] with or without the old /app); null for anything else. */
export function parseJoinLink(url: unknown, origin: string = typeof location === 'undefined' ? '' : location.origin): JoinLink | null {
  if (typeof url !== 'string') return null;
  if (CODE.test(url)) return { code: url };
  let u: URL;
  try {
    u = new URL(url, origin);
  } catch {
    return null;
  }
  if (u.origin !== origin) return null;
  const code = /^\/j\/(\d+)\/?$/.exec(u.pathname)?.[1] ?? /^(?:\/app)?\/m\/(\d+)(?:\/|$)/.exec(u.pathname)?.[1] ?? u.searchParams.get('join');
  if (!code || !CODE.test(code)) return null;
  const key = parseKeyFromHash(u.hash);
  const passcode = passcodeFromLocation(u.search, u.hash);
  return { code, ...(key ? { key } : {}), ...(passcode ? { passcode } : {}) };
}

type DesktopShell = { davraDesktop?: { onJoinLink?: (cb: (code: string) => void) => void } };
let desktopHeard: ((link: JoinLink) => void) | null = null;
let bridged = false;

/** Listens for shell join links; returns the function that stops. The desktop bridge has no "off", so it is registered once and re-pointed. */
export function watchJoinLinks(cb: (link: JoinLink) => void, win: (Window & DesktopShell) | undefined = typeof window === 'undefined' ? undefined : window): () => void {
  if (!win) return () => undefined;
  const onEvent = (e: Event) => {
    const link = parseJoinLink((e as CustomEvent<{ url?: unknown }>).detail?.url);
    if (link) cb(link);
  };
  win.addEventListener('sammeet:join', onEvent);
  desktopHeard = cb;
  if (!bridged && win.davraDesktop?.onJoinLink) {
    bridged = true;
    win.davraDesktop.onJoinLink((code) => desktopHeard?.({ code }));
  }
  return () => {
    win.removeEventListener('sammeet:join', onEvent);
    if (desktopHeard === cb) desktopHeard = null;
  };
}

/** What to do with a link that arrived: ask first in a call; otherwise open its pre-join address (signed in) or remember it for after the sign-in. */
export function joinLinkAction(inCall: boolean, signedIn: boolean): 'ask' | 'open' | 'remember' {
  return inCall ? 'ask' : signedIn ? 'open' : 'remember';
}
