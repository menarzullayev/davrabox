// @vitest-environment jsdom
// The real Call with a fake LiveKit room and CallView replaced by a probe: what Call hands the presentational layer stays the
// same object across unrelated re-renders (so memoised tiles and the device block do not redo their work), and a person who
// rejoins under the same identity gets fresh live media.
import { act, cleanup, render } from '@testing-library/react';
import { isValidElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ rooms: [] as unknown[], props: [] as Array<Record<string, unknown>> }));

vi.mock('livekit-client', async () => {
  const { EventEmitter } = await import('node:events');
  let n = 0;
  class FakeParticipant extends EventEmitter {
    isSpeaking = false;
    attributes: Record<string, string> = {};
    sid = `PA_${++n}`;
    constructor(public identity: string, public name: string, public isLocal = false) {
      super();
    }
    getTrackPublication() {
      return undefined;
    }
    setMicrophoneEnabled = vi.fn(async () => undefined);
    setCameraEnabled = vi.fn(async () => undefined);
    setScreenShareEnabled = vi.fn(async () => undefined);
    publishTrack = vi.fn(async () => undefined);
    publishData = vi.fn(async () => undefined);
  }
  class Room extends EventEmitter {
    localParticipant = new FakeParticipant('me', 'Nodir Aliyev', true);
    remoteParticipants = new Map<string, FakeParticipant>();
    metadata = '';
    connect = vi.fn(async () => undefined);
    prepareConnection = vi.fn(async () => undefined);
    disconnect = vi.fn(async () => undefined);
    switchActiveDevice = vi.fn(async () => true);
    getActiveDevice = vi.fn(() => undefined);
    constructor() {
      super();
      h.rooms.push(this);
    }
  }
  return {
    Room,
    RoomEvent: {
      ParticipantConnected: 'participantConnected',
      ParticipantDisconnected: 'participantDisconnected',
      DataReceived: 'dataReceived',
      ActiveSpeakersChanged: 'activeSpeakersChanged',
      ConnectionQualityChanged: 'connectionQualityChanged',
      Reconnecting: 'reconnecting',
      Reconnected: 'reconnected',
      Disconnected: 'disconnected',
      RoomMetadataChanged: 'roomMetadataChanged',
      ParticipantAttributesChanged: 'participantAttributesChanged',
      LocalTrackPublished: 'localTrackPublished',
      LocalTrackUnpublished: 'localTrackUnpublished',
    },
    Track: { Source: { Camera: 'camera', Microphone: 'microphone', ScreenShare: 'screen_share', ScreenShareAudio: 'screen_share_audio' } },
    ConnectionQuality: { Excellent: 'excellent', Good: 'good', Poor: 'poor', Lost: 'lost', Unknown: 'unknown' },
    VideoPresets: Object.fromEntries(['h180', 'h360', 'h720', 'h1080'].map((k) => [k, { resolution: { width: 1, height: Number(k.slice(1)) } }])),
    __FakeParticipant: FakeParticipant,
    DisconnectReason: { CLIENT_INITIATED: 1, ROOM_DELETED: 5 },
  };
});
vi.mock('@livekit/track-processors', () => ({ BackgroundProcessor: vi.fn(), supportsBackgroundProcessors: () => false }));
vi.mock('./api', () => ({
  ApiError: class extends Error {},
  api: {
    me: vi.fn(async () => ({ role: 'host' })),
    listRequests: vi.fn(async () => []),
    cohosts: vi.fn(async () => []),
    localRecording: vi.fn(async (_t: string, _c: string, state: string) => ({ state })),
    downloadFile: vi.fn(async () => new Blob(['x'])),
  },
}));
vi.mock('./call/CallView', () => ({
  CallView: (p: Record<string, unknown>) => {
    h.props.push(p);
    return null;
  },
}));

import * as lk from 'livekit-client';
import { api } from './api';
import { Call } from './Call';
import type { ParticipantView } from './call/types';

type FakeP = import('node:events').EventEmitter & { identity: string; sid: string };
const Fake = (lk as unknown as { __FakeParticipant: new (id: string, name: string) => FakeP }).__FakeParticipant;
const join = { status: 'joined' as const, token: 'tok', url: 'wss://x', meetingId: 'm', title: 'Weekly sync', isHost: true };
const flush = async () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const last = () => h.props[h.props.length - 1]!;
const room = () => h.rooms[h.rooms.length - 1] as import('node:events').EventEmitter & { remoteParticipants: Map<string, FakeP> };

beforeEach(() => {
  h.rooms.length = 0;
  h.props.length = 0;
  localStorage.clear();
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function mounted() {
  render(<Call join={join} code="12345678901" getToken={async () => 'jwt'} lang="en" onLeave={vi.fn()} />);
  await flush();
  await flush();
}

describe('Call hands stable props to the call screen', () => {
  it('the host actions and the device control are the same objects after an unrelated re-render', async () => {
    await mounted();
    const before = last();
    expect(before['manage']).toBeTruthy();
    expect(before['devices']).toBeTruthy();
    const renders = h.props.length;
    const onDraft = (before['chat'] as { onDraft(v: string): void }).onDraft;
    act(() => onDraft('hello')); // a keystroke in the chat box re-renders Call
    expect(h.props.length).toBeGreaterThan(renders);
    expect(last()['manage']).toBe(before['manage']);
    expect(last()['devices']).toBe(before['devices']);
  });

  it('chat pictures are downloaded once per call', async () => {
    await mounted();
    const fetchBlob = (last()['chat'] as { fetchBlob(f: { id: string; name: string }): Promise<Blob> }).fetchBlob;
    const a = await fetchBlob({ id: 'f1', name: 'a.png' });
    const b = await fetchBlob({ id: 'f1', name: 'a.png' });
    expect(a).toBe(b);
    expect(vi.mocked(api.downloadFile)).toHaveBeenCalledTimes(1);
  });

  it('someone who rejoins under the same identity gets new live media (keyed by the LiveKit sid)', async () => {
    await mounted();
    const r = room();
    const first = new Fake('a', 'Aziz Karimov');
    act(() => {
      r.remoteParticipants.set('a', first);
      r.emit('participantConnected', first);
    });
    const media = () => {
      const p = last();
      const view = (p['participants'] as ParticipantView[]).find((v) => v.id === 'a')!;
      const el = (p['renderMedia'] as (k: 'camera', v: ParticipantView) => ReactElement | null)('camera', view);
      return { view, key: isValidElement(el) ? el.key : null };
    };
    const one = media();
    expect(one.view.sid).toBe(first.sid);
    expect(one.key).toBe(first.sid);
    const again = new Fake('a', 'Aziz Karimov');
    act(() => {
      r.remoteParticipants.delete('a');
      r.emit('participantDisconnected', first);
      r.remoteParticipants.set('a', again);
      r.emit('participantConnected', again);
    });
    const two = media();
    expect(two.view).not.toBe(one.view); // the memoised tile re-renders
    expect(two.key).toBe(again.sid);
    expect(two.key).not.toBe(one.key);
  });
});
