import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type PollView } from '../../api';
import { generateMeetingKey } from '../../e2ee/keys';
import { createPoll, readPolls, votePoll, type PollsAccess } from './polls-client';

const DEF = { id: '11111111-1111-4111-8111-111111111111', q: 'Lunch?', options: ['Plov', 'Lagman'], multi: false, anon: false };
const access = (e2ee: boolean, key: string | null = null, guestToken?: string): PollsAccess => ({
  code: '12345678901',
  getToken: async () => 'tk',
  ...(guestToken ? { guestToken } : {}),
  sealer: { me: 'h', e2ee, key, meetingId: 'm1' },
});
const view = (def: string, over: Partial<PollView> = {}): PollView => ({ id: DEF.id, def, open: true, multi: false, anon: false, optionCount: 2, by: 'h', at: '2026-01-01T00:00:00Z', counts: [1, 0], voters: 1, mine: [0], ...over });

afterEach(() => vi.restoreAllMocks());

describe('polls client', () => {
  it('plain meeting: sends the definition as JSON with the option count and flags, reads counts and own choice back', async () => {
    const create = vi.spyOn(api, 'pollCreate').mockResolvedValue({ ok: true });
    await createPoll(access(false), DEF);
    expect(create).toHaveBeenCalledWith('tk', '12345678901', { id: DEF.id, def: '{"q":"Lunch?","options":["Plov","Lagman"]}', optionCount: 2, multi: false, anon: false });
    vi.spyOn(api, 'pollList').mockResolvedValue({ polls: [view('{"q":"Lunch?","options":["Plov","Lagman"]}', { ballots: [{ voter: 'a', choices: [0] }] })] });
    const [p] = await readPolls(access(false));
    expect(p).toMatchObject({ id: DEF.id, q: 'Lunch?', options: ['Plov', 'Lagman'], counts: [1, 0], voters: 1, mine: [0], open: true, votes: { a: [0] } });
  });

  it('encrypted meeting: the server gets ciphertext only; a def moved to another poll, plain text or the wrong option count is dropped', async () => {
    const key = generateMeetingKey();
    const create = vi.spyOn(api, 'pollCreate').mockResolvedValue({ ok: true });
    await createPoll(access(true, key), DEF);
    const sent = create.mock.calls[0]![2];
    expect(sent.def).not.toContain('Lunch');
    expect(sent).toMatchObject({ optionCount: 2, multi: false, anon: false });
    const list = vi.spyOn(api, 'pollList');
    list.mockResolvedValue({ polls: [view(sent.def)] });
    expect((await readPolls(access(true, key))).map((p) => p.q)).toEqual(['Lunch?']);
    list.mockResolvedValue({ polls: [view(sent.def, { id: '22222222-2222-4222-8222-222222222222' })] });
    expect(await readPolls(access(true, key))).toEqual([]); // moved to another poll
    list.mockResolvedValue({ polls: [view('{"q":"x","options":["a","b"]}')] });
    expect(await readPolls(access(true, key))).toEqual([]); // plain text in an encrypted meeting
    list.mockResolvedValue({ polls: [view(sent.def, { optionCount: 3, counts: [0, 0, 0] })] });
    expect(await readPolls(access(true, key))).toEqual([]);
    list.mockResolvedValue({ polls: [view(sent.def)] });
    expect(await readPolls(access(true, generateMeetingKey()))).toEqual([]); // another key
    list.mockResolvedValue({ polls: [view(sent.def, { by: 'someone-else' })] });
    expect(await readPolls(access(true, key))).toEqual([]); // attributed to another creator
    await expect(createPoll(access(true, null), DEF)).rejects.toThrow();
  });

  it('a guest votes and reads with the guest token', async () => {
    const vote = vi.spyOn(api, 'guestPollVote').mockResolvedValue({ ok: true });
    await votePoll(access(false, null, 'g'), DEF.id, [1]);
    expect(vote).toHaveBeenCalledWith('g', DEF.id, [1]);
    const list = vi.spyOn(api, 'guestPollList').mockResolvedValue({ polls: [] });
    await readPolls(access(false, null, 'g'));
    expect(list).toHaveBeenCalledWith('g');
  });
});
