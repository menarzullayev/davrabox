import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateMeetingKey } from './keys';
import { SenderKeys, KEYRING, POLL_MS, type RelayTransport } from './sender-keys';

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
function client(r: ReturnType<typeof relay>, meetingKey: string, identity: string) {
  const applied: Applied[] = [];
  const codes: Array<string | null> = [];
  const wrong: string[] = [];
  const keys = new SenderKeys({
    meetingKey,
    meetingId: 'm1',
    identity,
    transport: r.for(identity),
    sink: { setKey: async (id, k, index) => void applied.push({ identity: id, key: Array.from(k).join(','), index }) },
    onCode: (c) => void codes.push(c),
    onWrongKey: (id) => void wrong.push(id),
  });
  return { identity, keys, applied, codes, wrong, last: (id: string) => applied.filter((a) => a.identity === id).at(-1) };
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
