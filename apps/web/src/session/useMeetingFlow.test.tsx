// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, type JoinedResult } from '../api';
import { activeOrg } from '../platform/org';
import { loadActiveCall, patchActiveCall } from './activeCall';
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
    expect(reload.mock.calls).toEqual([[`/app?join=${CODE}#pwd=secret`]]);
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

describe('a call that lost its connection', () => {
  const media = { mic: true, cam: true };
  const inCall = async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.restoring).toBe(false));
    act(() => result.current.setJoined({ result: joinedResult, code: CODE, media }));
    await waitFor(() => expect(location.pathname).toBe(`/m/${CODE}/call`));
    return result;
  };
  afterEach(() => void vi.useRealTimers());

  it('comes back by itself with the microphone as it was, trying on through a dead network', async () => {
    const result = await inCall();
    patchActiveCall({ mic: false, cam: true });
    vi.useFakeTimers();
    const join = vi.spyOn(api, 'join').mockRejectedValueOnce(new TypeError('Failed to fetch')).mockRejectedValueOnce(new ApiError(409, 'x', 'host_absent')).mockResolvedValue({ ...joinedResult, token: 'new' } as JoinedResult);
    act(() => expect(result.current.rejoin('callLost')).toBe(true));
    expect(result.current.restoring).toBe(true);
    expect(loadActiveCall()).not.toBeNull(); // a reload now comes back too
    await act(async () => void (await vi.advanceTimersByTimeAsync(6000)));
    expect(join).toHaveBeenCalledTimes(3);
    expect(result.current.joined).toMatchObject({ code: CODE, result: { token: 'new' }, media: { mic: false, cam: true } });
    expect(location.pathname).toBe(`/m/${CODE}/call`);
  });

  it('stops at a refusal and says why; leaving, being removed or an ended meeting never comes back', async () => {
    const result = await inCall();
    for (const why of [null, undefined, 'callRemoved', 'meetingEndedByHost'] as const) expect(result.current.rejoin(why)).toBe(false);
    const join = vi.spyOn(api, 'join').mockRejectedValue(new ApiError(403, 'meeting is locked'));
    act(() => void result.current.rejoin('callLost'));
    await waitFor(() => expect(result.current.restoring).toBe(false));
    expect(join).toHaveBeenCalledTimes(1);
    expect(result.current.ended).not.toBeNull();
    await waitFor(() => expect(location.pathname).toBe('/'));
  });

  it('still comes back after ten hours in which nobody touched a switch, and when the sign-in could not be renewed at once', async () => {
    vi.useFakeTimers();
    const { result } = setup();
    await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
    act(() => result.current.setJoined({ result: joinedResult, code: CODE, media }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(10 * 60 * 60 * 1000)));
    const join = vi.spyOn(api, 'join').mockRejectedValueOnce(new ApiError(401, 'x')).mockResolvedValue(joinedResult);
    act(() => expect(result.current.rejoin('callLost')).toBe(true));
    await act(async () => void (await vi.advanceTimersByTimeAsync(6000)));
    expect(join).toHaveBeenCalledTimes(2);
    expect(result.current.joined?.code).toBe(CODE);
  });

  it('can be cancelled while trying', async () => {
    const result = await inCall();
    vi.useFakeTimers();
    vi.spyOn(api, 'join').mockRejectedValue(new TypeError('Failed to fetch'));
    act(() => void result.current.rejoin('callLost'));
    act(() => result.current.cancelRejoin());
    await act(async () => void (await vi.advanceTimersByTimeAsync(200_000)));
    expect(api.join).toHaveBeenCalledTimes(0);
    expect(result.current.joined).toBeNull();
    expect(location.pathname).toBe('/');
  });
});

