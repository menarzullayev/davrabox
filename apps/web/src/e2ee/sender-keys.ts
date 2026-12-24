import { groupMark, mergeGroupKeys, newGroupKey, packGroupKeys, unpackGroupKeys, type GroupKey } from './group-keys';
import { helloKey, makeHello, newSession, securityCode, SENDER_KEY_BYTES, unwrapSenderKey, verifyHello, wrapSenderKey, type Peer, type SessionKeys } from './sender-crypto';

// The sender-key life cycle of one call session (E2EE stage 2, decision 185). The browser announces its session (hello),
// hands its current sender key to every announced participant (one sealed copy each, relayed by the API as ciphertext),
// opens the copies addressed to it, and makes a new sender key whenever someone joins or leaves, so a person who left never
// gets the next key and a newcomer cannot open what was sent before they came. The media keys themselves live in LiveKit's
// key provider (one keyring per participant); this class only decides which key goes where and when.
//
// Two kinds of meeting use it. With a key in the link, announcements are authenticated by it, and a newcomer waits for a key made
// after they came. In an automatic one (`meetingKey` null) a newcomer gets the key in use at once, so they see and hear without a
// pause and a join costs one small message per person instead of a new key for everybody; a leave still changes every key. The
// history keys (group-keys.ts) travel in the same sealed copies.

export interface RelayTransport {
  putHello(payload: string): Promise<unknown>;
  putKeys(items: Array<{ to: string; payload: string }>): Promise<unknown>;
  /** Everything, or with `since` (the `at` of an earlier answer) only what changed after it. */
  fetch(since?: string): Promise<{ at?: string; hellos: Array<{ identity: string; payload: string }>; keys: Array<{ from: string; payload: string }> }>;
}

export interface KeySink {
  setKey(identity: string, key: Uint8Array, index: number): Promise<void>;
}

/** LiveKit keeps 16 keys per participant: the epoch picks the slot, so frames in flight with the previous key still open. */
export const KEYRING = 16;
/** Joins and leaves close together are folded into one new key. */
export const REKEY_DEBOUNCE_MS = 1000;
/** A new key is used for sending only after the others had time to fetch it (until then they still hold the old one). */
export const SWITCH_DELAY_MS = 2000;
/** After someone joins or leaves, the copies addressed to us are fetched a few times while the others re-key. */
export const FETCH_BURST_MS = [400, 1200, 2000, 3000, 4500, 7000, 10000];
export const POLL_MS = 15000;
const FAILURE_FETCH_MS = 1000;
/** The key exchange failing for this long is told to the person: whoever joins meanwhile cannot be seen or heard. */
export const TROUBLE_AFTER_MS = 45_000;
/** The server forgets announcements after a day: a longer call announces itself again well before that. */
export const REANNOUNCE_MS = 6 * 3_600_000;
/** Every so many polls the whole state is read again, not only what changed. */
const FULL_EVERY = 4;
/** People already here hand over the history key within this time; after it one is made anyway (they may have none). */
export const GROUP_WAIT_MS = 8000;
/** Up to this many others, a new key follows a leave at once; above it, changes are folded together longer (everyone re-keys for everyone). */
export const SMALL_ROOM = 10;
export const rekeyDelay = (others: number, random = Math.random()): number =>
  others <= SMALL_ROOM ? REKEY_DEBOUNCE_MS : Math.min(30_000, Math.round((REKEY_DEBOUNCE_MS + (others - SMALL_ROOM) * 100) * (1 + random / 2)));
/** However many people keep leaving, a new key is not put off longer than this. */
export const REKEY_MAX_WAIT_MS = 30_000;
/** Sealed copies per request: the API takes bodies up to 100 KB. */
export const KEYS_PER_PUT = 100;
/** In a big room fewer reads, spread out: everybody reads after every change. */
const BIG_BURST_MS = [1000, 4000, 9000];
/** In a big room the others may fetch the new key only at their next poll. */
export const switchDelay = (others: number): number => (others <= SMALL_ROOM ? SWITCH_DELAY_MS : POLL_MS + 2000);

