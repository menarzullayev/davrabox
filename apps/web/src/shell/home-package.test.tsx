// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ActivityItem, Meeting, PersonalRoom } from '../api';
import { HomeScreen, type HomeScreenProps } from '../home/HomeScreen';
import type { HomeApi } from '../home/homeApi';
import { PersonalRoomCard } from '../home/PersonalRoomCard';
import { RecentActivity, formatDuration } from '../home/RecentActivity';
import { nextSlot, scheduledIso } from '../home/NewMeetingDialog';
import { RecordingsPage } from '../pages/RecordingsPage';
import { CHECKS, resultOf, rmsLevel } from '../pages/DevicesPage';
import { bindBoardsToUser, createBoard, deleteBoard, listBoards, loadBoard, removeBoard, renameBoard, restoreBoard, saveBoard, type BoardStore } from '../pages/boards-store';
import { ToastProvider } from '../ui';
import { onLinkClick, pathFor, sectionFromPath, SECTIONS } from './nav';
import { sectionTitle } from './AppShell';
import { LAB_NOW, labMeetings } from '../home/HomeLab';

afterEach(() => {
  cleanup();
  history.replaceState({}, '', '/');
});

const ROOM: PersonalRoom = { code: '41234567890', title: 'Alisher — personal room', waitingRoom: true, hasPasscode: false, guests: 'off' };

function fakeApi(over: Partial<HomeApi> = {}): HomeApi {
  return {
    personalRoom: vi.fn(async () => ({ room: null, policy: { requirePasscode: false, guestPolicy: 'off' as const } })),
    ensurePersonalRoom: vi.fn(async () => ROOM),
    updatePersonalRoom: vi.fn(async (p) => ({ ...ROOM, ...(p.waitingRoom !== undefined ? { waitingRoom: p.waitingRoom } : {}) })),
    regeneratePersonalRoom: vi.fn(async () => ({ ...ROOM, code: '49999999999' })),
    recentActivity: vi.fn(async () => ({ items: [] })),
    myRecordings: vi.fn(async () => ({ enabled: false, items: [] })),
    downloadRecording: vi.fn(async () => new Blob()),
    deleteRecording: vi.fn(async () => ({ deleted: true })),
    connectionTest: vi.fn(async () => ({ url: 'wss://x', token: 't' })),
    ...over,
  };
}
const wrap = (ui: React.ReactNode) => render(<ToastProvider dismissLabel="Dismiss" regionLabel="Notifications">{ui}</ToastProvider>);

describe('navigation paths', () => {
  it('maps every section to its path and back; unknown paths are home', () => {
    for (const s of SECTIONS) expect(sectionFromPath(pathFor(s))).toBe(s);
    expect(sectionFromPath('/app/')).toBe('home');
    expect(sectionFromPath('/app/nope')).toBe('home');
    expect(sectionFromPath('/app/settings/')).toBe('settings');
  });
  it('a plain click navigates in place; a modified click keeps the browser behaviour', () => {
    const prevent = vi.fn();
    onLinkClick({ button: 0, metaKey: true, ctrlKey: false, shiftKey: false, altKey: false, preventDefault: prevent }, '/meetings');
    expect(prevent).not.toHaveBeenCalled();
    onLinkClick({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, preventDefault: prevent }, '/meetings');
    expect(prevent).toHaveBeenCalled();
    expect(location.pathname).toBe('/meetings');
  });
});

function homeProps(over: Partial<HomeScreenProps> = {}): HomeScreenProps {
  return {
    lang: 'en',
    onLang: vi.fn(),
    theme: 'dark',
    onTheme: vi.fn(),
    relayMode: false,
    onRelayMode: vi.fn(),
    profile: { name: 'Alisher Narzullayev' },
    isAdmin: false,
    meetings: labMeetings('few'),
    error: null,
    onDismissError: vi.fn(),
    initialCode: '',
    onJoin: vi.fn(async () => undefined),
    onCreate: vi.fn(async (d) => ({ id: 'n', code: '30011112222', title: d.title, waiting_room: true, locked: false, scheduled_at: d.scheduledAt ?? null, has_passcode: false, is_host: true }) as Meeting),
    onSignOut: vi.fn(),
    now: LAB_NOW,
    homeApi: fakeApi(),
    ...over,
  };
}

