// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useRefreshOnReturn } from './useRefreshOnReturn';

afterEach(() => vi.restoreAllMocks());
const back = (state: DocumentVisibilityState = 'visible') => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  document.dispatchEvent(new Event('visibilitychange'));
};

it('loads again on return only when the data is older than a minute, one load at a time', async () => {
  let done = () => undefined as void;
  const load = vi.fn(() => new Promise<void>((r) => (done = r)));
  const h = renderHook(({ at }: { at: number | null }) => useRefreshOnReturn(load, at), { initialProps: { at: null as number | null } });
  back(); // still loading for the first time
  h.rerender({ at: Date.now() - 30_000 });
  back();
  h.rerender({ at: Date.now() - 61_000 });
  back('hidden');
  expect(load).not.toHaveBeenCalled();
  back();
  back();
  expect(load).toHaveBeenCalledTimes(1);
  done();
  await new Promise((r) => setTimeout(r));
  back();
  expect(load).toHaveBeenCalledTimes(2);
  h.unmount();
  back();
  expect(load).toHaveBeenCalledTimes(2);
});