export interface SenderKeysOptions {
  /** The key from the link, or null in an automatically encrypted meeting. */
  meetingKey: string | null;
  meetingId: string;
  identity: string;
  transport: RelayTransport;
  sink: KeySink;
  /** The security code, or null while someone in the call is not yet announced. */
  onCode(code: string | null): void;
  /** The exchange has not worked for a while (`signed-out`: this person's sign-in is over), or null when it works again. */
  onTrouble?(why: 'signed-out' | 'network' | null): void;
  /** A participant announced itself with a different meeting key (a wrong or old link). */
  onWrongKey(identity: string): void;
  /** Automatic meetings only: the history keys this tab already has, and every change of them (newest first). */
  group?: { initial: readonly GroupKey[]; onChange(ring: GroupKey[]): void };
}

interface SenderKey {
  epoch: number;
  key: Uint8Array;
}

/** What goes sealed behind the newest sender key: a flag, the key still in use with its epoch (if another), the history keys. */
export function packExtra(inUse: SenderKey | null, ring: readonly GroupKey[]): Uint8Array {
  const group = packGroupKeys(ring);
  const head = inUse ? 5 + SENDER_KEY_BYTES : 1;
  const out = new Uint8Array(head + group.length);
  if (inUse) {
    out[0] = 1;
    new DataView(out.buffer).setUint32(1, inUse.epoch);
    out.set(inUse.key, 5);
  }
  out.set(group, head);
  return out;
}
export function unpackExtra(bytes: Uint8Array): { inUse: SenderKey | null; ring: GroupKey[] } {
  if (bytes[0] !== 1) return { inUse: null, ring: unpackGroupKeys(bytes.subarray(1)) };
  const head = 5 + SENDER_KEY_BYTES;
  if (bytes.length < head) return { inUse: null, ring: [] };
  const epoch = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1);
  return { inUse: { epoch, key: bytes.slice(5, head) }, ring: unpackGroupKeys(bytes.subarray(head)) };
}

export class SenderKeys {
  private session!: SessionKeys;
  private me!: Peer;
  private macKey: CryptoKey | null = null;
  private ring: GroupKey[] = [];
  private epoch = 0;
  /** The sender key in use, and the next one from when it is made until everybody had time to fetch it. Never more than one waits. */
  private active: SenderKey = { epoch: 0, key: new Uint8Array(0) };
  private pending: SenderKey | null = null;
  /** Since when a new key is wanted (someone joined or left); undefined when none is. */
  private wantedSince: number | undefined;
  private present = new Set<string>();
  private readonly peers = new Map<string, Peer>();
  private readonly sent = new Map<string, string>(); // identity -> `${sid}:${epoch}:${history keys}` last handed over
  private readonly seen = new Map<string, string>(); // identity -> `${sid}:${epoch}` last applied
  private readonly wrongKey = new Set<string>();
  /** A newcomer gets no sender key older than the one made after they arrived (they must not open what came before). */
  private readonly minEpoch = new Map<string, number>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly burstTimers = new Map<ReturnType<typeof setTimeout>, number>();
  /** What the relay gave so far (an incremental read brings only changes), and what of it was already worked through. */
  private readonly hellos = new Map<string, string>();
  private readonly copies = new Map<string, string>();
  private readonly helloDone = new Map<string, string>();
  private readonly copyDone = new Map<string, string>();
  private since: string | undefined;
  private polls = 0;
  private announced = false;
  private announcedAt = 0;
  private failingSince: number | undefined;
  private troubleTold = false;
  private rekeyTimer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private again = false;
  private lastFailureFetch = 0;
  private started = false;
  private disposed = false;
  private code: string | null | undefined;

  constructor(private readonly o: SenderKeysOptions) {
    this.ring = mergeGroupKeys(o.group?.initial ?? [], []);
  }

