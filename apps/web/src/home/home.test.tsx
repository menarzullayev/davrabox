// @vitest-environment jsdom
// Component tests of the home, sign-in and waiting screens. The "e2e selector compatibility" block lists every
// selector apps/e2e/*.e2e.mjs uses on these screens and proves the components still render them (the real e2e needs
// the full stack and runs after merging).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Meeting } from '../api';
import { dictionaries, type Lang } from '../i18n';
import { SignInScreen, WaitingView } from './AuthScreens';
import { HomeScreen, type HomeScreenProps } from './HomeScreen';
import { LAB_NOW, labMeetings } from './HomeLab';
import { pickOption } from '../ui/testing';

afterEach(cleanup);

const raf = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

function props(over: Partial<HomeScreenProps> = {}): HomeScreenProps {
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
    onCreate: vi.fn(async (d) => ({ id: 'new', code: '30011112222', title: d.title, waiting_room: d.waitingRoom, locked: false, scheduled_at: null, has_passcode: Boolean(d.passcode), is_host: true }) as Meeting),
    onSignOut: vi.fn(),
    now: LAB_NOW,
    ...over,
  };
}

const openTab = (name: RegExp | string) => fireEvent.click(screen.getByRole('tab', { name }));
/** The join form, opened from its tile when it is not open yet. */
const joinForm = () => {
  if (!screen.queryByTestId('join-form')) fireEvent.click(screen.getByTestId('open-join'));
  return screen.getByTestId<HTMLFormElement>('join-form');
};
const codeInput = () => joinForm().querySelector<HTMLInputElement>('input[inputmode=numeric]')!;

describe('created label on rows without a schedule', () => {
  const row = (title: string, created_at: string | undefined, scheduled_at: string | null = null): Meeting => ({
    id: title, code: '30000000001', title, waiting_room: true, locked: false, scheduled_at, created_at, has_passcode: false,
  });
  it('shows "Created just now", a time today and a date earlier; scheduled rows have none', () => {
    const meetings = [
      row('Fresh', new Date(LAB_NOW.getTime() - 20_000).toISOString()),
      row('Today', new Date(2026, 10, 23, 9, 5).toISOString()),
      row('Old', new Date(2026, 10, 20, 15, 24).toISOString()),
      row('Planned', new Date(2026, 10, 23, 9, 5).toISOString(), new Date(2026, 10, 24, 10, 0).toISOString()),
      row('Legacy', undefined),
    ];
    render(<HomeScreen {...props({ section: 'meetings', meetings })} />);
    const label = (t: string) => screen.getByText(t).closest('li')!.querySelector('[data-testid=row-created]')?.textContent;
    expect(screen.getByRole('tab', { selected: true }).textContent).toMatch(/^Ongoing/);
    expect(label('Fresh')).toBe('Created just now');
    expect(label('Today')).toBe('Created 09:05');
    expect(label('Legacy')).toBeUndefined();
    openTab(/^Ended/); // more than a day old and never scheduled: no longer "ongoing"
    expect(label('Old')).toBe('Created 20 November, 15:24');
    openTab(/^Upcoming/);
    expect(label('Planned')).toBeUndefined();
  });
});

describe('meeting tabs', () => {
  const tabNames = () => screen.getAllByRole('tab').map((t) => t.textContent);
  it('has Ongoing / Upcoming / Ended with counts and opens the first one that has meetings', () => {
    render(<HomeScreen {...props({ section: 'meetings', meetings: labMeetings('many') })} />);
    expect(tabNames()).toEqual(['Ongoing 4', 'Upcoming 6', 'Ended 4']);
    expect(screen.getByRole('tab', { selected: true }).textContent).toMatch(/^Ongoing/);
  });
  it('opens Upcoming when nothing is ongoing and Ended when only past meetings exist', () => {
    const past = { id: 'p', code: '30000000009', title: 'Past', waiting_room: true, locked: false, scheduled_at: new Date(2026, 10, 20, 10, 0).toISOString(), has_passcode: false } as Meeting;
    const soon = { ...past, id: 's', title: 'Soon', scheduled_at: new Date(2026, 10, 23, 18, 0).toISOString() };
    const { rerender } = render(<HomeScreen {...props({ section: 'meetings', meetings: [soon, past] })} />);
    expect(screen.getByRole('tab', { selected: true }).textContent).toMatch(/^Upcoming/);
    rerender(<HomeScreen {...props({ section: 'meetings', meetings: [past] })} />);
    expect(screen.getByRole('tab', { selected: true }).textContent).toMatch(/^Ended/);
  });
  it('shows a message in an empty tab and keeps the chosen tab when the list refreshes', () => {
    const past = { id: 'p', code: '30000000009', title: 'Past', waiting_room: true, locked: false, scheduled_at: new Date(2026, 10, 20, 10, 0).toISOString(), has_passcode: false } as Meeting;
    const { rerender } = render(<HomeScreen {...props({ section: 'meetings', meetings: [past] })} />);
    openTab(/^Upcoming/);
    expect(screen.getByTestId('tab-empty-upcoming').textContent).toBe('No upcoming meetings.');
    rerender(<HomeScreen {...props({ section: 'meetings', meetings: [past, { ...past, id: 'q', title: 'Past 2' }] })} />);
    expect(screen.getByRole('tab', { selected: true }).textContent).toMatch(/^Upcoming/);
  });
  it('moves between tabs with the arrow keys and is translated', () => {
    const { rerender } = render(<HomeScreen {...props({ section: 'meetings', meetings: labMeetings('many') })} />);
    fireEvent.keyDown(screen.getByRole('tab', { selected: true }), { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { selected: true }).textContent).toMatch(/^Upcoming/);
    rerender(<HomeScreen {...props({ section: 'meetings', lang: 'uz', meetings: labMeetings('many') })} />);
    expect(tabNames()).toEqual(['Davom etayotgan 4', 'Kutilayotgan 6', 'Tugagan 4']);
    rerender(<HomeScreen {...props({ section: 'meetings', lang: 'ru', meetings: labMeetings('many') })} />);
    expect(tabNames()).toEqual(['Идущие 4', 'Предстоящие 6', 'Завершённые 4']);
  });
});