describe('left panel', () => {
  it('lists only the real sections in the agreed order (Library holds recordings and boards); Admin only for admins; the current one is marked', () => {
    const { rerender } = render(<HomeScreen {...homeProps({ section: 'meetings' })} />);
    const nav = screen.getByRole('navigation', { name: 'Main menu' });
    const names = within(nav).getAllByRole('link').map((a) => a.textContent);
    expect(names).toEqual(['Home', 'Meetings', 'Library', 'Settings', 'Help']);
    expect(within(nav).getByTestId('nav-meetings').getAttribute('aria-current')).toBe('page');
    rerender(<HomeScreen {...homeProps({ section: 'meetings', isAdmin: true })} />);
    expect(within(screen.getByRole('navigation', { name: 'Main menu' })).getAllByRole('link').map((a) => a.textContent)).toEqual(['Home', 'Meetings', 'Library', 'Admin panel', 'Organisation settings', 'Audit log', 'Integrations', 'Encryption keys', 'Settings', 'Help']);
  });
  it('each section renders its page', async () => {
    const { rerender } = render(<HomeScreen {...homeProps({ section: 'meetings' })} />);
    expect(screen.getByTestId('meetings-page')).toBeTruthy();
    rerender(<HomeScreen {...homeProps({ section: 'settings' })} />);
    expect(await screen.findByTestId('settings-page')).toBeTruthy();
    // Settings is one page with four link tabs; the panel keeps "Settings" lit on each of them.
    expect(['profile', 'settings', 'devices', 'appearance'].map((id) => screen.getByTestId(`st-tab-${id}`).getAttribute('href'))).toEqual(['/profile', '/settings', '/devices', '/appearance']);
    expect(screen.getByTestId('st-tab-settings').getAttribute('aria-current')).toBe('page');
    rerender(<HomeScreen {...homeProps({ section: 'appearance' })} />);
    expect(await screen.findByTestId('appearance-page')).toBeTruthy();
    expect(screen.getByTestId('nav-settings').getAttribute('aria-current')).toBe('page');
    rerender(<HomeScreen {...homeProps({ section: 'whiteboards' })} />);
    expect(await screen.findByTestId('whiteboards-page')).toBeTruthy();
    rerender(<HomeScreen {...homeProps({ section: 'recordings' })} />);
    expect(await screen.findByTestId('rc-local')).toBeTruthy();
  });
  it('home shows four tiles, Join and the personal room open under them; Schedule opens the date-time form directly', async () => {
    render(<HomeScreen {...homeProps()} />);
    expect(screen.getByTestId('new-meeting')).toBeTruthy();
    expect(screen.queryByTestId('join-form')).toBeNull();
    fireEvent.click(screen.getByTestId('open-join'));
    expect(document.activeElement).toBe(screen.getByTestId('join-form').querySelector('input'));
    fireEvent.click(screen.getByTestId('open-room'));
    expect(await screen.findByTestId('personal-room')).toBeTruthy();
    expect(screen.queryByTestId('join-form')).toBeNull();
    fireEvent.click(screen.getByTestId('schedule-meeting'));
    const dlg = await screen.findByRole('dialog', { name: 'Schedule a meeting' });
    expect(within(dlg).getByTestId('schedule-when')).toBeTruthy();
  });
});

describe('e2e selector compatibility', () => {
  it.each(['en', 'uz', 'ru'] as const)('the new-meeting dialog has the only "Create" button on home (%s)', async (lang) => {
    render(<HomeScreen {...homeProps({ lang })} />);
    fireEvent.click(screen.getByTestId('open-room'));
    await screen.findByTestId('pr-setup');
    fireEvent.click(screen.getByTestId('new-meeting'));
    await screen.findByTestId('new-meeting-submit');
    expect(screen.getAllByRole('button', { name: /Create|Yaratish|Создать/ })).toHaveLength(1);
  });
  it('in the admin console only the chosen section is the current page', () => {
    render(<HomeScreen {...homeProps({ isAdmin: true })} />);
    expect(screen.getByTestId('admin-link').getAttribute('aria-current')).toBeNull();
  });
});

