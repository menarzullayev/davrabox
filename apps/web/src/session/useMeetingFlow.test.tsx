// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type JoinedResult } from '../api';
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
    await waitFor(() => expect(location.pathname).toBe(`/app/m/${CODE}`));
    act(() => result.current.setJoined({ result: joinedResult, code: CODE, media: { mic: true, cam: true } }));
    await waitFor(() => expect(location.pathname).toBe(`/app/m/${CODE}/call`));
    act(() => result.current.setJoined(null));
    await waitFor(() => expect(location.pathname).toBe('/app'));
  });

  it('the waiting room has its address', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.restoring).toBe(false));
    act(() => result.current.setWaiting({ code: CODE, requestId: 'r' }));
    await waitFor(() => expect(location.pathname).toBe(`/app/m/${CODE}/wait`));
  });

  it('Back leaves pre-join but never a running call', async () => {
    const { result } = setup();
    await waitFor(() => expect(result.current.restoring).toBe(false));
    act(() => result.current.setJoined({ result: joinedResult, code: CODE }));
    await waitFor(() => expect(location.pathname).toBe(`/app/m/${CODE}`));
    act(() => navigateAway());
    await waitFor(() => expect(result.current.joined).toBeNull());

    act(() => result.current.setJoined({ result: joinedResult, code: CODE, media: { mic: true, cam: true } }));
    await waitFor(() => expect(location.pathname).toBe(`/app/m/${CODE}/call`));
    act(() => navigateAway());
    await waitFor(() => expect(location.pathname).toBe(`/app/m/${CODE}/call`));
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
    expect(location.pathname).toBe('/app');
  });
});

/** What Back does: the address changes without the app asking. */
function navigateAway() {
  history.pushState({}, '', '/app');
  window.dispatchEvent(new PopStateEvent('popstate'));
}