describe('Plan & Limits panel', () => {
  const trial = (over = {}) => ({ trial: true, expired: false, endsAt: new Date(LAB_NOW.getTime() + 4 * 86_400_000).toISOString(), maxParticipants: 10, maxMinutes: 30, ...over });
  it('shows days left and the trial limits for a trial organization', () => {
    render(<HomeScreen {...props({ trial: trial(), isAdmin: true })} />);
    const panel = screen.getByTestId('plan-panel');
    expect(within(panel).getByRole('heading', { level: 2 }).textContent).toBe('Plan and limits');
    expect(within(panel).getByText('Free trial')).toBeTruthy();
    expect(within(screen.getByTestId('plan-days')).getByText('4')).toBeTruthy();
    expect(within(screen.getByTestId('plan-participants')).getByText('10')).toBeTruthy();
    expect(within(screen.getByTestId('plan-minutes')).getByText('30 min')).toBeTruthy();
  });
  it('stands under the meeting list and offers an administrator Upgrade and Contact us (no promo carousel)', () => {
    render(<HomeScreen {...props({ trial: trial(), isAdmin: true })} />);
    const list = screen.getByRole('region', { name: 'Upcoming meetings' });
    expect(list.compareDocumentPosition(screen.getByTestId('plan-panel')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('plan-upgrade').getAttribute('href')).toBe('/#pricing');
    expect(screen.getByTestId('plan-contact').getAttribute('href')).toMatch(/^mailto:/);
  });
  it('shows a member nothing about plans: no panel, no trial banner, no Upgrade', () => {
    render(<HomeScreen {...props({ trial: trial(), isAdmin: false, banner: { key: 'lnTrialEnds', n: 3 } })} />);
    expect(screen.queryByTestId('plan-panel')).toBeNull();
    expect(screen.queryByTestId('trial-reminder')).toBeNull();
    expect(screen.queryByTestId('plan-upgrade')).toBeNull();
  });
  it('says the trial ended (no "0 days left") and reads a limit the API did not send as Unlimited, never 0', () => {
    render(<HomeScreen {...props({ isAdmin: true, trial: trial({ endsAt: new Date(LAB_NOW.getTime() - 1000).toISOString(), expired: true, maxMinutes: null }) })} />);
    expect(within(screen.getByTestId('plan-panel')).getAllByText('Trial ended').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('plan-days')).toBeNull();
    expect(screen.getByTestId('plan-minutes').textContent).toContain('Unlimited');
  });
  it('an organization without a trial shows "Unlimited" to its administrator, with no trial badge and no Upgrade', () => {
    render(<HomeScreen {...props({ isAdmin: true, trial: { trial: false, expired: false, endsAt: null, maxParticipants: null, maxMinutes: null } })} />);
    const panel = screen.getByTestId('plan-panel');
    expect(panel.getAttribute('data-kind')).toBe('unlimited');
    expect(panel.textContent).not.toContain('Trial');
    expect(screen.queryByTestId('plan-days')).toBeNull();
    expect(screen.queryByTestId('plan-upgrade')).toBeNull();
  });
  it('is absent while the status is unknown and in a personal workspace', () => {
    const { rerender } = render(<HomeScreen {...props({ isAdmin: true, trial: null })} />);
    expect(screen.queryByTestId('plan-panel')).toBeNull();
    rerender(<HomeScreen {...props({ isAdmin: true, personal: true, trial: { trial: false, expired: false, endsAt: null, maxParticipants: null, maxMinutes: null } })} />);
    expect(screen.queryByTestId('plan-panel')).toBeNull();
  });
  it('speaks Uzbek and Russian too', () => {
    const { rerender } = render(<HomeScreen {...props({ lang: 'uz', isAdmin: true, trial: trial() })} />);
    expect(within(screen.getByTestId('plan-panel')).getByRole('heading').textContent).toBe('Tarif va cheklovlar');
    expect(within(screen.getByTestId('plan-participants')).getByText('10')).toBeTruthy();
    rerender(<HomeScreen {...props({ lang: 'ru', isAdmin: true, trial: trial() })} />);
    expect(within(screen.getByTestId('plan-minutes')).getByText('30 мин')).toBeTruthy();
  });
});

describe('HomeScreen content', () => {
  it('greets by first name and groups meetings now / later / recent / earlier', () => {
    render(<HomeScreen {...props()} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Good afternoon, Alisher');
    expect(screen.getByText('Monday, 23 November')).toBeTruthy();
    const groups = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent!.replace(/\d+$/, ''));
    // Home: what is next as one short list (no tabs, nothing ended) and a link to the whole list.
    expect(screen.queryByRole('tab')).toBeNull();
    expect(groups()).toEqual(['Now', 'Later today', 'Recent meetings']);
    expect(screen.getByTestId('home-all-meetings').getAttribute('href')).toBe('/meetings');
    cleanup();
    // The Meetings page: the same groups in Ongoing / Upcoming / Ended tabs.
    render(<HomeScreen {...props({ section: 'meetings' })} />);
    expect(groups()).toEqual(['Now', 'Recent meetings']);
    openTab(/^Upcoming/);
    expect(groups()).toEqual(['Later today']);
    openTab(/^Ended/);
    expect(groups()).toEqual(['Earlier']);
  });

  it('an ended meeting has no Join button (it cannot be joined again), an open one has', () => {
    const [a, b] = labMeetings('few')!;
    render(<HomeScreen {...props({ section: 'meetings', meetings: [{ ...a!, title: 'Finished one', ended_at: '2026-11-23T08:00:00Z' }, { ...b!, title: 'Open one', ended_at: null }] })} />);
    openTab(/^Ended/);
    const done = screen.getByText('Finished one').closest('li')!;
    expect(within(done).queryByRole('button', { name: /^Join/ })).toBeNull();
    expect(within(done).getByRole('button', { name: /copy/i })).toBeTruthy();
    cleanup();
    render(<HomeScreen {...props({ section: 'meetings', meetings: [{ ...b!, title: 'Open one', ended_at: null, scheduled_at: null }] })} />);
    const open = screen.getByText('Open one').closest('li')!;
    expect(within(open).getByRole('button', { name: /^Join/ })).toBeTruthy();
  });

  it('shows the passcode, locked and host markers on a row', () => {
    render(<HomeScreen {...props({ section: 'meetings' })} />);
    openTab(/^Upcoming/);
    const locked = screen.getByText('Client meeting'.replace('Client meeting', 'Mijozlar bilan uchrashuv')).closest('li')!;
    expect(within(locked).getByText('Locked')).toBeTruthy();
    const pass = screen.getByText('Loyiha taqdimoti').closest('li')!;
    expect(within(pass).getByText('Passcode')).toBeTruthy();
    openTab(/^Ongoing/);
    const host = screen.getByText('Haftalik yig‘ilish').closest('li')!;
    expect(within(host).getByText('You’re the host')).toBeTruthy();
    expect(within(host).getByText('In progress')).toBeTruthy();
  });

  it('shows skeletons while loading and the empty state without meetings', () => {
    const { rerender } = render(<HomeScreen {...props({ meetings: null })} />);
    expect(screen.getByRole('status', { name: 'Loading meetings…' }).getAttribute('aria-busy')).toBe('true');
    rerender(<HomeScreen {...props({ meetings: [] })} />);
    // Home has "New meeting" right above: one line, no second button. The Meetings page keeps the full empty state.
    expect(screen.getByText('No meetings coming up')).toBeTruthy();
    expect(screen.queryByTestId('new-meeting-empty')).toBeNull();
    cleanup();
    render(<HomeScreen {...props({ section: 'meetings', meetings: [] })} />);
    expect(screen.getByText('No meetings yet')).toBeTruthy();
    expect(screen.getByTestId('new-meeting-empty')).toBeTruthy();
  });

  it('shows the admin link only for admins', () => {
    const { rerender } = render(<HomeScreen {...props()} />);
    expect(screen.queryByTestId('admin-link')).toBeNull();
    rerender(<HomeScreen {...props({ isAdmin: true })} />);
    expect(screen.getByTestId('admin-link').getAttribute('href')).toBe('/admin');
    // The label is its own element: the icon rail of mid widths hides it and leaves the icon.
    expect(screen.getByTestId('admin-link').querySelector('.sh-link__label')?.textContent).toBe('Admin panel');
    // In plain sight, and the only administration in the main panel: the rest is in the admin panel's own (owner request 2026-12-25).
    expect(screen.getByTestId('admin-link').closest('details')).toBeNull();
    expect(screen.queryByTestId('admin-audit')).toBeNull();
  });

  it('survives 40% longer text: a very long title stays in its row and keeps its full text for assistive technology', () => {
    render(<HomeScreen {...props({ section: 'meetings', meetings: labMeetings('long') })} />);
    const rows: Element[] = [];
    for (const name of [/^Ongoing/, /^Upcoming/, /^Ended/]) {
      openTab(name);
      rows.push(...document.querySelectorAll('li.hm-row'));
    }
    expect(rows).toHaveLength(4);
    expect(rows.some((r) => r.querySelector('.hm-row__title')!.getAttribute('title')!.length > 100)).toBe(true);
  });

  it('copies the join link of a row', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<HomeScreen {...props()} />);
    const row = screen.getByText('Haftalik yig‘ilish').closest('li')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const link = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(link).toMatch(/\/j\/\d{11}$/);
    await waitFor(() => expect(within(row).getByRole('button', { name: 'Link copied' })).toBeTruthy());
  });
});

