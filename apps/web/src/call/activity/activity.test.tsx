// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canDraw, mergeInto, newer, ordered, parseBoard, sanitizeElement, type BoardElement } from '../board/protocol';
import { PollsPanel, QaPanel } from './ActivityPanels';
import { EMPTY_ACT, leadManager, parseAct, parsePollDef, pollsTable, qaTable, reduceAct, snapshot, visibleQuestions, type ActMsg, type ActState, type Poll, type Sender } from './protocol';

afterEach(cleanup);

const host: Sender = { id: 'h', name: 'Host', role: 'host' };
const co: Sender = { id: 'c', name: 'Co', role: 'cohost' };
const ann: Sender = { id: 'a', name: 'Ann', role: 'member' };
const bob: Sender = { id: 'b', name: 'Bob', role: 'guest' };
const POLL = { id: 'poll-000001', q: 'Lunch?', options: ['Plov', 'Lagman'], multi: false, anon: false };
const mkPoll = (over: Partial<Poll> = {}): Poll => ({ ...POLL, open: true, by: 'h', ts: 1, counts: [0, 0], voters: 0, votes: {}, mine: null, ...over });
const run = (msgs: Array<[ActMsg, Sender]>, s: ActState = EMPTY_ACT) => msgs.reduce((st, [m, f], i) => reduceAct(st, m, f, 1000 + i), s);

describe('activity message validation', () => {
  it('accepts well-formed messages and normalises them', () => {
    expect(parseAct(JSON.stringify({ t: 'poll.poke' }))).toEqual({ t: 'poll.poke' });
    expect(parsePollDef({ ...POLL, q: '  Lunch?\n ' })).toEqual(POLL);
    expect(parseAct(JSON.stringify({ t: 'qa.ask', id: 'q-0000001', text: 'line1\nline2', anon: false }))).toMatchObject({ text: 'line1\nline2' });
  });
  it('rejects malformed, oversized and unknown messages', () => {
    const bad = [
      'not json',
      '[]',
      JSON.stringify({ t: 'poll.vote', id: 'poll-000001', choices: [0] }), // ballots no longer travel over the data channel
      JSON.stringify({ t: 'poll.tally', id: 'poll-000001', counts: [1, 0], voters: 1 }),
      JSON.stringify({ t: 'qa.ask', id: 'q-0000001', text: 'x'.repeat(501), anon: false }),
      JSON.stringify({ t: 'qa.ask', id: 'q-0000001', text: '\u0000\u0001', anon: false }),
      JSON.stringify({ t: 'qa.mod', id: 'q-0000001', op: 'promote' }),
      JSON.stringify({ t: 'eval', code: 'alert(1)' }),
      'x'.repeat(300 * 1024),
    ];
    for (const b of bad) expect(parseAct(b), b.slice(0, 60)).toBeNull();
  });
  it('rejects a poll definition that is malformed or too big', () => {
    for (const bad of [{ ...POLL, options: ['only one'] }, { ...POLL, options: Array.from({ length: 11 }, (_, i) => `o${i}`) }, { ...POLL, q: 'x'.repeat(301) }, { ...POLL, id: '../../x' }]) {
      expect(parsePollDef(bad)).toBeNull();
    }
  });
});

describe('polls', () => {
  it('a poke changes no state: the result always comes from the API', () => {
    const s = { ...EMPTY_ACT, polls: [mkPoll({ counts: [3, 1], voters: 4 })] };
    expect(run([[{ t: 'poll.poke' }, ann]], s)).toBe(s);
    expect(run([[{ t: 'poll.poke' }, host]], s)).toBe(s);
  });
  it('the Excel table has the counts, and names only for polls that are not anonymous', () => {
    const polls = [
      mkPoll({ q: '=HYPERLINK("x")', counts: [1, 0], voters: 1, votes: { a: [0] } }),
      mkPoll({ id: 'poll-000002', anon: true, counts: [0, 1], voters: 1, votes: { a: [1] } }),
    ];
    const { rows } = pollsTable(polls, (id) => (id === 'a' ? 'Ann' : id), { header: ['h'], open: 'live', closed: 'done' });
    expect(rows).toHaveLength(4);
    expect(rows[0]!.slice(0, 2)).toEqual([1, '=HYPERLINK("x")']);
    expect(rows.map((r) => r[4])).toEqual([1, 0, 0, 1]);
    expect(rows.map((r) => r[6])).toEqual(['Ann', null, null, null]); // the anonymous poll's ballot is not named
  });
});

