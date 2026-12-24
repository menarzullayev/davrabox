import { User, UserManager, WebStorageStateStore } from 'oidc-client-ts';
import { detectLang, type Lang } from './i18n';
import { setRenewer } from './http';
import { LOCK_NAME, browserLock, createRenewer, isNewer } from './renewLock';
import { isCapacitorShell } from './platform/capacitor';
import { SSO_HINT } from './landing/session';

/**
 * Where the signed-in user (tokens) is kept. A browser tab keeps it for the tab's life only. The Android app keeps it in
 * the app's private storage, so reopening the app does not ask for the password again (Android ends the WebView's session
 * storage with the app).
 */
export function userStorage(win: (Window & { Capacitor?: unknown }) | undefined = typeof window === 'undefined' ? undefined : window): Storage | undefined {
  if (!win) return undefined;
  return isCapacitorShell(win as Parameters<typeof isCapacitorShell>[0]) ? win.localStorage : win.sessionStorage;
}

// Same-origin deployment: Caddy serves the app, /auth (Keycloak), /api and /livekit on one HTTPS origin.
export const manager = new UserManager({
  authority: `${location.origin}/auth/realms/davrabox`,
  client_id: 'davrabox-web',
  redirect_uri: `${location.origin}/app`, // the entry the realm allows; signed in, the address becomes "/"
  post_logout_redirect_uri: `${location.origin}/app`,
  response_type: 'code', // authorization code + PKCE (S256 is the library default)
  scope: 'openid profile email',
  userStore: new WebStorageStateStore({ store: userStorage() ?? window.sessionStorage }),
  automaticSilentRenew: false, // renewal is scheduled below, through the cross-tab lock (renewLock.ts)
});

/** A lost connection or a restarting identity provider (30 s on a release) is asked again; its own refusals are not. */
export async function retryUnreachable<T>(run: () => Promise<T>, waits: readonly number[] = [1_000, 3_000, 6_000]): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await run();
    } catch (e) {
      const text = e instanceof Error ? `${e.name} ${e.message}` : '';
      if (i >= waits.length || !/TypeError|Failed to fetch|NetworkError|Load failed|timed out|\b50[234]\b|Bad Gateway|Unavailable/i.test(text)) throw e;
      await new Promise((r) => setTimeout(r, waits[i]));
    }
  }
}

/** A return that could not be completed (an old tab, an expired or used link) starts over once per tab instead of showing an error. */
const AGAIN = 'davra.signInAgain';
export function takeFreshStart(store: Store | undefined = typeof sessionStorage === 'undefined' ? undefined : sessionStorage): boolean {
  try {
    if (!store || store.getItem(AGAIN) === '1') return false;
    store.setItem(AGAIN, '1');
    return true;
  } catch {
    return false;
  }
}
export function signInWorked(store: Store | undefined = typeof sessionStorage === 'undefined' ? undefined : sessionStorage): void {
  try {
    store?.removeItem(AGAIN);
  } catch {
    /* nothing kept */
  }
}

/**
 * Starts the sign-in redirect in the language the user already sees in the app (saved choice, else the device language), so the
 * identity provider's page does not fall back to its own default. `ui_locales` is the standard OIDC parameter Keycloak reads.
 */
export function signIn(opts: { lang?: Lang; loginHint?: string; idpHint?: 'google' | 'microsoft'; urlState?: string } = {}): Promise<void> {
  return retryUnreachable(() => startSignIn(opts));
}

function startSignIn(opts: { lang?: Lang; loginHint?: string; idpHint?: 'google' | 'microsoft'; urlState?: string }): Promise<void> {
  // `url_state` is a query parameter (identity provider, callback request line): only a key that opens nothing alone rides in it.
  return manager.signinRedirect({
    ...(opts.urlState ? { url_state: opts.urlState } : {}),
    ...(opts.loginHint ? { login_hint: opts.loginHint } : {}),
    // kc_idp_hint skips Keycloak's own form and goes straight to Google / Microsoft (sign-up page buttons, decision 4).
    // Not in the Android app: they refuse embedded pages, and the form's own buttons go through the phone's browser (platform/app-return.ts).
    extraQueryParams: { ui_locales: opts.lang ?? detectLang(), ...(opts.idpHint && !isCapacitorShell() ? { kc_idp_hint: opts.idpHint } : {}) },
  });
}

/** Identity-provider pages the profile sends the person to (application-initiated actions, Keycloak's own secure flows). */
export type KcAction = 'UPDATE_PASSWORD' | 'CONFIGURE_TOTP' | 'webauthn-register-passwordless' | `delete_credential:${string}`;

/** Where to come back to after an identity-provider page (the redirect always lands on /app). */
export const RETURN_KEY = 'davra.returnTo';

/**
 * Runs one Keycloak action (change password, add 2FA, add a passkey, remove a sign-in method) in Keycloak's own pages; the
 * person returns to `returnTo` signed in. Nothing about the secret ever passes through the application.
 */