  private get auto(): boolean {
    return this.o.meetingKey === null;
  }

  /** Before connecting: the session key pair and the first sender key, already in use, so no frame leaves unencrypted. */
  async init(): Promise<void> {
    this.session = await newSession();
    this.me = { id: this.o.identity, pub: this.session.pub, sid: this.session.sid };
    this.macKey = this.o.meetingKey === null ? null : await helloKey(this.o.meetingKey);
    this.epoch = 1;
    this.active = { epoch: this.epoch, key: crypto.getRandomValues(new Uint8Array(SENDER_KEY_BYTES)) };
    await this.o.sink.setKey(this.me.id, this.active.key, this.epoch % KEYRING);
  }

  /** Once connected: announce this session and fetch what the others announced and sent. */
  async start(presentIdentities: Iterable<string>): Promise<void> {
    this.present = new Set([...presentIdentities].filter((id) => id !== this.me.id));
    this.started = true;
    if (this.auto) {
      if (this.present.size === 0) this.ensureGroup();
      else this.later(GROUP_WAIT_MS, () => this.ensureGroup());
    }
    await this.announce().catch(() => undefined); // tried again with every read until it works
    if (this.disposed) return;
    this.burst();
    this.poll();
    await this.refresh();
  }

  /** The remote participants now in the room; a change means someone joined or left, so a new sender key follows. */
  setPresent(presentIdentities: Iterable<string>): void {
    const next = new Set([...presentIdentities].filter((id) => id !== this.me?.id));
    const changed = next.size !== this.present.size || [...next].some((id) => !this.present.has(id));
    if (!this.auto) for (const id of next) if (!this.present.has(id) && this.started) this.minEpoch.set(id, this.epoch + 1);
    const left = [...this.present].filter((id) => !next.has(id));
    for (const id of left) this.minEpoch.delete(id);
    this.present = next;
    if (!changed || !this.started || this.disposed) return;
    if (!this.auto || left.length > 0) {
      this.wantedSince ??= Date.now();
      this.scheduleRekey();
    }
    this.burst();
  }

