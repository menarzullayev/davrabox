// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JoinLinkPrompt } from '../session/JoinLinkPrompt';
import { joinLinkAction, parseJoinLink, watchJoinLinks, type JoinLink } from './join-links';

const O = 'https://meet.example';
const KEY = 'A'.repeat(43);

afterEach(cleanup);

describe('parseJoinLink', () => {
  it('reads a bare code and the three link shapes of this origin', () => {
    expect(parseJoinLink('12345678901', O)).toEqual({ code: '12345678901' });
    expect(parseJoinLink(`${O}/j/12345678901`, O)?.code).toBe('12345678901');
    expect(parseJoinLink(`${O}/app?join=12345678901`, O)?.code).toBe('12345678901');
    expect(parseJoinLink(`${O}/app/m/12345678901/call`, O)?.code).toBe('12345678901');
  });
  it('keeps the key and passcode of the fragment', () => {
    expect(parseJoinLink(`${O}/j/12345678901#k=${KEY}&pwd=ab12`, O)).toEqual({ code: '12345678901', key: KEY, passcode: 'ab12' });
  });
  it('refuses other origins and malformed codes', () => {
    expect(parseJoinLink('https://evil.example/j/12345678901', O)).toBeNull();
    expect(parseJoinLink(`${O}/j/123`, O)).toBeNull();
    expect(parseJoinLink(42, O)).toBeNull();
  });
});

describe('watchJoinLinks', () => {
  it('hears the Android window event and the desktop bridge, the bridge registered once', () => {
    const bridge: Array<(c: string) => void> = [];
    const win = Object.assign(window, { davraDesktop: { onJoinLink: (cb: (c: string) => void) => void bridge.push(cb) } });
    const a = vi.fn<(l: JoinLink) => void>();
    const stop = watchJoinLinks(a, win);
    window.dispatchEvent(new CustomEvent('sammeet:join', { detail: { url: `${location.origin}/j/12345678901` } }));
    expect(a).toHaveBeenLastCalledWith({ code: '12345678901' });
    bridge[0]!('10987654321');
    expect(a).toHaveBeenLastCalledWith({ code: '10987654321' });
    window.dispatchEvent(new CustomEvent('sammeet:join', { detail: { url: 'https://evil.example/j/12345678901' } }));
    expect(a).toHaveBeenCalledTimes(2);
    stop();
    window.dispatchEvent(new CustomEvent('sammeet:join', { detail: { url: `${location.origin}/j/12345678901` } }));
    expect(a).toHaveBeenCalledTimes(2);
    const b = vi.fn();
    watchJoinLinks(b, win)(); // a second listener (StrictMode, remount) does not register the bridge again
    expect(bridge).toHaveLength(1);
  });
});

describe('what a shell link does', () => {
  it('asks in a call, opens when signed in, remembers when signed out', () => {
    expect(joinLinkAction(true, true)).toBe('ask');
    expect(joinLinkAction(false, true)).toBe('open');
    expect(joinLinkAction(false, false)).toBe('remember');
  });
  it('the prompt names the meeting and switches only on confirm', () => {
    const go = vi.fn();
    const stay = vi.fn();
    render(<JoinLinkPrompt lang="en" code="12345678901" onConfirm={go} onDismiss={stay} />);
    expect(screen.getByTestId('join-link-prompt').textContent).toContain('Join meeting 12345678901? You will leave this meeting.');
    expect(go).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Stay'));
    expect(stay).toHaveBeenCalledTimes(1);
    expect(go).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('join-link-go'));
    expect(go).toHaveBeenCalledTimes(1);
  });
});

describe('JoinLinkPrompt placement (2026-12-22 polish)', () => {
  it('sits under the top bar through its stylesheet, not fixed over the control bar at the bottom', () => {
    render(<JoinLinkPrompt lang="en" code="12345678901" onConfirm={() => undefined} onDismiss={() => undefined} />);
    const box = screen.getByTestId('join-link-prompt');
    expect(box.getAttribute('style')).toBeNull();
    expect(box.className).toContain('dv-joinlink');
    const css = readFileSync(join(__dirname, '../session/joinLinkPrompt.css'), 'utf8');
    const rule = css.slice(css.indexOf('.dv-joinlink {'), css.indexOf('}', css.indexOf('.dv-joinlink {')));
    expect(rule).toMatch(/top:/);
    expect(rule).not.toMatch(/bottom:/);
  });
});