describe('a guest waiting for a host who has not started', () => {
  const absent = () => new ApiError(409, 'the host has not started this meeting yet', 'host_absent', { title: 'T' });
  const wait = async () => {
    const h = setup('');
    await waitFor(() => expect(h.result.current.restoring).toBe(false));
    await act(() => h.result.current.doGuestJoin(CODE, 'Ali', 'pw'));
    expect(h.result.current.hostWait?.title).toBe('T');
    return h.result;
  };

  it('asks whether the host is there and joins only then', async () => {
    const join = vi.spyOn(api, 'guestJoin').mockRejectedValueOnce(absent());
    const ask = vi.spyOn(api, 'guestHostWait').mockResolvedValue({ waiting: true });
    const result = await wait();
    for (let i = 0; i < 3; i++) await act(async () => result.current.hostWait!.retry());
    expect(ask).toHaveBeenCalledTimes(3);
    expect(join).toHaveBeenCalledTimes(1); // waiting is not a join attempt

    ask.mockRejectedValueOnce(new ApiError(429, 'too many requests'));
    await act(async () => result.current.hostWait!.retry());
    expect(result.current.hostWait).not.toBeNull(); // a busy server does not end the wait

    ask.mockResolvedValue({ waiting: false });
    join.mockResolvedValueOnce({ ...joinedResult, guestToken: 'g', requestId: 'r' } as never);
    await act(async () => result.current.hostWait!.retry());
    await waitFor(() => expect(result.current.guestJoined?.code).toBe(CODE));
    expect(join).toHaveBeenLastCalledWith(CODE, 'Ali', 'pw', false);
    expect(result.current.hostWait).toBeNull();
  });

  it('says why when the join is refused after the wait', async () => {
    vi.spyOn(api, 'guestJoin').mockRejectedValueOnce(absent()).mockRejectedValueOnce(new ApiError(403, 'wrong passcode'));
    vi.spyOn(api, 'guestHostWait').mockResolvedValue({ waiting: false });
    const result = await wait();
    await act(async () => result.current.hostWait!.retry());
    await waitFor(() => expect(result.current.hostWait).toBeNull());
    expect(result.current.ended).not.toBeNull();
  });
});

describe('"Join" on the camera check', () => {
  const media = { mic: false, cam: true };
  const later = (ms: number) => vi.spyOn(Date, 'now').mockReturnValue(Date.now() + ms);

  it('enters with the answer in hand at once, and asks the server again after a while there', async () => {
    const newer = { ...joinedResult, token: 'new' } as JoinedResult;
    const join = vi.spyOn(api, 'join').mockResolvedValue(newer);
    const { result } = setup();
    await waitFor(() => expect(result.current.restoring).toBe(false));
    act(() => result.current.setJoined({ result: joinedResult, code: CODE }));
    await act(() => result.current.enter(media));
    expect(join).not.toHaveBeenCalled();
    expect(result.current.joined).toMatchObject({ media, result: { token: 't' } });

    act(() => result.current.setJoined({ result: { ...joinedResult }, code: CODE }));
    later(11 * 60_000);
    await act(() => result.current.enter(media));
    expect(join).toHaveBeenCalledTimes(1);
    expect(result.current.joined).toMatchObject({ media, result: { token: 'new' } });
    expect(result.current.restoring).toBe(false);
  });

  it('a guest gets a new answer the same way, and is told when the meeting is no longer open to them', async () => {
    const guest = { ...joinedResult, guestToken: 'g', requestId: 'r' } as JoinedResult;
    const status = vi.spyOn(api, 'guestStatus').mockResolvedValueOnce({ ...guest, token: 'new' } as never).mockRejectedValueOnce(new ApiError(403, 'removed'));
    const { result } = setup('');
    await waitFor(() => expect(result.current.restoring).toBe(false));
    act(() => result.current.setGuestJoined({ result: guest, code: CODE }));
    later(11 * 60_000);
    await act(() => result.current.enter(media));
    expect(status).toHaveBeenCalledWith('g', 'r');
    expect(result.current.guestJoined).toMatchObject({ media, result: { token: 'new' } });

    act(() => result.current.setGuestJoined({ result: { ...guest }, code: CODE }));
    later(22 * 60_000);
    await act(() => result.current.enter(media));
    expect(result.current.guestJoined).toBeNull();
    expect(result.current.ended).not.toBeNull();
  });
});

describe('the organisation of the meeting', () => {
  it('is kept while in the meeting and comes back with a reload, although another tab switched', async () => {
    localStorage.setItem('davra.org', 'acme-team');
    const { result, unmount } = setup();
    await waitFor(() => expect(result.current.restoring).toBe(false));
    act(() => result.current.setJoined({ result: joinedResult, code: CODE, media: { mic: true, cam: true } }));
    localStorage.setItem('davra.org', 'other-team');
    expect(activeOrg()).toBe('acme-team');
    expect(loadActiveCall()?.org).toBe('acme-team');
    unmount();
    expect(activeOrg()).toBe('other-team');

    const seen: Array<string | null> = [];
    vi.spyOn(api, 'join').mockImplementation(async () => (seen.push(activeOrg()), joinedResult));
    const again = setup();
    await waitFor(() => expect(again.result.current.joined).not.toBeNull());
    expect(seen).toEqual(['acme-team']);
    act(() => again.result.current.setJoined(null));
    await waitFor(() => expect(activeOrg()).toBe('other-team'));
    localStorage.clear();
  });
});