export function startKcAction(action: KcAction, returnTo: string, lang?: Lang): Promise<void> {
  try {
    sessionStorage.setItem(RETURN_KEY, returnTo);
  } catch {
    /* lands on /app instead */
  }
  return manager.signinRedirect({ extraQueryParams: { kc_action: action, ui_locales: lang ?? detectLang() } });
}

/** base64url(SHA-256(text)). */
async function sha256b64url(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  let s = '';
  for (const b of d) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Links a Google or Microsoft account to the signed-in account (Keycloak's client-initiated account linking: the request is
 * bound to this session by a hash of a nonce, the session id, the client and the provider).
 */
export async function linkProvider(provider: string, sid: string, returnTo: string): Promise<void> {
  // The Android app: Google and Microsoft open only in the phone's browser, so the linking is done on the site there.
  if (isCapacitorShell()) {
    location.assign(`https://www.${location.host}${returnTo}`);
    return;
  }
  const nonce = crypto.randomUUID();
  const clientId = 'davrabox-web';
  const hash = await sha256b64url(nonce + sid + clientId + provider);
  try {
    sessionStorage.setItem(RETURN_KEY, returnTo);
  } catch {
    /* lands on /app instead */
  }
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: `${location.origin}/app`, nonce, hash });
  location.assign(`${location.origin}/auth/realms/davrabox/broker/${encodeURIComponent(provider)}/link?${q.toString()}`);
}

