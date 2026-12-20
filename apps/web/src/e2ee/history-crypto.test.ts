import { describe, expect, it } from 'vitest';
import { generateMeetingKey } from './keys';
import { openHistory, sealHistory, sealedMessageId, type SealContext } from './history-crypto';

const ID = '8f14e45f-ceea-4670-a3b1-2b5f6a0c1d11';
const ctx: SealContext = { meetingId: 'meeting-1', messageId: ID, sender: 'u1', kind: 'chat', to: '' };
const { messageId: _m, ...open } = ctx;

describe('encrypted call history', () => {
  it('seals and opens, and the stored text shows neither the words nor the key', async () => {
    const key = generateMeetingKey();
    const stored = await sealHistory(key, ctx, 'maxfiy xabar');
    expect(stored.startsWith(`v1.${ID}.`)).toBe(true);
    expect(stored).not.toContain('maxfiy');
    expect(stored).not.toContain(key);
    expect(await openHistory(key, open, stored)).toBe('maxfiy xabar');
  });

  it('uses a fresh nonce: the same text seals differently each time', async () => {
    const key = generateMeetingKey();
    expect(await sealHistory(key, ctx, 'same')).not.toBe(await sealHistory(key, ctx, 'same'));
  });

  it('does not open with another key', async () => {
    const stored = await sealHistory(generateMeetingKey(), ctx, 'x');
    expect(await openHistory(generateMeetingKey(), open, stored)).toBeNull();
  });

  it('does not open after any change of the ciphertext', async () => {
    const key = generateMeetingKey();
    const stored = await sealHistory(key, ctx, 'x');
    const flipped = stored.slice(0, -4) + (stored.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    expect(await openHistory(key, open, flipped)).toBeNull();
    expect(await openHistory(key, open, stored.slice(0, -8))).toBeNull();
  });

  it('does not open when moved to another meeting, kind (private to public) or recipient, or given another message id', async () => {
    const key = generateMeetingKey();
    const stored = await sealHistory(key, { ...ctx, kind: 'private', to: 'bob' }, 'secret');
    expect(await openHistory(key, { meetingId: 'meeting-1', sender: 'u1', kind: 'private', to: 'bob' }, stored)).toBe('secret');
    expect(await openHistory(key, { meetingId: 'meeting-2', sender: 'u1', kind: 'private', to: 'bob' }, stored)).toBeNull();
    expect(await openHistory(key, { meetingId: 'meeting-1', sender: 'u1', kind: 'chat', to: '' }, stored)).toBeNull();
    expect(await openHistory(key, { meetingId: 'meeting-1', sender: 'u1', kind: 'private', to: 'eve' }, stored)).toBeNull();
    expect(await openHistory(key, { meetingId: 'meeting-1', sender: 'u2', kind: 'private', to: 'bob' }, stored)).toBeNull(); // another sender
    const other = stored.replace(ID, '00000000-0000-4000-8000-000000000000');
    expect(await openHistory(key, { meetingId: 'meeting-1', sender: 'u1', kind: 'private', to: 'bob' }, other)).toBeNull();
  });

  it.each(['', 'plain text', 'v1.', 'v1.not-an-id.AAAA', `v1.${ID}.`, `v1.${ID}.!!!`])('rejects %j without throwing', async (bad) => {
    expect(await openHistory(generateMeetingKey(), open, bad)).toBeNull();
  });

  it('reads the message id without opening', async () => {
    expect(sealedMessageId(await sealHistory(generateMeetingKey(), ctx, 'x'))).toBe(ID);
    expect(sealedMessageId('nope')).toBeNull();
  });
});