describe('Q&A', () => {
  const ask = (id: string, anon = false): ActMsg => ({ t: 'qa.ask', id, text: `question ${id}`, anon });
  it('anonymous questions keep no identity, and only while the host allows them', () => {
    let s = run([[ask('q-0000001', true), ann]]);
    expect(s.qa[0]).toMatchObject({ author: 'a', authorName: 'Ann' }); // not allowed yet: shown with the name
    s = run([[{ t: 'qa.cfg', anon: true }, ann]], s);
    expect(s.anon).toBe(false); // members cannot change the setting
    s = run([[{ t: 'qa.cfg', anon: true }, host], [ask('q-0000002', true), bob]], s);
    expect(s.qa[1]).toMatchObject({ author: null, authorName: null });
    expect(JSON.stringify(s.qa[1])).not.toContain('"b"');
  });
  it('one upvote per participant; sorting by votes; hidden questions only for managers', () => {
    let s = run([[ask('q-0000001'), ann], [ask('q-0000002'), bob]]);
    s = run([
      [{ t: 'qa.vote', id: 'q-0000002', up: true }, ann],
      [{ t: 'qa.vote', id: 'q-0000002', up: true }, ann],
      [{ t: 'qa.vote', id: 'q-0000002', up: true }, co],
      [{ t: 'qa.vote', id: 'q-0000001', up: true }, bob],
      [{ t: 'qa.vote', id: 'q-0000001', up: false }, bob],
    ], s);
    expect(s.qa.map((q) => q.voters.length)).toEqual([0, 2]);
    expect(visibleQuestions(s.qa, false, 'top')[0]!.id).toBe('q-0000002');
    s = run([[{ t: 'qa.mod', id: 'q-0000002', op: 'hide' }, ann]], s);
    expect(s.qa[1]!.hidden).toBe(false);
    s = run([[{ t: 'qa.mod', id: 'q-0000002', op: 'hide' }, co], [{ t: 'qa.mod', id: 'q-0000001', op: 'answered' }, host]], s);
    expect(visibleQuestions(s.qa, false, 'top').map((q) => q.id)).toEqual(['q-0000001']);
    expect(visibleQuestions(s.qa, true, 'top')).toHaveLength(2);
    s = run([[{ t: 'qa.mod', id: 'q-0000001', op: 'delete' }, host]], s);
    expect(s.qa.map((q) => q.id)).toEqual(['q-0000002']);
    expect(qaTable(s.qa, { header: ['h'], yes: 'Yes', no: 'No', anon: 'Anonymous', time: () => 'now' }).rows).toEqual([['question q-0000002', 'Bob', 2, 'No', 'Yes', 'now']]);
  });
  it('a late joiner gets a snapshot from a manager only; it carries no poll and no ballot', () => {
    let s = run([[ask('q-0000001'), ann]], { ...EMPTY_ACT, polls: [mkPoll({ counts: [0, 1], voters: 1, votes: { a: [1] } })] });
    const snap = snapshot(s);
    expect(JSON.stringify(snap)).not.toContain('Lunch');
    expect(JSON.stringify(snap)).not.toContain('votes');
    const parsed = parseAct(JSON.stringify(snap))!;
    expect(run([[parsed, ann]]).qa).toHaveLength(0);
    s = run([[parsed, host]]);
    expect(s.qa).toHaveLength(1);
  });
  it('a snapshot never changes the polls already read from the API, and an old stored one with polls still parses', () => {
    const polls = [mkPoll({ counts: [5, 2], voters: 7 })];
    const old = parseAct(JSON.stringify({ t: 'snap', polls: [{ ...POLL, open: true, by: 'h', ts: 1, counts: [1, 1], voters: 2 }], qa: [], anon: true }))!;
    const s = run([[old, host]], { ...EMPTY_ACT, polls });
    expect(s.polls).toBe(polls);
    expect(s.anon).toBe(true);
  });
  it('a snapshot with real epoch-millisecond times survives parsing (they are times, not counts)', () => {
    const now = 1_796_208_352_461;
    const s = reduceAct(EMPTY_ACT, ask('q-0000001'), ann, now + 1);
    const parsed = parseAct(JSON.stringify(snapshot(s)))!;
    const back = reduceAct(EMPTY_ACT, parsed, host, now + 2);
    expect(back.qa).toHaveLength(1);
  });
  it('the lead manager is the present manager with the smallest identity', () => {
    expect(leadManager([{ id: 'z', role: 'host' }, { id: 'b', role: 'cohost' }, { id: 'a', role: 'member' }])).toBe('b');
    expect(leadManager([{ id: 'a', role: 'guest' }])).toBeNull();
  });
});

