// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { currentUser, isSilentRefusal, manager, rememberSignedIn, SSO_HINT, SSO_TRIED, takeRefusedUrlState, takeSilentAttempt } from './auth';

function mem(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    get length() {
      return m.size;
    },
  } as Storage;
}

describe('silent sign-in for a browser that signed in before', () => {
  it('is not tried on a browser that never signed in', () => {
    expect(takeSilentAttempt(mem(), mem())).toBe(false);
  });

  it('is tried once per tab after a sign-in, never in a loop', () => {
    const local = mem();
    const session = mem();
    rememberSignedIn(true, local);
    expect(local.getItem(SSO_HINT)).toBe('1');
    expect(takeSilentAttempt(local, session)).toBe(true);
    expect(session.getItem(SSO_TRIED)).toBe('1');
    expect(takeSilentAttempt(local, session)).toBe(false);
    // A new tab has its own session storage: one attempt there too.
    expect(takeSilentAttempt(local, mem())).toBe(true);
  });

  it('stops after sign-out', () => {
    const local = mem();
    rememberSignedIn(true, local);
    rememberSignedIn(false, local);
    expect(takeSilentAttempt(local, mem())).toBe(false);
  });

  it('treats "a person must sign in" answers as the plain sign-in screen, other errors as failures', () => {
    expect(isSilentRefusal({ error: 'login_required' })).toBe(true);
    expect(isSilentRefusal({ error: 'interaction_required' })).toBe(true);
    expect(isSilentRefusal({ error: 'invalid_grant' })).toBe(false);
    expect(isSilentRefusal(new Error('network'))).toBe(false);
  });
});

describe('a refused silent sign-in', () => {
  it('still hands back the OIDC state once, so a carried link passcode is not lost', async () => {
    history.replaceState({}, '', '/app?state=abc&error=login_required');
    const refusal = Object.assign(new Error('login_required'), { error: 'login_required', url_state: 'carry-key' });
    vi.spyOn(manager, 'signinRedirectCallback').mockRejectedValue(refusal);
    expect(await currentUser()).toBeNull();
    expect(location.search).toBe('');
    expect(takeRefusedUrlState()).toBe('carry-key');
    expect(takeRefusedUrlState()).toBeUndefined();
  });
});
