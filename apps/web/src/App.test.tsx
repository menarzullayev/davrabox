// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({
  currentUser: vi.fn<() => Promise<unknown>>(),
  signIn: vi.fn<(o?: unknown) => Promise<void>>(),
  rememberSignedIn: vi.fn<(on: boolean) => void>(),
  freshStart: vi.fn<() => boolean>(() => false),
}));
const ctl = vi.hoisted(() => ({ guestResult: 'joined' as 'joined' | 'waiting', memberAsGuest: false }));

vi.mock('./auth', () => ({
  currentUser: auth.currentUser,
  signIn: auth.signIn,
  takeFreshStart: () => auth.freshStart(),
  rememberSignedIn: auth.rememberSignedIn,
  freshToken: async () => 'tok',
  takeRefusedUrlState: () => null,
  takeReturnTo: () => null,
  manager: {
    events: { addUserLoaded: () => undefined, removeUserLoaded: () => undefined },
    removeUser: async () => undefined,
    signoutRedirect: async () => undefined,
    signinSilent: async () => null,
  },
}));
vi.mock('./home/link-passcode', () => ({
  carryPasscode: async () => undefined,
  passcodeFromLocation: () => null,
  takeCarriedPasscode: async () => null,
}));
vi.mock('./prefs', () => ({
  usePrefs: () => ({ lang: 'en', theme: 'system', setLang: () => undefined, setTheme: () => undefined }),
  startPrefsSync: async () => () => undefined,
}));
vi.mock('./platform/join-links', () => ({ watchJoinLinks: () => () => undefined, joinLinkAction: () => 'open' }));
vi.mock('./home/HomeContainer', () => ({
  HomeContainer: (p: { error: string | null; onJoin: (c: string) => Promise<void> }) => (
    <div>
      home
      <span data-testid="home-error">{p.error ?? ''}</span>
      <a onClick={() => void p.onJoin('12345678901')}>join-code</a>
    </div>
  ),
}));
vi.mock('./home/AuthScreens', () => ({
  LoadingScreen: () => <div data-testid="loading" />,
  ReconnectingScreen: () => <div data-testid="reconnecting" />,
  SignInScreen: (p: { notice?: string | null; initialCode?: string; onSignIn: () => void; onSignInToJoin?: (c: string) => void; onGuestJoin?: (c: string, n: string) => Promise<void> }) => (
    <div data-testid="signin">
      <span data-testid="notice">{p.notice ?? ''}</span>
      <span data-testid="code">{p.initialCode ?? ''}</span>
      <a onClick={p.onSignIn}>sign-in</a>
      <a onClick={() => p.onSignInToJoin?.('12345678901')}>sign-in-join</a>
      <a onClick={() => void p.onGuestJoin?.('12345678901', 'Ann')}>guest</a>
    </div>
  ),
}));
vi.mock('./Call', () => ({ Call: (p: { onLeave: () => void }) => <a onClick={() => p.onLeave()}>leave</a> }));
vi.mock('./home/PreJoin', () => ({ PreJoin: (p: { onCancel: () => void }) => <a onClick={p.onCancel}>cancel-prejoin</a> }));
vi.mock('./home/Waiting', async () => {
  const { ApiError } = await import('./api');
  return {
    Waiting: (p: { onFailed: (e: unknown) => void; onCancel: () => void }) => (
      <div>
        <a onClick={() => p.onFailed(new ApiError(403))}>fail-wait</a>
        <a onClick={p.onCancel}>cancel-wait</a>
      </div>
    ),
  };
});
// The meeting flow, cut down to the guest path the tests drive.
vi.mock('./session/useMeetingFlow', async () => {
  const { useState } = await import('react');
  return {
    admittedMedia: (v: object) => ({ ...v, media: { mic: false, cam: false } }),
    useMeetingFlow: (env: { setPendingCode: (c: string) => void }) => {
      const [joined, setJoined] = useState(null);
      const [waiting, setWaiting] = useState(null);
      const [guestJoined, setGuestJoined] = useState<object | null>(null);
      const [guestWaiting, setGuestWaiting] = useState<object | null>(null);
      const [ended, setEnded] = useState(null);
      const [err, setErr] = useState(null);
      const [notice, setNotice] = useState(null);
      const doGuestJoin = async (code: string) => {
        env.setPendingCode('');
        if (ctl.guestResult === 'joined') setGuestJoined({ code, result: { title: 'T', guestToken: 'g' }, media: { mic: false, cam: false } });
        else setGuestWaiting({ code, requestId: 'r', guestToken: 'g' });
      };
      return {
        joined, setJoined, waiting, setWaiting, guestJoined, setGuestJoined, guestWaiting, setGuestWaiting, ended, setEnded, err, setErr,
        // A signed-in person joining another account's meeting goes through the guest path (useMeetingFlow.doJoin).
        notice, setNotice, hostWait: null, restoring: false, inCall: false, doJoin: async (code: string) => (ctl.memberAsGuest ? setGuestWaiting({ code, requestId: 'r', guestToken: 'g' }) : undefined), doGuestJoin,
        leaveFlow: () => undefined, cancelPending: () => undefined, rejoin: () => false, cancelRejoin: () => undefined,
      };
    },
  };
});