describe('whiteboard sync', () => {
  const el = (id: string, version: number, extra: Record<string, unknown> = {}): BoardElement => ({ id, type: 'rectangle', version, versionNonce: 5, x: 0, y: 0, width: 10, height: 10, ...extra });
  it('drops links, files, unknown types and malformed geometry', () => {
    expect(sanitizeElement(el('r1', 1, { link: 'javascript:alert(1)', customData: { x: 1 } }))).toMatchObject({ id: 'r1', link: null });
    expect(sanitizeElement(el('r1', 1, { customData: { x: 1 } }))).not.toHaveProperty('customData');
    expect(sanitizeElement({ ...el('i1', 1), type: 'image', fileId: 'f' })).toBeNull();
    expect(sanitizeElement({ ...el('e1', 1), type: 'embeddable' })).toBeNull();
    expect(sanitizeElement({ ...el('e1', 1), type: 'iframe' })).toBeNull();
    expect(sanitizeElement(el('r1', 1, { x: Number.NaN }))).toBeNull();
    expect(sanitizeElement(el('r1', 0))).toBeNull();
    expect(sanitizeElement(el('bad id!', 1))).toBeNull();
    expect(sanitizeElement({ ...el('f1', 1), type: 'freedraw', points: Array.from({ length: 4001 }, () => [0, 0]) })).toBeNull();
    expect(parseBoard(JSON.stringify({ t: 'els', els: [{ ...el('i1', 1), type: 'image' }] }))).toBeNull();
    expect(parseBoard(JSON.stringify({ t: 'perm', perm: { all: true, ids: [] } }))).toEqual({ t: 'perm', perm: { all: true, ids: [] } });
  });
  it('merges by version, ties by the lower nonce, and keeps z-order', () => {
    const store = new Map<string, BoardElement>();
    expect(mergeInto(store, [el('a', 2, { index: 'a1' }), el('b', 1, { index: 'a0' })])).toHaveLength(2);
    expect(mergeInto(store, [el('a', 1)])).toHaveLength(0);
    expect(newer({ ...el('a', 2), versionNonce: 1 }, store.get('a'))).toBe(true);
    expect(newer({ ...el('a', 2), versionNonce: 9 }, store.get('a'))).toBe(false);
    expect(ordered(store).map((e) => e.id)).toEqual(['b', 'a']);
    mergeInto(store, [el('b', 2, { isDeleted: true, index: 'a0' })]);
    expect(ordered(store).map((e) => e.id)).toEqual(['a']);
  });
  it('drawing needs the host’s permission', () => {
    expect(canDraw('a', false, { all: false, ids: [] })).toBe(false);
    expect(canDraw('a', false, { all: false, ids: ['a'] })).toBe(true);
    expect(canDraw('a', false, { all: true, ids: [] })).toBe(true);
    expect(canDraw('h', true, { all: false, ids: [] })).toBe(true);
  });
});

