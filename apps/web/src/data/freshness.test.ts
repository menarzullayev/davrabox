import { describe, expect, it } from 'vitest';
import { ApiError } from '../api';
import { FRESH, createQueryClient, keys, retryDelay, retryable } from './freshness';

describe('freshness classes (decision 69)', () => {
  it('uses the agreed speeds', () => {
    expect(FRESH.live.refetchInterval).toBe(3_000);
    expect(FRESH.active.refetchInterval).toBe(30_000);
    expect(FRESH.admin.refetchInterval).toBe(60_000);
    expect(FRESH.quiet.refetchInterval).toBe(false);
    expect(FRESH.quiet.staleTime).toBe(5 * 60_000);
  });

  it('never polls a hidden tab and reloads on focus and on reconnect', () => {
    const d = createQueryClient().getDefaultOptions().queries;
    expect(d?.refetchIntervalInBackground).toBe(false);
    expect(d?.refetchOnWindowFocus).toBe(true);
    expect(d?.refetchOnReconnect).toBe(true);
  });

  it('does not retry answers that retrying cannot change, retries the rest up to 3 times', () => {
    for (const s of [400, 401, 402, 403, 404, 409, 410]) expect(retryable(0, new ApiError(s))).toBe(false);
    expect(retryable(0, new ApiError(503))).toBe(true);
    expect(retryable(2, new Error('network'))).toBe(true);
    expect(retryable(3, new Error('network'))).toBe(false);
  });

  it('grows the pause between retries up to 8 s', () => {
    expect([0, 1, 2, 3, 4].map(retryDelay)).toEqual([1000, 2000, 4000, 8000, 8000]);
  });

  it('keeps the cache of one account apart from another', () => {
    expect(keys.meetings('a')).not.toEqual(keys.meetings('b'));
  });
});
