// @vitest-environment jsdom
// The real Call component with a fake LiveKit room: lifecycle (including the React StrictMode guard), participants,
// data-channel signals (chat, hand, reaction), role handling and host actions are wired into the new call screen.
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const rooms: Array<{ emit(e: string, ...a: unknown[]): boolean; connect: ReturnType<typeof import('vitest').vi.fn>; disconnect: ReturnType<typeof import('vitest').vi.fn>; localParticipant: unknown; remoteParticipants: Map<string, unknown> }> = [];
  return { rooms, failConnect: false, failMedia: false, failScreenAudio: false, roomMetadata: '', localRole: '' };
});

vi.mock('livekit-client', async () => {
  const { EventEmitter } = await import('node:events');
  class FakeParticipant extends EventEmitter {
    isSpeaking = false;
    /** The server-written participant attributes (the role is what the call screen follows). */
    attributes: Record<string, string> = {};
    constructor(public identity: string, public name: string, public isLocal = false) {
      super();
    }
    getTrackPublication() {
      return undefined;
    }
    setMicrophoneEnabled = vi.fn(async () => {
      if (h.failMedia) throw new Error('denied');
    });
    setCameraEnabled = vi.fn(async () => undefined);
    setScreenShareEnabled = vi.fn(async () => undefined);
    publishTrack = vi.fn(async (_t: unknown, o?: { name?: string }) => {
      if (o?.name === 'screen-audio' && h.failScreenAudio) throw new Error('not allowed');
    });
    publishData = vi.fn(async () => undefined);
  }
  class Room extends EventEmitter {
    localParticipant = new FakeParticipant('me', 'Nodir Aliyev', true);
    remoteParticipants = new Map<string, FakeParticipant>();
    metadata = h.roomMetadata;
    connect = vi.fn(async () => {
      if (h.failConnect) throw new Error('no');
    });
    prepareConnection = vi.fn(async () => undefined);
    disconnect = vi.fn(async () => undefined);
    constructor() {
      super();
      if (h.localRole) this.localParticipant.attributes = { role: h.localRole };
      h.rooms.push(this as never);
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
    listRequests: vi.fn(async () => [{ id: 'r1', user_id: 'u', display_name: 'Nargiza Boboqulova', email: 'n@x.uz' }]),
    cohosts: vi.fn(async () => []),
    decide: vi.fn(async () => ({ status: 'ok' })),
    mute: vi.fn(async () => ({ muted: 1 })),
    remove: vi.fn(async () => ({ removed: true })),
    setCohost: vi.fn(async () => ({ cohost: true })),
    lock: vi.fn(async (_t: string, _c: string, locked: boolean) => ({ locked })),
    endMeeting: vi.fn(async () => ({ ended: true })),
    uploadFile: vi.fn(),
    downloadFile: vi.fn(),
    localRecording: vi.fn(async (_t: string, _c: string, state: string) => ({ state })),
    recordings: vi.fn(async () => []),
    downloadRecording: vi.fn(),
  },
}));

import * as lk from 'livekit-client';
import { api } from './api';
import { Call } from './Call';
import { encode } from './signals';
import { pickOption } from './ui/testing';
import { handleBack, resetBackForTests } from './platform/back';
import { FakeRecorder, stubMedia } from './call/local-recording/test-stubs';

const Fake = (lk as unknown as { __FakeParticipant: new (id: string, name: string) => import('node:events').EventEmitter & { identity: string; name: string; publishData: ReturnType<typeof vi.fn> } }).__FakeParticipant;
const join = { status: 'joined' as const, token: 'tok', url: 'wss://x', meetingId: 'm', title: 'Weekly sync', isHost: true };
const flush = async () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => {
  h.rooms.length = 0;
  h.failConnect = false;
  h.failMedia = false;
  h.failScreenAudio = false;
  h.roomMetadata = '';
  h.localRole = '';
  localStorage.clear();
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 1280, bottom: 560, width: 1280, height: 560, toJSON: () => ({}) });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: /min-width: 1180px/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(onLeave = vi.fn(), strict = false) {
  const el = <Call join={join} code="12345678901" getToken={async () => 'jwt'} lang="en" onLeave={onLeave} />;
  render(strict ? <StrictMode>{el}</StrictMode> : el);
  return onLeave;
}
const room = () => h.rooms[h.rooms.length - 1]!;
const lkRoom = () => room() as unknown as import('node:events').EventEmitter & { remoteParticipants: Map<string, unknown>; localParticipant: { publishData: ReturnType<typeof vi.fn> } };

describe('Call: initial microphone state (guests choose it on the pre-join screen)', () => {
  const mountWith = (media: { mic: boolean; cam: boolean }) => render(<Call join={join} code="12345678901" guest initialMedia={media} getToken={async () => 'jwt'} lang="en" onLeave={vi.fn()} />);

  it('a microphone switched off before joining starts muted: the button and the room agree, and it is never switched on', async () => {
    mountWith({ mic: false, cam: true });
    expect(screen.getByTestId('mic').hasAttribute('data-off')).toBe(true);
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    const p = lkRoom().localParticipant as unknown as { setMicrophoneEnabled: ReturnType<typeof vi.fn>; setCameraEnabled: ReturnType<typeof vi.fn> };
    expect(p.setMicrophoneEnabled.mock.calls).toEqual([[false]]);
    expect(p.setCameraEnabled.mock.calls).toEqual([[true]]);
    expect(screen.getByTestId('mic').hasAttribute('data-off')).toBe(true);
    expect(screen.getByTestId('mic').textContent).toMatch(/turn on/);
  });

  it('a microphone switched on before joining starts live', async () => {
    mountWith({ mic: true, cam: false });
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    const p = lkRoom().localParticipant as unknown as { setMicrophoneEnabled: ReturnType<typeof vi.fn> };
    expect(p.setMicrophoneEnabled.mock.calls).toEqual([[true]]);
    expect(screen.getByTestId('mic').hasAttribute('data-off')).toBe(false);
    expect(screen.getByTestId('mic').textContent).toMatch(/turn off/);
  });

  it('when the microphone cannot be opened its button shows muted, the person is told why, and the camera still starts', async () => {
    h.failMedia = true;
    mountWith({ mic: true, cam: true });
    await flush();
    await waitFor(() => expect(screen.getByTestId('mic').hasAttribute('data-off')).toBe(true));
    expect(screen.getByTestId('cam').hasAttribute('data-off')).toBe(false);
    expect(document.body.textContent).toMatch(/camera|microphone/i);
  });
});