describe('schedule helpers', () => {
  it('suggests the next half hour and refuses the past', () => {
    expect(nextSlot(new Date(2026, 10, 27, 9, 10))).toBe('2026-11-27T09:30');
    expect(nextSlot(new Date(2026, 10, 27, 9, 40))).toBe('2026-11-27T10:00');
    expect(nextSlot(new Date(2026, 10, 27, 23, 45))).toBe('2026-11-28T00:00');
    const now = new Date(2026, 10, 27, 9, 0);
    expect(scheduledIso('2026-11-27T08:00', now)).toBeNull();
    expect(scheduledIso('2026-13-01T08:00', now)).toBeNull();
    expect(scheduledIso('2026-11-27T10:00', now)).toBe(new Date(2026, 10, 27, 10, 0).toISOString());
  });
});

describe('personal room card', () => {
  it('first use: one button creates the room with a named title', async () => {
    const api = fakeApi();
    wrap(<PersonalRoomCard lang="en" api={api} name="Alisher" onJoin={vi.fn(async () => undefined)} />);
    fireEvent.click(await screen.findByTestId('pr-setup'));
    await waitFor(() => expect(screen.getByTestId('pr-code').textContent).toBe('412 3456 7890'));
    expect(api.ensurePersonalRoom).toHaveBeenCalledWith({ title: 'Alisher — personal room' });
  });
  it('an organization that requires passcodes asks for one before creating', async () => {
    const api = fakeApi({ personalRoom: vi.fn(async () => ({ room: null, policy: { requirePasscode: true, guestPolicy: 'off' as const } })) });
    wrap(<PersonalRoomCard lang="en" api={api} name="A" onJoin={vi.fn(async () => undefined)} />);
    expect(await screen.findByTestId('pr-setup-passcode')).toBeTruthy();
  });
  it('enter joins the own room; regenerate asks first and shows the new number', async () => {
    const onJoin = vi.fn(async () => undefined);
    const api = fakeApi({ personalRoom: vi.fn(async () => ({ room: ROOM, policy: { requirePasscode: false, guestPolicy: 'waiting_room' as const } })) });
    wrap(<PersonalRoomCard lang="en" api={api} name="A" onJoin={onJoin} />);
    fireEvent.click(await screen.findByTestId('pr-start'));
    expect(onJoin).toHaveBeenCalledWith('41234567890');
    fireEvent.click(screen.getByTestId('pr-more'));
    fireEvent.click(screen.getByTestId('pr-regenerate'));
    expect(api.regeneratePersonalRoom).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByTestId('pr-regenerate-confirm'));
    await waitFor(() => expect(screen.getByTestId('pr-code').textContent).toBe('499 9999 9999'));
  });
  it('settings send only what changed; guests are never a setting (the room is the owner\'s, decision 102)', async () => {
    const api = fakeApi({ personalRoom: vi.fn(async () => ({ room: ROOM, policy: { requirePasscode: false, guestPolicy: 'waiting_room' as const } })) });
    wrap(<PersonalRoomCard lang="en" api={api} name="A" onJoin={vi.fn(async () => undefined)} />);
    fireEvent.click(await screen.findByTestId('pr-edit'));
    const dlg = await screen.findByRole('dialog', { name: 'Room settings' });
    expect(within(dlg).queryByTestId('guest-mode')).toBeNull();
    expect(dlg.textContent).toContain('anyone with the link and your passcode can join');
    fireEvent.click(within(dlg).getByTestId('pr-waiting'));
    fireEvent.submit(dlg.querySelector('form')!);
    await waitFor(() => expect(api.updatePersonalRoom).toHaveBeenCalledWith({ waitingRoom: false }));
  });
});

