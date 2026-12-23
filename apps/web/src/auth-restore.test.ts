// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { User } from 'oidc-client-ts';
import { isSessionRefused, renewAfterRefusal, renewOnce, restoreUser, userStorage } from './auth';

const user = (over: Partial<User>) => ({ expired: false, refresh_token: 'r', access_token: 'a', ...over }) as unknown as User;
const mgr = (stored: User | null, renewed?: User | Error) => ({
  getUser: vi.fn().mockResolvedValue(stored),
  signinSilent: vi.fn(() => (renewed instanceof Error ? Promise.reject(renewed) : Promise.resolve(renewed ?? null))),
  removeUser: vi.fn().mockResolvedValue(undefined),
});

describe('restoreUser', () => {
  it('returns a valid stored user without a network call', async () => {
    const m = mgr(user({}));
    expect(await restoreUser(m)).toEqual(user({}));
    expect(m.signinSilent).not.toHaveBeenCalled();
  });
  it('renews an expired user with its refresh token instead of signing out', async () => {
    const fresh = user({ access_token: 'new' });
    const m = mgr(user({ expired: true }), fresh);
    expect(await restoreUser(m)).toBe(fresh);
    expect(m.signinSilent).toHaveBeenCalledOnce();
  });
  it('drops the stored user when the renewal is refused', async () => {
    const m = mgr(user({ expired: true }), new Error('invalid_grant'));
    expect(await restoreUser(m)).toBeNull();
    expect(m.removeUser).toHaveBeenCalledOnce();
  });
  it('keeps the stored user when the renewal fails for a transient reason (network, server restart)', async () => {
    const m = mgr(user({ expired: true }), new TypeError('Failed to fetch'));
    expect(await restoreUser(m)).toBeNull();
    expect(m.removeUser).not.toHaveBeenCalled();
  });
  it('is signed out when nothing is stored or there is no refresh token', async () => {
    expect(await restoreUser(mgr(null))).toBeNull();
    const m = mgr(user({ expired: true, refresh_token: undefined }));
    expect(await restoreUser(m)).toBeNull();
    expect(m.signinSilent).not.toHaveBeenCalled();
  });
});

describe('renewOnce / renewAfterRefusal', () => {
  it('shares one renewal between concurrent callers (a rotating refresh token must be used once)', async () => {
    let release!: (u: User) => void;
    const signinSilent = vi.fn(() => new Promise<User>((r) => (release = r)));
    const a = renewOnce({ signinSilent });
    const b = renewOnce({ signinSilent });
    await vi.waitFor(() => expect(signinSilent).toHaveBeenCalled()); // the call waits for the cross-tab lock first
    release(user({ access_token: 'n' }));
    expect(await a).toBe(await b);
    expect(signinSilent).toHaveBeenCalledOnce();
  });
  it('after a 401, uses the token that was already renewed instead of renewing again', async () => {
    const fresh = user({ access_token: 'new' });
    const m = { getUser: vi.fn().mockResolvedValue(fresh), signinSilent: vi.fn() };
    expect(await renewAfterRefusal(m, 'old')).toBe(fresh);
    expect(m.signinSilent).not.toHaveBeenCalled();
  });
  it('after a 401, renews once, and reports a refused renewal as a lost session', async () => {
    const stale = { getUser: vi.fn().mockResolvedValue(user({ expired: true, access_token: 'old' })), signinSilent: vi.fn().mockResolvedValue(user({ access_token: 'n2' })) };
    expect((await renewAfterRefusal(stale, 'old'))?.access_token).toBe('n2');
    const dead = { getUser: stale.getUser, signinSilent: vi.fn().mockRejectedValue(new Error('invalid_grant')) };
    expect(await renewAfterRefusal(dead, 'old')).toBeNull();
    const offline = { getUser: stale.getUser, signinSilent: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')) };
    await expect(renewAfterRefusal(offline, 'old')).rejects.toThrow('Failed to fetch');
  });
  it('tells a refused session from a transient failure', () => {
    expect(isSessionRefused({ error: 'invalid_grant' })).toBe(true);
    expect(isSessionRefused(new TypeError('Failed to fetch'))).toBe(false);
  });
});

describe('userStorage', () => {
  it('keeps the user in the tab in a browser and in app storage in the Android app', () => {
    expect(userStorage(window)).toBe(window.sessionStorage);
    const local = {} as Storage, session = {} as Storage;
    const app = { Capacitor: { isNativePlatform: () => true }, localStorage: local, sessionStorage: session } as unknown as Window;
    expect(userStorage(app)).toBe(local);
    expect(userStorage({ localStorage: local, sessionStorage: session } as unknown as Window)).toBe(session);
  });
});