describe('Call and the Android Back button', () => {
  beforeEach(() => resetBackForTests());
  const back = (): boolean => {
    let handled = false;
    act(() => {
      handled = handleBack();
    });
    return handled;
  };

  it('with nothing open Back asks before leaving; Stay keeps the call, Leave ends it', async () => {
    const onLeave = mount();
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    expect(back()).toBe(true);
    expect(screen.getByRole('dialog', { name: 'Leave the meeting?' })).toBeTruthy();
    expect(onLeave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('leave-stay'));
    expect(screen.queryByRole('dialog', { name: 'Leave the meeting?' })).toBeNull();
    expect(onLeave).not.toHaveBeenCalled();
    expect(back()).toBe(true);
    fireEvent.click(screen.getByTestId('leave-confirm'));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('the host Leave button asks: stay, leave (others carry on) or end the meeting for everyone', async () => {
    const onLeave = mount();
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    fireEvent.click(screen.getByTestId('leave'));
    expect(onLeave).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Leave the meeting?' }).textContent).toContain('end the meeting for everyone');
    fireEvent.click(screen.getByTestId('end-for-all'));
    const { api } = await import('./api');
    await waitFor(() => expect(onLeave).toHaveBeenCalledTimes(1));
    expect(api.endMeeting).toHaveBeenCalledWith(expect.any(String), expect.any(String));
  });

  it('Back closes the open chat panel first, then the next press asks about leaving', async () => {
    const onLeave = mount();
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    fireEvent.click(screen.getByTestId('chat-toggle'));
    expect(screen.queryByTestId('chat-panel')).not.toBeNull();
    expect(back()).toBe(true);
    expect(screen.queryByTestId('chat-panel')).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Leave the meeting?' })).toBeNull();
    expect(back()).toBe(true);
    expect(screen.getByRole('dialog', { name: 'Leave the meeting?' })).toBeTruthy();
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('Back closes an open menu before anything else', async () => {
    mount();
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    fireEvent.click(screen.getByTestId('more'));
    expect(screen.queryByTestId('noise')).not.toBeNull();
    expect(back()).toBe(true);
    expect(screen.queryByTestId('noise')).toBeNull();
    expect(screen.queryByRole('dialog', { name: 'Leave the meeting?' })).toBeNull();
  });
});

describe('Call with a fake room', () => {
  it('connects once, shows the connecting ring first and then the local tile with the host controls', async () => {
    mount();
    expect(document.querySelector('.dv-connecting')).toBeTruthy();
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    expect(room().connect).toHaveBeenCalledWith('wss://x', 'tok', undefined);
    expect(document.querySelectorAll('.grid .tile[data-identity]')).toHaveLength(1);
    expect(screen.getByTestId('lock')).toBeTruthy(); // host tools, no role badge
    expect(screen.getByTestId('count').textContent).toBe('1');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Weekly sync');
  });

  it('uses the relay (firewall) mode from the browser storage', async () => {
    localStorage.setItem('relayMode', '1');
    mount();
    await flush();
    expect(room().connect).toHaveBeenCalledWith('wss://x', 'tok', { rtcConfig: { iceTransportPolicy: 'relay' } });
    fireEvent.click(screen.getByTestId('more'));
    expect(screen.getByTestId('firewall-info').textContent).toContain('On');
  });

  it('under StrictMode only the disconnect of the current room leaves the call', async () => {
    const onLeave = mount(vi.fn(), true);
    await flush();
    expect(h.rooms.length).toBe(2); // mounted, unmounted, mounted again
    act(() => void h.rooms[0]!.emit('disconnected'));
    expect(onLeave).not.toHaveBeenCalled();
    act(() => void h.rooms[1]!.emit('disconnected'));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it('a room closed by the host tells the screen behind that the meeting was ended; leaving on purpose says nothing', async () => {
    const onLeave = mount();
    await flush();
    act(() => void room().emit('disconnected', 5));
    expect(onLeave).toHaveBeenCalledWith({ notice: 'meetingEndedByHost' });
    cleanup();
    const again = mount();
    await flush();
    act(() => void room().emit('disconnected', 1));
    expect(again).toHaveBeenCalledWith({ notice: null });
  });

  it('adds and removes participants as tiles and keeps join order (yourself first)', async () => {
    mount();
    await flush();
    const r = lkRoom();
    const a = new Fake('a', 'Aziz Karimov');
    const b = new Fake('b', 'Dilnoza Yusupova');
    act(() => {
      r.remoteParticipants.set('a', a);
      r.remoteParticipants.set('b', b);
      r.emit('participantConnected', a);
      r.emit('participantConnected', b);
    });
    expect(Array.from(document.querySelectorAll<HTMLElement>('.grid .tile[data-identity]')).map((t) => t.dataset.identity)).toEqual(['me', 'a', 'b']);
    expect(screen.getByTestId('count').textContent).toBe('3');
    act(() => {
      r.remoteParticipants.delete('a');
      r.emit('participantDisconnected', a);
    });
    expect(Array.from(document.querySelectorAll<HTMLElement>('.grid .tile[data-identity]')).map((t) => t.dataset.identity)).toEqual(['me', 'b']);
  });

  it('features the last active speaker in the centre and keeps them there when everyone is silent', async () => {
    mount();
    await flush();
    const r = lkRoom();
    const a = new Fake('a', 'Aziz Karimov');
    const b = new Fake('b', 'Dilnoza Yusupova');
    act(() => {
      r.remoteParticipants.set('a', a);
      r.remoteParticipants.set('b', b);
      r.emit('participantConnected', a);
      r.emit('participantConnected', b);
    });
    expect((document.querySelector('.tile.featured') as HTMLElement).dataset.identity).toBe('a'); // first remote
    act(() => void r.emit('activeSpeakersChanged', [b]));
    expect((document.querySelector('.tile.featured') as HTMLElement).dataset.identity).toBe('b');
    act(() => void r.emit('activeSpeakersChanged', []));
    expect((document.querySelector('.tile.featured') as HTMLElement).dataset.identity).toBe('b');
  });

  it('handles chat signals: unread counter while closed, a literal line when open, private tag', async () => {
    mount();
    await flush();
    const r = lkRoom();
    const a = new Fake('a', 'Aziz Karimov');
    act(() => {
      r.remoteParticipants.set('a', a);
      r.emit('participantConnected', a);
    });
    act(() => void r.emit('dataReceived', encode({ t: 'chat', text: '<b>hello</b>' }), a, undefined, 'chat'));
    expect(screen.getByTestId('chat-toggle').textContent).toContain('(1)');
    fireEvent.click(screen.getByTestId('chat-toggle'));
    expect(screen.queryByTestId('chat-toggle')!.textContent).not.toContain('(1)');
    expect(screen.getAllByTestId('chat-line')).toHaveLength(1);
    expect(document.querySelector('.chat-text')!.textContent).toBe('<b>hello</b>');
    act(() => void r.emit('dataReceived', encode({ t: 'chat', text: 'psst' }), a, undefined, 'chat-private'));
    expect(screen.getAllByTestId('chat-line')).toHaveLength(2);
    expect(screen.getAllByTestId('chat-line')[1]!.textContent).toMatch(/private/i);
    // chat-toggle stays at zero while the chat is open
    expect(screen.getByTestId('chat-toggle').textContent).not.toMatch(/\(\d\)/);
  });

  it('sends a chat message to everyone and a private one to the chosen participant, ignoring whitespace', async () => {
    mount();
    await flush();
    const r = lkRoom();
    const a = new Fake('a', 'Aziz Karimov');
    act(() => {
      r.remoteParticipants.set('a', a);
      r.emit('participantConnected', a);
    });
    fireEvent.click(screen.getByTestId('chat-toggle'));
    const input = screen.getByTestId('chat-input');
    fireEvent.change(input, { target: { value: '   ' } });
    fireEvent.submit(input.closest('form')!);
    await flush();
    expect(r.localParticipant.publishData).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'hello all' } });
    fireEvent.submit(input.closest('form')!);
    await flush();
    expect(r.localParticipant.publishData).toHaveBeenCalledTimes(1);
    expect(r.localParticipant.publishData.mock.calls[0]![1]).toMatchObject({ reliable: true, topic: 'chat', destinationIdentities: undefined });
    pickOption('chat-target', 'a');
    fireEvent.change(screen.getByTestId('chat-input'), { target: { value: 'only you' } });
    fireEvent.submit(screen.getByTestId('chat-input').closest('form')!);
    await flush();
    expect(r.localParticipant.publishData.mock.calls[1]![1]).toMatchObject({ topic: 'chat-private', destinationIdentities: ['a'] });
    expect(screen.getAllByTestId('chat-line')).toHaveLength(2);
  });

  it('shows a raised hand and a reaction of a remote participant on their tile', async () => {
    mount();
    await flush();
    const r = lkRoom();
    const a = new Fake('a', 'Aziz Karimov');
    act(() => {
      r.remoteParticipants.set('a', a);
      r.emit('participantConnected', a);
    });
    act(() => void r.emit('dataReceived', encode({ t: 'hand', up: true }), a));
    const tile = document.querySelector('.tile[data-identity="a"]') as HTMLElement;
    expect(tile.querySelector('.label')!.textContent).toContain('✋');
    act(() => void r.emit('dataReceived', encode({ t: 'react', e: '🎉' }), a));
    expect(within(tile).getByTestId('reaction').textContent).toBe('🎉');
    act(() => void r.emit('dataReceived', encode({ t: 'hand', up: false }), a));
    expect(tile.querySelector('.label')!.textContent).not.toContain('✋');
  });

  it('ignores data from an unknown sender and malformed payloads', async () => {
    mount();
    await flush();
    const r = lkRoom();
    act(() => void r.emit('dataReceived', encode({ t: 'chat', text: 'ghost' }), undefined));
    const a = new Fake('a', 'A');
    act(() => {
      r.remoteParticipants.set('a', a);
      r.emit('participantConnected', a);
    });
    act(() => void r.emit('dataReceived', new TextEncoder().encode('not json'), a));
    fireEvent.click(screen.getByTestId('chat-toggle'));
    expect(screen.queryAllByTestId('chat-line')).toHaveLength(0);
  });

  it('sends hand and reaction signals through the data channel', async () => {
    mount();
    await flush();
    const r = lkRoom();
    fireEvent.click(screen.getByTestId('hand'));
    await flush();
    expect(r.localParticipant.publishData).toHaveBeenCalledTimes(1);
    expect(new TextDecoder().decode(r.localParticipant.publishData.mock.calls[0]![0])).toBe(JSON.stringify({ t: 'hand', up: true }));
    expect(document.querySelector('.tile[data-identity="me"] .label')!.textContent).toContain('✋');
    fireEvent.click(screen.getByTestId('reactions'));
    fireEvent.click(await screen.findByTestId('react-🎉'));
    await flush();
    expect(new TextDecoder().decode(r.localParticipant.publishData.mock.calls[1]![0])).toBe(JSON.stringify({ t: 'react', e: '🎉' }));
    expect(screen.getByTestId('reaction').textContent).toBe('🎉');
  });

  it('tells a participant who joins later about my raised hand, only to them, and says nothing when the hand is down (decision 50)', async () => {
    mount();
    await flush();
    const r = lkRoom();
    vi.useFakeTimers();
    try {
      // Hand down: a newcomer gets nothing.
      act(() => void r.emit('participantConnected', new Fake('early', 'Early')));
      await act(async () => void vi.advanceTimersByTime(1500));
      expect(r.localParticipant.publishData).not.toHaveBeenCalled();
      // Hand up: the next newcomer is told, once, privately.
      fireEvent.click(screen.getByTestId('hand'));
      await act(async () => void vi.advanceTimersByTime(10));
      r.localParticipant.publishData.mockClear();
      act(() => void r.emit('participantConnected', new Fake('late', 'Late')));
      await act(async () => void vi.advanceTimersByTime(1500));
      expect(r.localParticipant.publishData).toHaveBeenCalledTimes(1);
      expect(new TextDecoder().decode(r.localParticipant.publishData.mock.calls[0]![0])).toBe(JSON.stringify({ t: 'hand', up: true }));
      expect(r.localParticipant.publishData.mock.calls[0]![1]).toMatchObject({ destinationIdentities: ['late'] });
    } finally {
      vi.useRealTimers();
    }
  });

  it('turns the microphone and camera off and on through the room', async () => {
    mount();
    await flush();
    const r = lkRoom() as unknown as { localParticipant: { setMicrophoneEnabled: ReturnType<typeof vi.fn>; setCameraEnabled: ReturnType<typeof vi.fn> } };
    r.localParticipant.setMicrophoneEnabled.mockClear();
    fireEvent.click(screen.getByTestId('mic'));
    await flush();
    expect(r.localParticipant.setMicrophoneEnabled).toHaveBeenCalledWith(false);
    expect(screen.getByRole('button', { name: /Microphone, turn on/ })).toBeTruthy();
    fireEvent.click(screen.getByTestId('cam'));
    await flush();
    expect(r.localParticipant.setCameraEnabled).toHaveBeenLastCalledWith(false);
  });

  it('shows the waiting-room request to the host and answers it through the API', async () => {
    mount();
    await flush();
    await waitFor(() => expect(screen.getByTestId('join-request')).toBeTruthy());
    expect(screen.getByTestId('join-request').textContent).toContain('Nargiza Boboqulova');
    fireEvent.click(screen.getByTestId('join-request').querySelector('button[data-variant="primary"]')!);
    await flush();
    expect(api.decide).toHaveBeenCalledWith('jwt', '12345678901', 'r1', true);
    await waitFor(() => expect(screen.queryByTestId('join-request')).toBeNull());
  });

  it('locks the meeting through the API and mutes, removes and promotes a participant', async () => {
    mount();
    await flush();
    await waitFor(() => expect(screen.getByTestId('lock')).toBeTruthy());
    fireEvent.click(screen.getByTestId('lock'));
    await waitFor(() => expect(screen.getByTestId('lock').getAttribute('aria-pressed')).toBe('true'));
    expect(api.lock).toHaveBeenCalledWith('jwt', '12345678901', true);
    const r = lkRoom();
    const a = new Fake('a', 'Aziz Karimov');
    // A live microphone, so the menu offers Mute (a muted person gets "Ask to unmute" instead).
    (a as unknown as { getTrackPublication: (s: string) => unknown }).getTrackPublication = (src: string) => (src === 'microphone' ? { isMuted: false } : undefined);
    act(() => {
      r.remoteParticipants.set('a', a);
      r.emit('participantConnected', a);
    });
    const tile = () => document.querySelector('.tile[data-identity="a"]') as HTMLElement;
    const pick = (id: string) => {
      fireEvent.click(within(tile()).getByTestId('tile-menu'));
      fireEvent.click(screen.getByTestId(id));
    };
    pick('pm-mute');
    await flush();
    expect(api.mute).toHaveBeenCalledWith('jwt', '12345678901', 'a');
    pick('pm-cohost');
    await flush();
    expect(api.setCohost).toHaveBeenCalledWith('jwt', '12345678901', 'a', true);
    // The server rewrites the person's role attribute; the tile and its menu follow it (nothing is polled).
    act(() => {
      (a as unknown as { attributes: Record<string, string> }).attributes = { role: 'cohost' };
      r.emit('participantAttributesChanged', { role: 'cohost' }, a);
    });
    fireEvent.click(within(tile()).getByTestId('tile-menu'));
    await waitFor(() => expect(screen.getByTestId('pm-cohost').textContent).toMatch(/^Remove co-host/));
    fireEvent.click(screen.getByTestId('pm-remove'));
    await flush();
    expect(api.remove).not.toHaveBeenCalled(); // asks for confirmation first
    fireEvent.click(screen.getByTestId('remove-confirm'));
    await flush();
    expect(api.remove).toHaveBeenCalledWith('jwt', '12345678901', 'a');
  });

  it('shows a plain member no manager controls', async () => {
    render(<Call join={{ ...join, isHost: false }} code="1" getToken={async () => 'jwt'} lang="en" onLeave={vi.fn()} />);
    await flush();
    expect(screen.queryByTestId('lock')).toBeNull();
    expect(screen.queryByTestId('role-badge')).toBeNull();
    expect(document.querySelectorAll('.badge')).toHaveLength(0);
  });

  it('follows a promotion to co-host while connected', async () => {
    h.localRole = 'cohost'; // the role the server wrote into the token
    render(<Call join={{ ...join, isHost: false }} code="1" getToken={async () => 'jwt'} lang="en" onLeave={vi.fn()} />);
    await flush();
    await waitFor(() => expect(screen.getByTestId('lock')).toBeTruthy());
    expect(api.me).toHaveBeenCalledTimes(1); // once at the promotion, never polled
  });

  it('shows the reconnecting notice and the connection quality, and an error when the room cannot be joined', async () => {
    mount();
    await flush();
    const r = lkRoom();
    act(() => void r.emit('connectionQualityChanged', 'poor', { isLocal: true }));
    expect(screen.getByTestId('quality').getAttribute('data-q')).toBe('poor');
    act(() => void r.emit('reconnecting'));
    expect(screen.getByText('Reconnecting…')).toBeTruthy();
    expect(screen.getByTestId('quality').getAttribute('data-q')).toBe('lost');
    act(() => void r.emit('reconnected'));
    expect(screen.queryByText('Reconnecting…')).toBeNull();
    cleanup();
    h.rooms.length = 0;
    h.failConnect = true;
    mount();
    await flush();
    // No endless ring: the person is told and can try again.
    await waitFor(() => expect(screen.getByTestId('connect-retry')).toBeTruthy());
    const before = h.rooms.length;
    h.failConnect = false;
    fireEvent.click(screen.getByTestId('connect-retry'));
    await flush();
    expect(h.rooms.length).toBeGreaterThan(before);
    await waitFor(() => expect(screen.queryByTestId('connect-retry')).toBeNull());
  });

  it('"You are sharing" follows the real screen share, also when the browser Stop sharing bar ends it', async () => {
    mount();
    await flush();
    const r = h.rooms[h.rooms.length - 1]!;
    act(() => void r.emit('localTrackPublished', { source: 'screen_share' }));
    expect(screen.getByText('You are sharing your screen')).toBeTruthy();
    act(() => void r.emit('localTrackUnpublished', { source: 'screen_share' }));
    expect(screen.queryByText('You are sharing your screen')).toBeNull();
  });

  it('remembers the chosen layout in the browser', async () => {
    mount();
    await flush();
    fireEvent.click(screen.getByTestId('layout'));
    fireEvent.click(screen.getByTestId('layout-speaker').querySelector('input')!);
    expect(localStorage.getItem('callLayout')).toBe('speaker');
    expect(screen.getByTestId('grid').getAttribute('data-layout')).toBe('speaker');
    cleanup();
    mount();
    await flush();
    expect(screen.getByTestId('grid').getAttribute('data-layout')).toBe('speaker');
  });
});

describe('Call: sharing a tab with its sound', () => {
  it('a refused tab sound keeps the picture shared instead of freezing it', async () => {
    h.failScreenAudio = true;
    const track = (kind: string) => ({ kind, contentHint: '', stop: vi.fn(), getSettings: () => ({ displaySurface: 'browser' }) });
    const video = track('video');
    const audio = track('audio');
    const getDisplayMedia = vi.fn(async () => ({ getVideoTracks: () => [video], getAudioTracks: () => [audio], getTracks: () => [video, audio] }));
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia } });
    mount();
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    fireEvent.click(screen.getByTestId('share'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('share-start'));
      await new Promise((r) => setTimeout(r, 0));
    });
    await flush();
    const lp = lkRoom().localParticipant as unknown as { publishTrack: ReturnType<typeof vi.fn> };
    expect(lp.publishTrack.mock.calls.map(([, o]) => (o as { name: string }).name)).toEqual(['screen', 'screen-audio']);
    expect(video.stop).not.toHaveBeenCalled();
    expect(audio.stop).toHaveBeenCalled();
    expect(screen.getByTestId('share-note')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Could not share the screen/);
  });
});