import { App } from './App';

const mount = async () => {
  const qc = new QueryClient();
  render(
    <QueryClientProvider client={qc}>
      <App />
    </QueryClientProvider>,
  );
  await act(async () => undefined);
};
const click = async (text: string) => {
  fireEvent.click(await screen.findByText(text));
  await act(async () => undefined);
};

beforeEach(() => {
  sessionStorage.clear();
  history.replaceState(null, '', '/app'); // the sign-in entry; "/" is the landing page for a signed-out browser
  auth.rememberSignedIn.mockReset();
  auth.currentUser.mockReset().mockResolvedValue(null);
  auth.signIn.mockReset().mockResolvedValue(undefined);
  ctl.guestResult = 'joined';
  ctl.memberAsGuest = false;
});
afterEach(cleanup);

describe('automatic sign-in', () => {
  it('starts on a plain visit to the sign-in entry', async () => {
    await mount();
    expect(auth.signIn).toHaveBeenCalledTimes(1);
  });

  it('is not started on "/": a browser whose session is over gets the landing page back', async () => {
    history.replaceState(null, '', '/');
    await mount();
    expect(auth.rememberSignedIn).toHaveBeenCalledWith(false);
    expect(screen.queryByTestId('signin')).toBeNull(); // the page reloads as the landing page (main.tsx)
    expect(auth.signIn).not.toHaveBeenCalled();
  });

  it('signed in, the entry /app becomes the site\'s own address', async () => {
    auth.currentUser.mockResolvedValue({ access_token: 't', profile: { sub: 'u' } } as never);
    await mount();
    await waitFor(() => expect(location.pathname).toBe('/'));
  });

  it('is not started for a guest who left the meeting', async () => {
    sessionStorage.setItem('pendingJoin', '12345678901');
    await mount();
    await click('guest');
    await click('leave');
    expect(screen.getByTestId('signin')).toBeTruthy();
    expect(auth.signIn).not.toHaveBeenCalled();
  });

  it('is not started for a guest who cancelled the device check or the waiting room', async () => {
    sessionStorage.setItem('pendingJoin', '12345678901');
    await mount();
    await click('guest');
    // The stub Call is lazy: leave and come back through the waiting room this time.
    await click('leave');
    ctl.guestResult = 'waiting';
    await click('guest');
    await click('cancel-wait');
    expect(screen.getByTestId('signin')).toBeTruthy();
    expect(auth.signIn).not.toHaveBeenCalled();
  });

  it('a return that could not be completed starts over by itself, without an error on the screen', async () => {
    auth.currentUser.mockRejectedValue(new Error('bad callback'));
    auth.freshStart.mockReturnValueOnce(true);
    await mount();
    await waitFor(() => expect(auth.signIn).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('sign-in')).toBeNull();
  });
  it.each(['sign-in', 'sign-in-join'])('runs once when %s is pressed on the fallback card', async (button) => {
    auth.currentUser.mockRejectedValue(new Error('bad callback'));
    await mount();
    expect(auth.signIn).not.toHaveBeenCalled();
    await click(button);
    expect(auth.signIn).toHaveBeenCalledTimes(1);
  });
});

describe('guest waiting room', () => {
  it('returns to the guest form with the code and the reason after a refusal', async () => {
    ctl.guestResult = 'waiting';
    sessionStorage.setItem('pendingJoin', '12345678901');
    await mount();
    await click('guest');
    expect(screen.queryByTestId('signin')).toBeNull();
    await click('fail-wait');
    expect(screen.getByTestId('code').textContent).toBe('12345678901');
    expect(screen.getByTestId('notice').textContent).not.toBe('');
    expect(auth.signIn).not.toHaveBeenCalled();
  });
});

describe('signed-in person in another account\'s waiting room', () => {
  it('lands on the home screen with the reason after a refusal', async () => {
    auth.currentUser.mockResolvedValue({ access_token: 'tok', expired: false, profile: { sub: 's', name: 'Bekzod' } });
    ctl.memberAsGuest = true;
    await mount();
    await click('join-code');
    await click('fail-wait');
    expect(screen.getByText('home')).toBeTruthy();
    expect(screen.getByTestId('home-error').textContent).toBe('errGeneric');
  });
});