describe('panels', () => {
  const base = { lang: 'en' as const, onClose: () => {}, onExcel: () => {} };
  it('a member votes once and then sees the results; the host creates and ends polls', () => {
    const s = { polls: [mkPoll()] };
    const onVote = vi.fn();
    const { unmount } = render(<PollsPanel {...base} polls={s.polls} manager={false} onCreate={() => {}} onEnd={() => {}} onVote={onVote} />);
    expect(screen.queryByTestId('poll-new')).toBeNull();
    expect(screen.queryByTestId('poll-results')).toBeNull();
    fireEvent.click(screen.getAllByTestId('poll-choice')[1]!);
    fireEvent.click(screen.getByTestId('poll-vote'));
    expect(onVote).toHaveBeenCalledWith(POLL.id, [1]);
    unmount();
    const onCreate = vi.fn();
    const onEnd = vi.fn();
    render(<PollsPanel {...base} polls={s.polls} manager onCreate={onCreate} onEnd={onEnd} onVote={() => {}} />);
    expect(screen.getByTestId('poll-results')).toBeTruthy();
    fireEvent.click(screen.getByTestId('poll-end'));
    expect(onEnd).toHaveBeenCalledWith(POLL.id);
    fireEvent.click(screen.getByTestId('poll-new'));
    fireEvent.click(screen.getByTestId('poll-launch'));
    expect(onCreate).not.toHaveBeenCalled(); // empty form
    fireEvent.change(screen.getByTestId('poll-question'), { target: { value: 'Coffee?' } });
    const opts = screen.getAllByTestId('poll-option');
    fireEvent.change(opts[0]!, { target: { value: 'Yes' } });
    fireEvent.change(opts[1]!, { target: { value: 'No' } });
    fireEvent.click(screen.getByTestId('poll-launch'));
    expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({ q: 'Coffee?', options: ['Yes', 'No'], multi: false, anon: false }));
    expect(screen.getByTestId('polls-excel')).toBeTruthy();
  });
  it('a voter who already voted (mine, from the API) sees no ballot, only the result; a failed call shows a note', () => {
    render(<PollsPanel {...base} polls={[mkPoll({ mine: [1], counts: [0, 1], voters: 1 })]} manager={false} error onCreate={() => {}} onEnd={() => {}} onVote={() => {}} />);
    expect(screen.queryByTestId('poll-vote')).toBeNull();
    expect(screen.getByTestId('poll-voted')).toBeTruthy();
    expect(screen.getAllByTestId('poll-count').map((e) => e.textContent)).toEqual(['0 · 0%', '1 · 100%']);
    expect(screen.getByTestId('poll-error')).toBeTruthy();
  });
  it('several choices: the share is of the voters, not of the ticks', () => {
    render(<PollsPanel {...base} polls={[mkPoll({ multi: true, mine: [0], counts: [3, 3], voters: 3 })]} manager={false} onCreate={() => {}} onEnd={() => {}} onVote={() => {}} />);
    expect(screen.getAllByTestId('poll-count').map((e) => e.textContent)).toEqual(['3 · 100%', '3 · 100%']);
  });
  it('Q&A: the anonymous option appears only when allowed; moderation tools only for managers', () => {
    const s = run([[{ t: 'qa.ask', id: 'q-0000001', text: 'Why?', anon: false }, ann]]);
    const onAsk = vi.fn();
    const props = { ...base, questions: s.qa, myId: 'b', sort: 'top' as const, onSort: () => {}, onAsk, onVote: () => {}, onMod: () => {}, onAnonAllowed: () => {} };
    const { unmount } = render(<QaPanel {...props} manager={false} anonAllowed={false} />);
    expect(screen.queryByTestId('qa-anon')).toBeNull();
    expect(screen.queryByTestId('qa-hide')).toBeNull();
    fireEvent.change(screen.getByTestId('qa-input'), { target: { value: 'How?' } });
    fireEvent.click(screen.getByTestId('qa-send'));
    expect(onAsk).toHaveBeenCalledWith('How?', false);
    unmount();
    const onMod = vi.fn();
    render(<QaPanel {...props} onMod={onMod} manager anonAllowed />);
    expect(screen.getByTestId('qa-anon')).toBeTruthy();
    fireEvent.click(within(screen.getByTestId('qa-item')).getByTestId('qa-hide'));
    expect(onMod).toHaveBeenCalledWith('q-0000001', 'hide');
  });
});