describe('recording in the call (local recording)', () => {
  const localRec = api.localRecording as ReturnType<typeof vi.fn>;
  const asMember = () => undefined; // a join without the host flag and without a role attribute is a plain member
  beforeEach(() => localRec.mockClear());
  const memberCall = () => render(<Call join={{ ...join, isHost: false }} code="1" getToken={async () => 'jwt'} lang="en" onLeave={vi.fn()} />);
  const recSignal = (s: string) => new TextEncoder().encode(JSON.stringify({ t: 'rec', s }));
  const join2 = (id: string, name: string) => {
    const p = new Fake(id, name);
    act(() => {
      lkRoom().remoteParticipants.set(id, p);
      lkRoom().emit('participantConnected', p);
    });
    return p;
  };

  it('a participant who joins while an older server recording runs sees the badge at once and gets the announcement; a member has no record control', async () => {
    asMember();
    h.roomMetadata = '{"recording":true}';
    memberCall();
    await flush();
    await waitFor(() => expect(screen.getByTestId('rec-badge')).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId('rec-live').textContent).toBe('Recording started. This meeting is being recorded'));
    expect(screen.queryByTestId('record')).toBeNull();
  });

  it('names the recorder from the server-written room metadata, also for a late joiner, and says it in words', async () => {
    asMember();
    memberCall();
    await flush();
    join2('u2', 'Aziz Karimov');
    act(() => void lkRoom().emit('roomMetadataChanged', '{"recording":true,"rec":{"u2":{"n":"Aziz Karimov"}}}'));
    await waitFor(() => expect(screen.getByTestId('rec-badge').textContent).toContain('Recording: Aziz Karimov'));
    expect(document.body.textContent).toContain('Aziz Karimov is recording this meeting');
    // Paused: the badge stays (consent), saying so.
    act(() => void lkRoom().emit('roomMetadataChanged', '{"recording":true,"rec":{"u2":{"n":"Aziz Karimov","p":true}}}'));
    await waitFor(() => expect(screen.getByTestId('rec-badge').textContent).toContain('Recording paused: Aziz Karimov'));
    act(() => void lkRoom().emit('roomMetadataChanged', '{}'));
    await waitFor(() => expect(screen.queryByTestId('rec-badge')).toBeNull());
    await waitFor(() => expect(screen.getByTestId('rec-live').textContent).toBe('Recording stopped'));
  });

  it('follows the recorder over the data channel; nobody can hide somebody else\'s recording, and it ends when they leave', async () => {
    asMember();
    memberCall();
    await flush();
    const aziz = join2('u2', 'Aziz Karimov');
    const evil = join2('evil', 'Mallory');
    act(() => void lkRoom().emit('dataReceived', recSignal('on'), aziz, undefined, 'rec'));
    await waitFor(() => expect(screen.getByTestId('rec-badge').textContent).toContain('Aziz Karimov'));
    // A forged "off" only speaks for its sender; another topic is ignored.
    act(() => {
      lkRoom().emit('dataReceived', recSignal('off'), evil, undefined, 'rec');
      lkRoom().emit('dataReceived', recSignal('off'), aziz, undefined, 'chat');
    });
    await flush();
    expect(screen.getByTestId('rec-badge').textContent).toContain('Aziz Karimov');
    act(() => {
      lkRoom().remoteParticipants.delete('u2');
      lkRoom().emit('participantDisconnected', aziz);
    });
    await waitFor(() => expect(screen.queryByTestId('rec-badge')).toBeNull());
  });

  it('a browser that cannot record: the host gets no record button but a hint in the More menu', async () => {
    mount();
    await flush();
    await waitFor(() => expect(screen.getByTestId('lock')).toBeTruthy());
    expect(screen.queryByTestId('record')).toBeNull();
    fireEvent.click(screen.getByTestId('more'));
    await flush();
    expect(screen.getByTestId('rec-unsupported').textContent).toMatch(/cannot record meetings/);
  });

  it('the host records locally, also in an E2EE-capable flow: asks first, sets the consent flag before recording, tells the room, pauses, stops and saves the file', async () => {
    const { urls } = stubMedia();
    mount();
    await flush();
    await waitFor(() => expect(screen.getByTestId('record')).toBeTruthy());
    fireEvent.click(screen.getByTestId('record'));
    // Nothing starts before the person agrees.
    expect(FakeRecorder.last).toBeNull();
    expect(screen.getByTestId('lrec-dialog-where').textContent).toMatch(/in memory/);
    await act(async () => {
      fireEvent.click(screen.getByTestId('rec-confirm'));
      await new Promise((r) => setTimeout(r, 0));
    });
    await flush();
    expect(localRec).toHaveBeenCalledWith('jwt', '12345678901', 'recording');
    expect(FakeRecorder.last?.state).toBe('recording');
    expect(FakeRecorder.last?.opts.mimeType).toMatch(/^video\/webm/);
    const sent = (lkRoom().localParticipant.publishData.mock.calls as Array<[Uint8Array, { topic?: string }]>).filter(([, o]) => o.topic === 'rec').map(([b]) => new TextDecoder().decode(b));
    expect(sent).toContain('{"t":"rec","s":"on"}');
    expect(screen.getByTestId('lrec-panel')).toBeTruthy();
    expect(screen.getByTestId('rec-badge').textContent).toContain('Recording: You');
    expect(screen.getByTestId('record').textContent).toContain('Stop recording');
    act(() => FakeRecorder.last!.emit(2048));
    fireEvent.click(screen.getByTestId('lrec-pause'));
    expect(FakeRecorder.last?.state).toBe('paused');
    await waitFor(() => expect(localRec).toHaveBeenCalledWith('jwt', '12345678901', 'paused'));
    fireEvent.click(screen.getByTestId('lrec-resume'));
    expect(FakeRecorder.last?.state).toBe('recording');
    await act(async () => {
      fireEvent.click(screen.getByTestId('lrec-stop'));
      await new Promise((r) => setTimeout(r, 20));
    });
    await flush();
    expect(FakeRecorder.last?.state).toBe('inactive');
    expect(localRec).toHaveBeenLastCalledWith('jwt', '12345678901', 'off');
    expect(screen.queryByTestId('lrec-panel')).toBeNull();
    // Memory path: one file, offered as a download, named after the meeting.
    expect(urls).toHaveLength(1);
    expect(urls[0]!.size).toBe(2048 + 10);
    expect(document.body.textContent).toMatch(/Recording downloaded: SamMeet Weekly sync \d{4}-\d{2}-\d{2} \d{2}-\d{2}\.webm/);
  });

  it('leaving the call while recording saves the file with what was recorded', async () => {
    const { urls } = stubMedia();
    mount();
    await flush();
    await waitFor(() => expect(screen.getByTestId('record')).toBeTruthy());
    fireEvent.click(screen.getByTestId('record'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('rec-confirm'));
      await new Promise((r) => setTimeout(r, 0));
    });
    await flush();
    const rec = FakeRecorder.last!;
    expect(rec.state).toBe('recording');
    act(() => rec.emit(4096));
    cleanup();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(rec.state).toBe('inactive');
    expect(urls).toHaveLength(1);
    expect(urls[0]!.size).toBe(4096 + 10);
    expect(localRec).toHaveBeenLastCalledWith('jwt', '12345678901', 'off');
  });

  it('leaving while the start still waits for the consent flag records nothing and clears the flag', async () => {
    const { urls } = stubMedia();
    let release!: () => void;
    localRec.mockImplementationOnce(() => new Promise((r) => (release = () => r({ state: 'recording' }))));
    mount();
    await flush();
    await waitFor(() => expect(screen.getByTestId('record')).toBeTruthy());
    fireEvent.click(screen.getByTestId('record'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('rec-confirm'));
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(localRec).toHaveBeenCalledWith('jwt', '12345678901', 'recording');
    cleanup(); // the person leaves the call before the server answered
    await act(async () => {
      release();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(FakeRecorder.last).toBeNull();
    expect(urls).toHaveLength(0);
    expect(localRec).toHaveBeenLastCalledWith('jwt', '12345678901', 'off');
  });

  it('a member may record only once the host allowed it (server-written permission); before that the control says to ask the host', async () => {
    stubMedia();
    asMember();
    memberCall();
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    const locked = await screen.findByTestId('record');
    expect(locked.textContent).toContain('ask the host');
    fireEvent.click(locked);
    expect(document.body.textContent).toContain('The host decides who may record');
    expect(screen.queryByTestId('rec-confirm')).toBeNull(); // no start dialog
    act(() => void lkRoom().emit('roomMetadataChanged', '{"perm":{"allow":{"me":{"record":true}}}}'));
    await waitFor(() => expect(screen.getByTestId('record').textContent).not.toContain('ask the host'));
  });

  it('"everyone may record" (the host’s setting in the room policy) lets a member record without a personal permission', async () => {
    stubMedia();
    asMember();
    memberCall();
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    act(() => void lkRoom().emit('roomMetadataChanged', '{"policy":{"record":"all"}}'));
    await waitFor(() => expect(screen.getByTestId('record').textContent).not.toContain('ask the host'));
  });
});

describe('Call as a guest (no account)', () => {
  const guestJoin = { status: 'joined' as const, token: 'gtok', url: 'wss://x', meetingId: 'm', title: 'Weekly sync', isHost: false, guest: true, guestToken: 'gs' };
  function mountGuest() {
    return render(<Call join={guestJoin} code="12345678901" guest getToken={async () => 'gs'} lang="en" onLeave={vi.fn()} />);
  }

  it('makes none of the member-only calls (role, requests, co-hosts, recording) and shows no host controls', async () => {
    mountGuest();
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    await act(async () => { await new Promise((r) => setTimeout(r, 2300)); }); // longer than one poll interval
    expect(api.me).not.toHaveBeenCalled();
    expect(api.listRequests).not.toHaveBeenCalled();
    expect(api.cohosts).not.toHaveBeenCalled();
    expect(screen.queryByTestId('record')).toBeNull();
    expect(screen.queryByTestId('lock')).toBeNull();
    expect(screen.queryByTestId('join-request')).toBeNull();
  });

  it('labels another guest in the participant list', async () => {
    mountGuest();
    await flush();
    const p = new Fake('guest:00000000-0000-4000-8000-000000000001', 'Ali Valiyev');
    act(() => {
      (lkRoom().remoteParticipants as Map<string, unknown>).set(p.identity, p);
      lkRoom().emit('participantConnected', p);
    });
    await waitFor(() => expect(document.body.textContent).toContain('Ali Valiyev (guest)'));
  });
});

describe('Call as a member with a guest in the waiting room', () => {
  it('labels the guest request so the host can tell who has no account', async () => {
    (api.listRequests as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce([{ id: 'g1', user_id: null, display_name: 'Waiting Wendy', email: null, guest: true }]);
    mount();
    await flush();
    await waitFor(() => expect(screen.getByTestId('join-request').textContent).toContain('Waiting Wendy (guest)'));
  });
});

describe('Call role check (the role follows the server-written attribute; nothing is polled for it)', () => {
  const memberCall = () => render(<Call join={{ ...join, isHost: false }} code="1" getToken={async () => 'jwt'} lang="en" onLeave={vi.fn()} />);
  const setRole = (role: string) => {
    const room = lkRoom() as unknown as { localParticipant: { attributes: Record<string, string> }; emit(e: string, ...a: unknown[]): boolean };
    act(() => {
      room.localParticipant.attributes = { role };
      room.emit('participantAttributesChanged', { role }, room.localParticipant);
    });
  };

  it('a promotion shows the host tools and says so once; a demotion takes them away; the waiting list is asked for only while managing', async () => {
    memberCall();
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    expect(screen.queryByTestId('lock')).toBeNull();
    expect(api.listRequests).not.toHaveBeenCalled();
    expect(api.me).not.toHaveBeenCalled();
    setRole('cohost');
    await waitFor(() => expect(screen.getByTestId('lock')).toBeTruthy());
    expect(document.body.textContent).toContain('You are now a co-host');
    await waitFor(() => expect(api.listRequests).toHaveBeenCalled());
    setRole('member');
    await waitFor(() => expect(screen.queryByTestId('lock')).toBeNull());
    expect(document.body.textContent).toContain('You are no longer a co-host');
    expect(api.me).toHaveBeenCalledTimes(1); // once, at the promotion: whose meeting it is and its guest setting
  });

  it('the host is never told they were demoted or promoted, and a plain member starts without any request for the role', async () => {
    mount();
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    expect(screen.getByTestId('lock')).toBeTruthy();
    expect(api.me).toHaveBeenCalledTimes(1); // once, for whose meeting it is; never polled
    expect(document.body.textContent).not.toMatch(/co-host/);
  });

  it('asks for the waiting list every 10 s while managing and not while the tab is hidden', async () => {
    vi.useFakeTimers();
    try {
      mount();
      await act(async () => void (await vi.advanceTimersByTimeAsync(50)));
      const calls = () => (api.listRequests as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
      const before = calls();
      expect(before).toBe(1);
      await act(async () => void (await vi.advanceTimersByTimeAsync(9_000)));
      expect(calls()).toBe(before); // no 3 s poll any more
      await act(async () => void (await vi.advanceTimersByTimeAsync(1_500)));
      expect(calls()).toBe(before + 1);
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      await act(async () => void (await vi.advanceTimersByTimeAsync(30_000)));
      expect(calls()).toBe(before + 1);
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange')); // coming back asks at once
      await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
      expect(calls()).toBe(before + 2);
    } finally {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      vi.useRealTimers();
    }
  });
});

describe('Call: what the others show comes from the join token, not from per-person lookups', () => {
  const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const addMembers = (count: number, attrs: Record<number, Record<string, string>> = {}) => {
    const r = lkRoom();
    act(() => {
      for (let n = 1; n <= count; n++) {
        const p = new Fake(uuid(n), `Member ${n}`) as unknown as import('node:events').EventEmitter & { identity: string; attributes: Record<string, string> };
        p.attributes = attrs[n] ?? {};
        (r.remoteParticipants as Map<string, unknown>).set(p.identity, p);
        r.emit('participantConnected', p);
      }
    });
  };

  it('shows job title and department from the participant attributes and asks the API about nobody (no per-person requests)', async () => {
    const person = vi.fn();
    (api as unknown as { person: typeof person }).person = person;
    mount();
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    addMembers(5, { 1: { title: 'Engineer', dept: 'Platform' }, 2: { title: 'Analyst' } });
    fireEvent.click(screen.getByTestId('people-toggle'));
    await waitFor(() => expect(screen.getAllByTestId('roster-subtitle').map((x) => x.textContent)).toEqual(['Engineer · Platform', 'Analyst']));
    await flush();
    expect(person).not.toHaveBeenCalled();
    expect(api.me).toHaveBeenCalledTimes(1); // once for the meeting, not per person
  });

  it('a guest never sees job titles or departments, even if the attributes were there', async () => {
    render(<Call join={{ status: 'joined', token: 'gtok', url: 'wss://x', meetingId: 'm', title: 'Weekly sync', isHost: false, guest: true, guestToken: 'gs' }} code="12345678901" guest getToken={async () => 'gs'} lang="en" onLeave={vi.fn()} />);
    await flush();
    addMembers(2, { 1: { title: 'Engineer', dept: 'Platform' } });
    fireEvent.click(screen.getByTestId('people-toggle'));
    await waitFor(() => expect(screen.getAllByTestId('roster-person').length).toBe(3));
    expect(screen.queryAllByTestId('roster-subtitle')).toHaveLength(0);
  });
});

describe('Call: one session per connection', () => {
  const dataHand = (up: boolean) => new TextEncoder().encode(JSON.stringify({ t: 'hand', up }));

  it('a new token builds a new room and starts from scratch: not connected, nobody else, no raised hands, the old room disconnected', async () => {
    const el = (token: string) => <Call join={{ ...join, token }} code="12345678901" getToken={async () => 'jwt'} lang="en" onLeave={vi.fn()} />;
    const { rerender } = render(el('tok1'));
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    const first = room();
    const a = new Fake('a', 'Aziz Karimov');
    act(() => {
      (first.remoteParticipants as Map<string, unknown>).set('a', a);
      first.emit('participantConnected', a);
    });
    act(() => void first.emit('dataReceived', dataHand(true), a));
    await waitFor(() => expect(document.querySelector('.tile[data-identity="a"] .label')!.textContent).toContain('✋'));

    rerender(el('tok2'));
    expect(h.rooms).toHaveLength(2);
    expect(first.disconnect).toHaveBeenCalled();
    // Right after the rebuild nothing of the old connection is on screen.
    expect(document.querySelector('.dv-connecting')).not.toBeNull();
    expect(document.querySelector('.tile[data-identity="a"]')).toBeNull();
    await flush();
    await waitFor(() => expect(document.querySelector('.dv-connecting')).toBeNull());
    expect(Array.from(document.querySelectorAll('.tile[data-identity]')).map((x) => x.getAttribute('data-identity'))).toEqual(['me']);
    expect(document.querySelector('.tile ✋')).toBeNull();
  });

  it('nothing is sent after the call ended: the pending "tell the latecomer about my hand" never fires', async () => {
    vi.useFakeTimers();
    try {
      mount();
      await act(async () => void (await vi.advanceTimersByTimeAsync(50)));
      const r = lkRoom();
      fireEvent.click(screen.getByTestId('hand'));
      await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
      act(() => void r.emit('participantConnected', new Fake('late', 'Late'))); // schedules telling them about my hand
      cleanup();
      r.localParticipant.publishData.mockClear();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(r.localParticipant.publishData).not.toHaveBeenCalled();
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});
