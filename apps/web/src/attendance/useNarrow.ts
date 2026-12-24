import { useEffect, useState } from 'react';

const QUERY = '(max-width: 639px)';
const list = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(QUERY) : null);

/** True on a phone-wide screen, where a table becomes a list of its own instead of narrow columns. */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => list()?.matches ?? false);
  useEffect(() => {
    const mq = list();
    if (!mq) return undefined;
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return narrow;
}
