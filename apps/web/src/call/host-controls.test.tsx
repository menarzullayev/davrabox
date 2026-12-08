// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decode, encode } from '../signals';
import { ControlBar } from './ControlBar';
import { PeoplePanel } from './Panels';
import { personMenuItems } from './PersonMenu';
import { OPEN_POLICY, effectivePerms, mayPublish, parseLivePerms, parseRoomLocked } from './policy';
import { ShareDialog, displayMediaOptions } from './ShareDialog';
import type { ManageActions, ParticipantView } from './types';

afterEach(cleanup);
beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const person = (i: number, over: Partial<ParticipantView> = {}): ParticipantView => ({
  id: `p${i}`,
  name: ['Nodir', 'Aziz', 'Dilnoza'][i] ?? `P${i}`,
  local: i === 0,
  speaking: false,
  micMuted: false,
  camOn: true,
  handUp: false,
  reaction: null,
  isCohost: false,
  ...over,
});

const manage = (over: Partial<ManageActions> = {}): ManageActions => ({
  isHost: true,
  onMute: vi.fn(),
  onRemove: vi.fn(),
  onToggleCohost: vi.fn(),
  onAllow: vi.fn(),
  onAskUnmute: vi.fn(),
  onStopVideo: vi.fn(),
  onStopShare: vi.fn(),
  onLowerHand: vi.fn(),
  perms: { share: 'host', unmute: true },
  ...over,
});

const ids = (items: Array<{ id: string }>) => items.map((x) => x.id);

describe('live permissions from the room metadata', () => {
  it('reads only well-formed values', () => {
    expect(parseLivePerms(JSON.stringify({ perm: { share: 'all', unmute: false, allow: { a: { mic: true, screen: 'yes' } } } }))).toEqual({ share: 'all', unmute: false, allow: { a: { mic: true } } });
    expect(parseLivePerms(JSON.stringify({ perm: { share: 'everyone', unmute: 'no' } }))).toEqual({});
    expect(parseLivePerms('not json')).toEqual({});
    expect(parseLivePerms(undefined)).toEqual({});
    expect(parseRoomLocked(JSON.stringify({ locked: true }))).toBe(true);
    expect(parseRoomLocked(JSON.stringify({ locked: 'yes' }))).toBeNull();
  });

  it('mirrors the server rule: the live choice wins over the settings, a personal exception opens one right', () => {
    const hostOnly = { ...OPEN_POLICY, screenShare: 'host' as const };
    expect(effectivePerms(hostOnly, {}, false)).toEqual({ share: 'host', unmute: true });
    expect(effectivePerms(hostOnly, { share: 'all' }, false).share).toBe('all');
    expect(effectivePerms({ ...OPEN_POLICY, noShareWithGuests: true }, {}, true).share).toBe('host');
    expect(effectivePerms({ ...OPEN_POLICY, noShareWithGuests: true }, {}, false).share).toBe('all');
    const live = { unmute: false, allow: { a: { mic: true } } };
    expect(mayPublish(hostOnly, live, false, 'a')).toEqual({ mic: true, screen: false });
    expect(mayPublish(hostOnly, live, false, 'b')).toEqual({ mic: false, screen: false });
  });
});

describe('host control signals', () => {
  it('round-trips the two known requests and drops anything else', () => {
    expect(decode(encode({ t: 'ctl', op: 'unmute' }))).toEqual({ t: 'ctl', op: 'unmute' });
    expect(decode(encode({ t: 'ctl', op: 'hand-down' }))).toEqual({ t: 'ctl', op: 'hand-down' });
    expect(decode(new TextEncoder().encode(JSON.stringify({ t: 'ctl', op: 'unmute-now' })))).toBeNull();
    expect(decode(new TextEncoder().encode(JSON.stringify({ t: 'ctl', op: 'kick' })))).toBeNull();
  });
});

describe('the person menu', () => {
  it('offers Mute for a live microphone and Ask to unmute for a muted one', () => {
    expect(ids(personMenuItems('en', person(1), manage()))).toContain('mute');
    const muted = ids(personMenuItems('en', person(1, { micMuted: true, may: { mic: true, screen: false } }), manage()));
    expect(muted).toContain('ask');
    expect(muted).not.toContain('mute');
  });

  it('offers Allow to talk when the microphones are closed, and taking it back after', () => {
    const m = manage({ perms: { share: 'host', unmute: false } });
    const closed = personMenuItems('en', person(1, { micMuted: true, may: { mic: false, screen: false } }), m);
    expect(ids(closed)).toContain('allow-mic');
    closed.find((x) => x.id === 'allow-mic')!.onSelect();
    expect(m.onAllow).toHaveBeenCalledWith('p1', 'mic', true);
    const allowed = ids(personMenuItems('en', person(1, { micMuted: false, may: { mic: true, screen: false }, allowed: { mic: true, screen: false } }), m));
    expect(allowed).toEqual(expect.arrayContaining(['mute', 'revoke-mic']));
  });

  it('allows, takes back and stops screen sharing', () => {
    const m = manage();
    expect(ids(personMenuItems('en', person(1, { may: { mic: true, screen: false } }), m))).toContain('allow-screen');
    const sharing = ids(personMenuItems('en', person(1, { sharing: true, may: { mic: true, screen: true }, allowed: { mic: false, screen: true } }), m));
    expect(sharing).toEqual(expect.arrayContaining(['stop-share', 'revoke-screen']));
  });

  it('keeps roles for the host, never for guests, and puts Remove last as a danger item', () => {
    const items = personMenuItems('en', person(1, { handUp: true }), manage());
    expect(items.at(-1)).toMatchObject({ id: 'remove', tone: 'danger' });
    expect(ids(items)).toEqual(expect.arrayContaining(['hand', 'cohost', 'video']));
    expect(ids(personMenuItems('en', person(1, { guest: true }), manage()))).not.toContain('cohost');
    expect(ids(personMenuItems('en', person(1), manage({ isHost: false })))).not.toContain('cohost');
    expect(personMenuItems('en', person(1), null)).toEqual([]);
  });
});

