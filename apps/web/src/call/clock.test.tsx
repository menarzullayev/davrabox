// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatClock, limitState } from './clock';
import { MeetingClock } from './MeetingClock';

describe('formatClock / limitState (decision 56)', () => {
  it.each([
    [0, '0:00'],
    [-5000, '0:00'],
    [59_999, '0:59'],
    [65_000, '1:05'],
    [3_599_000, '59:59'],
    [3_723_000, '1:02:03'],
  ])('%d ms is %s', (ms, text) => expect(formatClock(ms)).toBe(text));
  it.each([
    [10 * 60_000, 'ok'],
    [5 * 60_000 + 1, 'ok'],
    [5 * 60_000, 'warn'],
    [60_001, 'warn'],
    [60_000, 'urgent'],
    [1, 'urgent'],
    [0, 'over'],
    [-1000, 'over'],
  ])('%d ms left is %s', (ms, state) => expect(limitState(ms)).toBe(state));
});

describe('MeetingClock', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-02T10:00:00Z'));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('counts from the room start and shows no countdown without a limit', () => {
    render(<MeetingClock lang="en" startedAt="2026-12-02T09:58:00Z" />);
    expect(screen.getByTestId('clock').textContent).toContain('2:00');
    expect(screen.queryByTestId('time-left')).toBeNull();
    act(() => void vi.advanceTimersByTime(3000));
    expect(screen.getByTestId('clock').textContent).toContain('2:03');
  });

  it('shows the time left, turns amber at 5 minutes and red at 1, and announces each once', () => {
    render(<MeetingClock lang="en" startedAt="2026-12-02T09:30:00Z" endsAt="2026-12-02T10:06:00Z" />);
    expect(screen.getByTestId('time-left').textContent).toBe('6:00 left');
    expect(screen.getByTestId('time-left').getAttribute('data-state')).toBe('ok');
    expect(screen.getByTestId('time-announce').textContent).toBe('');
    act(() => void vi.advanceTimersByTime(61_000));
    expect(screen.getByTestId('time-left').getAttribute('data-state')).toBe('warn');
    expect(screen.getByTestId('time-announce').textContent).toBe('The trial meeting closes in 5 minutes');
    act(() => void vi.advanceTimersByTime(4 * 60_000));
    expect(screen.getByTestId('time-left').getAttribute('data-state')).toBe('urgent');
    expect(screen.getByTestId('time-announce').textContent).toBe('The trial meeting closes in 1 minute');
    act(() => void vi.advanceTimersByTime(61_000));
    expect(screen.getByTestId('time-left').textContent).toBe('Time is up');
  });
});
