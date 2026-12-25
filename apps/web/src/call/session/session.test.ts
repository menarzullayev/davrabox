// @vitest-environment jsdom
// The session without any React: its timers end with it, and what the data channel brings is judged in one place.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ rooms: [] as Array<{ emit(e: string, ...a: unknown[]): boolean; disconnect: ReturnType<typeof import('vitest').vi.fn>; isE2EEEnabled: boolean }> }));

vi.mock('livekit-client', async () => {
  const { EventEmitter } = await import('node:events');
  class FakeParticipant extends EventEmitter {
    isSpeaking = false;
    attributes: Record<string, string> = {};
    constructor(public identity: string, public name: string, public isLocal = false) {
      super();
    }
    getTrackPublication() {
      return undefined;
    }
    setMicrophoneEnabled = vi.fn(async () => undefined);
    setCameraEnabled = vi.fn(async () => undefined);
    publishData = vi.fn(async () => undefined);
  }
  class Room extends EventEmitter {
    localParticipant = new FakeParticipant('me', 'Me', true);
    remoteParticipants = new Map<string, FakeParticipant>();
    metadata = '';
    isE2EEEnabled = false;
    connect = vi.fn(async () => undefined);
    prepareConnection = vi.fn(async () => undefined);
    disconnect = vi.fn(async () => undefined);
    constructor() {
      super();
      h.rooms.push(this as never);
    }
  }
  const e = (names: string[]) => Object.fromEntries(names.map((n) => [n, n[0]!.toLowerCase() + n.slice(1)]));
  return {
    Room,
    RoomEvent: e(['ParticipantConnected', 'ParticipantDisconnected', 'ParticipantNameChanged', 'ParticipantAttributesChanged', 'DataReceived', 'ActiveSpeakersChanged', 'ConnectionQualityChanged', 'Reconnecting', 'Reconnected', 'Disconnected', 'RoomMetadataChanged', 'LocalTrackPublished', 'LocalTrackUnpublished', 'ParticipantPermissionsChanged', 'TrackMuted', 'AudioPlaybackStatusChanged']),
    Track: { Source: { Camera: 'camera', Microphone: 'microphone', ScreenShare: 'screen_share', ScreenShareAudio: 'screen_share_audio' } },
    ConnectionQuality: { Excellent: 'excellent', Good: 'good', Poor: 'poor', Lost: 'lost' },
    VideoPresets: Object.fromEntries(['h180', 'h360', 'h720', 'h1080'].map((k) => [k, { resolution: { width: 1, height: Number(k.slice(1)) } }])),
    DisconnectReason: { CLIENT_INITIATED: 1 },
    Encryption_Type: { GCM: 1 },
    __FakeParticipant: FakeParticipant,
    __h: h,
  };
});
vi.mock('../../api', () => ({ api: { listRequests: vi.fn(async () => []) }, ApiError: class extends Error {} }));

import * as lk from 'livekit-client';
import { api } from '../../api';
import { CallSession, REQUESTS_POLL_MS, type SessionInputs } from './CallSession';

const Fake = (lk as unknown as { __FakeParticipant: new (id: string, name: string) => import('node:events').EventEmitter & { identity: string; name: string; attributes: Record<string, string> } }).__FakeParticipant;
const inputs = (over: Partial<SessionInputs> = {}): SessionInputs => ({ lang: 'en', guest: false, isHost: false, code: '123', meetingId: 'm', getToken: async () => 't', e2eeMeeting: false, e2eeKey: null, onLeave: vi.fn(), ...over });
const mk = (over: Partial<SessionInputs> = {}) => new CallSession({ attempt: '0.0', url: 'wss://x', token: 'tok', e2ee: null }, () => inputs(over));
const settle = async () => void (await vi.advanceTimersByTimeAsync(20));
const payload = (o: object) => new TextEncoder().encode(JSON.stringify(o));

