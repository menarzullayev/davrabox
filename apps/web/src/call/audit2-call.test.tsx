// @vitest-environment jsdom
// Call screen UX audit 2 (C14–C21): connecting state, shortcuts, rename validation, host-disabled controls, weak network,
// passing errors and the "you are muted" detector.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ControlBar, type ControlBarProps } from './ControlBar';
import { CallView, ERROR_MS, type CallViewProps } from './CallView';
import { RenameDialog, cleanName } from './RenameDialog';
import { ParticipantTile, tileDescription } from './Tile';
import { TALK_TICKS, levelOf, talkDetector } from './mutedTalk';
import { isTypingTarget, shortcutFor } from './shortcuts';
import type { ParticipantView } from './types';

const person = (i: number, over: Partial<ParticipantView> = {}): ParticipantView => ({
  id: `p${i}`, name: ['Nodir Aliyev', 'Aziz Karimov', 'Dilnoza Yusupova'][i] ?? `Person ${i}`, local: i === 0,
  speaking: false, micMuted: false, camOn: true, handUp: false, reaction: null, isCohost: false, ...over,
});

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, right: 1280, bottom: 560, width: 1280, height: 560, toJSON: () => ({}) });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: /min-width: 1180px/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }));
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const noop = () => undefined;
const bar = (over: Partial<ControlBarProps> = {}): ControlBarProps => ({
  lang: 'en', mic: true, cam: true, sharing: false, canShare: true, handUp: false, panel: null, unread: 0, waiting: 0,
  layout: 'davra', fallback: null, noiseOn: true, blurOn: false, relay: false,
  onMic: noop, onCam: noop, onShare: noop, onHand: noop, onReact: noop, onPanel: noop, onLayout: noop, onNoise: noop, onBlur: noop, onMoreOpen: noop, onLeave: noop, ...over,
});
const view = (over: Partial<CallViewProps> = {}): CallViewProps => ({
  lang: 'en', title: 'Weekly sync', connected: true, reconnecting: false, quality: 'good', error: null, onDismissError: vi.fn(),
  participants: [person(0), person(1)], speakerId: 'p1', sharer: null, renderMedia: () => null,
  role: 'member', manage: null, locked: false, requests: [], onDecide: vi.fn(),
  mic: true, cam: true, sharing: false, canShare: true, handUp: false, noiseOn: true, blurOn: false, relay: false,
  onMic: vi.fn(), onCam: vi.fn(), onShare: vi.fn(), onHand: vi.fn(), onReact: vi.fn(), onNoise: vi.fn(), onBlur: vi.fn(), onMoreOpen: vi.fn(), onLeave: vi.fn(),
  panel: null, onPanel: vi.fn(), unread: 0,
  chat: { lines: [], target: '', onTarget: vi.fn(), draft: 'hi', onDraft: vi.fn(), onSend: vi.fn((e) => e.preventDefault()), onAttach: vi.fn(), onSave: vi.fn() },
  layout: 'davra', onLayout: vi.fn(), ...over,
});

