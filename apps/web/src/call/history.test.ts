import { describe, expect, it } from 'vitest';
import type { HistoryItem } from '../api';
import { chatLines, chatPayload, parseChatPayload, type LineContext } from './history';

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
