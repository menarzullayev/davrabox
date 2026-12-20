// @vitest-environment jsdom
// The E2EE room options, against the REAL installed livekit-client (only the Worker is faked): the options use the
// `encryption` slot (data channel encryption stays on), keys are per participant (stage 2), an invalid key throws instead
// of producing a room without encryption, and the SDK really turns data-channel encryption on.
import { Room } from 'livekit-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createE2eeRoomOptions, SenderKeyProvider, tokenIdentity } from './provider';
import { generateMeetingKey } from './keys';

vi.mock('livekit-client/e2ee-worker?worker', () => ({
  default: class FakeWorker {
    postMessage = vi.fn();
    terminate = vi.fn();
    addEventListener = vi.fn();
    removeEventListener = vi.fn();
    onmessage: unknown = null;
    onerror: unknown = null;
  },
}));

const fakeWorker = () => new (class { postMessage = vi.fn(); terminate = vi.fn(); addEventListener = vi.fn(); removeEventListener = vi.fn(); onmessage: unknown = null; onerror: unknown = null; })() as unknown as Worker;

const relay = () => ({ putHello: vi.fn(async (_payload: string) => undefined), putKeys: vi.fn(async () => undefined), fetch: vi.fn(async () => ({ hellos: [], keys: [] })) });
const exchange = (identity = 'me') => ({ identity, meetingId: 'm1', relay: relay(), onCode: vi.fn(), onWrongKey: vi.fn() });

describe('createE2eeRoomOptions', () => {
  it('returns the `encryption` option, never the deprecated `e2ee` (which would switch data-channel encryption off)', () => {
    const s = createE2eeRoomOptions(generateMeetingKey(), fakeWorker);
    expect(Object.keys(s.options)).toEqual(['encryption']);
    expect('e2ee' in s.options).toBe(false);
  });

  it('throws on an invalid key instead of building a room that would run unencrypted', () => {
    for (const bad of ['', 'abc', 'A'.repeat(44), '+'.repeat(43)]) expect(() => createE2eeRoomOptions(bad, fakeWorker), bad).toThrow();
  });

  it('keeps a key per participant (stage 2), never one shared key, and never gives up a key on failed frames', () => {
    const s = createE2eeRoomOptions(generateMeetingKey(), fakeWorker);
    expect(s.keyProvider).toBeInstanceOf(SenderKeyProvider);
    expect(s.keyProvider.getOptions()).toMatchObject({ sharedKey: false, failureTolerance: -1, ratchetWindowSize: 0, keyringSize: 16 });
  });

  it('installs this participant\'s own first sender key (real WebCrypto) before connecting; the meeting key itself is not a media key', async () => {
    const key = generateMeetingKey();
    const s = createE2eeRoomOptions(key, fakeWorker);
    await s.installKey(exchange('alice'));
    const keys = s.keyProvider.getKeys();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ participantIdentity: 'alice', keyIndex: 1 });
  });

  it('attach needs installKey first, then announces this session through the relay', async () => {
    const s = createE2eeRoomOptions(generateMeetingKey(), fakeWorker);
    const fakeRoom = { remoteParticipants: new Map(), on() { return this; } } as never;
    expect(() => s.attach(fakeRoom)).toThrow();
    const x = exchange('alice');
    await s.installKey(x);
    s.attach(fakeRoom);
    await vi.waitFor(() => expect(x.relay.putHello).toHaveBeenCalledTimes(1));
    expect(JSON.parse(x.relay.putHello.mock.calls[0]![0])).toMatchObject({ v: 2, id: 'alice' });
    s.dispose();
  });

  it('terminates the worker once, however often dispose is called', () => {
    const s = createE2eeRoomOptions(generateMeetingKey(), fakeWorker);
    s.dispose();
    s.dispose();
    expect((s.worker.terminate as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
  });

  it('the default worker factory builds the bundled E2EE worker', () => {
    const s = createE2eeRoomOptions(generateMeetingKey());
    expect(typeof s.worker.postMessage).toBe('function');
  });
});

describe('tokenIdentity', () => {
  const jwt = (payload: object) => `h.${btoa(JSON.stringify(payload)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')}.s`;
  it('reads the subject of a LiveKit access token, and nothing else', () => {
    expect(tokenIdentity(jwt({ sub: 'guest:abc', video: { room: 'r' } }))).toBe('guest:abc');
    expect(tokenIdentity(jwt({ video: {} }))).toBeNull();
    expect(tokenIdentity('not-a-token')).toBeNull();
  });
});

describe('what the installed SDK does with those options', () => {
  // jsdom has no WebRTC: pretend the browser can transform encoded frames, as every supported browser can.
  beforeEach(() => vi.stubGlobal('RTCRtpScriptTransform', class {}));
  afterEach(() => vi.unstubAllGlobals());
  type Mgr = { dataChannelEncryptionEnabled: boolean };
  const managerOf = (room: Room) => (room.engine as unknown as { e2eeManager: Mgr | undefined }).e2eeManager;

  it('`encryption` enables data-channel encryption (chat and reactions are encrypted), the deprecated `e2ee` does not', () => {
    const s = createE2eeRoomOptions(generateMeetingKey(), fakeWorker);
    const withEncryption = new Room({ ...s.options });
    expect(managerOf(withEncryption)?.dataChannelEncryptionEnabled).toBe(true);

    const legacy = new Room({ e2ee: s.options.encryption as never });
    expect(managerOf(legacy)?.dataChannelEncryptionEnabled).toBe(false);
  });

  it('a browser that cannot transform encoded frames makes Room throw: the caller must show a message, never fall back to plaintext', () => {
    vi.unstubAllGlobals();
    expect(() => new Room({ ...createE2eeRoomOptions(generateMeetingKey(), fakeWorker).options })).toThrow(/unsupported browser/);
  });

  it('exposes setE2EEEnabled on the room', () => {
    const room = new Room({ ...createE2eeRoomOptions(generateMeetingKey(), fakeWorker).options });
    expect(typeof (room as unknown as { setE2EEEnabled: unknown }).setE2EEEnabled).toBe('function');
  });
});
