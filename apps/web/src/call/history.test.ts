import { describe, expect, it } from 'vitest';
import type { HistoryItem } from '../api';
import { generateMeetingKey } from '../e2ee/keys';
import { chatLines, chatPayload, fromStored, parseChatPayload, toStored, type LineContext, type Sealer } from './history';

const ID = '8f14e45f-ceea-4670-a3b1-2b5f6a0c1d11';
const item = (over: Partial<HistoryItem>): HistoryItem => ({ id: 'x', seq: 1, kind: 'chat', sender: 'u1', to: null, enc: false, payload: '', at: '2026-12-02T10:00:00Z', ...over });
const ctx = (over: Partial<LineContext> = {}): LineContext => {
  let n = 0;
  return { me: 'me', nameOf: (id) => `name:${id}`, youLabel: 'You', nextId: () => ++n, seen: new Set(), ...over };
};

describe('chat history payload', () => {
  it('round-trips a chat signal with its id and the sender name', () => {
    const t = chatPayload({ t: 'chat', text: 'salom', i: ID }, 'Ali');
    expect(parseChatPayload(t)).toEqual({ s: { t: 'chat', text: 'salom', i: ID }, n: 'Ali' });
  });
  it('round-trips a file line', () => {
    const t = chatPayload({ t: 'file', id: ID, name: 'a.pdf', size: 10 }, 'Vali');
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
        { item: item({ sender: 'u1' }), text: chatPayload({ t: 'chat', text: 'hello' }, 'Ann') },
        { item: item({ sender: 'me', kind: 'private', to: 'u2' }), text: chatPayload({ t: 'chat', text: 'psst' }, 'Me') },
      ],
      ctx(),
    );
    expect(lines).toMatchObject([
      { from: 'Ann', text: 'hello', mine: false, priv: false },
      { from: 'You', text: 'psst', mine: true, priv: true, to: 'name:u2' },
    ]);
  });
  it('falls back to the identity name when the stored name is empty, and skips other kinds', () => {
    const lines = chatLines(
      [
        { item: item({ sender: 'u9' }), text: chatPayload({ t: 'chat', text: 'x' }, '') },
        { item: item({ kind: 'activity' }), text: chatPayload({ t: 'chat', text: 'no' }, 'A') },
      ],
      ctx(),
    );
    expect(lines.map((l) => l.from)).toEqual(['name:u9']);
  });
  it('drops a message that is already on the screen and remembers the new ones', () => {
    const c = ctx();
    const e = [{ item: item({}), text: chatPayload({ t: 'chat', text: 'once', i: ID }, 'Ann') }];
    expect(chatLines(e, c)).toHaveLength(1);
    expect(chatLines(e, c)).toHaveLength(0);
    expect(c.seen.has(ID)).toBe(true);
  });
});

describe('toStored / fromStored', () => {
  const sig = { t: 'chat' as const, text: 'salom', i: ID };
  const plain: Sealer = { e2ee: false, key: null, meetingId: 'm1' };
  const secret = (): Sealer => ({ e2ee: true, key: generateMeetingKey(), meetingId: 'm1' });

  it('plain meeting: stores readable text, reads it back', async () => {
    const input = await toStored(plain, sig, 'Ali');
    expect(input).toMatchObject({ kind: 'chat' });
    expect(input?.enc).toBeUndefined();
    const items = [{ id: 'a', seq: 1, kind: 'chat' as const, sender: 'u', to: null, enc: false, payload: input!.payload, at: '' }];
    expect((await fromStored(plain, items))[0]?.text).toBe(input!.payload);
  });

  it('encrypted meeting: stores ciphertext only, private keeps its recipient, reads it back', async () => {
    const s = secret();
    const input = await toStored(s, sig, 'Ali', 'bob');
    expect(input).toMatchObject({ kind: 'private', to: 'bob', enc: true });
    expect(input!.payload).not.toContain('salom');
    const items = [{ id: 'a', seq: 1, kind: 'private' as const, sender: 'u', to: 'bob', enc: true, payload: input!.payload, at: '' }];
    expect(parseChatPayload((await fromStored(s, items))[0]!.text)?.s).toMatchObject({ text: 'salom' });
  });

  it('encrypted meeting: nothing is stored without the key or a message id', async () => {
    expect(await toStored({ e2ee: true, key: null, meetingId: 'm1' }, sig, 'Ali')).toBeNull();
    expect(await toStored(secret(), { t: 'chat', text: 'x' }, 'Ali')).toBeNull();
  });

  it('drops what does not fit the meeting: plain text in an encrypted one, ciphertext in a plain one, ciphertext of another key, a swapped kind', async () => {
    const s = secret();
    const input = (await toStored(s, sig, 'Ali', 'bob'))!;
    const sealed = { id: 'a', seq: 1, kind: 'private' as const, sender: 'u', to: 'bob', enc: true, payload: input.payload, at: '' };
    expect(await fromStored(s, [{ ...sealed, enc: false, payload: chatPayload(sig, 'Ali') }])).toHaveLength(0);
    expect(await fromStored(plain, [sealed])).toHaveLength(0);
    expect(await fromStored(secret(), [sealed])).toHaveLength(0);
    expect(await fromStored(s, [{ ...sealed, kind: 'chat', to: null }])).toHaveLength(0);
  });
});
