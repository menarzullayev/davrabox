import { useEffect, useRef } from 'react';

/** On returning to the tab, data younger than this is still good. */
const FRESH_MS = 60_000;

/**
 * For screens that load by themselves (no React Query): loads again when the tab comes back to the front and what is shown is
 * older than a minute. `loadedAt` is the time (ms) of the last successful load, null before it: a first load is not repeated.
 * One reload at a time; `load` reports its own errors and keeps what is shown until the new answer.
 */
export function useRefreshOnReturn(load: () => unknown, loadedAt: number | null): void {
  const now = useRef({ load, loadedAt });
  now.current = { load, loadedAt };
  const busy = useRef(false);
  useEffect(() => {
    const back = async () => {
      const { load, loadedAt } = now.current;
      if (document.visibilityState === 'hidden' || busy.current || loadedAt === null || Date.now() - loadedAt < FRESH_MS) return;
      busy.current = true;
      try {
        await load();
      } catch {
        /* the next return tries again */
      } finally {
        busy.current = false;
      }
    };
    const on = () => void back();
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
}
