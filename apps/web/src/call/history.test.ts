import { describe, expect, it } from 'vitest';
import type { HistoryItem } from '../api';
import { generateMeetingKey } from '../e2ee/keys';
import { EMPTY_ACT, reduceAct, snapshot } from './activity/protocol';
import { chatLines, chatPayload, fromStored, latestState, parseChatPayload, sealState, STATE_MAX_CHARS, toStored, type LineContext, type Sealer } from './history';

const ID = '8f14e45f-ceea-4670-a3b1-2b5f6a0c1d11';
const item = (over: Partial<HistoryItem>): HistoryItem => ({ id: 'x', seq: 1, kind: 'chat', sender: 'u1', to: null, enc: false, payload: '', at: '2026-12-02T10:00:00Z', ...over });
const ctx = (over: Partial<LineContext> = {}): LineContext => {
  let n = 0;
  return { me: 'me', nameOf: (id) => `name:${id}`, youLabel: 'You', nextId: () => ++n, seen: new Set(), ...over };
};

describe('chat history payload', () => {
  it('round-trips a chat signal with its id; an old payload name is ignored', () => {
    const t = chatPayload({ t: 'chat', text: 'salom', i: ID });
    expect(parseChatPayload(t)).toEqual({ s: { t: 'chat', text: 'salom', i: ID } });
  });
  it('round-trips a file line', () => {
    const t = chatPayload({ t: 'file', id: ID, name: 'a.pdf', size: 10 });
    expect(parseChatPayload(t)?.s).toMatchObject({ t: 'file', name: 'a.pdf', size: 10 });
  });
  it.each(['not json', '{"s":{"t":"hand","up":true},"n":"x"}', '{"s":{"t":"chat","text":""},"n":"x"}', 'null', '{"n":"x"}'])('rejects %s', (bad) => {
    expect(parseChatPayload(bad)).toBeNull();
  });
});

describe('chatLines', () => {
  it('turns stored items into lines: names, mine, private with the recipient name', () => {
    const lines = chatLines(
      [
        { item: item({ sender: 'u1' }), text: chatPayload({ t: 'chat', text: 'hello' }) },
        { item: item({ sender: 'me', kind: 'private', to: 'u2' }), text: chatPayload({ t: 'chat', text: 'psst' }) },
      ],
      ctx({ nameOf: (id) => (id === 'u1' ? 'Ann' : `name:${id}`) }),
    );
    expect(lines).toMatchObject([
      { from: 'Ann', text: 'hello', mine: false, priv: false },
      { from: 'You', text: 'psst', mine: true, priv: true, to: 'name:u2' },
    ]);
  });
  it('falls back to the identity name when the stored name is empty, and skips other kinds', () => {
    const lines = chatLines(
      [
        { item: item({ sender: 'u9' }), text: chatPayload({ t: 'chat', text: 'x' }) },
        { item: item({ kind: 'activity' }), text: chatPayload({ t: 'chat', text: 'no' }) },
      ],
      ctx(),
    );
    expect(lines.map((l) => l.from)).toEqual(['name:u9']);
  });
  it('shows the author by the sender identity, never the name written in the payload', () => {
    const away = ctx({ nameOf: () => '' });
    const forged = chatPayload({ t: 'chat', text: 'do this' });
    // Not in the call any more: the server's record of the sender, else a neutral mark.
    expect(chatLines([{ item: item({ sender: 'mallory', name: 'Mallory' }), text: forged }], away).map((l) => l.from)).toEqual(['Mallory']);
    expect(chatLines([{ item: item({ sender: 'mallory' }), text: forged }], away).map((l) => l.from)).toEqual(['?']);
    // In the call: the live name wins over both.
    expect(chatLines([{ item: item({ sender: 'mallory', name: 'Old' }), text: forged }], ctx({ nameOf: () => 'Mal' })).map((l) => l.from)).toEqual(['Mal']);
  });
  it('drops a message that is already on the screen and remembers the new ones', () => {
    const c = ctx();
    const e = [{ item: item({}), text: chatPayload({ t: 'chat', text: 'once', i: ID }) }];
    expect(chatLines(e, c)).toHaveLength(1);
    expect(chatLines(e, c)).toHaveLength(0);
    expect(c.seen.has(ID)).toBe(true);
  });
});

