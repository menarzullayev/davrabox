import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateMeetingKey } from './keys';
import type { GroupKey } from './group-keys';
import { makeHello, newSession, toB64 } from './sender-crypto';
import { SenderKeys, GROUP_WAIT_MS, KEYRING, KEYS_PER_PUT, REKEY_MAX_WAIT_MS, POLL_MS, SMALL_ROOM, rekeyDelay, switchDelay, type RelayTransport } from './sender-keys';

// Three browsers and the API relay in memory. The relay behaves like the real one: it stores the latest hello per identity
// and the latest sealed copy per sender and recipient, and names the sender itself (callers cannot speak for others).
function relay() {
  const hellos = new Map<string, string>();
  const keys = new Map<string, { from: string; to: string; payload: string }>();
  return {
    hellos,
    keys,
    for(identity: string): RelayTransport {
      return {
        putHello: async (payload) => void hellos.set(identity, payload),
        putKeys: async (items) => items.forEach((i) => keys.set(`${identity}>${i.to}`, { from: identity, to: i.to, payload: i.payload })),
        fetch: async () => ({
          hellos: [...hellos].map(([id, payload]) => ({ identity: id, payload })),
          keys: [...keys.values()].filter((k) => k.to === identity).map((k) => ({ from: k.from, payload: k.payload })),
        }),
      };
    },
  };
}

type Applied = { identity: string; key: string; index: number };
function client(r: ReturnType<typeof relay>, meetingKey: string | null, identity: string, initial: GroupKey[] = [], transport = r.for(identity), onTrouble?: (why: 'signed-out' | 'network' | null) => void) {
  const rings: GroupKey[][] = [];
  const applied: Applied[] = [];
  const codes: Array<string | null> = [];
  const wrong: string[] = [];
  const keys = new SenderKeys({
    meetingKey,
    meetingId: 'm1',
    identity,
    transport,
    sink: { setKey: async (id, k, index) => void applied.push({ identity: id, key: Array.from(k).join(','), index }) },
    onCode: (c) => void codes.push(c),
    onWrongKey: (id) => void wrong.push(id),
    onTrouble,
    ...(meetingKey === null ? { group: { initial, onChange: (ring) => void rings.push(ring) } } : {}),
  });
  return { identity, keys, applied, codes, wrong, rings, ring: () => rings.at(-1) ?? initial, last: (id: string) => applied.filter((a) => a.identity === id).at(-1) };
}

// WebCrypto finishes on the real event loop, not on fake timers: after each step of fake time, let the loop run.
const loop = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};
async function advance(ms: number) {
  for (let t = 0; t < ms; t += 250) {
    await vi.advanceTimersByTimeAsync(250);
    await loop();
  }
}
const settle = () => advance(20_000);
/** Advances fake time until `ok()` holds (WebCrypto may need more real time on a slow machine than a fixed budget gives). */
async function until(ok: () => boolean, maxMs = 120_000) {
  for (let t = 0; t < maxMs && !ok(); t += 250) {
    await vi.advanceTimersByTimeAsync(250);
    await loop();
  }
  expect(ok()).toBe(true);
}

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }));
afterEach(() => vi.useRealTimers());

