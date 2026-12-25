import { useEffect, useMemo } from 'react';

/**
 * What the server answered last time about this account's menu and checklist, kept in the browser. A reloaded page is drawn with it
 * at once and corrected when the answer comes, instead of standing half empty and jumping. It only decides what is DRAWN first:
 * every page and every action still asks the server. Belongs to one account and is forgotten when the session ends.
 */
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Name = 'panel' | 'checklist';
const KEY = 'sammeet.last.';

export function lastKnown<T>(name: Name, who: string): T | undefined {
  try {
    const [owner, v] = JSON.parse(localStorage.getItem(KEY + name)!) as [string, T];
    return who && owner === who ? v : undefined;
  } catch {
    return undefined; // nothing kept, a broken value, or no storage
  }
}

export function keepLastKnown(name: Name, who: string, v: unknown): void {
  try {
    if (who) localStorage.setItem(KEY + name, JSON.stringify([who, v]));
  } catch {
    /* storage unavailable or full: the page is drawn as before, without it */
  }
}

export function forgetLastKnown(store: Store): void {
  store.removeItem(KEY + 'panel');
  store.removeItem(KEY + 'checklist');
}

/** The last known value for `who`, read once per account; `current` (when known) is kept for the next load. */
export function useLastKnown<T>(name: Name, who: string, current: T | undefined): T | undefined {
  const last = useMemo(() => lastKnown<T>(name, who), [name, who]);
  useEffect(() => {
    if (current !== undefined) keepLastKnown(name, who, current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by content: the panel's object is a new one on every render
  }, [name, who, JSON.stringify(current)]);
  return last;
}