describe('C14: while connecting', () => {
  it('shows the controls that need the room as unavailable (with the reason) and keeps Leave working', () => {
    const onShare = vi.fn();
    const onHand = vi.fn();
    const onMic = vi.fn();
    const onLeave = vi.fn();
    render(<ControlBar {...bar({ connecting: true, onShare, onHand, onMic, onLeave, recording: { on: false, e2ee: false, busy: false, onToggle: vi.fn() } })} />);
    for (const id of ['mic', 'cam', 'share', 'hand', 'reactions', 'record']) {
      expect(screen.getByTestId(id).getAttribute('aria-disabled'), id).toBe('true');
    }
    expect(screen.getByTestId('share').textContent).toContain('Connecting');
    fireEvent.click(screen.getByTestId('share'));
    fireEvent.click(screen.getByTestId('hand'));
    fireEvent.click(screen.getByTestId('mic'));
    expect(onShare).not.toHaveBeenCalled();
    expect(onHand).not.toHaveBeenCalled();
    expect(onMic).not.toHaveBeenCalled();
    expect(screen.getByTestId('leave').hasAttribute('aria-disabled')).toBe(false);
    fireEvent.click(screen.getByTestId('leave'));
    expect(onLeave).toHaveBeenCalled();
  });

  it('CallView passes the connecting state down and the chat cannot send yet', () => {
    const onSend = vi.fn();
    render(<CallView {...view({ connected: false, panel: 'chat', chat: { ...view().chat, onSend } })} />);
    expect(screen.getByTestId('reactions').getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByTestId('chat-blocked').textContent).toContain('Connecting');
    expect((screen.getByTestId('chat-send') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(screen.getByTestId('chat-input').closest('form')!);
    expect(onSend).not.toHaveBeenCalled();
  });
});

describe('C15: keyboard shortcuts', () => {
  const key = (over: Partial<KeyboardEvent> & { key: string }) => ({ ctrlKey: false, altKey: false, metaKey: false, repeat: false, defaultPrevented: false, target: document.body, ...over }) as KeyboardEvent;

  it('maps plain M and V, and ignores modifiers, repeats, handled presses and typing', () => {
    expect(shortcutFor(key({ key: 'm' }))).toBe('mic');
    expect(shortcutFor(key({ key: 'M' }))).toBe('mic');
    expect(shortcutFor(key({ key: 'v' }))).toBe('cam');
    expect(shortcutFor(key({ key: 'x' }))).toBeNull();
    expect(shortcutFor(key({ key: 'm', ctrlKey: true }))).toBeNull();
    expect(shortcutFor(key({ key: 'v', metaKey: true }))).toBeNull();
    expect(shortcutFor(key({ key: 'm', altKey: true }))).toBeNull();
    expect(shortcutFor(key({ key: 'm', repeat: true }))).toBeNull();
    expect(shortcutFor(key({ key: 'm', defaultPrevented: true }))).toBeNull();
    const input = document.createElement('input');
    const area = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const inner = document.createElement('span');
    editable.appendChild(inner);
    document.body.append(input, area, editable);
    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(area)).toBe(true);
    expect(isTypingTarget(inner)).toBe(true);
    expect(isTypingTarget(document.body)).toBe(false);
    expect(shortcutFor(key({ key: 'm', target: input }))).toBeNull();
    input.remove();
    area.remove();
    editable.remove();
  });

  it('M and V switch the microphone and the camera once connected, never while typing in the chat', () => {
    const onMic = vi.fn();
    const onCam = vi.fn();
    const { rerender } = render(<CallView {...view({ connected: false, onMic, onCam })} />);
    fireEvent.keyDown(document.body, { key: 'm' });
    expect(onMic).not.toHaveBeenCalled();
    rerender(<CallView {...view({ onMic, onCam, panel: 'chat' })} />);
    fireEvent.keyDown(document.body, { key: 'm' });
    fireEvent.keyDown(document.body, { key: 'v' });
    expect(onMic).toHaveBeenCalledTimes(1);
    expect(onCam).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByTestId('chat-input'), { key: 'm' });
    fireEvent.keyDown(document.body, { key: 'm', ctrlKey: true });
    expect(onMic).toHaveBeenCalledTimes(1);
  });

  it('names the shortcut on the buttons and lists them in More', () => {
    render(<ControlBar {...bar()} />);
    expect(screen.getByTestId('mic').getAttribute('aria-keyshortcuts')).toBe('M');
    expect(screen.getByTestId('cam').getAttribute('aria-keyshortcuts')).toBe('V');
    fireEvent.focus(screen.getByTestId('mic'));
    expect(screen.getByRole('tooltip').textContent).toBe('Microphone (M)');
    fireEvent.click(screen.getByTestId('more'));
    expect(screen.getByTestId('shortcuts-note').textContent).toContain('M');
  });
});

