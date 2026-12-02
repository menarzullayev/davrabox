import { api, type HistoryInput, type HistoryItem } from '../api';
import { decode, encode, type Signal } from '../signals';
import type { ChatLineView } from './types';

// Chat kept on the server for 24 hours so a reload (or a late join) can bring it back (decisions 74-76). What is stored is the
// same signal that travels over the data channel plus the sender's display name: `{"s":{...signal},"n":"Ali"}`. In an
// end-to-end encrypted meeting this text is encrypted in the browser before it leaves (see e2ee/history-crypto.ts).

export function chatPayload(s: Signal, name: string): string {
  return JSON.stringify({ s: JSON.parse(new TextDecoder().decode(encode(s))) as unknown, n: name.slice(0, 120) });
}

/** The stored text back into a chat or file signal and the sender's name; anything else (or anything malformed) is null. */
export function parseChatPayload(text: string): { s: Extract<Signal, { t: 'chat' | 'file' }>; n: string } | null {
  try {
    const o = JSON.parse(text) as { s?: unknown; n?: unknown } | null;
    if (!o || typeof o !== 'object') return null;
    const s = decode(new TextEncoder().encode(JSON.stringify(o.s)));
    if (!s || (s.t !== 'chat' && s.t !== 'file')) return null;
    return { s, n: typeof o.n === 'string' ? o.n : '' };
  } catch {
    return null;
  }
}

export interface LineContext {
  /** The LiveKit identity of this person. */
  me: string;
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
    const base = { id: ctx.nextId(), from: mine ? ctx.youLabel : p.n || ctx.nameOf(item.sender), mine, priv: item.kind === 'private', ...(mine && item.to ? { to: ctx.nameOf(item.to) } : {}) };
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
