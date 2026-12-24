import { describe, expect, it } from 'vitest';
import { generateMeetingKey } from './keys';
import { helloKey, makeHello, newSession, securityCode, unwrapSenderKey, verifyHello, wrapSenderKey, type Peer } from './sender-crypto';

const MID = 'meeting-1';
const key32 = () => crypto.getRandomValues(new Uint8Array(32));

async function party(id: string) {
  const s = await newSession();
  const peer: Peer = { id, pub: s.pub, sid: s.sid };
  return { s, peer };
}

describe('hello (announcement)', () => {
  it('opens with the same meeting key and the announced identity only', async () => {
    const mk = generateMeetingKey();
    const a = await party('alice');
    const h = JSON.stringify(await makeHello(await helloKey(mk), MID, 'alice', a.s));
    expect(await verifyHello(await helloKey(mk), MID, 'alice', h)).toMatchObject({ id: 'alice', pub: a.s.pub, sid: a.s.sid });
    expect(await verifyHello(await helloKey(mk), MID, 'bob', h)).toBeNull(); // the server says someone else sent it
    expect(await verifyHello(await helloKey(mk), 'other-meeting', 'alice', h)).toBeNull();
    expect(await verifyHello(await helloKey(generateMeetingKey()), MID, 'alice', h)).toBeNull(); // made with another link
  });

  it('a swapped public key (the media server putting in its own) fails', async () => {
    const mk = generateMeetingKey();
    const a = await party('alice');
    const evil = await newSession();
    const h = await makeHello(await helloKey(mk), MID, 'alice', a.s);
    expect(await verifyHello(await helloKey(mk), MID, 'alice', JSON.stringify({ ...h, pub: evil.pub }))).toBeNull();
    expect(await verifyHello(await helloKey(mk), MID, 'alice', 'not json')).toBeNull();
    expect(await verifyHello(await helloKey(mk), MID, 'alice', JSON.stringify({ ...h, v: 1 }))).toBeNull();
  });
});

describe('sealed sender keys', () => {
  it('the addressed session opens it; nobody else, and no altered copy, does', async () => {
    const a = await party('alice');
    const b = await party('bob');
    const c = await party('carol');
    const sk = key32();
    const w = JSON.stringify(await wrapSenderKey(MID, a.peer, a.s.priv, b.peer, 3, sk));
    expect(await unwrapSenderKey(MID, b.peer, b.s.priv, a.peer, w)).toEqual({ epoch: 3, key: sk, extra: new Uint8Array(0) });
    // Carol (for example someone who left) holds her own session only: it does not open a copy made for Bob.
    expect(await unwrapSenderKey(MID, { ...b.peer }, c.s.priv, a.peer, w)).toBeNull();
    expect(await unwrapSenderKey(MID, c.peer, c.s.priv, a.peer, w)).toBeNull();
    // Attributed to another sender, another meeting, a later epoch, or an old session of Bob: refused.
    expect(await unwrapSenderKey(MID, b.peer, b.s.priv, c.peer, w)).toBeNull();
    expect(await unwrapSenderKey('other', b.peer, b.s.priv, a.peer, w)).toBeNull();
    expect(await unwrapSenderKey(MID, b.peer, b.s.priv, a.peer, JSON.stringify({ ...JSON.parse(w), epoch: 4 }))).toBeNull();
    const b2 = await party('bob');
    expect(await unwrapSenderKey(MID, b2.peer, b2.s.priv, a.peer, w)).toBeNull();
  });
});

describe('security code', () => {
  it('is the same whatever the order, changes with the people, and reads as three groups of four digits', async () => {
    const a = await party('alice');
    const b = await party('bob');
    const c = await party('carol');
    const ab = await securityCode([a.peer, b.peer]);
    expect(ab).toMatch(/^\d{4} \d{4} \d{4}$/);
    expect(await securityCode([b.peer, a.peer])).toBe(ab);
    expect(await securityCode([a.peer, b.peer, c.peer])).not.toBe(ab);
    const evil = await newSession();
    expect(await securityCode([a.peer, { id: 'bob', pub: evil.pub }])).not.toBe(ab); // a substituted key shows up
  });
});
