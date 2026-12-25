// In-app navigation of the signed-in application: the left panel (desktop) and the bottom tab bar (phones) switch between
// real addresses (/, /meetings, /hr, ...), so Back, reload and shared links behave. No router library: the History API
// and one event. Pure path helpers are exported for tests.
import { useEffect, useState } from 'react';
import { canonicalPath } from '../routes';

export const SECTIONS = ['home', 'meetings', 'recordings', 'whiteboards', 'attendance', 'settings', 'devices', 'profile', 'appearance'] as const;
export type AppSection = (typeof SECTIONS)[number];

const PATH: Record<AppSection, string> = {
  home: '/',
  meetings: '/meetings',
  recordings: '/recordings',
  whiteboards: '/whiteboards',
  attendance: '/hr',
  settings: '/settings',
  devices: '/devices',
  profile: '/profile',
  appearance: '/appearance',
};

export function pathFor(section: AppSection): string {
  return PATH[section];
}

/** The section an address names; every /hr/... address is the attendance section, anything else the home screen. */
export function sectionFromPath(pathname: string): AppSection {
  const p = canonicalPath(pathname);
  if (p === '/hr' || p.startsWith('/hr/')) return 'attendance';
  const hit = SECTIONS.find((s) => s !== 'home' && PATH[s] === p);
  return hit ?? 'home';
}

const EVENT = 'davra:navigate';

/** Something unsaved is open: asked before an in-app link leaves it. Returns true when it takes over (and calls `go` itself later). */
let leaveGuard: ((go: () => void) => boolean) | null = null;
export function guardLeaving(ask: (go: () => void) => boolean): () => void {
  leaveGuard = ask;
  // Back (the browser's, or the phone's) has already changed the address when it is heard: put it back and ask; "leave" goes Back
  // again. Capture: heard before the listeners that would draw the other page.
  const here = location.pathname + location.search + location.hash;
  let leaving = false;
  const onPop = (e: PopStateEvent) => {
    if (leaving || location.pathname + location.search + location.hash === here) return;
    const go = () => {
      leaving = true;
      history.back();
    };
    if (!ask(go)) return;
    e.stopImmediatePropagation();
    history.pushState({}, '', here);
  };
  window.addEventListener('popstate', onPop, true);
  return () => {
    window.removeEventListener('popstate', onPop, true);
    if (leaveGuard === ask) leaveGuard = null;
  };
}

/** Goes to an in-app address without a page load (keeps the query string out: links never carry state). */
export function navigate(path: string, opts: { replace?: boolean } = {}): void {
  if (typeof window === 'undefined') return;
  const target = path.startsWith('/') ? path : `/${path}`; // may carry a hash ("/#new")
  if (`${location.pathname}${location.hash}` === target && !opts.replace) return;
  const go = () => move(target, opts.replace);
  if (!opts.replace && leaveGuard?.(go)) return;
  go();
}

function move(target: string, replace?: boolean): void {
  if (replace) history.replaceState({}, '', target);
  else history.pushState({}, '', target);
  window.dispatchEvent(new Event(EVENT));
  window.scrollTo?.({ top: 0 });
}

/** The current pathname, following Back/Forward and navigate(). */
export function useLocationPath(): { path: string; hash: string } {
  const read = () => {
    if (typeof location === 'undefined') return { path: '/', hash: '' };
    // An old address (a bookmark, a link in a message) shows and becomes today's one.
    const path = canonicalPath(location.pathname);
    if (path !== location.pathname && path !== '/app') history.replaceState(history.state, '', path + location.search + location.hash);
    return { path, hash: location.hash };
  };
  const [loc, setLoc] = useState(read);
  useEffect(() => {
    const on = () => setLoc(read());
    window.addEventListener('popstate', on);
    window.addEventListener('hashchange', on);
    window.addEventListener(EVENT, on);
    return () => {
      window.removeEventListener('popstate', on);
      window.removeEventListener('hashchange', on);
      window.removeEventListener(EVENT, on);
    };
  }, []);
  return loc;
}

/** A plain click on an in-app link navigates in place; modified clicks (new tab, new window) keep the browser's behaviour. */
export function onLinkClick(e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; preventDefault: () => void }, path: string): void {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  navigate(path);
}