describe('personal room link with the passcode (decision 99)', () => {
  const protectedRoom = { ...ROOM, hasPasscode: true };
  const withClipboard = () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    return writeText;
  };
  it('offers "Copy with passcode" only when the room has one; the first time it asks for the passcode, then the link carries it', async () => {
    const writeText = withClipboard();
    const api = fakeApi({ personalRoom: vi.fn(async () => ({ room: { ...protectedRoom, code: '44444444444' }, policy: { requirePasscode: false, guestPolicy: 'off' as const } })) });
    wrap(<PersonalRoomCard lang="en" api={api} name="A" onJoin={vi.fn(async () => undefined)} />);
    fireEvent.click(await screen.findByTestId('pr-more'));
    fireEvent.click(await screen.findByTestId('pr-copy-pass'));
    const dlg = await screen.findByRole('dialog', { name: 'Link with the passcode' });
    fireEvent.change(within(dlg).getByTestId('pr-copy-pass-input'), { target: { value: '123456' } });
    fireEvent.submit(dlg.querySelector('form')!);
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(String(writeText.mock.calls[0]![0])).toMatch(/\/j\/44444444444#pwd=123456$/);
  });
  it('the passcode field is masked but is not a password input (a browser must not offer to save it as the account password)', async () => {
    vi.stubGlobal('CSS', { supports: () => true }); // jsdom cannot mask text; real browsers that can, take this branch
    const api = fakeApi({ personalRoom: vi.fn(async () => ({ room: protectedRoom, policy: { requirePasscode: false, guestPolicy: 'off' as const } })) });
    wrap(<PersonalRoomCard lang="en" api={api} name="A" onJoin={vi.fn(async () => undefined)} />);
    fireEvent.click(await screen.findByTestId('pr-edit'));
    const input = (await screen.findByTestId('pr-passcode')) as HTMLInputElement;
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(input.getAttribute('data-lpignore')).toBe('true');
    expect(input.type).toBe('text');
    vi.unstubAllGlobals();
  });
  it('a passcode the server keeps: shown on request, and "Copy with passcode" uses it without asking', async () => {
    const writeText = withClipboard();
    const api = fakeApi({ personalRoom: vi.fn(async () => ({ room: { ...protectedRoom, code: '45555555555', passcode: 'roomPass9' }, policy: { requirePasscode: false, guestPolicy: 'off' as const } })) });
    wrap(<PersonalRoomCard lang="en" api={api} name="A" onJoin={vi.fn(async () => undefined)} />);
    const value = await screen.findByTestId('pr-pass-view-value');
    expect(value.textContent).not.toContain('roomPass9');
    fireEvent.click(screen.getByTestId('pr-pass-view-toggle'));
    expect(value.textContent).toBe('roomPass9');
    fireEvent.click(screen.getByTestId('pr-more'));
    fireEvent.click(screen.getByTestId('pr-copy-pass'));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(String(writeText.mock.calls[0]![0])).toMatch(/\/j\/45555555555#pwd=roomPass9$/);
  });
  it('no passcode: no such button', async () => {
    const api = fakeApi({ personalRoom: vi.fn(async () => ({ room: ROOM, policy: { requirePasscode: false, guestPolicy: 'off' as const } })) });
    wrap(<PersonalRoomCard lang="en" api={api} name="A" onJoin={vi.fn(async () => undefined)} />);
    await screen.findByTestId('pr-copy');
    fireEvent.click(screen.getByTestId('pr-more'));
    expect(screen.queryByTestId('pr-copy-pass')).toBeNull();
    expect(screen.getByTestId('pr-regenerate')).toBeTruthy();
  });
});

describe('recent activity', () => {
  const item = (over: Partial<ActivityItem> = {}): ActivityItem => ({
    id: 's1', meetingCode: '30011112222', title: 'Weekly sync', personal: false, isHost: true, startedAt: '2026-11-27T09:00:00Z', endedAt: '2026-11-27T09:42:00Z',
    durationSeconds: 42 * 60, participants: 4, guests: 1, peak: 3, files: 0, recordings: 0, ...over,
  });
  it('says so when nothing ended yet (no invented rows)', async () => {
    render(<RecentActivity lang="en" api={{ recentActivity: async () => ({ items: [] }) }} />);
    expect((await screen.findByTestId('ra-empty')).textContent).toBe('Ended meetings will appear here.');
  });
  it('shows duration and head count; files and recordings only when there were any', async () => {
    render(<RecentActivity lang="en" api={{ recentActivity: async () => ({ items: [item(), item({ id: 's2', files: 2, recordings: 1, guests: 0 })] }) }} />);
    const rows = await screen.findAllByTestId('ra-item');
    expect(within(rows[0]!).getByTestId('ra-duration').textContent).toBe('42 min');
    expect(within(rows[0]!).getByTestId('ra-people').textContent).toBe('Participants: 4, guests: 1');
    expect(within(rows[0]!).queryByTestId('ra-files')).toBeNull();
    expect(within(rows[1]!).getByTestId('ra-files').textContent).toBe('Files: 2');
    expect(within(rows[1]!).getByTestId('ra-recordings').textContent).toBe('Recordings: 1');
  });
  it('formats lengths as people read them', () => {
    expect(formatDuration('en', 20)).toBe('under a minute');
    expect(formatDuration('en', 65 * 60)).toBe('1 h 5 min');
    expect(formatDuration('uz', 5 * 60)).toBe('5 daq');
  });
});

describe('recordings page', () => {
  it('with no stored recordings it explains that recordings stay on the recorder’s computer and lists nothing', async () => {
    wrap(<RecordingsPage lang="en" api={fakeApi()} />);
    expect(await screen.findByTestId('rc-local')).toBeTruthy();
    expect(screen.getByTestId('rc-local').textContent).toMatch(/saved on your computer/);
    expect(screen.queryAllByTestId('rc-item')).toHaveLength(0);
  });
  it('lists finished recordings with a download', async () => {
    const api = fakeApi({ myRecordings: async () => ({ enabled: true, items: [{ id: 'r1', meetingCode: '30011112222', title: 'Demo', startedAt: '2026-11-27T09:00:00Z', endedAt: null, sizeBytes: 5 * 1_048_576 }] }) });
    wrap(<RecordingsPage lang="en" api={api} />);
    const row = await screen.findByTestId('rc-item');
    expect(within(row).getByText('5 MB')).toBeTruthy();
    expect(screen.getByTestId('rc-legacy').textContent).toMatch(/before recording moved to the browser/);
  });
  it('a stored recording never gets dead buttons: download and delete stay usable whatever the server says about recording', async () => {
    const api = fakeApi({ myRecordings: async () => ({ enabled: false, items: [{ id: 'r1', meetingCode: '30011112222', title: 'Demo', startedAt: '2026-11-27T09:00:00Z', endedAt: null, sizeBytes: 1 }] }) });
    wrap(<RecordingsPage lang="en" api={api} />);
    expect((await screen.findByTestId('rc-download')).hasAttribute('disabled')).toBe(false);
    expect(screen.getByTestId('rc-delete').hasAttribute('disabled')).toBe(false);
  });
  it('deletes a stored recording only after asking', async () => {
    const api = fakeApi({ myRecordings: async () => ({ enabled: true, items: [{ id: 'r1', meetingCode: '30011112222', title: 'Demo', startedAt: '2026-11-27T09:00:00Z', endedAt: null, sizeBytes: 5 * 1_048_576 }] }) });
    wrap(<RecordingsPage lang="en" api={api} />);
    fireEvent.click(await screen.findByTestId('rc-delete'));
    expect(api.deleteRecording).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByTestId('rc-delete-confirm'));
    });
    expect(api.deleteRecording).toHaveBeenCalledWith('r1');
    await waitFor(() => expect(screen.queryByTestId('rc-item')).toBeNull());
  });
});

