import { api, type PollView } from '../../api';
import { sealHistory, sealedMessageId } from '../../e2ee/history-crypto';
import { openAny, type HistoryAccess, type Sealer } from '../history';
import { MAX_POLLS, parsePollDef, type Poll, type PollDef } from './protocol';

// Polls are held by the API: it validates and counts the ballots, the browser only sends choices and reads results. The
// definition (question, options) is plain JSON in a plain meeting and, in an end-to-end encrypted one, sealed here with the
// chat-history key (the poll id is bound in as the message id), so the server never reads it.

export interface PollsAccess extends HistoryAccess {
  sealer: Sealer;
  /** Changes when a history key arrives: what could not be opened before is read again. */
  rev?: string;
}

// The creator (a host-side member: the API's `by`) is bound in too, so a definition cannot be passed off as another's.
const ctx = (s: Sealer, id: string, sender: string) => ({ meetingId: s.meetingId, messageId: id, sender, kind: 'poll', to: '' });

export async function createPoll(a: PollsAccess, def: PollDef): Promise<void> {
  const text = JSON.stringify({ q: def.q, options: def.options });
  let sealed = text;
  if (a.sealer.e2ee) {
    if (!a.sealer.key) throw new Error('no meeting key');
    sealed = await sealHistory(a.sealer.key, ctx(a.sealer, def.id, a.sealer.me), text);
  }
  const body = { id: def.id, def: sealed, optionCount: def.options.length, multi: def.multi, anon: def.anon };
  await a.getToken().then((tk) => api.pollCreate(tk, a.code, body));
}

export const closePoll = (a: PollsAccess, id: string) => a.getToken().then((tk) => api.pollClose(tk, a.code, id));

export const votePoll = (a: PollsAccess, id: string, choices: number[]) =>
  a.guestToken ? api.guestPollVote(a.guestToken, id, choices) : a.getToken().then((tk) => api.pollVote(tk, a.code, id, choices));

/** The polls of this meeting with counts from the server. A poll whose definition does not fit the meeting (plain text in an encrypted one or the other way round, a failed opening, wrong option count) is dropped. */
export async function readPolls(a: PollsAccess): Promise<Poll[]> {
  const r = await (a.guestToken ? api.guestPollList(a.guestToken) : a.getToken().then((tk) => api.pollList(tk, a.code)));
  const out: Poll[] = [];
  for (const v of r.polls.slice(0, MAX_POLLS)) {
    // The poll id is part of the sealed text: a definition moved to another poll fails here.
    const text = a.sealer.e2ee ? (a.sealer.key && sealedMessageId(v.def) === v.id ? await openAny(a.sealer, ctx(a.sealer, v.id, v.by ?? ''), v.def) : null) : v.def;
    const def = text === null ? null : fromText(v, text);
    if (!def) continue;
    const votes: Record<string, number[]> = {};
    for (const b of v.ballots ?? []) votes[b.voter] = b.choices;
    out.push({ ...def, open: v.open, by: v.by, ts: Date.parse(v.at) || 0, counts: v.counts, voters: v.voters, votes, mine: v.mine });
  }
  return out;
}

function fromText(v: PollView, text: string): PollDef | null {
  try {
    const o = JSON.parse(text) as { q?: unknown; options?: unknown } | null;
    const def = parsePollDef({ id: v.id, q: o?.q, options: o?.options, multi: v.multi, anon: v.anon });
    return def && def.options.length === v.optionCount && v.counts.length === v.optionCount ? def : null;
  } catch {
    return null;
  }
}
