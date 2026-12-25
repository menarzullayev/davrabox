import { useEffect, useMemo } from 'react';

/**
 * What the server answered last time about this account's menu and checklist, kept in the browser. A reloaded page is drawn with it
 * at once and corrected when the answer comes, instead of standing half empty and jumping. It only decides what is DRAWN first:
 * every page and every action still asks the server. Belongs to one account and is forgotten when the session ends.
 */
const PREFIX = 'sammeet.last.';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const NAMES = ['panel', 'checklist'] as const;
type Name = (typeof NAMES)[number];

const local = (): Store | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

export function lastKnown<T>(name: Name, who: string, store: Store | null = local()): T | undefined {
  if (!who) return undefined;
  try {
    const v = JSON.parse(store?.getItem(PREFIX + name) ?? 'null') as { who?: unknown; v?: unknown } | null;
    return v?.who === who ? (v.v as T) : undefined;
  } catch {
    return undefined;
  }
}

export function keepLastKnown(name: Name, who: string, v: unknown, store: Store | null = local()): void {
  if (!who) return;
  try {
    store?.setItem(PREFIX + name, JSON.stringify({ who, v }));
  } catch {
    /* storage unavailable or full: the page is drawn as before, without it */
  }
}

export function forgetLastKnown(store: Store | null = local()): void {
  try {
    for (const n of NAMES) store?.removeItem(PREFIX + n);
  } catch {
    /* storage unavailable: nothing was kept */
  }
}

/** The last known value for `who`, read once per account; `current` (when known) is kept for the next load. */
export function useLastKnown<T>(name: Name, who: string, current: T | undefined): T | undefined {
  const last = useMemo(() => lastKnown<T>(name, who), [name, who]);
  const json = current === undefined ? undefined : JSON.stringify(current);
  useEffect(() => {
    if (json !== undefined) keepLastKnown(name, who, JSON.parse(json));
  }, [name, who, json]);
  return last;
}
