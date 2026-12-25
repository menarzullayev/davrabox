// @vitest-environment jsdom
// "Edit meeting" and "Remove from list" (like Zoom): the host's row actions live in one "more" menu per row.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Meeting } from '../api';
import { HomeScreen, type HomeScreenProps } from './HomeScreen';
import { LAB_NOW } from './HomeLab';
import { editPatch } from './EditMeetingDialog';
import { rowMenuItems } from './Timeline';
import { formatClock, groupMeetings, type TimelineMeeting } from './logic';
import { scheduledIso } from './NewMeetingDialog';
import { fromWall, setDisplay, toWall } from '../profile/display';

afterEach(cleanup);

const HOUR = 3_600_000;
const upcoming: Meeting = {
  id: 'u1',
  code: '30011112222',
  title: 'Weekly sync',
  waiting_room: true,
  locked: false,
  scheduled_at: new Date(LAB_NOW.getTime() + 3 * HOUR).toISOString(),
  created_at: new Date(LAB_NOW.getTime() - HOUR).toISOString(),
  has_passcode: true,
  passcode: 'KNOWN-PASS',
  is_host: true,
};
const ended: Meeting = { ...upcoming, id: 'e1', code: '30033334444', title: 'Old review', scheduled_at: null, ended_at: new Date(LAB_NOW.getTime() - 2 * HOUR).toISOString() };

function props(over: Partial<HomeScreenProps> = {}): HomeScreenProps {
  return {
    section: 'meetings', // the whole list with its tabs (home shows only a short list)
    lang: 'en',
    onLang: vi.fn(),
    theme: 'dark',
    onTheme: vi.fn(),
    relayMode: false,
    onRelayMode: vi.fn(),
    profile: { name: 'Alisher' },
    isAdmin: false,
    meetings: [upcoming, ended],
    error: null,
    onDismissError: vi.fn(),
    initialCode: '',
    onJoin: vi.fn(async () => undefined),
    onCreate: vi.fn(async () => upcoming),
    onSignOut: vi.fn(),
    now: LAB_NOW,
    ...over,
  };
}
const tm = (m: Meeting): TimelineMeeting => ({ ...m, start: m.scheduled_at ? new Date(m.scheduled_at) : null, created: null });

describe('row menu', () => {
  const all = { onEdit: vi.fn(), onCalendar: vi.fn(), onGuests: vi.fn(), onCancel: vi.fn() };
  it('an upcoming meeting offers Edit, calendar, guests and Cancel; an ended one only Remove from list', () => {
    expect(rowMenuItems('en', tm(upcoming), 'upcoming', all).map((i) => i.testId)).toEqual(['edit-row', 'cal-row', 'guests-row', 'cancel-row']);
    expect(rowMenuItems('en', tm(upcoming), 'upcoming', all).at(-1)?.label).toBe('Cancel meeting');
    const endedItems = rowMenuItems('en', tm(ended), 'recent', all);
    expect(endedItems.map((i) => i.testId)).toEqual(['cancel-row']);
    expect(endedItems[0]?.label).toBe('Remove from list');
  });
  it('a meeting without a time can still be changed, also a day later; it is removed, not cancelled', () => {
    for (const g of ['recent', 'earlier'] as const) {
      const items = rowMenuItems('en', tm({ ...upcoming, scheduled_at: null }), g, all);
      expect(items.map((i) => i.testId)).toEqual(['edit-row', 'cal-row', 'guests-row', 'cancel-row']);
      expect(items.at(-1)?.label).toBe('Remove from list');
    }
    expect(rowMenuItems('en', tm(upcoming), 'earlier', all).map((i) => i.testId)).toEqual(['cancel-row']); // its time has passed
  });
  it('is empty for someone who does not host the meeting, and a live meeting cannot be cancelled from the list', () => {
    expect(rowMenuItems('en', tm({ ...upcoming, is_host: false }), 'upcoming', all)).toEqual([]);
    expect(rowMenuItems('en', tm(upcoming), 'now', all).map((i) => i.testId)).toEqual(['edit-row', 'cal-row', 'guests-row']);
  });
});

describe('editPatch', () => {
  const base = { title: 'Weekly sync', scheduled: true, whenIso: upcoming.scheduled_at, waitingRoom: true, passcode: 'KNOWN-PASS' };
  it('sends only what changed', () => {
    expect(editPatch(tm(upcoming), base)).toEqual({});
    expect(editPatch(tm(upcoming), { ...base, title: '  New name ' })).toEqual({ title: 'New name' });
    expect(editPatch(tm(upcoming), { ...base, scheduled: false })).toEqual({ scheduledAt: null });
    expect(editPatch(tm(upcoming), { ...base, waitingRoom: false, passcode: 'NEW-PASS-1' })).toEqual({ waitingRoom: false, passcode: 'NEW-PASS-1' });
  });
  it('"Remove passcode" sends null, only when the meeting has one', () => {
    expect(editPatch(tm({ ...upcoming, has_passcode: true }), { ...base, removePasscode: true })).toEqual({ passcode: null });
    expect(editPatch(tm({ ...upcoming, has_passcode: false, passcode: null }), { ...base, passcode: '', removePasscode: true })).toEqual({});
  });
  it('an empty passcode field keeps the passcode (older meetings do not show it)', () => {
    expect(editPatch(tm({ ...upcoming, passcode: null }), { ...base, passcode: '' })).toEqual({});
  });
});

