import { useLayoutEffect, useMemo, useRef } from 'react';
import type { Rect } from './layout';
import type { ManageActions, ParticipantView } from './types';

/**
 * Helpers that let the stage skip re-rendering tiles whose content did not change. The call screen rebuilds its plain
 * participant views (and the host's action object) on every render, and it renders on every speaking change; a tile is
 * drawn again only when what it shows changed.
 */

function shallowEqual(a: object, b: object): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Two participant views show the same thing: every field equal, the nested `may` and `allowed` compared field by field. */
export function sameView(a: ParticipantView | null, b: ParticipantView | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a) as Array<keyof ParticipantView>;
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => {
    const x = a[k];
    const y = b[k];
    if (Object.is(x, y)) return true;
    return typeof x === 'object' && typeof y === 'object' && x !== null && y !== null && shallowEqual(x, y);
  });
}

export function sameRectFields(a: Rect, b: Rect): boolean {
  return a === b || (a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);
}

/**
 * The host's actions with a stable identity: the functions always call the latest ones passed in, and a new object is
 * made only when the data in it (host or co-host, the meeting rules) or the set of actions changes.
 */
export function useStableManage(manage: ManageActions | null): ManageActions | null {
  const latest = useRef(manage);
  useLayoutEffect(() => {
    latest.current = manage;
  });
  const key = manage ? JSON.stringify(Object.entries(manage).map(([k, v]) => (typeof v === 'function' ? k : [k, v]))) : null;
  return useMemo(() => {
    if (!manage) return null;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(manage)) {
      out[k] = typeof v === 'function' ? (...args: unknown[]) => (latest.current as unknown as Record<string, ((...a: unknown[]) => unknown) | undefined> | null)?.[k]?.(...args) : v;
    }
    return out as unknown as ManageActions;
    // The key stands for the data in `manage`; its functions are reached through `latest`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

/** A callback with a stable identity that always calls the latest one; undefined while none is given. */
export function useStableCallback<A extends unknown[]>(fn: ((...args: A) => void) | undefined): ((...args: A) => void) | undefined {
  const latest = useRef(fn);
  useLayoutEffect(() => {
    latest.current = fn;
  });
  const has = !!fn;
  return useMemo(() => (has ? (...args: A) => latest.current?.(...args) : undefined), [has]);
}
