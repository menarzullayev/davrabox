import { generateMeetingKey, isValidKey, keyToBytes } from './keys';

// The history key of an automatically encrypted meeting. There the link carries no key, so what the server keeps for 24 hours
// (chat, polls, Q&A, the whiteboard) is sealed with a random key the people in the call share: whoever is alone in the meeting
// makes one, and everyone hands the ones they know to every newcomer, sealed together with their sender key.
//
// Two people can make one at the same moment, or a tab can come back with one from an earlier hour: the newest is used for
// sealing, the older ones still open what was sealed with them. Everybody keeps the same few newest, so everybody agrees.

export interface GroupKey {
  /** 32 bytes, base64url: the same form as a link key, so the history crypto takes either. */
  k: string;
  /** When it was made (ms). */
  t: number;
}

/** Newest first; at most this many are kept and handed on. */
export const GROUP_KEYS_MAX = 3;
const ENTRY_BYTES = 8 + 32;
const STORE_PREFIX = 'davra.e2eeg.';
const CODE = /^[0-9]{11,12}$/;

const valid = (g: unknown): g is GroupKey => {
  const x = g as Partial<GroupKey> | null;
  return !!x && isValidKey(x.k) && Number.isSafeInteger(x.t) && (x.t as number) > 0;
};

export const newGroupKey = (): GroupKey => ({ k: generateMeetingKey(), t: Date.now() });

/** The union of what is known, newest first (ties by the key text, so everyone sorts the same way), cut to the newest few. */
export function mergeGroupKeys(a: readonly GroupKey[], b: readonly GroupKey[]): GroupKey[] {
  const byKey = new Map<string, GroupKey>();
  for (const g of [...a, ...b]) if (valid(g) && !byKey.has(g.k)) byKey.set(g.k, { k: g.k, t: g.t });
  return [...byKey.values()].sort((x, y) => y.t - x.t || (x.k < y.k ? -1 : 1)).slice(0, GROUP_KEYS_MAX);
}

/** Names a set of keys without showing them to anything but this tab's memory (used to notice a change). */
export const groupMark = (ring: readonly GroupKey[]): string => ring.map((g) => g.k).join('|');

export function packGroupKeys(ring: readonly GroupKey[]): Uint8Array {
  const out = new Uint8Array(ring.length * ENTRY_BYTES);
  const view = new DataView(out.buffer);
  ring.forEach((g, i) => {
    view.setFloat64(i * ENTRY_BYTES, g.t);
    out.set(keyToBytes(g.k), i * ENTRY_BYTES + 8);
  });
  return out;
}

/** What `packGroupKeys` wrote; anything malformed gives an empty list. */
export function unpackGroupKeys(bytes: Uint8Array): GroupKey[] {
  if (bytes.length % ENTRY_BYTES !== 0 || bytes.length > GROUP_KEYS_MAX * ENTRY_BYTES) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: GroupKey[] = [];
  for (let at = 0; at < bytes.length; at += ENTRY_BYTES) {
    const raw = bytes.subarray(at + 8, at + ENTRY_BYTES);
    const k = btoa(String.fromCharCode(...raw)).slice(0, 43).replace(/\+/g, '-').replace(/\//g, '_');
    const g = { k, t: view.getFloat64(at) };
    if (valid(g)) out.push(g);
  }
  return out;
}

/** Kept like a link key: in this tab only, so a reload reads the chat again. */
export function storeGroupKeys(code: string, ring: readonly GroupKey[]): void {
  if (!CODE.test(code)) return;
  try {
    sessionStorage.setItem(STORE_PREFIX + code, JSON.stringify(ring));
  } catch {
    /* storage unavailable: the keys then live only for this page load */
  }
}

function parseRing(text: string | null): GroupKey[] {
  try {
    const v = JSON.parse(text ?? '[]') as unknown;
    return Array.isArray(v) ? mergeGroupKeys(v.filter(valid), []) : [];
  } catch {
    return [];
  }
}

export function loadGroupKeys(code: string): GroupKey[] {
  if (!CODE.test(code)) return [];
  try {
    return parseRing(sessionStorage.getItem(STORE_PREFIX + code));
  } catch {
    return [];
  }
}

/** Every history key this tab holds (the egress guard refuses a request that carries one). */
export function storedGroupKeys(): string[] {
  const out: string[] = [];
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const name = sessionStorage.key(i);
      if (name?.startsWith(STORE_PREFIX)) out.push(...parseRing(sessionStorage.getItem(name)).map((g) => g.k));
    }
  } catch {
    /* ignore */
  }
  return out;
}
