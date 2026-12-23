// The organisation the platform administrator has opened in the organisation's own screens (/hr and /admin), owner decision
// 2026-12-23. Kept per browser tab, and in force on those screens only: the person's meetings, files and settings always stay
// those of their own account. It grants nothing: the API checks on every call that the account is the platform administrator.
import { canonicalPath } from '../routes';

const KEY = 'davra.manage';
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

export interface ManagedOrg {
  slug: string;
  name: string;
}

export function onOrgScreens(pathname: string): boolean {
  return /^\/(hr|admin)(\/|$)/.test(canonicalPath(pathname));
}

export function managedOrg(): ManagedOrg | null {
  try {
    if (!onOrgScreens(location.pathname)) return null;
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Partial<ManagedOrg> | null;
    return v && typeof v.slug === 'string' && SLUG_RE.test(v.slug) ? { slug: v.slug, name: typeof v.name === 'string' ? v.name : v.slug } : null;
  } catch {
    return null;
  }
}

export function setManagedOrg(o: ManagedOrg | null): void {
  try {
    if (o) sessionStorage.setItem(KEY, JSON.stringify({ slug: o.slug, name: o.name }));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: the person's own organisation is shown */
  }
}

/** The calls that go to the opened organisation: its administration and its attendance. */
export const isManagedCall = (url: string): boolean => /^\/api\/v1\/(admin|attendance)\//.test(url);
