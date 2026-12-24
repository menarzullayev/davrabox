// LiveKit end-to-end encryption wiring for one meeting (stage 2: a sender key per participant, decision 185).
//
// Verified against the installed livekit-client (2.26.3), not memory:
//  - `BaseKeyProvider` with `sharedKey: false` keeps a keyring per participant identity (16 slots); a key is set with
//    `onSetEncryptionKey(material, identity, index)`. Frames carry the slot index, so a receiver holding both the previous and
//    the new key opens frames sent either side of a key change. `failureTolerance: -1` keeps a key valid when frames fail
//    because the sender's newest key has not arrived yet (that is normal for a moment after a join or a leave).
//  - The E2EE worker `livekit-client/e2ee-worker` encrypts frames (insertable streams / RTCRtpScriptTransform, AES-GCM) and,
//    with the `encryption` room option (not the deprecated `e2ee` one), data-channel messages with the sender's own key.
//  - Key material is imported as HKDF from 32 random bytes (`createKeyMaterialFromBuffer`); no password stretching.
import { BaseKeyProvider, createKeyMaterialFromBuffer, RoomEvent, type Participant, type RemoteParticipant, type Room, type RoomOptions } from 'livekit-client';
import E2EEWorker from 'livekit-client/e2ee-worker?worker';
import { keyToBytes } from './keys';
import type { GroupKey } from './group-keys';
import { KEYRING, SenderKeys, type RelayTransport } from './sender-keys';

/** A key provider holding one key per participant, set by `SenderKeys`. */
export class SenderKeyProvider extends BaseKeyProvider {
  constructor() {
    super({ sharedKey: false, ratchetWindowSize: 0, failureTolerance: -1, keyringSize: KEYRING });
  }

  async setParticipantKey(identity: string, key: Uint8Array, index: number): Promise<void> {
    const material = await createKeyMaterialFromBuffer(key.buffer.slice(key.byteOffset, key.byteOffset + key.byteLength) as ArrayBuffer);
    this.onSetEncryptionKey(material, identity, index);
  }
}

export interface KeyExchange {
  /** This participant's identity in the room (the media token's subject). */
  identity: string;
  meetingId: string;
  relay: RelayTransport;
  onCode(code: string | null): void;
  onWrongKey(identity: string): void;
  onTrouble?(why: 'signed-out' | 'network' | null): void;
  /** Automatic meetings: the history keys (see group-keys.ts). */
  group?: { initial: readonly GroupKey[]; onChange(ring: GroupKey[]): void };
}

export interface E2eeSetup {
  /** Spread into `new Room({...})`. */
  options: Pick<RoomOptions, 'encryption'>;
  keyProvider: SenderKeyProvider;
  worker: Worker;
  /** Before connecting: this session's key pair and its first sender key, in use before any track is published. */
  installKey(x: KeyExchange): Promise<void>;
  /** Once connected: announce this session, exchange sender keys and re-key whenever someone joins or leaves. */
  attach(room: Room): void;
  /** Stops the key exchange and the worker. Safe to call more than once. */
  dispose(): void;
}

/**
 * Builds the room options for an E2EE meeting from the meeting key (the link), or from
 * null for an automatically encrypted one, where the browsers exchange everything themselves. The worker is a same-origin module worker
 * emitted by Vite (`worker-src 'self' blob:` in the CSP); it is never loaded from another origin.
 */
export function createE2eeRoomOptions(key: string | null, makeWorker: () => Worker = () => new E2EEWorker()): E2eeSetup {
  if (key !== null) keyToBytes(key); // throws on anything that is not a valid key: no silent fallback to "no encryption"
  const worker = makeWorker();
  const keyProvider = new SenderKeyProvider();
  let keys: SenderKeys | null = null;
  let disposed = false;
  return {
    options: { encryption: { keyProvider, worker } },
    keyProvider,
    worker,
    async installKey(x) {
      keys = new SenderKeys({ meetingKey: key, meetingId: x.meetingId, identity: x.identity, transport: x.relay, sink: { setKey: (id, k, i) => keyProvider.setParticipantKey(id, k, i) }, onCode: x.onCode, onWrongKey: x.onWrongKey, onTrouble: x.onTrouble, ...(x.group ? { group: x.group } : {}) });
      await keys.init();
    },
    attach(room) {
      const k = keys;
      if (!k) throw new Error('installKey first');
      const remotes = () => Array.from(room.remoteParticipants.values(), (p: RemoteParticipant) => p.identity);
      room
        .on(RoomEvent.ParticipantConnected, () => k.setPresent(remotes()))
        .on(RoomEvent.ParticipantDisconnected, () => k.setPresent(remotes()))
        .on(RoomEvent.EncryptionError, (_e: Error, _p?: Participant) => k.onDecryptFailure());
      void k.start(remotes()).catch(() => undefined);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      keys?.dispose();
      worker.terminate();
    },
  };
}

/** The participant identity a LiveKit access token was issued for (its `sub`), or null. */
export function tokenIdentity(token: string): string | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { sub?: unknown };
    return typeof json.sub === 'string' && json.sub.length > 0 ? json.sub : null;
  } catch {
    return null;
  }
}
