import { helloKey, makeHello, newSession, securityCode, SENDER_KEY_BYTES, unwrapSenderKey, verifyHello, wrapSenderKey, type Peer, type SessionKeys } from './sender-crypto';

// The sender-key life cycle of one call session (E2EE stage 2, decision 185). The browser announces its session (hello),
// hands its current sender key to every announced participant (one sealed copy each, relayed by the API as ciphertext),
// opens the copies addressed to it, and makes a new sender key whenever someone joins or leaves, so a person who left never
// gets the next key and a newcomer cannot open what was sent before they came. The media keys themselves live in LiveKit's
// key provider (one keyring per participant); this class only decides which key goes where and when.

export interface RelayTransport {
  putHello(payload: string): Promise<unknown>;
  putKeys(items: Array<{ to: string; payload: string }>): Promise<unknown>;
  fetch(): Promise<{ hellos: Array<{ identity: string; payload: string }>; keys: Array<{ from: string; payload: string }> }>;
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

export interface SenderKeysOptions {
  meetingKey: string;
  meetingId: string;
  identity: string;
  transport: RelayTransport;
  sink: KeySink;
  /** The security code, or null while someone in the call is not yet announced. */
  onCode(code: string | null): void;
  /** A participant announced itself with a different meeting key (a wrong or old link). */
  onWrongKey(identity: string): void;
}

export class SenderKeys {
  private session!: SessionKeys;
  private me!: Peer;
  private macKey!: CryptoKey;
  private epoch = 0;
  private current = new Uint8Array(0);
  private present = new Set<string>();
  private readonly peers = new Map<string, Peer>();
  private readonly sent = new Map<string, string>(); // identity -> `${sid}:${epoch}` last handed over
  private readonly seen = new Map<string, string>(); // identity -> `${sid}:${epoch}` last applied
  private readonly wrongKey = new Set<string>();
  /** A newcomer gets no sender key older than the one made after they arrived (they must not open what came before). */
  private readonly minEpoch = new Map<string, number>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private rekeyTimer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private again = false;
  private lastFailureFetch = 0;
  private started = false;
  private disposed = false;
  private code: string | null | undefined;

  constructor(private readonly o: SenderKeysOptions) {}

  /** Before connecting: the session key pair and the first sender key, already in use, so no frame leaves unencrypted. */
  async init(): Promise<void> {
    this.session = await newSession();
    this.me = { id: this.o.identity, pub: this.session.pub, sid: this.session.sid };
    this.macKey = await helloKey(this.o.meetingKey);
    this.epoch = 1;
    this.current = crypto.getRandomValues(new Uint8Array(SENDER_KEY_BYTES));
    await this.o.sink.setKey(this.me.id, this.current, this.epoch % KEYRING);
  }

  /** Once connected: announce this session and fetch what the others announced and sent. */
  async start(presentIdentities: Iterable<string>): Promise<void> {
    this.present = new Set([...presentIdentities].filter((id) => id !== this.me.id));
    this.started = true;
    await this.o.transport.putHello(JSON.stringify(await makeHello(this.macKey, this.o.meetingId, this.me.id, this.session)));
    this.burst();
    this.poll();
    await this.refresh();
  }

  /** The remote participants now in the room; a change means someone joined or left, so a new sender key follows. */
  setPresent(presentIdentities: Iterable<string>): void {
    const next = new Set([...presentIdentities].filter((id) => id !== this.me?.id));
    const changed = next.size !== this.present.size || [...next].some((id) => !this.present.has(id));
    for (const id of next) if (!this.present.has(id) && this.started) this.minEpoch.set(id, this.epoch + 1);
    for (const id of this.present) if (!next.has(id)) this.minEpoch.delete(id);
    this.present = next;
    if (!changed || !this.started || this.disposed) return;
    clearTimeout(this.rekeyTimer);
    this.rekeyTimer = setTimeout(() => void this.rekey(), REKEY_DEBOUNCE_MS);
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
  }

  /** For tests and diagnostics: the epoch of the sender key in use or about to be. */
  get currentEpoch(): number {
    return this.epoch;
  }

  private later(ms: number, fn: () => void): void {
    const t = setTimeout(() => {
      this.timers.delete(t);
      if (!this.disposed) fn();
    }, ms);
    this.timers.add(t);
  }

  private burst(): void {
    for (const ms of FETCH_BURST_MS) this.later(ms, () => void this.refresh());
  }

  private poll(): void {
    this.later(POLL_MS, () => {
      void this.refresh();
      this.poll();
    });
  }

  private async rekey(): Promise<void> {
    if (this.disposed) return;
    this.epoch += 1;
    this.current = crypto.getRandomValues(new Uint8Array(SENDER_KEY_BYTES));
    const epoch = this.epoch;
    const key = this.current;
    await this.handOver();
    // Switch only if no newer key replaced this one meanwhile.
    this.later(SWITCH_DELAY_MS, () => {
      if (this.epoch === epoch) void this.o.sink.setKey(this.me.id, key, epoch % KEYRING).catch(() => undefined);
    });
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
    const state = await this.o.transport.fetch();
    for (const h of state.hellos) {
      if (h.identity === this.me.id || !this.present.has(h.identity)) continue;
      const hello = await verifyHello(this.macKey, this.o.meetingId, h.identity, h.payload);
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
    for (const k of state.keys) {
      const from = this.peers.get(k.from);
      if (!from || !this.present.has(k.from)) continue;
      const opened = await unwrapSenderKey(this.o.meetingId, this.me, this.session.priv, from, k.payload);
      if (!opened) continue;
      const last = this.seen.get(k.from);
      const [lastSid, lastEpoch] = last ? [last.slice(0, last.lastIndexOf(':')), Number(last.slice(last.lastIndexOf(':') + 1))] : ['', 0];
      if (lastSid === from.sid && opened.epoch <= lastEpoch) continue; // an old copy: never go back to an earlier key
      await this.o.sink.setKey(k.from, opened.key, opened.epoch % KEYRING);
      this.seen.set(k.from, `${from.sid}:${opened.epoch}`);
    }
    await this.handOver();
    await this.publishCode();
  }

  /** Seals the current sender key for every announced participant in the room who does not have it yet. */
  private async handOver(): Promise<void> {
    const items: Array<{ to: string; payload: string }> = [];
    const marks: Array<[string, string]> = [];
    for (const id of this.present) {
      const peer = this.peers.get(id);
      if (!peer || this.epoch < (this.minEpoch.get(id) ?? 0)) continue;
      const mark = `${peer.sid}:${this.epoch}`;
      if (this.sent.get(id) === mark) continue;
      const w = await wrapSenderKey(this.o.meetingId, this.me, this.session.priv, peer, this.epoch, this.current);
      items.push({ to: id, payload: JSON.stringify(w) });
      marks.push([id, mark]);
    }
    if (items.length === 0 || this.disposed) return;
    await this.o.transport.putKeys(items);
    for (const [id, mark] of marks) this.sent.set(id, mark);
  }

  private async publishCode(): Promise<void> {
    const all = [...this.present];
    const code = all.every((id) => this.peers.has(id)) ? await securityCode([this.me, ...all.map((id) => this.peers.get(id)!)]) : null;
    if (code === this.code) return;
    this.code = code;
    this.o.onCode(code);
  }
}
