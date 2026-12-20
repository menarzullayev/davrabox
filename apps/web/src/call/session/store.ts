import { useRef, useSyncExternalStore } from 'react';

/** A tiny observable store: the call session keeps its state here and React reads slices of it. */
export interface Store<T> {
  get(): T;
  /** Shallow-merges a patch; subscribers are told only when a value really changed. */
  patch(p: Partial<T>): void;
  /** Replaces the whole state (the same value is not a change). */
  set(next: T): void;
  subscribe(cb: () => void): () => void;
}

export function createStore<T extends object>(initial: T): Store<T> {
  let state = initial;
  const subs = new Set<() => void>();
  const emit = () => subs.forEach((cb) => cb());
  return {
    get: () => state,
    patch(p) {
      const keys = Object.keys(p) as Array<keyof T>;
      if (keys.every((k) => Object.is(state[k], p[k]))) return;
      state = { ...state, ...p };
      emit();
    },
    set(next) {
      if (Object.is(next, state)) return;
      state = next;
      emit();
    },
    subscribe(cb) {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
  };
}

/**
 * Reads one slice of a store. The component re-renders only when the selected value changes (by `eq`), not on every
 * change of the store: a speaking tile does not wake the call screen.
 */
export function useStore<T, S>(store: Pick<Store<T>, 'get' | 'subscribe'>, select: (s: T) => S, eq: (a: S, b: S) => boolean = Object.is): S {
  const cache = useRef<{ state: T; select: (s: T) => S; value: S } | null>(null);
  const snapshot = (): S => {
    const state = store.get();
    const c = cache.current;
    if (c && c.state === state && c.select === select) return c.value;
    const value = select(state);
    const keep = c && eq(c.value, value) ? c.value : value;
    cache.current = { state, select, value: keep };
    return keep;
  };
  return useSyncExternalStore(store.subscribe, snapshot, snapshot);
}

/** Shallow equality of two plain objects (for slices that are small records). */
export function shallowEqual<T extends object>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  const ka = Object.keys(a) as Array<keyof T>;
  return ka.length === Object.keys(b).length && ka.every((k) => Object.is(a[k], b[k]));
}