describe('edit and remove from the home screen', () => {
  it('Edit opens the dialog with the current values and saves only the change', async () => {
    const onEditMeeting = vi.fn(async () => undefined);
    render(<HomeScreen {...props({ onEditMeeting, onCancelMeeting: vi.fn(async () => undefined) })} />);
    fireEvent.click(screen.getByRole('tab', { name: /^Upcoming/ }));
    fireEvent.click(screen.getByTestId('row-more'));
    fireEvent.click(screen.getByTestId('edit-row'));
    const title = (await screen.findByTestId('edit-title')) as HTMLInputElement;
    expect(title.value).toBe('Weekly sync');
    expect((screen.getByTestId('edit-passcode') as HTMLInputElement).value).toBe('KNOWN-PASS');
    fireEvent.change(title, { target: { value: 'Weekly planning' } });
    fireEvent.click(screen.getByTestId('edit-save'));
    await waitFor(() => expect(onEditMeeting).toHaveBeenCalledWith('30011112222', { title: 'Weekly planning' }));
  });

  it('an ended meeting is removed from the list after a confirmation that says so', async () => {
    const onCancelMeeting = vi.fn(async () => undefined);
    render(<HomeScreen {...props({ onCancelMeeting, onEditMeeting: vi.fn(async () => undefined) })} />);
    fireEvent.click(screen.getByRole('tab', { name: /^Ended/ }));
    fireEvent.click(screen.getByTestId('row-more'));
    fireEvent.click(screen.getByTestId('cancel-row'));
    expect(await screen.findByText('Remove this meeting?')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cancel-confirm'));
    await waitFor(() => expect(onCancelMeeting).toHaveBeenCalledWith('30033334444'));
  });
});

describe('the remove question', () => {
  it('keeps its words when the list is rebuilt under it', async () => {
    const p = props({ meetings: [ended], onCancelMeeting: vi.fn(async () => undefined) });
    const { rerender } = render(<HomeScreen {...p} />);
    fireEvent.click(screen.getByRole('tab', { name: /^Ended/ }));
    fireEvent.click(screen.getByTestId('row-more'));
    fireEvent.click(screen.getByTestId('cancel-row'));
    expect(await screen.findByText('Remove this meeting?')).toBeTruthy();
    rerender(<HomeScreen {...p} meetings={[]} />);
    expect(screen.getByText('Remove this meeting?')).toBeTruthy();
  });
});

describe('times follow the zone of the profile', () => {
  afterEach(() => setDisplay({ timeZone: null }));
  it('a picked time means the same clock the list shows', () => {
    // 10:00 in Tashkent (UTC+5) and in New York (UTC-5 in winter): whatever the device is set to.
    const now = new Date('2026-12-25T19:30:00Z');
    setDisplay({ timeZone: 'Asia/Tashkent' });
    expect(scheduledIso('2026-12-26T10:00', now)).toBe('2026-12-26T05:00:00.000Z');
    expect(toWall(new Date('2026-12-26T05:00:00Z'))).toBe('2026-12-26T10:00');
    expect(formatClock(new Date('2026-12-26T05:00:00Z'))).toBe('10:00');
    // 00:30 on the 26th there: a meeting at 10:00 is later today.
    expect(groupMeetings([{ ...upcoming, scheduled_at: '2026-12-26T05:00:00Z' }], now).later).toHaveLength(1);
    setDisplay({ timeZone: 'America/New_York' });
    expect(scheduledIso('2026-12-26T10:00', now)).toBe('2026-12-26T15:00:00.000Z');
    expect(fromWall('2026-03-08T02:30')).toBeNull(); // skipped by the clock change
    expect(fromWall('2026-03-08T03:30')?.toISOString()).toBe('2026-03-08T07:30:00.000Z');
    expect(fromWall('2026-13-45T99:99')).toBeNull();
  });
});

describe('untimed group', () => {
  it('a group where no meeting has a start drops the clock column and rail; a timed one keeps them', () => {
    const { container, unmount } = render(<HomeScreen {...props({ meetings: [ended] })} />);
    expect(container.querySelector('.hm-list[data-untimed]')).not.toBeNull();
    unmount();
    const timed = render(<HomeScreen {...props({ meetings: [upcoming] })} />);
    expect(timed.container.querySelector('.hm-list')).not.toBeNull();
    expect(timed.container.querySelector('.hm-list[data-untimed]')).toBeNull();
  });
});