describe('sender keys between three participants', () => {
  it('each gets the others keys; a join and a leave each bring new keys, and the one who left gets none of the new ones', async () => {
    const r = relay();
    const mk = generateMeetingKey();
    const a = client(r, mk, 'alice');
    const b = client(r, mk, 'bob');
    await a.keys.init();
    await b.keys.init();
    // Before connecting, each already sends with its own first key.
    expect(a.last('alice')).toMatchObject({ index: 1 % KEYRING });
    await a.keys.start(['bob']);
    await b.keys.start(['alice']);
    await settle();
    // A loaded CI machine can need more real time for WebCrypto than the fixed budget: wait for the outcome itself.
    await until(() => !!a.last('alice') && b.last('alice')?.key === a.last('alice')?.key && a.last('bob')?.key === b.last('bob')?.key);
    expect(b.last('alice')?.key).toBe(a.last('alice')?.key);
    expect(a.last('bob')?.key).toBe(b.last('bob')?.key);
    expect(a.codes.at(-1)).toMatch(/^\d{4} \d{4} \d{4}$/);
    expect(b.codes.at(-1)).toBe(a.codes.at(-1));

    // Carol joins: everyone re-keys, Carol receives the new keys, and the code changes the same way for all.
    const c = client(r, mk, 'carol');
    await c.keys.init();
    await c.keys.start(['alice', 'bob']);
    const beforeJoin = a.last('alice')!.key;
    a.keys.setPresent(['bob', 'carol']);
    b.keys.setPresent(['alice', 'carol']);
    // Alice switches to the new key after a delay; wait for it instead of a fixed time (slow CI runners, as in the rollback test).
    await until(() => a.keys.currentEpoch === 2 && a.last('alice')!.key !== beforeJoin);
    await settle();
    await until(
      () =>
        c.last('alice')?.key === a.last('alice')!.key &&
        b.last('alice')?.key === a.last('alice')!.key &&
        c.last('bob')?.key === b.last('bob')?.key &&
        a.last('carol')?.key === c.last('carol')?.key,
    );
    expect(a.keys.currentEpoch).toBe(2);
    expect(a.last('alice')!.key).not.toBe(beforeJoin); // switched to the new key after the delay
    expect(c.last('alice')?.key).toBe(a.last('alice')!.key);
    expect(b.last('alice')?.key).toBe(a.last('alice')!.key);
    expect(c.last('bob')?.key).toBe(b.last('bob')!.key);
    expect(a.last('carol')?.key).toBe(c.last('carol')!.key);
    expect(new Set([a.codes.at(-1), b.codes.at(-1), c.codes.at(-1)]).size).toBe(1);
    // Carol never received the key Alice used before she came.
    expect(c.applied.some((x) => x.identity === 'alice' && x.key === beforeJoin)).toBe(false);

    // Carol leaves: Alice and Bob re-key, and Carol gets nothing new (the relay holds no copy of the new keys for her).
    const carolHad = c.applied.length;
    c.keys.dispose();
    a.keys.setPresent(['bob']);
    b.keys.setPresent(['alice']);
    await settle();
    await until(() => a.keys.currentEpoch === 3 && b.last('alice')!.key === a.last('alice')!.key);
    expect(a.keys.currentEpoch).toBe(3);
    expect(b.last('alice')!.key).toBe(a.last('alice')!.key);
    const newAlice = a.last('alice')!.key;
    expect(c.applied.length).toBe(carolHad);
    const forCarol = [...r.keys.values()].filter((k) => k.to === 'carol');
    expect(forCarol.every((k) => JSON.parse(k.payload).epoch < 3)).toBe(true);
    expect(c.applied.some((x) => x.key === newAlice)).toBe(false);
    expect(b.codes.at(-1)).toBe(a.codes.at(-1));
  });

  it('a participant who rejoins (a dropped connection) is a new session and gets the keys again', async () => {
    const r = relay();
    const mk = generateMeetingKey();
    const a = client(r, mk, 'alice');
    let b = client(r, mk, 'bob');
    await a.keys.init();
    await b.keys.init();
    await a.keys.start(['bob']);
    await b.keys.start(['alice']);
    await settle();
    b.keys.dispose();
    a.keys.setPresent([]);
    await settle();
    b = client(r, mk, 'bob');
    await b.keys.init();
    await b.keys.start(['alice']);
    a.keys.setPresent(['bob']);
    await settle();
    await until(() => !!a.last('alice') && b.last('alice')?.key === a.last('alice')?.key && a.last('bob')?.key === b.last('bob')?.key);
    expect(b.last('alice')?.key).toBe(a.last('alice')!.key);
    expect(a.last('bob')?.key).toBe(b.last('bob')!.key);
  });

  it('someone announced with another meeting key is reported once and gets no key; the code waits for them', async () => {
    const r = relay();
    const a = client(r, generateMeetingKey(), 'alice');
    const x = client(r, generateMeetingKey(), 'mallory');
    await a.keys.init();
    await x.keys.init();
    await a.keys.start(['mallory']);
    await x.keys.start(['alice']);
    await advance(POLL_MS * 2);
    expect(a.wrong).toEqual(['mallory']);
    expect(r.keys.has('alice>mallory')).toBe(false);
    expect(a.codes.every((c) => c === null)).toBe(true);
    expect(x.applied.filter((k) => k.identity === 'alice')).toEqual([]);
  });

  it('an older copy never replaces a newer key', async () => {
    const r = relay();
    const mk = generateMeetingKey();
    const a = client(r, mk, 'alice');
    const b = client(r, mk, 'bob');
    await a.keys.init();
    await b.keys.init();
    await a.keys.start(['bob']);
    await b.keys.start(['alice']);
    await until(() => b.last('alice')?.key === a.last('alice')?.key);
    const old = r.keys.get('alice>bob')!;
    a.keys.setPresent(['bob', 'carol']); // carol never announces; alice still re-keys
    b.keys.setPresent(['alice', 'carol']);
    // Wait until Alice switched to her second key and Bob holds it: the old copy must not take it back.
    await until(() => a.keys.currentEpoch === 2 && JSON.parse(r.keys.get('alice>bob')!.payload).epoch === 2 && b.last('alice')?.key === a.last('alice')?.key && a.applied.filter((x) => x.identity === 'alice').length === 2);
    const newest = b.last('alice')!.key;
    r.keys.set('alice>bob', old); // the relay serves the old copy again
    b.keys.onDecryptFailure();
    await settle();
    expect(b.last('alice')!.key).toBe(newest);
  });
});

