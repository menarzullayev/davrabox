import { keyToBytes } from './keys';

// Encrypted call history (decision 75, 2026-12-02). In an end-to-end encrypted meeting the server must not read the chat it
// keeps for a reload, so the browser seals every item before it leaves. The chat key is derived from the meeting key by HKDF
// with an `info` label of its own, so it is never the key that protects the media. AES-GCM, a fresh random 12-byte nonce per
// item, and the meeting id, message id, kind and recipient are bound in as additional authenticated data: the server cannot
// move an item to another meeting, swap its kind (private to public), its recipient or its sender without the opening failing.
//
// Stored text: `v1.<message id>.<base64 of nonce + ciphertext + tag>`.

const INFO = new TextEncoder().encode('davrabox-chat-history-v1');
const SALT = new Uint8Array(32);
const NONCE_BYTES = 12;
const PREFIX = 'v1.';

export interface SealContext {
  meetingId: string;
  /** The message id: a UUID the sender made (it travels in the clear next to the ciphertext). */
  messageId: string;
  /** The writer's LiveKit identity; the reader passes the server-asserted sender, so a re-attributed item does not open. */
  sender: string;
  kind: string;
  /** Recipient identity of a private item, otherwise empty. */
  to: string;
}

async function chatKey(meetingKey: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', keyToBytes(meetingKey) as BufferSource, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: SALT, info: INFO }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const aad = (c: SealContext): BufferSource => new TextEncoder().encode(`${c.meetingId}|${c.messageId}|${c.sender}|${c.kind}|${c.to}`) as BufferSource;

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function fromBase64(text: string): Uint8Array | null {
  try {
    const s = atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Encrypts `plaintext` for storage. */
export async function sealHistory(meetingKey: string, ctx: SealContext, plaintext: string): Promise<string> {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce as BufferSource, additionalData: aad(ctx) }, await chatKey(meetingKey), new TextEncoder().encode(plaintext) as BufferSource));
  const all = new Uint8Array(nonce.length + ct.length);
  all.set(nonce, 0);
  all.set(ct, nonce.length);
  return `${PREFIX}${ctx.messageId}.${toBase64(all)}`;
}

/** The message id written next to the ciphertext, or null when the text is not in this format. */
export function sealedMessageId(stored: string): string | null {
  if (!stored.startsWith(PREFIX)) return null;
  const id = stored.slice(PREFIX.length, stored.indexOf('.', PREFIX.length));
  return /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : null;
}

/** Opens a stored item; null when it is malformed, was made with another key, or was moved to another meeting/kind/recipient. */
export async function openHistory(meetingKey: string, ctx: Omit<SealContext, 'messageId'>, stored: string): Promise<string | null> {
  const messageId = sealedMessageId(stored);
  if (!messageId) return null;
  const all = fromBase64(stored.slice(PREFIX.length + messageId.length + 1));
  if (!all || all.length <= NONCE_BYTES + 16) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, NONCE_BYTES) as BufferSource, additionalData: aad({ ...ctx, messageId }) }, await chatKey(meetingKey), all.slice(NONCE_BYTES) as BufferSource);
    return new TextDecoder().decode(pt);
  } catch {
    return null;
  }
}
