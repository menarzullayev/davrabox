// The organisation this browser works in (multi-organisation accounts, decisions 88-91). The token says who the person is and
// names their home organisation; when they belong to several, the one they picked is sent with every signed-in API call in
// the X-Org header and the server checks the membership (and takes the role) from its database. Nothing here is trusted.

const KEY = 'davra.org';
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

export function activeOrg(): string | null {
  try {
    const v = localStorage.getItem(KEY);
    return v && SLUG_RE.test(v) ? v : null;
  } catch {
    return null;
  }
}

export function setActiveOrg(slug: string | null): void {
  try {
    if (slug && SLUG_RE.test(slug)) localStorage.setItem(KEY, slug);
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable: the home organisation is used */
  }
}

/** Only calls that need an organisation: signed-in API paths. Guests, public pages and other origins never get the header. */
export function needsOrgHeader(url: string, hasBearer: boolean): boolean {
  return hasBearer && url.startsWith('/api/v1/') && !url.startsWith('/api/v1/guest') && !url.startsWith('/api/v1/public/');
}

let installed = false;
/** Wraps fetch once so EVERY signed-in call (the many small clients included) carries the same organisation. */
export function installOrgHeader(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const org = activeOrg();
    if (!org || typeof input !== 'string') return real(input, init);
    const headers = new Headers(init?.headers);
    if (!needsOrgHeader(input, headers.has('Authorization')) || headers.has('X-Org')) return real(input, init);
    headers.set('X-Org', org);
    return real(input, { ...init, headers });
  };
}
