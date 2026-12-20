// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createRenewer, isNewer, withStorageLock, type Renewable } from './renewLock';

interface U extends Renewable {
  token: string;
}

/** Web Locks stand-in: one holder at a time, shared by all "tabs". */
function fakeLocks() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T,>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => undefined);
    return run;
  };
}

/** Two tabs, each with its own stored user, one shared identity provider and a broadcast between them. */
function twoTabs() {
  const lock = fakeLocks();
  const tabs: Array<{ stored: U; renew: () => Promise<U | null> }> = [];
  let network = 0;
  const idp = vi.fn(async (): Promise<U> => {
    network++;
    await new Promise((r) => setTimeout(r, 10));
    return { token: `t${network}`, expires_at: 1000 + network, expired: false };
  });
  for (let i = 0; i < 2; i++) {
    const tab = { stored: { token: 't0', expires_at: 1000, expired: true } as U, renew: undefined as unknown as () => Promise<U | null> };
    tab.renew = createRenewer<U>({
      getUser: async () => tab.stored,
      signinSilent: async () => (tab.stored = (await idp())),
      publish: (u) => tabs.filter((t) => t !== tab).forEach((t) => (t.stored = u)),
      lock,
    });
    tabs.push(tab);
  }
  return { tabs, idp };
}

describe('cross-tab renewal lock', () => {
  it('two tabs renewing at once cost one network renewal, and both end with the same user', async () => {
    const { tabs, idp } = twoTabs();
    const [a, b] = await Promise.all([tabs[0]!.renew(), tabs[1]!.renew()]);
    expect(idp).toHaveBeenCalledTimes(1);
    expect(a?.token).toBe('t1');
    expect(b?.token).toBe('t1');
  });

  it('renews again later when the stored user is not newer', async () => {
    const { tabs, idp } = twoTabs();
    await tabs[0]!.renew();
    tabs[0]!.stored = { token: 't1', expires_at: 1001, expired: true };
    tabs[1]!.stored = tabs[0]!.stored;
    await tabs[1]!.renew();
    expect(idp).toHaveBeenCalledTimes(2);
  });

  it('is single-flight inside one tab', async () => {
    const { tabs, idp } = twoTabs();
    await Promise.all([tabs[0]!.renew(), tabs[0]!.renew(), tabs[0]!.renew()]);
    expect(idp).toHaveBeenCalledTimes(1);
  });

  it('isNewer ignores expired or older users', () => {
    expect(isNewer({ expires_at: 5 }, { expires_at: 6 })).toBe(true);
    expect(isNewer({ expires_at: 5 }, { expires_at: 5 })).toBe(false);
    expect(isNewer({ expires_at: 9, expired: true }, { expires_at: 6 })).toBe(true);
    expect(isNewer(null, { expires_at: 6, expired: true })).toBe(false);
  });
});

describe('storage lock fallback', () => {
  it('lets one tab in at a time and releases the lock', async () => {
    const m = new Map<string, string>();
    const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms / 10));
    const order: string[] = [];
    const task = (id: string) => withStorageLock(async () => {
      order.push(`${id}+`);
      await sleep(50);
      order.push(`${id}-`);
    }, { storage, now: Date.now, sleep, id });
    await Promise.all([task('a'), task('b')]);
    expect(order).toEqual(['a+', 'a-', 'b+', 'b-']);
    expect(m.size).toBe(0);
  });

  it('takes over a lock whose owner is gone', async () => {
    const m = new Map<string, string>([['sammeet-token-renew.lock', `dead:${Date.now() - 1}`]]);
    const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    const ran = await withStorageLock(async () => 'ok', { storage, now: Date.now, sleep: async () => undefined, id: 'me' });
    expect(ran).toBe('ok');
  });
});