describe('the host sees the meeting passcode (stored by the server)', () => {
  const base = { waiting_room: true, locked: false, scheduled_at: null, created_at: new Date(LAB_NOW.getTime() - 60_000).toISOString(), has_passcode: true } as const;
  const hosted: Meeting = { ...base, id: 'h', code: '30000000011', title: 'Hosted', is_host: true, passcode: 'k7Q2mZ' };
  const joined: Meeting = { ...base, id: 'j', code: '30000000012', title: 'Joined', is_host: false };
  const clipboard = () => {
    const writeText = vi.fn(async (_s: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    return writeText;
  };
  it('"New meeting" from another screen waits for the person’s settings, so their passcode choice is kept', async () => {
    let give!: (v: unknown) => void;
    const settingsApi = { load: () => new Promise((r) => (give = r)) } as unknown as HomeScreenProps['settingsApi'];
    const onCreate = vi.fn().mockResolvedValue({ code: '12345678901', title: 'T' });
    history.replaceState({}, '', '/#new');
    render(<HomeScreen {...props({ settingsApi, onCreate })} />);
    await act(async () => undefined);
    expect(onCreate).not.toHaveBeenCalled();
    await act(async () => give({ items: [{ key: 'requirePasscode', value: true }] }));
    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate.mock.calls[0]![0]).toHaveProperty('passcode');
  });

  const settings = (embedPasscode: boolean) => ({ load: async () => ({ items: [{ key: 'embedPasscode', value: embedPasscode }] }) }) as unknown as HomeScreenProps['settingsApi'];

  it('is hidden until shown, can be copied, and only appears on meetings the server sent it for', async () => {
    const writeText = clipboard();
    render(<HomeScreen {...props({ meetings: [hosted, joined] })} />);
    const value = screen.getByTestId('row-passcode-30000000011-value');
    expect(value.textContent).toBe('••••••');
    fireEvent.click(screen.getByTestId('row-passcode-30000000011-toggle'));
    expect(value.textContent).toBe('k7Q2mZ');
    fireEvent.click(screen.getByTestId('row-passcode-30000000011-toggle'));
    expect(value.textContent).not.toContain('k7Q2mZ');
    fireEvent.click(screen.getByTestId('row-passcode-30000000011-copy'));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('k7Q2mZ'));
    // Someone else's protected meeting: the "Passcode" chip only, no value and no controls.
    const other = screen.getByText('Joined').closest('li')!;
    expect(other.querySelector('[data-testid^=row-passcode]')).toBeNull();
    expect(within(other).getByText('Passcode')).toBeTruthy();
  });

  it('"Copy link" carries it in the fragment after a reload (nothing remembered in the tab)', async () => {
    const writeText = clipboard();
    render(<HomeScreen {...props({ meetings: [hosted] })} />);
    fireEvent.click(within(screen.getByText('Hosted').closest('li')!).getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(String(writeText.mock.calls[0]![0])).toMatch(/\/j\/30000000011#pwd=k7Q2mZ$/);
  });

  it('"Copy link" leaves it out when "Put the passcode in the link" is off', async () => {
    const writeText = clipboard();
    const settingsApi = settings(false);
    render(<HomeScreen {...props({ meetings: [hosted], settingsApi })} />);
    await act(async () => {
      await raf();
    });
    fireEvent.click(within(screen.getByText('Hosted').closest('li')!).getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(String(writeText.mock.calls[0]![0])).toMatch(/\/j\/30000000011$/);
  });
});

describe('join by code or link', () => {
  it('validates as you type and turns a pasted link into its code', () => {
    render(<HomeScreen {...props()} />);
    fireEvent.change(codeInput(), { target: { value: '123 4567' } });
    expect(screen.getByText('4 more digits needed')).toBeTruthy();
    fireEvent.change(codeInput(), { target: { value: 'https://davrabox.example.test/?join=30812345678' } });
    expect(codeInput().value).toBe('308 1234 5678');
    expect(screen.getByText('Code taken from the link: 308 1234 5678')).toBeTruthy();
    fireEvent.change(codeInput(), { target: { value: '30812345678' } });
    expect(screen.getByText('Code looks right: 308 1234 5678')).toBeTruthy();
  });

  it('a pasted link brings its passcode, and the next link does not inherit it', async () => {
    const onJoin = vi.fn(async () => undefined);
    render(<HomeScreen {...props({ onJoin })} />);
    fireEvent.change(codeInput(), { target: { value: 'https://sammeet.example.test/j/30812345678#pwd=Abc%2012345' } });
    fireEvent.submit(joinForm());
    await waitFor(() => expect(onJoin).toHaveBeenLastCalledWith('30812345678', 'Abc 12345'));
    fireEvent.change(codeInput(), { target: { value: 'https://sammeet.example.test/j/30899999999' } });
    await waitFor(() => {
      fireEvent.submit(joinForm());
      expect(onJoin).toHaveBeenLastCalledWith('30899999999', undefined);
    });
  });

  it('flags clearly wrong input at once and an incomplete code on submit', () => {
    const onJoin = vi.fn(async () => undefined);
    render(<HomeScreen {...props({ onJoin })} />);
    fireEvent.change(codeInput(), { target: { value: 'abc' } });
    expect(screen.getAllByText('A code contains digits only').length).toBeGreaterThan(0);
    expect(codeInput().getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(codeInput(), { target: { value: '12345' } });
    expect(screen.queryByText('A code has at least 11 digits')).toBeNull();
    fireEvent.submit(joinForm());
    expect(screen.getAllByText('A code has at least 11 digits').length).toBeGreaterThan(0);
    expect(onJoin).not.toHaveBeenCalled();
  });

  it('submits the clean code with the passcode and does not double-submit while busy', async () => {
    let finish: () => void = () => undefined;
    const onJoin = vi.fn(() => new Promise<void>((r) => (finish = r)));
    render(<HomeScreen {...props({ onJoin, error: 'errWrongPasscode' })} />);
    fireEvent.change(codeInput(), { target: { value: '308 1234 5678' } });
    fireEvent.change(joinForm().querySelector('input[type=password]')!, { target: { value: 'secret-1' } });
    fireEvent.submit(joinForm());
    fireEvent.submit(joinForm());
    expect(onJoin).toHaveBeenCalledTimes(1);
    expect(onJoin).toHaveBeenCalledWith('30812345678', 'secret-1');
    await act(async () => finish());
  });

  it('prefills a pending code (?join= / sessionStorage)', () => {
    render(<HomeScreen {...props({ initialCode: '30812345678' })} />);
    expect(codeInput().value).toBe('308 1234 5678');
  });

  it('a protected meeting row hands over to the passcode field; an open one joins directly', async () => {
    const onJoin = vi.fn(async () => undefined);
    render(<HomeScreen {...props({ onJoin })} />);
    const protectedRow = screen.getByText('Loyiha taqdimoti').closest('li')!;
    fireEvent.click(within(protectedRow).getByRole('button', { name: /Join: Loyiha taqdimoti/ }));
    expect(onJoin).not.toHaveBeenCalled();
    expect(codeInput().value).toMatch(/^\d{3} \d{4} \d+$/);
    await act(raf);
    expect(document.activeElement).toBe(joinForm().querySelector('input[type=password]'));
    expect(screen.getByText('This meeting is protected by a passcode. Enter it to continue.')).toBeTruthy();
    const openRow = screen.getByText('Haftalik yig‘ilish').closest('li')!;
    await act(async () => {
      fireEvent.click(within(openRow).getByRole('button', { name: /Join: Haftalik/ }));
    });
    expect(onJoin).toHaveBeenCalledTimes(1);
  });
  it('on the Meetings page a protected row goes home and asks for the passcode there', async () => {
    const onJoin = vi.fn(async () => undefined);
    history.replaceState({}, '', '/app/meetings');
    const { rerender } = render(<HomeScreen {...props({ section: 'meetings', onJoin })} />);
    openTab(/^Upcoming/);
    fireEvent.click(within(screen.getByText('Loyiha taqdimoti').closest('li')!).getByRole('button', { name: /Join: Loyiha taqdimoti/ }));
    expect(location.pathname).toBe('/');
    rerender(<HomeScreen {...props({ section: 'home', onJoin })} />);
    expect(codeInput().value).toMatch(/^\d{3} \d{4} \d+$/);
    expect(onJoin).not.toHaveBeenCalled();
  });
});

describe('new meeting, at once (owner request 2026-12-09)', () => {
  it('a refused "New meeting" says what failed, not only that something went wrong', async () => {
    render(<HomeScreen {...props({ lang: 'uz', onCreate: vi.fn().mockRejectedValue(new Error('400')) })} />);
    fireEvent.click(screen.getByTestId('start-now'));
    expect((await screen.findByText('Uchrashuv ochilmadi')).closest('[role=alert]')?.textContent).toContain('qayta urinib');
  });
  it('"New meeting" asks nothing: it creates with the saved defaults and goes straight in through onStart', async () => {
    const onCreate = vi.fn(props().onCreate);
    const onJoin = vi.fn(async () => undefined);
    const onStart = vi.fn(async () => undefined);
    render(<HomeScreen {...props({ onCreate, onJoin, onStart })} />);
    fireEvent.click(screen.getByTestId('start-now'));
    await waitFor(() => expect(onStart).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
    const data = (onCreate.mock.calls[0] as unknown as [{ title: string; passcode?: string; waitingRoom: boolean }])[0];
    expect(data.title).toMatch(/meeting/i);
    expect(data.passcode).toBeUndefined();
    expect(onJoin).not.toHaveBeenCalled();
  });

  it('"More options" still opens the full form', async () => {
    render(<HomeScreen {...props()} />);
    fireEvent.click(screen.getByTestId('new-meeting'));
    expect(await screen.findByRole('dialog', { name: 'New meeting' })).toBeTruthy();
  });
});

describe('new meeting dialog', () => {
  it('collects title, passcode and the waiting-room switch and creates the meeting', async () => {
    const onCreate = vi.fn(props().onCreate);
    render(<HomeScreen {...props({ onCreate })} />);
    fireEvent.click(screen.getByTestId('new-meeting'));
    const dlg = await screen.findByRole('dialog', { name: 'New meeting' });
    fireEvent.change(within(dlg).getByTestId('meeting-title'), { target: { value: 'Planning' } });
    fireEvent.change(dlg.querySelector('input[type=password]')!, { target: { value: 'abcdef1' } });
    fireEvent.click(within(dlg).getByTestId('waiting-room'));
    fireEvent.click(within(dlg).getByTestId('new-meeting-submit')); // "Create": made for later, the dialog says so
    await waitFor(() => expect(onCreate).toHaveBeenCalledWith({ title: 'Planning', passcode: 'abcdef1', waitingRoom: false }));
    await waitFor(() => expect(screen.getByText('Meeting created')).toBeTruthy());
  });

  it('"Start now" (the main button, Enter) creates the meeting with an automatic title and joins it at once', async () => {
    const onCreate = vi.fn(props().onCreate);
    const onJoin = vi.fn(async () => undefined);
    render(<HomeScreen {...props({ onCreate, onJoin })} />);
    fireEvent.click(screen.getByTestId('new-meeting'));
    const dlg = await screen.findByRole('dialog', { name: 'New meeting' });
    fireEvent.submit(dlg.querySelector('form')!);
    await waitFor(() => expect(onCreate).toHaveBeenCalled());
    expect((onCreate.mock.calls[0] as unknown as [{ title: string }])[0].title).toMatch(/meeting/i);
    await waitFor(() => expect(onJoin).toHaveBeenCalled());
  });

  it('checks the passcode itself (no browser bubbles): too short says so and nothing is created', async () => {
    const onCreate = vi.fn(props().onCreate);
    render(<HomeScreen {...props({ onCreate })} />);
    fireEvent.click(screen.getByTestId('new-meeting'));
    const dlg = await screen.findByRole('dialog', { name: 'New meeting' });
    expect(dlg.querySelector('form')!.noValidate).toBe(true);
    fireEvent.change(dlg.querySelector('input[type=password]')!, { target: { value: 'abc' } });
    fireEvent.click(within(dlg).getByTestId('new-meeting-submit'));
    await waitFor(() => expect(dlg.querySelector('input[type=password]')!.getAttribute('aria-invalid')).toBe('true'));
    expect(onCreate).not.toHaveBeenCalled();
  });

  it('shows an error inside the dialog when creating fails and keeps the form', async () => {
    render(<HomeScreen {...props({ onCreate: vi.fn(async () => Promise.reject(new Error('x'))) })} />);
    fireEvent.click(screen.getByTestId('new-meeting'));
    const dlg = await screen.findByRole('dialog', { name: 'New meeting' });
    fireEvent.change(within(dlg).getByTestId('meeting-title'), { target: { value: 'Planning' } });
    fireEvent.submit(dlg.querySelector('form')!);
    await waitFor(() => expect(within(dlg).getByRole('alert').textContent).toBe(dictionaries.en.errGeneric));
    expect((within(dlg).getByTestId('meeting-title') as HTMLInputElement).value).toBe('Planning');
  });
});

describe('phone tab bar of the shell (every style; liquid-glass makes it a floating capsule)', () => {
  it('New starts a meeting at once, Settings goes to the settings page, More lists the other sections', async () => {
    history.replaceState({}, '', '/app');
    const onCreate = vi.fn(props().onCreate);
    render(<HomeScreen {...props({ onCreate })} />);
    const bar = screen.getByRole('navigation', { name: 'Sections' });
    fireEvent.click(within(bar).getByTestId('tab-new'));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog', { name: 'New meeting' })).toBeNull();
    fireEvent.click(within(bar).getByTestId('tab-settings'));
    expect(location.pathname).toBe('/settings');
    fireEvent.click(within(bar).getByTestId('tab-more'));
    const sheet = await screen.findByTestId('more-sheet');
    expect(within(sheet).getByTestId('more-library').getAttribute('href')).toBe('/recordings');
    expect(within(sheet).getByTestId('more-devices').getAttribute('href')).toBe('/devices');
    history.replaceState({}, '', '/app');
  });
  it('More holds "Ask the assistant" on phones (the floating button is hidden there, LT-7) and it opens the assistant', async () => {
    render(<HomeScreen {...props()} />);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByTestId('tab-more'));
    const sheet = await screen.findByTestId('more-sheet');
    fireEvent.click(within(sheet).getByTestId('more-assistant'));
    await waitFor(() => expect(screen.getByTestId('assistant-open').getAttribute('aria-expanded')).toBe('true'));
    expect(screen.queryByTestId('more-sheet')).toBeNull();
  });
  it('the header opens the assistant too: nothing floats over the page inside the app', async () => {
    render(<HomeScreen {...props()} />);
    fireEvent.click(screen.getByTestId('header-assistant'));
    await waitFor(() => expect(screen.getByTestId('assistant-open').getAttribute('aria-expanded')).toBe('true'));
  });
  it('keeps the shared test ids unique (the header settings button is still the only "settings")', () => {
    render(<HomeScreen {...props()} />);
    expect(screen.getAllByTestId('settings')).toHaveLength(1);
    expect(screen.getAllByTestId('new-meeting')).toHaveLength(1);
  });
});

describe('settings menu', () => {
  it('holds only language and light/dark plus a link to all settings, and reports changes', async () => {
    const p = props();
    render(<HomeScreen {...p} />);
    fireEvent.click(screen.getByTestId('settings'));
    const panel = await screen.findByRole('dialog', { name: 'Settings' });
    expect(within(panel).queryByTestId('relay-mode')).toBeNull();
    expect(within(panel).queryByTestId('style-select')).toBeNull();
    fireEvent.click(within(panel).getByRole('radio', { name: 'Русский' }));
    expect(p.onLang).toHaveBeenCalledWith('ru');
    fireEvent.click(within(panel).getByRole('radio', { name: 'Light' }));
    expect(p.onTheme).toHaveBeenCalledWith('light');
    expect((within(panel).getByRole('radio', { name: 'Dark' }) as HTMLElement).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(panel).getByTestId('settings-all'));
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
  });

  it('Escape closes it and returns focus to the trigger', async () => {
    render(<HomeScreen {...props()} />);
    const trigger = screen.getByTestId('settings');
    fireEvent.click(trigger);
    await screen.findByRole('dialog', { name: 'Settings' });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});

describe('sign-in and waiting screens', () => {
  it('sign-in has exactly one primary action and names the system in the heading', () => {
    const onSignIn = vi.fn();
    render(<SignInScreen lang="uz" onLang={vi.fn()} theme="dark" onTheme={vi.fn()} onSignIn={onSignIn} />);
    fireEvent.click(screen.getByRole('button', { name: 'Kirish' }));
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Video uchrashuvlar va xodimlar davomati tizimi');
    expect(screen.getByText('Video uchrashuvlar')).toBeTruthy();
    expect(screen.getByText('Xodimlar davomati')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Ro‘yxatdan o‘tish' }).getAttribute('href')).toMatch(/signup$/);
    expect(screen.getByText(/Tashkilot xodimlarini ularning administratori qo‘shadi/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Bosh sahifa' }).getAttribute('href')).toBe('/');
  });

  it('waiting view announces the status, shows the code and lets the user cancel', () => {
    const onCancel = vi.fn();
    render(<WaitingView lang="en" code="30812345678" onCancel={onCancel} />);
    expect(screen.getByTestId('waiting')).toBeTruthy();
    // critic P-07: the headline comes before the status line
    const head = screen.getByRole('heading', { level: 1 });
    expect(head.compareDocumentPosition(screen.getByRole('status')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Waiting for permission');
    expect(screen.getByText('308 1234 5678')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe('error banner', () => {
  it('announces a join error with role=alert and can be dismissed', () => {
    const p = props({ error: 'errWrongPasscode' });
    render(<HomeScreen {...p} />);
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain(dictionaries.en.errWrongPasscode);
    fireEvent.click(within(alert).getByRole('button', { name: 'Dismiss message' }));
    expect(p.onDismissError).toHaveBeenCalled();
  });
  it('renders no alert when there is no error (e2e waits for [role=alert] to appear)', () => {
    render(<HomeScreen {...props()} />);
    expect(document.querySelectorAll('[role=alert]')).toHaveLength(0);
  });
});

// ---- e2e compatibility ---------------------------------------------------------------------------------------------
// Selectors used by apps/e2e/*.e2e.mjs on the home / sign-in / waiting screens (after the documented edits):
describe.each(['uz', 'ru', 'en'] as Lang[])('e2e selector compatibility (%s)', (lang) => {
  beforeEach(() => {
    cleanup();
  });
  it('home: .home, join form, create dialog, row .code, settings link', async () => {
    render(<HomeScreen {...props({ lang, meetings: [...(labMeetings('few') ?? []), { id: 'e2e', code: '30099998888', title: 'e2e-title-123', waiting_room: true, locked: false, scheduled_at: null, has_passcode: false, is_host: true }] })} />);
    // waitForSelector('.home') and `.home` count === 1
    expect(document.querySelectorAll('.home')).toHaveLength(1);
    // form[data-testid=join-form]: one numeric input, exactly one button; the password input appears only once the
    // server answers that the meeting needs its passcode (no "I have a passcode" checkbox)
    expect(joinForm().querySelectorAll('input[inputmode=numeric]')).toHaveLength(1);
    expect(joinForm().querySelectorAll('input[type=password]')).toHaveLength(0);
    expect(within(joinForm()).getAllByRole('button')).toHaveLength(1);
    expect(within(joinForm()).queryByRole('checkbox')).toBeNull();
    // li:has-text(title) .code -> digits of the code only
    const li = [...document.querySelectorAll('li')].filter((x) => x.textContent!.toLowerCase().includes('e2e-title-123'));
    expect(li).toHaveLength(1);
    expect(li[0]!.querySelectorAll('.code')).toHaveLength(1);
    expect(li[0]!.querySelector('.code')!.textContent!.replace(/\D/g, '')).toBe('30099998888');
    // settings -> [data-testid=settings-all] (the firewall switch lives on the Settings page as st-relay)
    fireEvent.click(screen.getByTestId('settings'));
    expect(await screen.findByTestId('settings-all')).toBeTruthy();
    cleanup();
    // new meeting dialog: [data-testid=meeting-title], input[type=password][minlength], [data-testid=waiting-room],
    // and exactly one button named /Create|Yaratish|Создать/ in the whole page, also while the "Get started" card shows
    const allOpen = { steps: (['devices', 'invite', 'meeting', 'guests', 'email'] as const).map((id) => ({ id, done: false })), dismissed: false, emailVerified: false, canSendVerification: true };
    render(<HomeScreen {...props({ lang, isAdmin: true, onboarding: allOpen, email: 'e2e@example.org' })} />);
    expect(screen.getByTestId('get-started')).toBeTruthy();
    fireEvent.click(screen.getByTestId('new-meeting'));
    await screen.findByTestId('meeting-title');
    expect(document.querySelectorAll('input[type=password][minlength]')).toHaveLength(1);
    expect((screen.getByTestId('waiting-room') as HTMLInputElement).type).toBe('checkbox');
    expect((screen.getByTestId('waiting-room') as HTMLInputElement).checked).toBe(true);
    const createButtons = screen.getAllByRole('button', { name: /Create|Yaratish|Создать/ });
    expect(createButtons).toHaveLength(1);
    // The scripts' "Create" makes the meeting without joining it (the main button, "Start now", joins at once).
    expect(createButtons[0]!.getAttribute('data-testid')).toBe('new-meeting-submit');
    // nothing else on the page may match the create regex (strict mode)
    expect([...document.querySelectorAll('button')].filter((b) => /Create|Yaratish|Создать/.test(b.textContent ?? '')).length).toBe(1);
  });

  it('sign-in: exactly one button named /Sign in|Kirish|Войти/ with the primary variant; sign out is in the account menu on home', () => {
    render(<SignInScreen lang={lang} onLang={vi.fn()} theme="dark" onTheme={vi.fn()} onSignIn={vi.fn()} />);
    const b = screen.getAllByRole('button', { name: /Sign in|Kirish|Войти/ });
    expect(b).toHaveLength(1);
    expect(b[0]!.getAttribute('data-variant')).toBe('primary');
    cleanup();
    render(<HomeScreen {...props({ lang })} />);
    // Sign out is in the account menu at the end of the header.
    fireEvent.click(screen.getByTestId('account-menu'));
    expect(screen.getAllByRole('menuitem', { name: /Sign out|Chiqish|Выйти/ })).toHaveLength(1);
  });

  it('the account menu says who is signed in (name and email), and arrows still reach only its items', () => {
    render(<HomeScreen {...props({ lang: 'en', profile: { name: 'Alisher Narzullayev', email: 'alisher@example.test' } })} />);
    fireEvent.click(screen.getByTestId('account-menu'));
    const menu = screen.getByRole('menu');
    expect(menu.textContent).toContain('Alisher Narzullayev');
    expect(menu.textContent).toContain('alisher@example.test');
    expect(screen.getAllByRole('menuitem')).toHaveLength(3);
  });

  it('sign out is immediate: no extra "are you sure" step (signing in again is cheap)', async () => {
    const onSignOut = vi.fn();
    render(<HomeScreen {...props({ lang: 'en', onSignOut })} />);
    fireEvent.click(screen.getByTestId('account-menu'));
    fireEvent.click(await screen.findByTestId('signout'));
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('waiting: [data-testid=waiting]', () => {
    render(<WaitingView lang={lang} code="30812345678" onCancel={vi.fn()} />);
    expect(document.querySelectorAll('[data-testid=waiting]')).toHaveLength(1);
  });
});

describe('join card passcode (critic D-13)', () => {
  const passField = () => joinForm().querySelector<HTMLInputElement>('input[type=password]');

  it('has no "I have a passcode" checkbox: the field stays hidden until a passcode is needed', () => {
    render(<HomeScreen {...props()} />);
    expect(passField()).toBeNull();
    expect(screen.queryByTestId('join-passcode-toggle')).toBeNull();
    expect(within(joinForm()).queryByRole('checkbox')).toBeNull();
  });

  it('shows the field when the server answered that a passcode is required or wrong', () => {
    render(<HomeScreen {...props({ error: 'errWrongPasscode' })} />);
    expect(passField()).not.toBeNull();
  });

  it('keeps the keyboard flow: code, Join; once a passcode is needed: focus moves into it, then code, passcode, Join', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<HomeScreen {...props()} />);
    codeInput().focus();
    await user.tab();
    expect(document.activeElement).toBe(joinForm().querySelector('button[type=submit]'));
    rerender(<HomeScreen {...props({ error: 'errWrongPasscode' })} />);
    await act(raf);
    expect(document.activeElement).toBe(passField());
    codeInput().focus();
    await user.tab();
    expect(document.activeElement).toBe(passField());
    await user.tab();
    expect(document.activeElement).toBe(joinForm().querySelector('button[type=submit]'));
  });

  it('joins without a passcode when none was asked for', async () => {
    const onJoin = vi.fn(async () => undefined);
    render(<HomeScreen {...props({ onJoin })} />);
    fireEvent.change(codeInput(), { target: { value: '308 1234 5678' } });
    await act(async () => {
      fireEvent.submit(joinForm());
    });
    expect(onJoin).toHaveBeenCalledWith('30812345678', undefined);
  });
});

describe('changing a meeting\'s guests from the home screen', () => {
  it('a host row opens the guest setting and saves it within the organization limit', async () => {
    const onSetGuests = vi.fn(async () => undefined);
    const meetings = labMeetings('few')!.map((m) => ({ ...m, is_host: true, guest_mode: 'off' as const }));
    render(<HomeScreen {...props({ meetings, guestMax: 'waiting_room', onSetGuests })} />);
    const menus = screen.getAllByTestId('row-more');
    expect(menus.length).toBeGreaterThan(0); // one per hosted row in the open tab
    fireEvent.click(menus[0]!);
    fireEvent.click(screen.getByTestId('guests-row'));
    pickOption('guests-edit', 'waiting_room');
    fireEvent.click(screen.getByTestId('guests-save'));
    await waitFor(() => expect(onSetGuests).toHaveBeenCalledWith(expect.stringMatching(/^\d{11,12}$/), 'waiting_room'));
  });

  it('shows no guests button when the organization allows no guests or for rows the person does not host', () => {
    const own = labMeetings('few')!.map((m) => ({ ...m, is_host: true }));
    render(<HomeScreen {...props({ meetings: own, guestMax: 'off', onSetGuests: vi.fn() })} />);
    expect(screen.queryByTestId('guests-row')).toBeNull();
    cleanup();
    const others = labMeetings('few')!.map((m) => ({ ...m, is_host: false }));
    render(<HomeScreen {...props({ meetings: others, guestMax: 'open', onSetGuests: vi.fn() })} />);
    expect(screen.queryByTestId('guests-row')).toBeNull();
  });
});

describe('one-off notices', () => {
  it('home shows a dismissible notice (the host ended the meeting)', () => {
    const onDismissNotice = vi.fn();
    render(<HomeScreen {...props({ notice: 'The host ended the meeting for everyone.', onDismissNotice })} />);
    expect(screen.getByTestId('home-notice').textContent).toContain('The host ended the meeting');
    fireEvent.click(within(screen.getByTestId('home-notice')).getByRole('button'));
    expect(onDismissNotice).toHaveBeenCalled();
  });
  it('the sign-in screen shows it to a guest, and nothing without one', () => {
    const base = { lang: 'en' as Lang, onLang: vi.fn(), theme: 'dark' as const, onTheme: vi.fn(), onSignIn: vi.fn() };
    const { rerender } = render(<SignInScreen {...base} notice="The host ended the meeting for everyone." />);
    expect(screen.getByTestId('signin-notice').textContent).toContain('ended');
    rerender(<SignInScreen {...base} />);
    expect(screen.queryByTestId('signin-notice')).toBeNull();
  });
});

describe('one "New meeting" per page (owner screenshot 2026-12-22)', () => {
  it('Home and Meetings keep their own button and drop the side-panel copy; other pages keep the side panel one', () => {
    const { rerender } = render(<HomeScreen {...props({ section: 'home' })} />);
    expect(screen.getByTestId('start-now').getAttribute('data-variant')).toBe('primary');
    expect(screen.queryByTestId('nav-new')).toBeNull();
    rerender(<HomeScreen {...props({ section: 'meetings', meetings: [] })} />);
    expect(screen.getByTestId('meetings-new').getAttribute('data-variant')).toBe('primary');
    expect(screen.queryByTestId('nav-new')).toBeNull();
    rerender(<HomeScreen {...props({ section: 'settings' })} />);
    expect(screen.getByTestId('nav-new').getAttribute('data-variant')).toBe('primary');
  });
});