describe('toStored / fromStored', () => {
  const sig = { t: 'chat' as const, text: 'salom', i: ID };
  const plain: Sealer = { me: 'u', e2ee: false, key: null, meetingId: 'm1' };
  const secret = (): Sealer => ({ me: 'u', e2ee: true, key: generateMeetingKey(), meetingId: 'm1' });

  it('plain meeting: stores readable text, reads it back', async () => {
    const input = await toStored(plain, sig);
    expect(input).toMatchObject({ kind: 'chat' });
    expect(input?.enc).toBeUndefined();
    const items = [{ id: 'a', seq: 1, kind: 'chat' as const, sender: 'u', to: null, enc: false, payload: input!.payload, at: '' }];
    expect((await fromStored(plain, items))[0]?.text).toBe(input!.payload);
  });

  it('encrypted meeting: stores ciphertext only, private keeps its recipient, reads it back', async () => {
    const s = secret();
    const input = await toStored(s, sig, 'bob');
    expect(input).toMatchObject({ kind: 'private', to: 'bob', enc: true });
    expect(input!.payload).not.toContain('salom');
    const items = [{ id: 'a', seq: 1, kind: 'private' as const, sender: 'u', to: 'bob', enc: true, payload: input!.payload, at: '' }];
    expect(parseChatPayload((await fromStored(s, items))[0]!.text)?.s).toMatchObject({ text: 'salom' });
  });

  it('encrypted meeting: nothing is stored without the key or a message id', async () => {
    expect(await toStored({ me: 'u', e2ee: true, key: null, meetingId: 'm1' }, sig)).toBeNull();
    expect(await toStored(secret(), { t: 'chat', text: 'x' })).toBeNull();
  });

  it('drops what does not fit the meeting: plain text in an encrypted one, ciphertext in a plain one, ciphertext of another key, a swapped kind', async () => {
    const s = secret();
    const input = (await toStored(s, sig, 'bob'))!;
    const sealed = { id: 'a', seq: 1, kind: 'private' as const, sender: 'u', to: 'bob', enc: true, payload: input.payload, at: '' };
    expect(await fromStored(s, [{ ...sealed, enc: false, payload: chatPayload(sig) }])).toHaveLength(0);
    expect(await fromStored(plain, [sealed])).toHaveLength(0);
    expect(await fromStored(secret(), [sealed])).toHaveLength(0);
    expect(await fromStored(s, [{ ...sealed, kind: 'chat', to: null }])).toHaveLength(0);
    expect(await fromStored(s, [{ ...sealed, sender: 'someone-else' }])).toHaveLength(0); // re-attributed to another sender
  });
});

describe('stored snapshots (polls, Q&A, whiteboard)', () => {
  const plain: Sealer = { me: 'u1', e2ee: false, key: null, meetingId: 'm1' };
  const secret = (): Sealer => ({ me: 'u1', e2ee: true, key: generateMeetingKey(), meetingId: 'm1' });
  const it_ = (kind: 'activity' | 'board', payload: string, over: Partial<HistoryItem> = {}): HistoryItem => item({ kind, payload, ...over });

  it('plain meeting: the newest snapshot of the kind comes back, other kinds are ignored', async () => {
    const items = [it_('activity', 'old'), it_('board', 'b1'), it_('activity', 'new'), item({ kind: 'chat', payload: 'x' })];
    expect(await latestState(plain, items, 'activity')).toBe('new');
    expect(await latestState(plain, items, 'board')).toBe('b1');
    expect(await latestState(plain, [], 'board')).toBeNull();
  });

  it('encrypted meeting: stored as ciphertext, opened with the key, refused with another key or as plain text', async () => {
    const s = secret();
    const input = (await sealState(s, 'activity', '{"t":"snap"}'))!;
    expect(input).toMatchObject({ kind: 'activity', enc: true });
    expect(input.payload).not.toContain('snap');
    const stored = it_('activity', input.payload, { enc: true });
    expect(await latestState(s, [stored], 'activity')).toBe('{"t":"snap"}');
    expect(await latestState(secret(), [stored], 'activity')).toBeNull();
    expect(await latestState(s, [it_('activity', '{"t":"snap"}')], 'activity')).toBeNull(); // plain text in an encrypted meeting
    expect(await latestState(plain, [stored], 'activity')).toBeNull(); // ciphertext in a plain one
  });

  it('is not stored when it is too big or the encrypted meeting has no key', async () => {
    expect(await sealState(plain, 'board', 'x'.repeat(STATE_MAX_CHARS + 1))).toBeNull();
    expect(await sealState({ me: 'u1', e2ee: true, key: null, meetingId: 'm1' }, 'board', 'x')).toBeNull();
  });

  it('a stored poll snapshot puts the polls and questions back without any ballot', () => {
    const host = { id: 'h', name: 'Host', role: 'host' };
    let s = reduceAct(EMPTY_ACT, { t: 'poll.open', poll: { id: 'p1', q: 'Q?', options: ['a', 'b'], multi: false, anon: false, open: true, counts: [0, 0], voters: 0, ts: 1 } } as never, host, 1);
    s = reduceAct(s, { t: 'qa.ask', q: { id: 'q1', text: 'why', by: 'Ann', ts: 2, votes: 0, hidden: false, answered: false } } as never, { id: 'a', name: 'Ann', role: undefined }, 2);
    const text = JSON.stringify(snapshot(s));
    expect(text).not.toContain('votes":{');
    const back = reduceAct(EMPTY_ACT, JSON.parse(text), { id: 'history', name: '', role: 'host' }, 3);
    expect(back.polls.map((p) => p.q)).toEqual(s.polls.map((p) => p.q));
    expect(back.qa).toHaveLength(s.qa.length);
  });
});