describe('the People panel for the host side', () => {
  it('switches the meeting-wide permissions and lists the waiting room', () => {
    const onPerms = vi.fn();
    const onDecide = vi.fn();
    render(<PeoplePanel lang="en" participants={[person(0), person(1)]} manage={manage({ onPerms, perms: { share: 'host', unmute: true } })} requests={[{ id: 'r1', name: 'Guest One' }]} onDecide={onDecide} onClose={() => {}} />);
    fireEvent.click(screen.getByTestId('perm-unmute'));
    expect(onPerms).toHaveBeenCalledWith({ unmute: false });
    fireEvent.click(screen.getByTestId('perm-share'));
    expect(onPerms).toHaveBeenCalledWith({ share: 'all' });
    expect(screen.getByTestId('roster-request').textContent).toContain('Guest One');
    fireEvent.click(screen.getByRole('button', { name: 'Admit' }));
    expect(onDecide).toHaveBeenCalledWith('r1', true);
  });

  it('puts "Allow to talk" next to a raised hand when the microphones are closed', () => {
    const m = manage({ perms: { share: 'host', unmute: false } });
    render(<PeoplePanel lang="en" participants={[person(0), person(1, { handUp: true, micMuted: true, may: { mic: false, screen: false } })]} manage={m} onClose={() => {}} />);
    fireEvent.click(screen.getByTestId('roster-allow-talk'));
    expect(m.onAllow).toHaveBeenCalledWith('p1', 'mic', true);
  });

  it('does not show host tools to a plain member', () => {
    render(<PeoplePanel lang="en" participants={[person(0), person(1)]} manage={null} onClose={() => {}} />);
    expect(screen.queryByTestId('meeting-perms')).toBeNull();
    expect(screen.queryByTestId('roster-menu')).toBeNull();
  });
});

describe('screen sharing', () => {
  it('leaves the entire screen out of the picker for a tab or a window', () => {
    expect(displayMediaOptions('browser')).toMatchObject({ monitorTypeSurfaces: 'exclude', selfBrowserSurface: 'exclude', audio: true, video: { displaySurface: 'browser' } });
    expect(displayMediaOptions('window')).toMatchObject({ monitorTypeSurfaces: 'exclude', audio: false });
    expect(displayMediaOptions('monitor').monitorTypeSurfaces).toBeUndefined();
  });

  it('asks what to share, a tab by default', () => {
    const onStart = vi.fn();
    render(<ShareDialog lang="en" open onClose={() => {}} onStart={onStart} />);
    fireEvent.click(screen.getByTestId('share-start'));
    expect(onStart).toHaveBeenCalledWith('browser');
    fireEvent.click(screen.getByTestId('share-choice-monitor').querySelector('input')!);
    fireEvent.click(screen.getByTestId('share-start'));
    expect(onStart).toHaveBeenLastCalledWith('monitor');
  });
});

describe('locked controls', () => {
  const bar = (over: Record<string, unknown>) => (
    <ControlBar
      lang="en"
      mic={false}
      cam
      sharing={false}
      canShare
      handUp={false}
      panel={null}
      unread={0}
      waiting={0}
      layout="davra"
      fallback={null}
      noiseOn={null}
      blurOn={false}
      relay={false}
      onMic={vi.fn()}
      onCam={vi.fn()}
      onShare={vi.fn()}
      onHand={vi.fn()}
      onReact={vi.fn()}
      onPanel={vi.fn()}
      onLayout={vi.fn()}
      onNoise={vi.fn()}
      onBlur={vi.fn()}
      onMoreOpen={vi.fn()}
      onLeave={vi.fn()}
      {...over}
    />
  );
  it('says why the microphone and sharing are closed, and still lets the person act', () => {
    const onMic = vi.fn();
    const onShare = vi.fn();
    render(bar({ micLocked: true, shareLocked: true, onMic, onShare }));
    const micBtn = screen.getByTestId('mic');
    expect(micBtn.querySelector('.dv-ctl__lock')).toBeTruthy();
    expect(micBtn.textContent).toContain('raise your hand');
    fireEvent.click(micBtn);
    expect(onMic).toHaveBeenCalled();
    const shareBtn = screen.getAllByTestId('share')[0]!;
    expect(shareBtn.textContent).toContain('Only the host');
  });
});