describe('device check helpers', () => {
  it('maps LiveKit check results, warnings included', () => {
    expect(resultOf({ status: 3, logs: [] })).toBe('pass');
    expect(resultOf({ status: 3, logs: [{ level: 'warning' }] })).toBe('warn');
    expect(resultOf({ status: 4, logs: [] })).toBe('fail');
    expect(resultOf({ status: 2, logs: [] })).toBe('skipped');
    expect(CHECKS.map((c) => c.id)).toEqual(['ws', 'rtc', 'turn', 'proto', 'audio', 'video']);
  });
  it('silence is level 0, a loud signal is clipped to 1', () => {
    expect(rmsLevel(new Uint8Array(32).fill(128))).toBe(0);
    expect(rmsLevel(Uint8Array.from({ length: 32 }, (_, i) => (i % 2 ? 255 : 0)))).toBe(1);
  });
});

describe('personal boards store (device only)', () => {
  const mem = (): BoardStore => {
    const m = new Map<string, string>();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
  };
  it('a deleted board comes back whole with Undo (same id, name and drawing)', () => {
    const s = mem();
    const a = createBoard('Plan', 1, s);
    saveBoard(a.id, [{ id: 'e1' }], 2, s);
    const snap = removeBoard(a.id, s)!;
    expect(listBoards(s)).toEqual([]);
    expect(loadBoard(a.id, s)).toEqual([]);
    restoreBoard(snap, s);
    expect(listBoards(s).map((x) => [x.id, x.name])).toEqual([[a.id, 'Plan']]);
    expect(loadBoard(a.id, s)).toEqual([{ id: 'e1' }]);
    expect(removeBoard('ffffffffffffffff', s)).toBeNull();
  });
  it('create, save, rename, list newest first, delete', () => {
    const s = mem();
    const a = createBoard('Plan', 1, s);
    const b = createBoard('  Ideas  ', 2, s);
    expect(listBoards(s).map((x) => x.name)).toEqual(['Ideas', 'Plan']);
    saveBoard(a.id, [{ id: 'e1' }], 3, s);
    expect(loadBoard(a.id, s)).toEqual([{ id: 'e1' }]);
    expect(listBoards(s)[0]!.id).toBe(a.id);
    renameBoard(b.id, 'Ideas v2', s);
    expect(listBoards(s).find((x) => x.id === b.id)!.name).toBe('Ideas v2');
    deleteBoard(a.id, s);
    expect(listBoards(s).map((x) => x.id)).toEqual([b.id]);
    expect(loadBoard(a.id, s)).toEqual([]);
  });
  it('ignores a damaged index and refuses bad ids', () => {
    const s = mem();
    s.setItem('davra.boards', '{"not":"a list"}');
    expect(listBoards(s)).toEqual([]);
    expect(loadBoard('../../x', s)).toEqual([]);
    expect(() => saveBoard('../x', [], 1, s)).toThrow();
  });
  it('each account sees only its own boards; boards from before move to the first account that signs in', () => {
    const s = mem();
    const old = createBoard('Old', 1, s); // unscoped, as stored before lists were per account
    try {
      bindBoardsToUser('user-a', s);
      expect(listBoards(s).map((x) => x.id)).toEqual([old.id]);
      expect(s.getItem('davra.boards')).toBeNull();
      createBoard('A only', 2, s);
      bindBoardsToUser('user-b', s);
      expect(listBoards(s)).toEqual([]);
      bindBoardsToUser('user-a', s);
      expect(listBoards(s).map((x) => x.name)).toEqual(['A only', 'Old']);
    } finally {
      bindBoardsToUser(null, s);
    }
  });
});

