import { api, type HistoryInput, type HistoryItem } from '../api';
import { openHistory, sealHistory } from '../e2ee/history-crypto';
import { decode, encode, type Signal } from '../signals';
import type { ChatLineView } from './types';

// Chat kept on the server for 24 hours so a reload (or a late join) can bring it back (decisions 74-76). What is stored is the
// same signal that travels over the data channel: `{"s":{...signal}}`. The sender's name is never stored by the client: the server
// names the sender on read (`name`). Older items may still carry an `n`; it is ignored. In an
// end-to-end encrypted meeting this text is encrypted in the browser before it leaves (see e2ee/history-crypto.ts).

export function chatPayload(s: Signal): string {
  return JSON.stringify({ s: JSON.parse(new TextDecoder().decode(encode(s))) as unknown });
}

/** The stored text back into a chat or file signal; anything else (or anything malformed) is null. */
export function parseChatPayload(text: string): { s: Extract<Signal, { t: 'chat' | 'file' }> } | null {
  try {
    const o = JSON.parse(text) as { s?: unknown } | null;
    if (!o || typeof o !== 'object') return null;
    const s = decode(new TextEncoder().encode(JSON.stringify(o.s)));
    if (!s || (s.t !== 'chat' && s.t !== 'file')) return null;
    return { s };
  } catch {
    return null;
  }
}

export interface LineContext {
  /** The LiveKit identity of this person. */
  me: string;
  /** The display name of a person in this meeting by identity, or '' when they are not here (never a name from the payload). */
  nameOf: (identity: string) => string;
  youLabel: string;
  nextId: () => number;
  /** Message ids already on the screen; the ones added here are remembered so a live copy is dropped. */
  seen: Set<string>;
}

/** Chat lines for the stored items (oldest first), skipping what is already shown and what is not chat. */
export function chatLines(entries: ReadonlyArray<{ item: HistoryItem; text: string }>, ctx: LineContext): ChatLineView[] {
  const out: ChatLineView[] = [];
  for (const { item, text } of entries) {
    if (item.kind !== 'chat' && item.kind !== 'private') continue;
    const p = parseChatPayload(text);
    if (!p) continue;
    if (p.s.i) {
      if (ctx.seen.has(p.s.i)) continue;
      ctx.seen.add(p.s.i);
    }
    const mine = item.sender === ctx.me;
    // The author comes from the server-set sender identity (live name, else the server's record); the payload's name is not trusted.
    const base = { id: ctx.nextId(), from: mine ? ctx.youLabel : ctx.nameOf(item.sender) || item.name || '?', mine, priv: item.kind === 'private', ...(mine && item.to ? { to: ctx.nameOf(item.to) || '?' } : {}) };
    out.push(p.s.t === 'chat' ? { ...base, text: p.s.text } : { ...base, text: '', file: { id: p.s.id, name: p.s.name, size: p.s.size } });
  }
  return out;
}

/** How this person talks to the history endpoints: a guest with the guest session token, a member with the account token. */
export interface HistoryAccess {
  code: string;
  guestToken?: string;
  getToken: () => Promise<string>;
}

export function saveHistory(a: HistoryAccess, input: HistoryInput): Promise<unknown> {
  return a.guestToken ? api.guestHistoryAdd(a.guestToken, input) : a.getToken().then((tk) => api.historyAdd(tk, a.code, input));
}

export function readHistory(a: HistoryAccess): Promise<HistoryItem[]> {
  return (a.guestToken ? api.guestHistoryList(a.guestToken) : a.getToken().then((tk) => api.historyList(tk, a.code))).then((r) => r.items);
}

/** What it takes to store and read items for this meeting: in an end-to-end encrypted one, the meeting key and id. */
export interface Sealer {
  /** This person's LiveKit identity: the sender bound into what is sealed. */
  me: string;
  e2ee: boolean;
  key: string | null;
  /** Older keys that still open stored items (an automatic meeting can have had a few). */
  older?: readonly string[];
  meetingId: string;
}

/** Opens a stored item with the key in use, else with an older one. */
export async function openAny(s: Pick<Sealer, 'key' | 'older'>, ctx: Parameters<typeof openHistory>[1], stored: string): Promise<string | null> {
  for (const k of [s.key, ...(s.older ?? [])]) {
    const text = k ? await openHistory(k, ctx, stored) : null;
    if (text !== null) return text;
  }
  return null;
}

/** The item to send to the server: plain text, or in an encrypted meeting ciphertext (never plain text there). Null when it cannot be stored. */
export async function toStored(s: Sealer, signal: Signal, to?: string): Promise<HistoryInput | null> {
  const kind = to ? ('private' as const) : ('chat' as const);
  const text = chatPayload(signal);
  const head = { kind, ...(to ? { to } : {}) };
  if (!s.e2ee) return { ...head, payload: text };
  const id = signal.t === 'chat' || signal.t === 'file' ? signal.i : undefined;
  if (!s.key || !id) return null;
  return { ...head, enc: true, payload: await sealHistory(s.key, { meetingId: s.meetingId, messageId: id, sender: s.me, kind, to: to ?? '' }, text) };
}

/** The readable text of the stored chat items. An item that does not fit the meeting (plain in an encrypted one or the other way round, or one that fails to open) is dropped. */
export async function fromStored(s: Sealer, items: readonly HistoryItem[]): Promise<Array<{ item: HistoryItem; text: string }>> {
  const out: Array<{ item: HistoryItem; text: string }> = [];
  for (const item of items) {
    if (item.kind !== 'chat' && item.kind !== 'private') continue;
    if (!s.e2ee) {
      if (!item.enc) out.push({ item, text: item.payload });
    } else if (item.enc && s.key) {
      const text = await openAny(s, { meetingId: s.meetingId, sender: item.sender, kind: item.kind, to: item.to ?? '' }, item.payload);
      if (text !== null) out.push({ item, text });
    }
  }
  return out;
}

/** Longest state text kept (the server accepts 128 KB): a bigger whiteboard is simply not saved. */
export const STATE_MAX_CHARS = 120_000;

/** A snapshot of polls/Q&A ('activity') or of the whiteboard ('board'), ready to store; ciphertext in an encrypted meeting. Null when it cannot or must not be stored. */
export async function sealState(s: Sealer, kind: 'activity' | 'board', text: string): Promise<HistoryInput | null> {
  if (text.length > STATE_MAX_CHARS) return null;
  if (!s.e2ee) return { kind, payload: text };
  if (!s.key) return null;
  const messageId = crypto.randomUUID();
  return { kind, enc: true, payload: await sealHistory(s.key, { meetingId: s.meetingId, messageId, sender: s.me, kind, to: '' }, text) };
}

/** The newest stored snapshot of this kind, opened; null when there is none or it does not fit the meeting. */
export async function latestState(s: Sealer, items: readonly HistoryItem[], kind: 'activity' | 'board'): Promise<string | null> {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.kind !== kind) continue;
    if (!s.e2ee) return item.enc ? null : item.payload;
    if (!item.enc || !s.key) return null;
    return openAny(s, { meetingId: s.meetingId, sender: item.sender, kind, to: '' }, item.payload);
  }
  return null;
}
