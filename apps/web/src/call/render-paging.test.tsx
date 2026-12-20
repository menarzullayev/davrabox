// @vitest-environment jsdom
// Render cost of the call screen with many people: one person's speaking, mute or camera change redraws one tile; a gallery
// shows one page of people at a time, with page controls; tiles that are not drawn have no video; every remote voice is still
// played (AudioSink) wherever the tile is.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Participant } from 'livekit-client';
import { AudioSink } from './AudioSink';
import { CallView, type CallViewProps } from './CallView';
import { galleryPageSize } from './layout';
import { IDLE_LIVE, type ParticipantLive } from './session/live';
import { createStore, type Store } from './session/store';
import type { ParticipantView } from './types';

const person = (i: number): ParticipantView => ({ id: `p${i}`, name: `Person ${i}`, local: i === 0, speaking: false, micMuted: false, camOn: true, handUp: false, reaction: null, isCohost: false });
const people = (n: number) => Array.from({ length: n }, (_, i) => person(i));

function stage(width: number) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: width, bottom: 560, width, height: 560, toJSON: () => ({}) });
}
beforeEach(() => {
  stage(1280);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: /min-width: 1180px/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const view = (over: Partial<CallViewProps> = {}): CallViewProps => ({
  lang: 'en', title: 'Weekly sync', connected: true, reconnecting: false, quality: 'good', error: null, onDismissError: vi.fn(),
  participants: people(4), speakerId: 'p1', sharer: null, renderMedia: () => null,
  role: 'member', manage: null, locked: false, requests: [], onDecide: vi.fn(),
  mic: true, cam: true, sharing: false, canShare: true, handUp: false, noiseOn: true, blurOn: false, relay: false,
  onMic: vi.fn(), onCam: vi.fn(), onShare: vi.fn(), onHand: vi.fn(), onReact: vi.fn(), onNoise: vi.fn(), onBlur: vi.fn(), onMoreOpen: vi.fn(), onLeave: vi.fn(),
  panel: null, onPanel: vi.fn(), unread: 0,
  chat: { lines: [], target: '', onTarget: vi.fn(), draft: '', onDraft: vi.fn(), onSend: vi.fn((e) => e.preventDefault()), onAttach: vi.fn(), onSave: vi.fn() },
  layout: 'davra', onLayout: vi.fn(), ...over,
});

/** A media renderer that counts how often each person's picture is asked for: one call per render of that person's tile. */
function counting() {
  const calls = new Map<string, number>();
  const renderMedia = vi.fn((kind: 'camera' | 'share', p: ParticipantView) => {
    calls.set(`${kind}:${p.id}`, (calls.get(`${kind}:${p.id}`) ?? 0) + 1);
    return null;
  });
  return { calls, renderMedia };
}
const liveStores = (n: number) => new Map<string, Store<ParticipantLive>>(people(n).map((p) => [p.id, createStore<ParticipantLive>({ ...IDLE_LIVE, micMuted: false, camOn: true })]));

describe('render storm: one change, one tile', () => {
  it('a speaking change of one person re-renders that tile only, and marks it speaking', () => {
    const stores = liveStores(10);
    const { calls, renderMedia } = counting();
    render(<CallView {...view({ participants: people(10), renderMedia, live: (id) => stores.get(id)! })} />);
    const before = new Map(calls);
    expect(before.size).toBe(10);
    act(() => stores.get('p4')!.patch({ speaking: true }));
    const changed = [...calls].filter(([k, n]) => n !== before.get(k)).map(([k]) => k);
    expect(changed).toEqual(['camera:p4']);
    expect(document.querySelector('.tile[data-identity="p4"]')!.classList.contains('speaking')).toBe(true);
    expect(document.querySelectorAll('.tile.speaking')).toHaveLength(1);
    act(() => stores.get('p4')!.patch({ speaking: false }));
    expect(document.querySelectorAll('.tile.speaking')).toHaveLength(0);
  });

  it('mute, camera and connection quality are per tile as well, and are spoken in the tile\'s name', () => {
    const stores = liveStores(6);
    const { calls, renderMedia } = counting();
    render(<CallView {...view({ participants: people(6), renderMedia, live: (id) => stores.get(id)! })} />);
    const before = new Map(calls);
    act(() => stores.get('p2')!.patch({ micMuted: true, camOn: false, quality: 'poor' }));
    expect([...calls].filter(([k, n]) => n !== before.get(k)).map(([k]) => k)).toEqual(['camera:p2']);
    expect(document.querySelector('.tile[data-identity="p2"]')!.getAttribute('aria-label')).toBe('Person 2, muted, camera off, weak connection');
  });

  it('a render of the whole screen with the same people does not redraw their tiles', () => {
    const stores = liveStores(8);
    const { calls, renderMedia } = counting();
    const participants = people(8);
    const props = view({ participants, renderMedia, live: (id) => stores.get(id)! });
    const { rerender } = render(<CallView {...props} />);
    rerender(<CallView {...props} unread={1} />); // the first one after the stage was measured settles the glide flag
    const before = new Map(calls);
    rerender(<CallView {...props} unread={3} />); // something unrelated to the stage changed
    rerender(<CallView {...props} unread={4} error="x" />);
    expect(new Map(calls)).toEqual(before);
  });
});

describe('paging in the gallery', () => {
  const gallery = (n: number, over: Partial<CallViewProps> = {}) => view({ layout: 'gallery', participants: people(n), ...over });
  const ids = () => Array.from(document.querySelectorAll('.grid .tile[data-identity]')).map((t) => t.getAttribute('data-identity'));

  it('page sizes: 25 on a desktop stage, 12 on a tablet, 6 on a phone', () => {
    expect([galleryPageSize(1280), galleryPageSize(900)]).toEqual([25, 25]);
    expect([galleryPageSize(899), galleryPageSize(520)]).toEqual([12, 12]);
    expect([galleryPageSize(519), galleryPageSize(320)]).toEqual([6, 6]);
  });

  it('shows 25 of 60 people with the page controls; nobody else has a tile (and so no video)', () => {
    const { calls, renderMedia } = counting();
    render(<CallView {...gallery(60, { renderMedia })} />);
    expect(ids()).toEqual(people(25).map((p) => p.id));
    expect(calls.size).toBe(25);
    expect(screen.getByTestId('page-indicator').textContent).toBe('Page 1 of 3');
    expect((screen.getByTestId('page-prev') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('page-next') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole('navigation', { name: 'Participant pages' })).toBeTruthy();
  });

  it('Next and Previous move by one page; the status says which page; the last page holds the rest', () => {
    render(<CallView {...gallery(60)} />);
    fireEvent.click(screen.getByTestId('page-next'));
    expect(ids()[0]).toBe('p25');
    expect(ids()).toHaveLength(25);
    expect(screen.getByTestId('page-indicator').textContent).toBe('Page 2 of 3');
    expect(screen.getByTestId('page-indicator').getAttribute('role')).toBe('status');
    fireEvent.click(screen.getByTestId('page-next'));
    expect(ids()).toEqual(Array.from({ length: 10 }, (_, i) => `p${50 + i}`));
    fireEvent.click(screen.getByTestId('page-prev'));
    expect(screen.getByTestId('page-indicator').textContent).toBe('Page 2 of 3');
  });

  it('focus is not lost when a button disables itself at either end of the pages', () => {
    render(<CallView {...gallery(30)} />);
    const next = screen.getByTestId('page-next');
    next.focus();
    fireEvent.click(next); // now on the last page: Next is disabled
    expect((screen.getByTestId('page-next') as HTMLButtonElement).disabled).toBe(true);
    expect(document.activeElement).toBe(screen.getByTestId('page-prev'));
    fireEvent.click(screen.getByTestId('page-prev')); // back on the first page: Previous is disabled
    expect(document.activeElement).toBe(screen.getByTestId('page-next'));
  });

  it('a small stage pages by 12 (tablet) or 6 (phone), and everyone fits on one page without controls', () => {
    stage(700);
    const { unmount } = render(<CallView {...gallery(30)} />);
    expect(ids()).toHaveLength(12);
    expect(screen.getByTestId('page-indicator').textContent).toBe('Page 1 of 3');
    unmount();
    stage(400);
    const second = render(<CallView {...gallery(14)} />);
    expect(ids()).toHaveLength(6);
    expect(screen.getByTestId('page-indicator').textContent).toBe('Page 1 of 3');
    second.unmount();
    render(<CallView {...gallery(5)} />);
    expect(screen.queryByTestId('pager')).toBeNull();
    expect(ids()).toHaveLength(5);
  });

  it('when people leave, the page moves back instead of showing an empty one', () => {
    const { rerender } = render(<CallView {...gallery(60)} />);
    fireEvent.click(screen.getByTestId('page-next'));
    fireEvent.click(screen.getByTestId('page-next'));
    expect(screen.getByTestId('page-indicator').textContent).toBe('Page 3 of 3');
    rerender(<CallView {...gallery(30)} />);
    expect(screen.getByTestId('page-indicator').textContent).toBe('Page 2 of 2');
    expect(ids()).toEqual(Array.from({ length: 5 }, (_, i) => `p${25 + i}`));
  });

  it('more than 12 people in Davra mode fall to the paged gallery', () => {
    render(<CallView {...view({ layout: 'davra', participants: people(30) })} />);
    expect(document.querySelector('.grid')!.getAttribute('data-layout')).toBe('gallery');
    expect(ids()).toHaveLength(25);
  });
});

describe('speaker view does not keep hidden tiles', () => {
  it('tiles that do not fit the strip are not drawn at all: only the shown ones ask for a picture, the "+N" chip counts the rest', () => {
    stage(520);
    const { calls, renderMedia } = counting();
    render(<CallView {...view({ layout: 'speaker', participants: people(40), renderMedia })} />);
    const tiles = document.querySelectorAll('.grid .tile[data-identity]').length;
    const chip = document.querySelector('.dv-overflow');
    expect(tiles).toBeLessThan(40);
    expect(calls.size).toBe(tiles);
    expect(chip).not.toBeNull();
    expect(document.querySelectorAll('.tile[hidden]')).toHaveLength(0);
    expect(Number(chip!.textContent!.match(/\d+/)![0]) + tiles).toBe(40);
  });
});

describe('every remote voice is played, whatever is drawn', () => {
  const remote = (id: string, local = false) => {
    const track = { attach: vi.fn(), detach: vi.fn() };
    const p = { identity: id, isLocal: local, getTrackPublication: (s: string) => (s === 'microphone' ? { track } : undefined) };
    return { p: p as unknown as Participant, track };
  };

  it('attaches the microphone of each remote participant to an audio element, never your own', () => {
    const list = [remote('me', true), remote('a'), remote('b'), remote('c')];
    const { container } = render(<AudioSink participants={list.map((x) => x.p)} />);
    expect(list[0]!.track.attach).not.toHaveBeenCalled();
    for (const x of list.slice(1)) expect(x.track.attach).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll('audio').length).toBe(6); // a microphone and a screen-sound element per remote person
  });

  it('keeps playing for people whose tile is on another page of a paged gallery', () => {
    const list = Array.from({ length: 40 }, (_, i) => remote(`p${i}`, i === 0));
    render(
      <>
        <CallView {...view({ layout: 'gallery', participants: people(40) })} />
        <AudioSink participants={list.map((x) => x.p)} />
      </>,
    );
    expect(document.querySelectorAll('.grid .tile[data-identity]')).toHaveLength(25);
    expect(list.filter((x) => (x.track.attach as ReturnType<typeof vi.fn>).mock.calls.length > 0)).toHaveLength(39);
  });

  it('detaches when the person goes', () => {
    const a = remote('a');
    const { rerender } = render(<AudioSink participants={[a.p]} />);
    rerender(<AudioSink participants={[]} />);
    expect(a.track.detach).toHaveBeenCalled();
  });
});
