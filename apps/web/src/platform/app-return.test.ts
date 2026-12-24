// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appReturnUrl, watchSignInAnswer } from './app-return';

const ANDROID = 'Mozilla/5.0 (Linux; Android 15; SM-S921B) AppleWebKit/537.36 Chrome/140.0 YaBrowser/25.0 Mobile Safari/537.36';
const win = (o: { ua?: string; path?: string; stored?: string[]; Capacitor?: object }) =>
  ({
    location: new URL(o.path ?? '/app?state=abc&session_state=s&code=c1', 'https://sammeet.uz'),
    navigator: { userAgent: o.ua ?? ANDROID },
    localStorage: { getItem: (k: string) => (o.stored?.includes(k) ? '{}' : null) },
    ...(o.Capacitor ? { Capacitor: o.Capacitor } : {}),
  }) as unknown as Parameters<typeof appReturnUrl>[0];

describe('sign-in finished in the phone browser goes back to the app', () => {
  it('an answer this browser never asked for opens the app with the same address', () => {
    expect(appReturnUrl(win({}))).toBe('intent://sammeet.uz/app?state=abc&session_state=s&code=c1#Intent;scheme=https;package=uz.davrabox.app;S.browser_fallback_url=https%3A%2F%2Fsammeet.uz%2Fapp;end');
  });
  it('is left alone: its own sign-in, a computer, the app itself, no answer, a refusal', () => {
    expect(appReturnUrl(win({ stored: ['oidc.abc'] }))).toBeNull();
    expect(appReturnUrl(win({ path: '/app?state=abc;key1&code=c1', stored: ['oidc.abc'] }))).toBeNull();
    expect(appReturnUrl(win({ ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0' }))).toBeNull();
    expect(appReturnUrl(win({ Capacitor: { isNativePlatform: () => true } }))).toBeNull();
    expect(appReturnUrl(win({ path: '/app' }))).toBeNull();
    expect(appReturnUrl(win({ path: '/app?state=abc&error=login_required' }))).toBeNull();
  });
});

describe('the app takes the answer', () => {
  afterEach(() => localStorage.clear());
  const send = (url: string) => window.dispatchEvent(new CustomEvent('sammeet:join', { detail: { url } }));
  it('only to a request of its own, only on its own address', () => {
    const go = vi.fn();
    const stop = watchSignInAnswer(go);
    localStorage.setItem('oidc.abc', '{}');
    send(`${location.origin}/app?state=other&code=c1`);
    send('https://evil.example/app?state=abc&code=c1');
    send(`${location.origin}/j/12345678901`);
    expect(go).not.toHaveBeenCalled();
    send(`${location.origin}/app?state=abc&code=c1`);
    expect(go).toHaveBeenCalledWith('/app?state=abc&code=c1');
    stop();
    send(`${location.origin}/app?state=abc&code=c1`);
    expect(go).toHaveBeenCalledTimes(1);
  });
});

describe('the sign-in page inside the app (Keycloak theme script)', () => {
  const src = readFileSync(join(process.cwd(), '../../deploy/helm/davrabox/files/keycloak-theme/login/resources/js/davrabox.js'), 'utf8');
  const part = src.slice(src.indexOf('// Inside the Android app Google'));
  const request = '/auth/realms/davrabox/protocol/openid-connect/auth?client_id=davrabox-web&state=abc&code_challenge=x';
  /** Runs the script on a page of its own and clicks "Google". */
  const run = (shell: boolean, path: string, saved: string | null) => {
    const store = new Map(saved ? [['dx.signin.request', saved]] : []);
    const on: Record<string, (e: unknown) => void> = {};
    const assign = vi.fn();
    const u = new URL(path, 'https://sammeet.uz');
    const location = { host: u.host, origin: u.origin, pathname: u.pathname, search: u.search, assign };
    const listen = (t: string, f: (e: unknown) => void) => void (on[t] = f);
    new Function('window', 'document', 'location', 'sessionStorage', part)(
      { addEventListener: listen, ...(shell ? { Capacitor: {} } : {}) }, { addEventListener: listen }, location,
      { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
    );
    const preventDefault = vi.fn();
    on.click?.({ target: { closest: () => ({ id: 'social-google' }) }, preventDefault });
    return { assign, preventDefault, on };
  };
  it('opens the same request in the browser, straight to Google', () => {
    const r = run(true, request, null);
    expect(r.preventDefault).toHaveBeenCalled();
    expect(r.assign).toHaveBeenCalledWith(`https://www.sammeet.uz${request}&kc_idp_hint=google`);
  });
  it('still does after a wrong password moved the page to another address', () => {
    expect(run(true, '/auth/realms/davrabox/login-actions/authenticate?execution=1', request).assign).toHaveBeenCalledWith(`https://www.sammeet.uz${request}&kc_idp_hint=google`);
  });
  it('changes nothing in a browser', () => {
    const r = run(false, request, null);
    expect(r.on.click).toBeUndefined();
  });
  it('opens the finished sign-in the app received while this page is showing', () => {
    const r = run(true, request, null);
    r.assign.mockClear();
    r.on['sammeet:join']!({ detail: { url: 'https://evil.example/app?code=1' } });
    expect(r.assign).not.toHaveBeenCalled();
    r.on['sammeet:join']!({ detail: { url: 'https://sammeet.uz/app?state=abc&code=1' } });
    expect(r.assign).toHaveBeenCalledWith('https://sammeet.uz/app?state=abc&code=1');
  });
});
