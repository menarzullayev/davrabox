import { keyToBytes } from './keys';

// E2EE stage 2 (ADR 0003, decision 185): every participant encrypts with a sender key of its own and hands it to each other
// participant wrapped with a pairwise key, so whoever leaves never receives the next one. The meeting key in the link stays
// the entry ticket: it authenticates the announcements ("hello"), so the media server, which relays them, cannot slip in a
// public key of its own. Anyone who holds the link could; the security code (all public keys, hashed) is how people check.
// In an automatically encrypted meeting (owner decision 2026-12-24) the link carries no key, so announcements are not
// authenticated (`key` is null below): the server reads nothing it relays, but one that swapped public keys on purpose would be
// noticed only by comparing the security code. The caller decides which of the two applies, never the payload.
//
// Primitives (WebCrypto only): ECDH P-256 per call session, HKDF-SHA-256, HMAC-SHA-256, AES-256-GCM.

const enc = new TextEncoder();
const ZERO_SALT = new Uint8Array(32);
const HELLO_INFO = enc.encode('sammeet-e2ee-v2-hello');
export const SENDER_KEY_BYTES = 32;

export function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
export function fromB64(text: unknown): Uint8Array | null {
  if (typeof text !== 'string' || text.length > 4096) return null;
  try {
    const s = atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}
const buf = (b: Uint8Array): BufferSource => b as BufferSource;

/** The HMAC key that authenticates hellos, derived from the meeting key (its own HKDF label: never a media or chat key). */
export async function helloKey(meetingKey: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', buf(keyToBytes(meetingKey)), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: ZERO_SALT, info: HELLO_INFO }, base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
}

/** One call session's key pair; the private half cannot be exported. */
export interface SessionKeys {
  priv: CryptoKey;
  /** Raw uncompressed P-256 point (65 bytes), base64. */
  pub: string;
  /** Random session id, base64: a new tab or a rejoin is a new session. */
  sid: string;
}

export async function newSession(): Promise<SessionKeys> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { priv: pair.privateKey, pub: toB64(pub), sid: toB64(crypto.getRandomValues(new Uint8Array(16))) };
}

export interface Hello {
  v: 2;
  id: string;
  pub: string;
  sid: string;
  /** Empty in an automatically encrypted meeting. */
  mac: string;
}

const helloText = (meetingId: string, h: Omit<Hello, 'mac' | 'v'>) => enc.encode(`hello|${meetingId}|${h.id}|${h.pub}|${h.sid}`);

export async function makeHello(key: CryptoKey | null, meetingId: string, id: string, s: SessionKeys): Promise<Hello> {
  if (!key) return { v: 2, id, pub: s.pub, sid: s.sid, mac: '' };
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, buf(helloText(meetingId, { id, pub: s.pub, sid: s.sid }))));
  return { v: 2, id, pub: s.pub, sid: s.sid, mac: toB64(mac) };
}

/**
 * The hello if it is well formed, made with this meeting's key (not checked when `key` is null: an automatically encrypted
 * meeting), and announces `identity` (the server-asserted sender); otherwise null.
 */