  /** A frame or message from `identity` did not open: we may not have its newest key yet. */
  onDecryptFailure(): void {
    const now = Date.now();
    if (!this.started || this.disposed || now - this.lastFailureFetch < FAILURE_FETCH_MS) return;
    this.lastFailureFetch = now;
    void this.refresh();
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.rekeyTimer);
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    this.burstTimers.clear();
  }

  /** For tests and diagnostics: the epoch of the sender key in use or about to be. */
  get currentEpoch(): number {
    return this.epoch;
  }

  private later(ms: number, fn: () => void): ReturnType<typeof setTimeout> {
    const t = setTimeout(() => {
      this.timers.delete(t);
      if (!this.disposed) fn();
    }, ms);
    this.timers.add(t);
    return t;
  }

  /** A few reads in a row; a new change restarts the row instead of adding another one (many people joining at once). */
  private burst(): void {
    const now = Date.now();
    const soonest = Math.min(...this.burstTimers.values());
    for (const t of this.burstTimers.keys()) {
      clearTimeout(t);
      this.timers.delete(t);
    }
    this.burstTimers.clear();
    const big = this.present.size > SMALL_ROOM;
    const waits = big ? BIG_BURST_MS.map((ms) => ms * (1 + Math.random())) : [...FETCH_BURST_MS];
    // The read that was due next stays due, or a steady stream of joins would put it off for ever.
    if (soonest - now < waits[0]!) waits[0] = Math.max(0, soonest - now);
    for (const ms of waits) {
      const t = this.later(ms, () => {
        this.burstTimers.delete(t);
        void this.refresh();
      });
      this.burstTimers.set(t, now + ms);
    }
  }

  private async announce(): Promise<void> {
    await this.o.transport.putHello(JSON.stringify(await makeHello(this.macKey, this.o.meetingId, this.me.id, this.session)));
    this.announced = true;
    this.announcedAt = Date.now();
  }

  private exchangeFailed(e: unknown): void {
    this.failingSince ??= Date.now();
    if (this.troubleTold || Date.now() - this.failingSince < TROUBLE_AFTER_MS) return;
    this.troubleTold = true;
    const x = e as { status?: unknown; message?: unknown } | null;
    this.o.onTrouble?.(x?.status === 401 || x?.message === 'signed out' ? 'signed-out' : 'network');
  }

  private exchangeWorks(): void {
    this.failingSince = undefined;
    if (!this.troubleTold) return;
    this.troubleTold = false;
    this.o.onTrouble?.(null);
  }

  /** Nobody handed over a history key (this person is alone, or the others have none): make one. */
  private ensureGroup(): void {
    if (this.ring.length > 0) return;
    this.learnGroup([newGroupKey()]);
    if (this.present.size > 0) void this.refresh(); // hands it to the others
  }

  private learnGroup(more: readonly GroupKey[]): void {
    const next = mergeGroupKeys(this.ring, more);
    if (groupMark(next) === groupMark(this.ring)) return;
    this.ring = next;
    this.o.group?.onChange([...next]);
  }

  private poll(): void {
    this.later(POLL_MS, () => {
      if (++this.polls % FULL_EVERY === 0) this.since = undefined;
      void this.refresh();
      this.poll();
    });
  }

  /** Changes close together make one new key; while one waits to be used, the next waits for it (see `switchWhenHeld`). */
  private scheduleRekey(): void {
    clearTimeout(this.rekeyTimer);
    if (this.disposed || this.pending || this.wantedSince === undefined) return;
    const left = REKEY_MAX_WAIT_MS - (Date.now() - this.wantedSince);
    this.rekeyTimer = setTimeout(() => this.rekey(), Math.max(0, Math.min(rekeyDelay(this.present.size), left)));
  }

  private rekey(): void {
    if (this.disposed) return;
    this.wantedSince = undefined;
    this.epoch += 1;
    this.pending = { epoch: this.epoch, key: crypto.getRandomValues(new Uint8Array(SENDER_KEY_BYTES)) };
    void this.refresh(); // hands it over
    this.later(switchDelay(this.present.size), () => this.switchWhenHeld());
  }

  /** Uses the waiting key once it was handed to everybody announced; until then the one in use, which everybody has, goes on. */
  private switchWhenHeld(): void {
    const next = this.pending;
    if (!next) return;
    const held = [...this.present].every((id) => {
      const peer = this.peers.get(id);
      return !peer || this.sent.get(id)?.startsWith(`${peer.sid}:${next.epoch}:`);
    });
    if (!held) {
      void this.refresh();
      this.later(SWITCH_DELAY_MS, () => this.switchWhenHeld());
      return;
    }
    this.active = next;
    this.pending = null;
    void this.o.sink.setKey(this.me.id, next.key, next.epoch % KEYRING).catch(() => undefined);
    void this.refresh();
    this.scheduleRekey(); // someone may have left meanwhile
  }

  /** One refresh at a time; a request during one runs once more right after it. */
  private refresh(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.refreshOnce().catch(() => undefined);
      } while (this.again && !this.disposed);
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async refreshOnce(): Promise<void> {
    if (this.disposed) return;
    if (!this.announced || Date.now() - this.announcedAt > REANNOUNCE_MS) {
      await this.announce().catch((e: unknown) => {
        this.exchangeFailed(e);
        throw e;
      });
    }
    const state = await this.o.transport.fetch(this.since).catch((e: unknown) => (this.exchangeFailed(e), null)); // what is known already is still handed over
    if (state) {
      this.exchangeWorks();
      this.since = state.at;
      for (const h of state.hellos) this.hellos.set(h.identity, h.payload);
      for (const k of state.keys) this.copies.set(k.from, k.payload);
    }
    for (const [identity, payload] of this.hellos) {
      const h = { identity, payload };
      if (h.identity === this.me.id || !this.present.has(h.identity) || this.helloDone.get(h.identity) === h.payload) continue;
      const hello = await verifyHello(this.macKey, this.o.meetingId, h.identity, h.payload);
      this.helloDone.set(h.identity, h.payload);
      if (!hello) {
        if (!this.wrongKey.has(h.identity)) {
          this.wrongKey.add(h.identity);
          this.o.onWrongKey(h.identity);
        }
        continue;
      }
      const before = this.peers.get(h.identity);
      if (before && before.sid === hello.sid) continue;
      this.peers.set(h.identity, { id: hello.id, pub: hello.pub, sid: hello.sid }); // a new session (rejoin, new tab): start over with it
      this.wrongKey.delete(h.identity);
    }
    for (const [sender, payload] of this.copies) {
      const k = { from: sender, payload };
      const from = this.peers.get(k.from);
      if (!from || !this.present.has(k.from) || this.copyDone.get(k.from) === `${from.sid}:${k.payload}`) continue;
      const opened = await unwrapSenderKey(this.o.meetingId, this.me, this.session.priv, from, k.payload);
      this.copyDone.set(k.from, `${from.sid}:${k.payload}`);
      if (!opened) continue;
      const more = this.auto ? unpackExtra(opened.extra) : null;
      if (more) this.learnGroup(more.ring);
      const last = this.seen.get(k.from);
      const [lastSid, lastEpoch] = last ? [last.slice(0, last.lastIndexOf(':')), Number(last.slice(last.lastIndexOf(':') + 1))] : ['', 0];
      const have = lastSid === from.sid ? lastEpoch : 0;
      if (opened.epoch <= have) continue; // an old copy: never go back to an earlier key
      if (more?.inUse && more.inUse.epoch > have && more.inUse.epoch < opened.epoch) await this.o.sink.setKey(k.from, more.inUse.key, more.inUse.epoch % KEYRING);
      await this.o.sink.setKey(k.from, opened.key, opened.epoch % KEYRING);
      this.seen.set(k.from, `${from.sid}:${opened.epoch}`);
    }
    await this.handOver();
    await this.publishCode();
  }

  /**
   * Seals the newest sender key for every announced participant in the room who does not have it yet. In an automatic meeting the
   * one still in use goes along while a newer one waits, so a newcomer sees and hears at once. Only `refresh` calls this, so two
   * uploads never overlap and an older one cannot land last.
   */
  private async handOver(): Promise<void> {
    const newest = this.pending ?? this.active;
    const extra = this.auto ? packExtra(this.pending ? this.active : null, this.ring) : undefined;
    const group = this.auto ? groupMark(this.ring) : '';
    const items: Array<{ to: string; payload: string; mark: string }> = [];
    for (const id of this.present) {
      const peer = this.peers.get(id);
      if (!peer || newest.epoch < (this.minEpoch.get(id) ?? 0)) continue;
      const mark = `${peer.sid}:${newest.epoch}:${group}`;
      if (this.sent.get(id) === mark) continue;
      try {
        items.push({ to: id, payload: JSON.stringify(await wrapSenderKey(this.o.meetingId, this.me, this.session.priv, peer, newest.epoch, newest.key, extra)), mark });
      } catch {
        /* one person's bad key must not keep everybody else waiting */
      }
    }
    for (let at = 0; at < items.length && !this.disposed; at += KEYS_PER_PUT) {
      const part = items.slice(at, at + KEYS_PER_PUT);
      await this.o.transport.putKeys(part.map(({ to, payload }) => ({ to, payload })));
      for (const i of part) this.sent.set(i.to, i.mark);
    }
  }

  private async publishCode(): Promise<void> {
    const all = [...this.present];
    const code = all.every((id) => this.peers.has(id)) ? await securityCode([this.me, ...all.map((id) => this.peers.get(id)!)]) : null;
    if (code === this.code) return;
    this.code = code;
    this.o.onCode(code);
  }
}
