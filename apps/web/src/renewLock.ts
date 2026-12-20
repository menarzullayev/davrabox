// Every token renewal of every tab goes through ONE lock. The tabs share one rotating refresh token (the realm revokes a
// reused one), so two tabs renewing at once would end each other's session. Whoever gets the lock renews; the others
// then find the newer user and use it instead of calling the identity provider again.

export interface Renewable {
  expires_at?: number;
  expired?: boolean;
}

type LockApi = { request<T>(name: string, cb: () => Promise<T>): Promise<T> };
export const LOCK_NAME = 'sammeet-token-renew';

interface FallbackEnv {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  id: string;
}
const TTL_MS = 15_000;
const WAIT_MS = 20_000;

/** Lock for browsers without navigator.locks: a localStorage entry with an expiry (a crashed tab cannot block the others for long). */
export async function withStorageLock<T>(fn: () => Promise<T>, env: FallbackEnv): Promise<T> {
  const key = `${LOCK_NAME}.lock`;
  const held = () => {
    const [id, until] = (env.storage.getItem(key) ?? '').split(':');
    return { id, until: Number(until) || 0 };
  };
  const give = Date.now() + WAIT_MS;
  let mine = false;
  while (!mine && env.now() < give) {
    const h = held();
    if (!h.id || h.until < env.now()) {
      env.storage.setItem(key, `${env.id}:${env.now() + TTL_MS}`);
      await env.sleep(25); // two tabs may have written at once: the last write wins, the other sees it on re-read
      mine = held().id === env.id;
    }
    if (!mine) await env.sleep(100);
  }
  // shortcut: after WAIT_MS of contention we renew anyway rather than leave the person signed out; the freshness check still applies.
  try {
    return await fn();
  } finally {
    if (mine && held().id === env.id) env.storage.removeItem(key);
  }
}

/** The lock for this browser: Web Locks when there, else the storage fallback. */
export function browserLock(): <T>(fn: () => Promise<T>) => Promise<T> {
  const locks = (typeof navigator !== 'undefined' ? (navigator as { locks?: LockApi }).locks : undefined) ?? undefined;
  if (locks) return (fn) => locks.request(LOCK_NAME, fn);
  const id = Math.random().toString(36).slice(2);
  return (fn) =>
    withStorageLock(fn, { storage: localStorage, now: Date.now, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), id });
}

export interface RenewDeps<U extends Renewable> {
  getUser(): Promise<U | null>;
  /** The network renewal (refresh-token grant). */
  signinSilent(): Promise<U | null>;
  /** Tells the other tabs about a renewed user. */
  publish?(u: U): void;
  lock?: <T>(fn: () => Promise<T>) => Promise<T>;
}

/** A renewed user is worth adopting when this tab holds an older (or no usable) one. */
export function isNewer(have: Renewable | null, incoming: Renewable): boolean {
  return !incoming.expired && (incoming.expires_at ?? 0) > (have && !have.expired ? (have.expires_at ?? 0) : 0);
}

/** Single-flight inside the tab, one-at-a-time across tabs, and no network call when another tab renewed meanwhile. */
export function createRenewer<U extends Renewable>(d: RenewDeps<U>): () => Promise<U | null> {
  let inflight: Promise<U | null> | null = null;
  const lock = d.lock ?? (<T>(fn: () => Promise<T>) => fn());
  return () =>
    (inflight ??= (async () => {
      const before = await d.getUser();
      return lock(async () => {
        const now = await d.getUser();
        if (now && isNewer(before, now)) return now; // another tab renewed while we waited for the lock
        const u = await d.signinSilent();
        if (u) d.publish?.(u);
        return u;
      });
    })().finally(() => {
      inflight = null;
    }));
}
