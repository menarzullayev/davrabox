// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, type JoinedResult } from '../api';
import { useMeetingFlow } from './useMeetingFlow';

const CODE = '12345678901';
const joinedResult = { status: 'joined', token: 't', url: 'u', meetingId: 'm', title: 'T', isHost: false } as unknown as JoinedResult;

function setup(token = 'tok') {
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
  return renderHook(() => useMeetingFlow({ token, loading: false, pendingCode: '', setPendingCode: () => undefined, pendingPwd: '' }), { wrapper });
}

beforeEach(() => {
  sessionStorage.clear();
  history.replaceState({}, '', '/app');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('meeting addresses', () => {
  it('pre-join, call and leaving each have their address', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.restoring).toBe(false));
    act(() => result.current.setJoined({ result: joinedResult, code: CODE }));
    await waitFor(() => expect(location.pathname).toBe(`/m/${CODE}`));
    act(() => result.current.setJoined({ result: joinedResult, code: CODE, media: { mic: true, cam: true } }));
    await waitFor(() => expect(location.pathname).toBe(`/m/${CODE}/call`));
    act(() => result.current.setJoined(null));
    await waitFor(() => expect(location.pathname).toBe('/'));
  });

  it('the waiting room has its address', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.restoring).toBe(false));
    act(() => result.current.setWaiting({ code: CODE, requestId: 'r' }));
    await waitFor(() => expect(location.pathname).toBe(`/m/${CODE}/wait`));
  });

  it('Back leaves pre-join but never a running call', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.restoring).toBe(false));
    act(() => result.current.setJoined({ result: joinedResult, code: CODE }));
    await waitFor(() => expect(location.pathname).toBe(`/m/${CODE}`));
    act(() => navigateAway());
    await waitFor(() => expect(result.current.joined).toBeNull());

    act(() => result.current.setJoined({ result: joinedResult, code: CODE, media: { mic: true, cam: true } }));
    await waitFor(() => expect(location.pathname).toBe(`/m/${CODE}/call`));
    act(() => navigateAway());
    await waitFor(() => expect(location.pathname).toBe(`/m/${CODE}/call`));
    expect(result.current.joined).not.toBeNull();
  });

  it('opening a meeting address enters that meeting once; a refused one goes home', async () => {
    history.replaceState({}, '', `/app/m/${CODE}`);
    const join = vi.spyOn(api, 'join').mockResolvedValue(joinedResult);
    const { result } = setup();
    await waitFor(() => expect(result.current.joined?.code).toBe(CODE));
    expect(join).toHaveBeenCalledTimes(1);

    cleanup();
    history.replaceState({}, '', `/app/m/${CODE}`);
    vi.spyOn(api, 'join').mockRejectedValue(Object.assign(new Error('x'), { status: 404 }));
    const again = setup();
    await waitFor(() => expect(again.result.current.err).not.toBeNull());
    expect(location.pathname).toBe('/');
  });
});

describe('a code of another organisation of the same account', () => {
  const orgs = { items: [{ orgId: '1', slug: 'home', name: 'Home', role: 'member', disabled: false, active: true }, { orgId: '2', slug: 'acme', name: 'Acme', role: 'member', disabled: false, active: false }] } as Awaited<ReturnType<typeof api.orgs>>;
  const reload = vi.fn();
  beforeEach(() => {
    localStorage.clear();
    reload.mockClear();
    vi.spyOn(api, 'orgs').mockResolvedValue(orgs);
    const real = window.location;
    vi.stubGlobal('location', { get pathname() { return real.pathname; }, get search() { return real.search; }, get hash() { return real.hash; }, get href() { return real.href; }, get origin() { return real.origin; }, assign: reload });
  });
  afterEach(() => vi.unstubAllGlobals());
  const refuse = (status: number, detail = '') => new ApiError(status, detail);

  it('waits for the organisation list, and one that only asks for the passcode is entered, passcode kept', async () => {
    const join = vi.spyOn(api, 'join').mockImplementation(async (_t, _c, _p, _a, org) => Promise.reject(org === 'acme' ? refuse(403, 'wrong passcode') : refuse(404)));
    const guest = vi.spyOn(api, 'guestJoin');
    const { result } = setup();
    await waitFor(() => expect(result.current.restoring).toBe(false));
    await act(() => result.current.doJoin(CODE, 'secret'));
    expect(join).toHaveBeenLastCalledWith('tok', CODE, 'secret', false, 'acme');
    expect(localStorage.getItem('davra.org')).toBe('acme');
    expect([sessionStorage.getItem('pendingJoin'), sessionStorage.getItem('autoJoin'), sessionStorage.getItem('pendingJoinPass')]).toEqual([CODE, '1', 'secret']);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(guest).not.toHaveBeenCalled();
  });

  it('a server failure there is said and changes nothing; unknown everywhere stays in the chosen organisation', async () => {
    vi.spyOn(api, 'join').mockImplementation(async (_t, _c, _p, _a, org) => Promise.reject(org ? refuse(503) : refuse(404)));
    const { result } = setup();
    await waitFor(() => expect(result.current.restoring).toBe(false));
    await act(() => result.current.doJoin(CODE));
    expect(result.current.err).not.toBeNull();
    vi.spyOn(api, 'join').mockRejectedValue(refuse(404));
    await act(() => result.current.doJoin(CODE));
    expect(result.current.err).not.toBeNull();
    expect(localStorage.getItem('davra.org')).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });
});

/** What Back does: the address changes without the app asking. */
function navigateAway() {
  history.pushState({}, '', '/app');
  window.dispatchEvent(new PopStateEvent('popstate'));
}