describe('a key exchange that stops working', () => {
  it('is told once after a while, with the reason, and taken back when it works again', async () => {
    const r = relay();
    const good = r.for('alice');
    let down: { status: number } | null = null;
    const told: Array<string | null> = [];
    const a = client(r, generateMeetingKey(), 'alice', [], { ...good, fetch: (s) => (down ? Promise.reject(down) : good.fetch(s)) }, (w) => void told.push(w));
    await a.keys.init();
    await a.keys.start(['bob']);
    await settle();
    expect(told).toEqual([]);
    down = { status: 401 };
    for (let i = 0; i < 6; i++) await settle();
    expect(told).toEqual(['signed-out']);
    down = null;
    for (let i = 0; i < 3; i++) await settle();
    expect(told).toEqual(['signed-out', null]);
    a.keys.dispose();
  });
});

describe('automatic meetings: no key in the link', () => {
  const same = (a: GroupKey[], b: GroupKey[]) => a.length > 0 && JSON.stringify(a) === JSON.stringify(b);

  it('people who came by code alone exchange keys, see one security code and share the history key', async () => {
    const r = relay();
    const a = client(r, null, 'alice');
    await a.keys.init();
    await a.keys.start([]);
    expect(a.rings).toHaveLength(1); // alone: makes the history key at once, so the first message can be kept
    const b = client(r, null, 'bob');
    await b.keys.init();
    await b.keys.start(['alice']);
    expect(b.rings).toHaveLength(0); // someone is here already: waits for theirs
    a.keys.setPresent(['bob']);
    await until(() => !!b.last('alice') && a.last('bob')?.key === b.last('bob')?.key && same(a.ring(), b.ring()) && !!b.codes.at(-1));
    expect(b.last('alice')?.key).toBe(a.last('alice')?.key);
    expect(b.codes.at(-1)).toBe(a.codes.at(-1));
    // The relay never saw a history key in the clear.
    const relayed = JSON.stringify([...r.hellos.values(), ...r.keys.values()]);
    expect(relayed).not.toContain(a.ring()[0]!.k);
  });

  it('a newcomer gets the key in use (nobody pauses); whoever leaves gets nothing made after that', async () => {
    const r = relay();
    const [a, b, c] = ['alice', 'bob', 'carol'].map((id) => client(r, null, id)) as [ReturnType<typeof client>, ReturnType<typeof client>, ReturnType<typeof client>];
    for (const x of [a, b, c]) await x.keys.init();
    await a.keys.start([]);
    await b.keys.start(['alice']);
    a.keys.setPresent(['bob']);
    await c.keys.start(['alice', 'bob']);
    a.keys.setPresent(['bob', 'carol']);
    b.keys.setPresent(['alice', 'carol']);
    await until(() => c.last('alice')?.key === a.last('alice')?.key && c.last('bob')?.key === b.last('bob')?.key);
    expect(a.keys.currentEpoch).toBe(1); // joins alone change nothing
    c.keys.dispose();
    const had = c.applied.length;
    a.keys.setPresent(['bob']);
    b.keys.setPresent(['alice']);
    await until(() => a.keys.currentEpoch === 2 && a.applied.filter((x) => x.identity === 'alice').length === 2 && b.last('alice')?.key === a.last('alice')?.key);
    expect(c.applied).toHaveLength(had);
    expect([...r.keys.values()].filter((k) => k.to === 'carol').every((k) => JSON.parse(k.payload).epoch === 1)).toBe(true);
  });

  it('two history keys made at the same time (or one kept by a reloaded tab) end as one shared set, and a third person gets it', async () => {
    const r = relay();
    const old: GroupKey = { k: generateMeetingKey(), t: 1000 };
    const a = client(r, null, 'alice');
    const b = client(r, null, 'bob', [old]);
    await a.keys.init();
    await b.keys.init();
    await a.keys.start([]);
    await b.keys.start([]);
    expect(b.rings).toHaveLength(0); // already has one
    a.keys.setPresent(['bob']);
    b.keys.setPresent(['alice']);
    await until(() => same(a.ring(), b.ring()) && a.ring().length === 2);
    expect(a.ring()[1]).toEqual(old); // the newest seals, the older one still opens
    const c = client(r, null, 'carol');
    await c.keys.init();
    await c.keys.start(['alice', 'bob']);
    a.keys.setPresent(['bob', 'carol']);
    b.keys.setPresent(['alice', 'carol']);
    await until(() => same(c.ring(), a.ring()));
  });

  it('makes a history key after a while when nobody hands one over', async () => {
    const r = relay();
    const a = client(r, null, 'alice');
    await a.keys.init();
    await a.keys.start(['silent']);
    expect(a.rings).toHaveLength(0);
    await advance(GROUP_WAIT_MS + 500);
    expect(a.rings).toHaveLength(1);
  });

  it('a failed announcement is tried again, and reads ask only for what changed', async () => {
    const r = relay();
    const t = r.for('alice');
    let fails = 1;
    const since: Array<string | undefined> = [];
    const a = client(r, null, 'alice', [], {
      ...t,
      putHello: async (p) => {
        if (fails-- > 0) throw new Error('offline');
        return t.putHello(p);
      },
      fetch: async (s) => {
        since.push(s);
        return { at: '2026-12-24T00:00:00.000Z', ...(await t.fetch(s)) };
      },
    });
    await a.keys.init();
    await a.keys.start([]);
    await until(() => r.hellos.has('alice') && since.length >= 2);
    expect(since[0]).toBeUndefined();
    expect(since[1]).toBe('2026-12-24T00:00:00.000Z');
  });

  it('in a big room new keys are folded together and used only once everybody had time to fetch them', () => {
    expect(rekeyDelay(SMALL_ROOM)).toBe(1000);
    expect(rekeyDelay(100, 0)).toBe(10_000);
    expect(rekeyDelay(300, 1)).toBe(30_000);
    expect(switchDelay(SMALL_ROOM)).toBe(2000);
    expect(switchDelay(100)).toBeGreaterThan(POLL_MS);
  });

  it('in a big room people keep leaving: keys still change, one at a time, and a newcomer can open what is sent at any moment', async () => {
    const r = relay();
    const a = client(r, null, 'alice');
    await a.keys.init();
    const crowd = Array.from({ length: 40 }, (_, i) => `p${i}`); // present, not announced: only the pace matters
    await a.keys.start(crowd);
    for (let i = 0; i < 8; i++) {
      a.keys.setPresent(crowd.slice(i + 1));
      await advance(8000);
    }
    const used = a.applied.filter((x) => x.identity === 'alice').length;
    expect(used).toBeGreaterThanOrEqual(3); // each new key was put to use although leaves went on
    expect(a.keys.currentEpoch - used).toBeLessThanOrEqual(1); // never more than one waiting
    const b = client(r, null, 'bob');
    await b.keys.init();
    await b.keys.start(['alice']);
    a.keys.setPresent([...crowd.slice(9), 'bob']);
    await until(() => !!b.last('alice'));
    expect(b.applied.some((x) => x.identity === 'alice' && x.key === a.last('alice')!.key)).toBe(true);
  }, 60_000);

  it('leaves that never pause do not put a new key off for ever', async () => {
    const r = relay();
    const a = client(r, null, 'alice');
    await a.keys.init();
    const crowd = Array.from({ length: 60 }, (_, i) => `p${i}`);
    await a.keys.start(crowd);
    for (let i = 0; i < REKEY_MAX_WAIT_MS / 1000 + 2; i++) {
      a.keys.setPresent(crowd.slice(i + 1));
      await advance(1000);
    }
    expect(a.keys.currentEpoch).toBe(2);
  }, 60_000);

  it('a room of 300: copies go in parts that fit a request, and a key is used only after the upload worked', async () => {
    const r = relay();
    const t = r.for('alice');
    const parts: number[] = [];
    let broken = true;
    let refused = 0;
    const a = client(r, null, 'alice', [1, 2, 3].map((n) => ({ k: generateMeetingKey(), t: n })), {
      ...t,
      putKeys: async (items) => {
        const size = JSON.stringify({ items }).length;
        if (size > 100 * 1024) throw new Error('413');
        if (broken) {
          refused++;
          throw new Error('offline');
        }
        parts.push(items.length);
        return t.putKeys(items);
      },
    });
    await a.keys.init();
    const ids = Array.from({ length: 299 }, (_, i) => `guest:00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const s = await newSession();
    for (const id of ids) r.hellos.set(id, JSON.stringify(await makeHello(null, 'm1', id, s)));
    await a.keys.start(ids);
    a.keys.setPresent(ids.slice(1)); // someone leaves while the API is unreachable
    await advance(70_000);
    expect(a.keys.currentEpoch).toBe(2);
    expect(a.applied.filter((x) => x.identity === 'alice')).toHaveLength(1); // still the key everybody has
    expect(refused).toBeGreaterThan(0);
    broken = false;
    // Hundreds of sealed copies are real work: give it real time, not only fake time.
    const t0 = performance.now();
    while (a.applied.filter((x) => x.identity === 'alice').length < 2 && performance.now() - t0 < 60_000) await advance(250);
    expect(a.applied.filter((x) => x.identity === 'alice')).toHaveLength(2);
    expect(Math.max(...parts)).toBe(KEYS_PER_PUT);
    expect(r.keys.size).toBe(298);
  }, 120_000);

  it('one announcement with a broken public key does not keep the others from getting theirs', async () => {
    const r = relay();
    const bad = new Uint8Array(65).fill(7);
    bad[0] = 4;
    const good = await newSession();
    r.hellos.set('mallory', JSON.stringify(await makeHello(null, 'm1', 'mallory', { ...good, pub: toB64(bad) })));
    const a = client(r, null, 'alice');
    const b = client(r, null, 'bob');
    await a.keys.init();
    await b.keys.init();
    await a.keys.start(['mallory', 'bob']);
    await b.keys.start(['alice']);
    await until(() => b.last('alice')?.key === a.last('alice')?.key);
    expect(a.wrong).toEqual(['mallory']);
  });

  it('a meeting with a link key never accepts an unauthenticated announcement', async () => {
    const r = relay();
    const a = client(r, generateMeetingKey(), 'alice');
    const x = client(r, null, 'mallory');
    await a.keys.init();
    await x.keys.init();
    await x.keys.start(['alice']);
    await a.keys.start(['mallory']);
    await advance(3000);
    expect(a.wrong).toEqual(['mallory']);
    expect(r.keys.has('alice>mallory')).toBe(false);
  });
});