/** After coming back from an identity-provider page: the in-app address to return to, once (same-origin paths only). */
export function takeReturnTo(): string | null {
  try {
    const v = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return v && /^(\/[a-z-]+){1,3}$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** Fresh access token for long-lived screens (the library renews it silently). */
export async function freshToken(): Promise<string> {
  let u = await manager.getUser();
  // A background tab's timers are throttled, so the library may not have renewed yet: renew here instead of failing.
  if (u?.expired && u.refresh_token) u = await renewOnce(manager).catch(() => null);
  if (!u || u.expired) throw new Error('signed out');
  return u.access_token;
}

/**
 * "This browser has signed in before" (no token, just a flag in localStorage). The tokens stay per tab (sessionStorage), so
 * a new tab or a reopened browser has none; with this flag the app asks the identity provider once, without any page
 * (prompt=none), and the person is back in at once while the identity provider's session lasts. Cleared on sign-out.
 */
export { SSO_HINT } from './landing/session';
/** Set in the tab for the one silent attempt, so a refused or failed attempt never loops. */
export const SSO_TRIED = 'davra.ssoTried';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function safeLocal(): Store | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** Remembers (or forgets) that this browser has a signed-in account. */
export function rememberSignedIn(on: boolean, store: Store | undefined = safeLocal()): void {
  try {
    if (on) store?.setItem(SSO_HINT, '1');
    else store?.removeItem(SSO_HINT);
  } catch {
    /* storage unavailable: the sign-in button still works */
  }
}

/** True once per tab when this browser signed in before: try the silent sign-in now. Marks the attempt as made. */
export function takeSilentAttempt(local: Store | undefined = safeLocal(), session: Store | undefined = typeof sessionStorage === 'undefined' ? undefined : sessionStorage): boolean {
  try {
    if (!local || !session || local.getItem(SSO_HINT) !== '1' || session.getItem(SSO_TRIED) === '1') return false;
    session.setItem(SSO_TRIED, '1');
    return true;
  } catch {
    return false;
  }
}

/** Identity-provider answers to prompt=none that only mean "a person has to sign in": the sign-in screen, no error notice. */
export function isSilentRefusal(e: unknown): boolean {
  const code = (e as { error?: unknown } | null)?.error;
  return typeof code === 'string' && /^(login_required|interaction_required|consent_required|account_selection_required)$/.test(code);
}

manager.events.addUserLoaded(() => rememberSignedIn(true));
manager.events.addUserUnloaded(() => rememberSignedIn(false));

let pending: Promise<User | null> | null = null;
let refusedUrlState: string | undefined;

/**
 * The OIDC state (`url_state`) that came back with a refused silent sign-in (login_required and the like), once. The user is
 * null then, but what the tab sent along (the key of a carried link passcode) must still be opened, or it is lost.
 */
export function takeRefusedUrlState(): string | undefined {
  const v = refusedUrlState;
  refusedUrlState = undefined;
  return v;
}

/**
 * Completes the redirect callback if present and returns the current user, if any. With no stored user in a browser that
 * signed in before, starts the silent sign-in instead (the page leaves; the returned promise does not settle).
 * `beforeSilent` runs first (remember where the person was headed and what the tab must keep across the round trip); what it
 * returns rides in the OIDC state (never a secret on its own).
 * Single-flight: an authorization code is one-time, so a second concurrent call
 * (React StrictMode runs effects twice in development) must reuse the first result.
 */
export function currentUser(opts: { beforeSilent?: () => void | string | undefined | Promise<string | undefined> } = {}): Promise<User | null> {
  pending ??= (async () => {
    const params = new URLSearchParams(location.search);
    if (params.has('state') && (params.has('code') || params.has('error'))) {
      try {
        const user = await manager.signinRedirectCallback();
        rememberSignedIn(true);
        signInWorked();
        return user;
      } catch (e) {
        // The silent attempt found no session at the identity provider: show the sign-in screen as on a first visit.
        if (isSilentRefusal(e)) {
          rememberSignedIn(false);
          const st = (e as { url_state?: unknown }).url_state;
          refusedUrlState = typeof st === 'string' && st ? st : undefined;
          return null;
        }
        throw e;
      } finally {
        history.replaceState({}, document.title, location.pathname); // drop code/state from the URL
      }
    }
    const user = await restoreUser(manager);
    if (user || !takeSilentAttempt()) return user;
    const urlState = (await opts.beforeSilent?.()) ?? undefined;
    await manager.signinRedirect({ prompt: 'none', extraQueryParams: { ui_locales: detectLang() }, ...(urlState ? { url_state: urlState } : {}) });
    return new Promise<User | null>(() => undefined); // the browser is on its way to the identity provider
  })();
  return pending;
}

/**
 * The stored user. When the access token has expired (an app reopened later, a tab left idle) and a refresh token is
 * kept, it is renewed instead of signing the person out; a refused renewal drops the stored user.
 */
export async function restoreUser(mgr: Pick<UserManager, 'getUser' | 'signinSilent' | 'removeUser'>): Promise<User | null> {
  const user = await mgr.getUser();
  if (!user) return null;
  if (!user.expired) return user;
  if (!user.refresh_token) return null;
  try {
    return await renewOnce(mgr);
  } catch (e) {
    // Only an answer from the identity provider that the session is over ends it. A network blip or a restarting server must
    // keep the stored user, so the next load can renew it.
    if (isSessionRefused(e)) await mgr.removeUser();
    return null;
  }
}

/** True when the identity provider itself refused the renewal (the session or refresh token is gone), not a transient failure. */
export function isSessionRefused(e: unknown): boolean {
  const code = (e as { error?: unknown } | null)?.error;
  if (typeof code === 'string') return code === 'invalid_grant' || code === 'login_required';
  const message = e instanceof Error ? e.message : '';
  return /invalid_grant|login_required/.test(message);
}

let renewing: Promise<User | null> | null = null;
const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(LOCK_NAME);

/**
 * One renewal at a time, in this tab and across tabs (Web Locks, else a localStorage lock). The scheduled renewal, the restore on
 * load and the 401 recovery would otherwise use the same rotating refresh token concurrently, which the realm treats as a
 * replay and answers by ending the whole session. A tab that finds a newer stored user after the lock uses it instead.
 */
export function renewOnce(mgr: Pick<UserManager, 'signinSilent'> & Partial<Pick<UserManager, 'getUser'>>): Promise<User | null> {
  renewing ??= createRenewer<User>({
    getUser: async () => (await mgr.getUser?.()) ?? null,
    signinSilent: () => mgr.signinSilent(),
    publish: (u) => {
      try {
        channel?.postMessage({ user: u.toStorageString() });
      } catch {
        /* the other tabs then renew for themselves, after the lock */
      }
    },
    lock: browserLock(),
  })().finally(() => {
    renewing = null;
  });
  return renewing;
}

/** A renewed user from another tab (tabs keep their own storage; the refresh token is shared, so the new tokens must be too). */
async function adoptPeerUser(raw: unknown): Promise<void> {
  try {
    const peer = User.fromStorageString(String((raw as { user?: unknown } | null)?.user));
    const mine = await manager.getUser();
    if (!mine || mine.profile.sub !== peer.profile.sub || !isNewer(mine, peer)) return;
    await manager.storeUser(peer);
    await manager.events.load(peer);
  } catch {
    /* a malformed message changes nothing */
  }
}
channel?.addEventListener('message', (e) => void adoptPeerUser(e.data));

// The library's own timer announces the expiry; the renewal itself goes through the lock.
manager.events.addAccessTokenExpiring(() => void renewOnce(manager).catch(() => undefined));

/**
 * Called when the API refused our token (401). Tries one renewal first: the token may only have expired a moment before the
 * library renewed it. Returns the renewed user, or null when the session is really over (then the caller signs out). Throws when
 * the identity provider could not be asked.
 */
export async function renewAfterRefusal(mgr: Pick<UserManager, 'getUser' | 'signinSilent'>, sentToken: string): Promise<User | null> {
  const current = await mgr.getUser();
  if (current && !current.expired && current.access_token !== sentToken) return current; // already renewed: just retry
  try {
    return await renewOnce(mgr);
  } catch (e) {
    if (isSessionRefused(e)) return null;
    throw e; // the identity provider did not answer: nobody is signed out for that
  }
}

// One 401 policy for every API client (http.ts): renew once through the shared renewal, then the session-lost path.
setRenewer(async (sent) => (await renewAfterRefusal(manager, sent))?.access_token ?? null);
