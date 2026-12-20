// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../api';
import { MAX_FAILURES, retryDelayMs, Waiting } from './Waiting';

describe('retryDelayMs', () => {
  it('ends the wait for a refusal, a gone request or an ended meeting', () => {
    for (const s of [400, 401, 403, 404, 410]) expect(retryDelayMs(new ApiError(s), 1)).toBeNull();
  });
  it('slows down for 429, 5xx and network errors, doubling up to a cap', () => {
    expect(retryDelayMs(new ApiError(503), 1, 3000)).toBe(3000);
    expect(retryDelayMs(new ApiError(502), 3, 3000)).toBe(12000);
    expect(retryDelayMs(new TypeError('Failed to fetch'), 10, 3000)).toBe(30000);
  });
  it('obeys Retry-After when it asks for more', () => {
    expect(retryDelayMs(new ApiError(429, '', undefined, undefined, 20), 1, 3000)).toBe(20000);
  });
});

describe('waiting room retries', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const mount = (onFailed = vi.fn(), onAdmitted = vi.fn()) => {
    render(<Waiting lang="en" code="12345678901" requestId="rid" guestToken="g" onAdmitted={onAdmitted} onFailed={onFailed} onCancel={vi.fn()} />);
    return { onFailed, onAdmitted };
  };
  const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  it('keeps waiting through a 429 and a 503 and is admitted afterwards', async () => {
    const joined = { status: 'joined' as const, token: 't', url: 'u', meetingId: 'm', title: 'T', isHost: false };
    const spy = vi.spyOn(api, 'guestStatus').mockRejectedValueOnce(new ApiError(429, '', undefined, undefined, 5)).mockRejectedValueOnce(new ApiError(503)).mockResolvedValue(joined);
    const { onFailed, onAdmitted } = mount();
    await advance(1);
    expect(spy).toHaveBeenCalledTimes(1);
    await advance(3000); // inside the Retry-After pause: no new ask
    expect(spy).toHaveBeenCalledTimes(1);
    await advance(6000);
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2);
    await advance(30000);
    expect(onAdmitted).toHaveBeenCalledWith(joined);
    expect(onFailed).not.toHaveBeenCalled();
  });

  it('fails fast on 410 (ended)', async () => {
    const spy = vi.spyOn(api, 'guestStatus').mockRejectedValue(new ApiError(410));
    const { onFailed } = mount();
    await advance(1);
    expect(onFailed).toHaveBeenCalledTimes(1);
    await advance(10000);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('gives up after a lasting outage', async () => {
    vi.spyOn(api, 'guestStatus').mockRejectedValue(new TypeError('Failed to fetch'));
    const { onFailed } = mount();
    await advance(MAX_FAILURES * 40_000);
    expect(onFailed).toHaveBeenCalledTimes(1);
  });
});