beforeEach(() => {
  h.rooms.length = 0;
  vi.useFakeTimers();
  vi.mocked(api.listRequests).mockClear();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('CallSession timers', () => {
  it('the reaction timer and the "tell the latecomer about my hand" timer end with dispose', async () => {
    const s = mk();
    s.start();
    await settle();
    const r = h.rooms[0]!;
    const a = new Fake('a', 'Aziz');
    (r as unknown as { remoteParticipants: Map<string, unknown> }).remoteParticipants.set('a', a);
    s.store.patch({ myHand: true });
    r.emit('participantConnected', a); // schedules the hand message
    r.emit('dataReceived', payload({ t: 'react', e: '🎉' }), a);
    expect(s.state.reactions).toEqual({ a: '🎉' });
    expect(vi.getTimerCount()).toBe(2);
    s.dispose();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect((r as unknown as { localParticipant: { publishData: ReturnType<typeof vi.fn> } }).localParticipant.publishData).not.toHaveBeenCalled();
  });

  it('a reaction clears itself after a few seconds while the call runs', async () => {
    const s = mk();
    s.start();
    await settle();
    const a = new Fake('a', 'Aziz');
    h.rooms[0]!.emit('dataReceived', payload({ t: 'react', e: '👍' }), a);
    expect(s.state.reactions).toEqual({ a: '👍' });
    await vi.advanceTimersByTimeAsync(3_600);
    expect(s.state.reactions).toEqual({});
    s.dispose();
  });

  it('the waiting-list poll (managers only) is every REQUESTS_POLL_MS and stops with dispose', async () => {
    const s = mk({ isHost: true });
    s.start();
    await settle();
    expect(s.state.role).toBe('host');
    expect(api.listRequests).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(REQUESTS_POLL_MS + 10);
    expect(api.listRequests).toHaveBeenCalledTimes(2);
    s.dispose();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(REQUESTS_POLL_MS * 3);
    expect(api.listRequests).toHaveBeenCalledTimes(2);
  });

  it('a plain member and a guest never ask for the waiting list', async () => {
    for (const over of [{}, { guest: true, isHost: false }]) {
      const s = mk(over);
      s.start();
      await settle();
      await vi.advanceTimersByTimeAsync(REQUESTS_POLL_MS * 3);
      s.dispose();
    }
    expect(api.listRequests).not.toHaveBeenCalled();
  });

  it('dispose twice, and a start after dispose, do nothing', async () => {
    const s = mk();
    s.dispose();
    s.start();
    expect(h.rooms).toHaveLength(0);
    s.dispose();
  });
});

describe('a microphone or camera that goes off by itself', () => {
  const publish = async (source: string) => {
    const s = mk();
    s.start();
    await settle();
    const r = h.rooms[0]! as unknown as import('node:events').EventEmitter & { localParticipant: unknown };
    const track = new Fake('t', 't');
    const pub = { source, track };
    r.emit('localTrackPublished', pub);
    return { s, track, mute: () => r.emit('trackMuted', pub, r.localParticipant) };
  };

  it('an unplugged device is not blamed on the host', async () => {
    for (const [source, text] of [['microphone', 'The microphone was disconnected'], ['camera', 'The camera was disconnected']] as const) {
      const { s, track, mute } = await publish(source);
      track.emit('ended');
      mute();
      expect(s.state.notice).toContain(text);
      s.dispose();
      h.rooms.length = 0;
    }
  });

  it('a mute by the host still says so, also after a device was replaced; an own switch says nothing', async () => {
    const { s, track, mute } = await publish('microphone');
    track.emit('ended');
    track.emit('restarted');
    s.inflight.add('mic');
    mute();
    expect(s.state.notice).toBeNull();
    s.inflight.delete('mic');
    s.inflight.add('cam'); // the camera being switched does not hide the host's mute of the microphone
    mute();
    expect(s.state.notice).toBe('The host muted your microphone');
    s.dispose();
  });
});

describe('CallSession reads the current inputs when something happens (no stale copy)', () => {
  it('the language of a notice is the one at that moment', async () => {
    let lang: SessionInputs['lang'] = 'en';
    const s = new CallSession({ attempt: '0.0', url: 'wss://x', token: 'tok', e2ee: null }, () => inputs({ lang }));
    s.start();
    await settle();
    const r = h.rooms[0]!;
    const a = new Fake('mgr', 'Host');
    a.attributes = { role: 'host' };
    s.store.patch({ myHand: true });
    r.emit('dataReceived', payload({ t: 'ctl', op: 'hand-down' }), a);
    const en = s.state.notice;
    lang = 'ru';
    s.store.patch({ myHand: true, notice: null });
    r.emit('dataReceived', payload({ t: 'ctl', op: 'hand-down' }), a);
    expect(en).toBeTruthy();
    expect(s.state.notice).toBeTruthy();
    expect(s.state.notice).not.toBe(en);
    s.dispose();
  });
});

describe('CallSession data channel: one gate', () => {
  it('drops a message that did not arrive encrypted in an encrypted room, and keeps it in a plain one', async () => {
    const s = mk();
    s.start();
    await settle();
    const r = h.rooms[0]!;
    const a = new Fake('a', 'Aziz');
    const chat = payload({ t: 'chat', text: 'hello', i: '11111111-1111-4111-8111-111111111111' });
    r.isE2EEEnabled = true;
    r.emit('dataReceived', chat, a, undefined, 'chat', undefined); // plaintext in an encrypted meeting
    expect(s.state.lines).toHaveLength(0);
    r.emit('dataReceived', chat, a, undefined, 'chat', 1); // GCM
    expect(s.state.lines.map((l) => l.text)).toEqual(['hello']);
    r.emit('dataReceived', chat, a, undefined, 'chat', 1); // the same message again (live copy and history copy): shown once
    expect(s.state.lines).toHaveLength(1);
    r.emit('dataReceived', chat, undefined, undefined, 'chat', 1); // no verified sender
    expect(s.state.lines).toHaveLength(1);
    s.dispose();
  });

  it('host-only requests are obeyed only from a sender whose server-written role is host or co-host', async () => {
    const s = mk();
    s.start();
    await settle();
    const r = h.rooms[0]!;
    const member = new Fake('m', 'Member');
    const host = new Fake('h', 'Host');
    host.attributes = { role: 'cohost' };
    r.emit('dataReceived', payload({ t: 'ctl', op: 'unmute' }), member);
    expect(s.state.askUnmute).toBe(false);
    r.emit('dataReceived', payload({ t: 'ctl', op: 'unmute' }), host);
    expect(s.state.askUnmute).toBe(true);
    s.dispose();
  });
});