describe('C16: renaming yourself', () => {
  it('cleans the name', () => {
    expect(cleanName('  Aziz   Karimov ')).toBe('Aziz Karimov');
    expect(cleanName('   ')).toBe('');
  });

  it('refuses an empty name: Save stays off and Enter says why', () => {
    const onSave = vi.fn();
    render(<RenameDialog lang="en" open initial="Aziz" onClose={vi.fn()} onSave={onSave} />);
    const input = screen.getByTestId('rename-input');
    fireEvent.change(input, { target: { value: '   ' } });
    expect((screen.getByTestId('rename-save') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.submit(input.closest('form')!);
    expect(onSave).not.toHaveBeenCalled();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.querySelector('.dx-field__error')?.textContent).toContain('The name cannot be empty');
    fireEvent.change(input, { target: { value: 'A' } });
    expect(input.hasAttribute('aria-invalid')).toBe(false);
  });

  it('Enter saves the trimmed name and Escape cancels', () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(<RenameDialog lang="en" open initial="Aziz" onClose={onClose} onSave={onSave} />);
    const input = screen.getByTestId('rename-input');
    fireEvent.change(input, { target: { value: '  Aziz  Karimov  ' } });
    expect(screen.getByTestId('rename-save').getAttribute('form')).toBe(input.closest('form')!.id);
    fireEvent.submit(input.closest('form')!);
    expect(onSave).toHaveBeenCalledWith('Aziz Karimov');
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(<RenameDialog lang="en" open={false} initial="Aziz" onClose={onClose} onSave={onSave} />);
    rerender(<RenameDialog lang="en" open initial="Aziz" onClose={onClose} onSave={onSave} />);
    fireEvent.keyDown(screen.getByTestId('rename-input'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});

describe('C19: controls the host turned off', () => {
  it('reactions are unavailable up front with the reason; the chat button says the chat is off', () => {
    const onPanel = vi.fn();
    render(<ControlBar {...bar({ reactionsOff: true, chatOff: true, onPanel })} />);
    const r = screen.getByTestId('reactions');
    expect(r.getAttribute('aria-disabled')).toBe('true');
    expect(r.textContent).toContain('Reactions are off in this meeting');
    fireEvent.click(r);
    expect(screen.queryByTestId('reaction-bar')).toBeNull();
    const chat = screen.getByTestId('chat-toggle');
    expect(chat.textContent).toContain('Chat is off in this meeting');
    // Still opens: the host side may write.
    fireEvent.click(chat);
    expect(onPanel).toHaveBeenCalledWith('chat');
  });

  it('the chat panel explains a blocked recipient and keeps Send off', () => {
    render(<CallView {...view({ panel: 'chat', chat: { ...view().chat, blocked: 'In this meeting you can write to the host only' } })} />);
    expect(screen.getByTestId('chat-blocked').textContent).toBe('In this meeting you can write to the host only');
    expect((screen.getByTestId('chat-send') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('C21: weak network, passing errors, talking while muted', () => {
  const base = { rect: { x: 0, y: 0, w: 240, h: 240 }, shape: 'rect' as const, slot: 'cell' as const, hidden: false, featured: false, lang: 'en' as const, animate: false, reduced: true, media: null, manage: null };

  it('marks someone else\'s poor or lost connection on their tile, in words too; never a good one or your own', () => {
    const { rerender } = render(<ParticipantTile p={person(1, { quality: 'poor' })} {...base} />);
    expect(screen.getByTestId('tile-weak-net')).toBeTruthy();
    expect(screen.getByRole('group').getAttribute('aria-label')).toContain('weak connection');
    rerender(<ParticipantTile p={person(1, { quality: 'good' })} {...base} />);
    expect(screen.queryByTestId('tile-weak-net')).toBeNull();
    expect(tileDescription(person(0, { quality: 'lost' }), 'en')).not.toContain('weak connection');
  });

  it('a passing error clears itself after a few seconds and can be closed sooner; a persistent one stays', () => {
    vi.useFakeTimers();
    const onDismissError = vi.fn();
    const { rerender } = render(<CallView {...view({ error: 'Could not send', onDismissError })} />);
    const err = document.querySelector('.error') as HTMLElement;
    expect(within(err).getByRole('button')).toBeTruthy();
    act(() => void vi.advanceTimersByTime(ERROR_MS - 100));
    expect(onDismissError).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(200));
    expect(onDismissError).toHaveBeenCalledTimes(1);
    rerender(<CallView {...view({ error: 'Wrong key', errorPersistent: true, onDismissError })} />);
    act(() => void vi.advanceTimersByTime(ERROR_MS * 3));
    expect(onDismissError).toHaveBeenCalledTimes(1);
  });

  it('measures loudness and needs sustained talking, forgiving short pauses', () => {
    expect(levelOf(new Uint8Array(64).fill(128))).toBe(0);
    expect(levelOf(new Uint8Array(64).fill(255))).toBeGreaterThan(0.9);
    const d = talkDetector();
    const results = [0.2, 0.2, 0.001, 0.2, 0.2, 0.2].map(d);
    expect(results.indexOf(true)).toBe(TALK_TICKS + 1);
    const quiet = talkDetector();
    expect(Array.from({ length: 20 }, () => quiet(0.01)).some(Boolean)).toBe(false);
  });
});