describe('phone tab bar and page titles', () => {
  it('the tab bar is links built from the side panel list (same words); New sits in the middle; Profile is in More', () => {
    render(<HomeScreen {...homeProps({ section: 'profile' })} />);
    const tab = (id: string) => screen.getByTestId(`tab-${id}`);
    expect(['home', 'meetings', 'settings'].map((id) => [tab(id).tagName, tab(id).getAttribute('href'), tab(id).textContent])).toEqual([
      ['A', '/', 'Home'],
      ['A', '/meetings', 'Meetings'],
      ['A', '/settings', 'Settings'],
    ]);
    expect(tab('settings').getAttribute('aria-current')).toBe('page');
    expect(tab('new').getAttribute('aria-label')).toBe('New meeting');
    fireEvent.click(tab('more'));
    expect(screen.getByTestId('more-profile').getAttribute('href')).toBe('/profile');
  });
  it('each section names the browser tab', () => {
    expect(sectionTitle('en', 'meetings')).toBe('Meetings - SamMeet');
    expect(sectionTitle('en', 'appearance')).toBe('Settings - SamMeet');
    expect(sectionTitle('en', 'whiteboards')).toBe('Library - SamMeet');
    render(<HomeScreen {...homeProps({ section: 'recordings' })} />);
    expect(document.title).toBe('Library - SamMeet');
  });
});
