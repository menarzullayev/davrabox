// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { linkProvider, manager, RETURN_KEY, retryUnreachable, signIn, takeFreshStart, signInWorked } from './auth';

describe('signIn language hand-off', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('passes the language the user sees as ui_locales', async () => {
    const spy = vi.spyOn(manager, 'signinRedirect').mockResolvedValue();
    await signIn({ lang: 'ru' });
    expect(spy).toHaveBeenCalledWith({ extraQueryParams: { ui_locales: 'ru' } });
  });

  it('falls back to the saved choice, then keeps the login hint', async () => {
    localStorage.setItem('lang', 'en');
    const spy = vi.spyOn(manager, 'signinRedirect').mockResolvedValue();
    await signIn({ loginHint: 'a@b.uz' });
    expect(spy).toHaveBeenCalledWith({ login_hint: 'a@b.uz', extraQueryParams: { ui_locales: 'en' } });
  });

  it('never sends an unsupported locale', async () => {
    localStorage.setItem('lang', 'xx');
    const spy = vi.spyOn(manager, 'signinRedirect').mockResolvedValue();
    await signIn();
    const sent = (spy.mock.calls[0]?.[0] as { extraQueryParams: { ui_locales: string } }).extraQueryParams.ui_locales;
    expect(['uz', 'ru', 'en']).toContain(sent);
  });
});

describe('linking a Google or Microsoft account', () => {
  it("goes through Keycloak's own idp_link action (its old link address is switched off since 26.7.2)", async () => {
    const spy = vi.spyOn(manager, 'signinRedirect').mockResolvedValue();
    await linkProvider('google', '/profile', 'uz');
    expect(spy).toHaveBeenCalledWith({ extraQueryParams: { kc_action: 'idp_link:google', ui_locales: 'uz' } });
    expect(sessionStorage.getItem(RETURN_KEY)).toBe('/profile');
    vi.restoreAllMocks();
  });
});

describe('sign-in through a bad connection', () => {
  it('asks an unreachable identity provider again, and gives its refusals back at once', async () => {
    const flaky = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue('ok');
    expect(await retryUnreachable(flaky, [0, 0])).toBe('ok');
    expect(flaky).toHaveBeenCalledTimes(2);
    const refused = vi.fn().mockRejectedValue(new Error('invalid_request'));
    await expect(retryUnreachable(refused, [0, 0])).rejects.toThrow('invalid_request');
    expect(refused).toHaveBeenCalledTimes(1);
    const down = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(retryUnreachable(down, [0, 0])).rejects.toThrow('Failed to fetch');
    expect(down).toHaveBeenCalledTimes(3);
  });
  it('starts over once per tab after a return that could not be completed, and again only after a sign-in that worked', () => {
    sessionStorage.clear();
    expect(takeFreshStart()).toBe(true);
    expect(takeFreshStart()).toBe(false);
    signInWorked();
    expect(takeFreshStart()).toBe(true);
    sessionStorage.clear();
  });
});