export async function verifyHello(key: CryptoKey | null, meetingId: string, identity: string, payload: string): Promise<Hello | null> {
  let h: Partial<Hello>;
  try {
    h = JSON.parse(payload) as Partial<Hello>;
  } catch {
    return null;
  }
  if (!h || h.v !== 2 || h.id !== identity || typeof h.pub !== 'string' || typeof h.sid !== 'string') return null;
  const pub = fromB64(h.pub);
  if (!pub || pub.length !== 65 || pub[0] !== 4 || fromB64(h.sid)?.length !== 16) return null;
  try {
    // The right length is not enough: a value that is no point on the curve would fail later, while keys are sealed for everybody.
    await crypto.subtle.importKey('raw', buf(pub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  } catch {
    return null;
  }
  if (!key) return h as Hello;
  const mac = fromB64(h.mac);
  if (!mac) return null;
  const ok = await crypto.subtle.verify('HMAC', key, buf(mac), buf(helloText(meetingId, { id: identity, pub: h.pub, sid: h.sid })));
  return ok ? (h as Hello) : null;
}

/** A peer as announced: identity, public key and session id. */
export interface Peer {
  id: string;
  pub: string;
  sid: string;
}

/** The AES key two sessions share: ECDH, then HKDF bound to the meeting and to both announced sessions (order-independent). */
async function pairwiseKey(meetingId: string, me: Peer, myPriv: CryptoKey, them: Peer): Promise<CryptoKey> {
  const theirPub = await crypto.subtle.importKey('raw', buf(fromB64(them.pub)!), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirPub }, myPriv, 256);
  const base = await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  const pair = [me, them].map((p) => `${p.id}:${p.pub}:${p.sid}`).sort().join('|');
  const salt = new Uint8Array(await crypto.subtle.digest('SHA-256', buf(enc.encode(meetingId))));
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(enc.encode(`sammeet-e2ee-v2-wrap|${pair}`)) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export interface Wrapped {
  v: 2;
  from: string;
  fromSid: string;
  to: string;
  toSid: string;
  epoch: number;
  iv: string;
  ct: string;
}

const wrapAad = (meetingId: string, w: Pick<Wrapped, 'from' | 'fromSid' | 'to' | 'toSid' | 'epoch'>) =>
  enc.encode(`wrap|${meetingId}|${w.from}|${w.fromSid}|${w.to}|${w.toSid}|${w.epoch}`);

/** This session's sender key for `epoch`, sealed for one peer's session; `extra` (the packed history keys) goes sealed behind it. */
export async function wrapSenderKey(meetingId: string, me: Peer, myPriv: CryptoKey, them: Peer, epoch: number, senderKey: Uint8Array, extra: Uint8Array = new Uint8Array(0)): Promise<Wrapped> {
  const plain = new Uint8Array(senderKey.length + extra.length);
  plain.set(senderKey, 0);
  plain.set(extra, senderKey.length);
  const head = { from: me.id, fromSid: me.sid, to: them.id, toSid: them.sid, epoch };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(iv), additionalData: buf(wrapAad(meetingId, head)) }, await pairwiseKey(meetingId, me, myPriv, them), buf(plain)));
  return { v: 2, ...head, iv: toB64(iv), ct: toB64(ct) };
}

/**
 * Opens a sealed sender key addressed to this session. `from` is the announced peer the server says sent it; a payload that
 * names another sender or session, another recipient, or that was altered, does not open.
 */
export async function unwrapSenderKey(meetingId: string, me: Peer, myPriv: CryptoKey, from: Peer, payload: string): Promise<{ epoch: number; key: Uint8Array; extra: Uint8Array } | null> {
  let w: Partial<Wrapped>;
  try {
    w = JSON.parse(payload) as Partial<Wrapped>;
  } catch {
    return null;
  }
  if (!w || w.v !== 2 || w.from !== from.id || w.fromSid !== from.sid || w.to !== me.id || w.toSid !== me.sid) return null;
  if (!Number.isSafeInteger(w.epoch) || (w.epoch as number) < 1) return null;
  const iv = fromB64(w.iv);
  const ct = fromB64(w.ct);
  if (!iv || iv.length !== 12 || !ct) return null;
  try {
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf(iv), additionalData: buf(wrapAad(meetingId, w as Wrapped)) }, await pairwiseKey(meetingId, me, myPriv, from), buf(ct)));
    return plain.length >= SENDER_KEY_BYTES ? { epoch: w.epoch as number, key: plain.slice(0, SENDER_KEY_BYTES), extra: plain.slice(SENDER_KEY_BYTES) } : null;
  } catch {
    return null;
  }
}

/**
 * The security code everyone in the call compares: a hash of every participant's identity and public key (sorted, so
 * everyone computes the same text), shown as three groups of four digits.
 */
export async function securityCode(peers: ReadonlyArray<Pick<Peer, 'id' | 'pub'>>): Promise<string> {
  const text = peers.map((p) => `${p.id}:${p.pub}`).sort().join('\n');
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', buf(enc.encode(`sammeet-e2ee-v2-code\n${text}`))));
  let n = 0n;
  for (let i = 0; i < 8; i++) n = (n << 8n) | BigInt(h[i]!);
  const digits = (n % 10n ** 12n).toString().padStart(12, '0');
  return `${digits.slice(0, 4)} ${digits.slice(4, 8)} ${digits.slice(8)}`;
}
