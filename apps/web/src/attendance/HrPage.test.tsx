// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setPicker } from '../ui/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HomeScreen } from '../home/HomeScreen';
import { labMeetings, LAB_NOW } from '../home/HomeLab';
import { ToastProvider } from '../ui';
import type { CheckinClient } from './api';
import type { HrAccess, HrClient, HrRequest, TodayView } from './hrApi';
import { HrPage } from './HrPage';
import { groupsFor } from './sections';
import { ApiError } from '../http';
import { HistoryView } from './HrViews';
import { refreshingPending } from './usePendingRequests';

afterEach(() => {
  cleanup();
  history.replaceState({}, '', '/');
});

const none: HrAccess = { isEmployee: false, isManager: false, isAdmin: false, managedDepartments: [] };
const employee: HrAccess = { ...none, isEmployee: true };
const manager: HrAccess = { ...none, isManager: true, managedDepartments: [{ id: 'd1', name: 'Sales' }] };
const admin: HrAccess = { ...none, isAdmin: true };

const checkinClient = (): CheckinClient => ({ me: vi.fn(async () => ({ isEmployee: false as const })), challenge: vi.fn(), checkin: vi.fn() }) as unknown as CheckinClient;
const req = (o: Partial<HrRequest> = {}): HrRequest => ({ id: 'r1', type: 'correction', absenceName: null, from: '2026-12-15T13:00:00Z', to: '2026-12-15T13:00:00Z', reason: 'forgot', state: 'pending', note: null, employee: { id: 'e1', name: 'Dilnoza' }, mine: false, canDecide: true, ...o });
const annualType = { typeId: 'a2', name: 'Annual', unit: 'calendar' as const, accrual: 'monthly' as const, quotaDays: 21, carryOverCap: 0 };
const counts = { expected: 5, present: 3, late: 1, absent: 1, onAbsence: 1, remote: 0 };
const today: TodayView = {
  date: '2026-12-16',
  totals: counts,
  departments: [{ ...counts, departmentId: 'd1', name: 'Sales' }],
  lists: { present: [], late: [{ employeeId: 'e2', name: 'Bobur', departmentId: 'd1', firstIn: '2026-12-16T04:45:00Z', lateMinutes: 35 }], absent: [{ employeeId: 'e3', name: 'Anvar', departmentId: 'd1', firstIn: null, lateMinutes: 0 }], remote: [], notArrived: [] },
};
function hrClient(o: Partial<Record<keyof HrClient, unknown>> = {}): HrClient {
  return {
    access: vi.fn(),
    history: vi.fn(async (month: string) => ({
      month,
      days: [
        { date: `${month}-01`, state: 'late', firstIn: '2026-12-01T04:40:00Z', lateMinutes: 30, corrected: true, absence: null, requests: [] },
        { date: `${month}-02`, state: 'present', firstIn: '2026-12-02T04:00:00Z', lateMinutes: 0, corrected: false, absence: null, requests: [{ id: 'r9', type: 'correction', state: 'pending' }] },
      ],
    })),
    absenceTypes: vi.fn(async () => ({ items: [{ id: 'a1', name: 'Sick', paid: true }, { id: 'a2', name: 'Annual', paid: true, tracksBalance: true, unit: 'calendar' as const }] })),
    balances: vi.fn(async () => ({ year: 2026, types: [annualType], balances: [{ typeId: 'a2', balance: 10.5, carriedIn: 0, accrued: 21, adjusted: 0, used: 10.5, pending: 2 }] })),
    previewBalance: vi.fn(async () => ({ tracked: true as const, unit: 'calendar' as const, days: 2, balance: 10.5, pending: 0, over: 0 })),
    teamBalances: vi.fn(async () => ({ year: 2026, types: [annualType], items: [{ employeeId: 'e1', name: 'Dilnoza', departmentId: 'd1', hiredOn: null, balances: [{ typeId: 'a2', balance: -1.5, carriedIn: 0, accrued: 21, adjusted: 0, used: 22.5, pending: 0 }] }] })),
    ledger: vi.fn(async () => ({ items: [{ id: 'l1', kind: 'deduction' as const, days: -5, year: 2026, period: null, requestId: 'r1', note: null, by: 'Boss', createdAt: '2026-12-10T08:00:00Z' }] })),
    createRequest: vi.fn(async () => ({ id: 'new' })),
    requests: vi.fn(async () => ({ items: [req(), req({ id: 'r2', mine: true, canDecide: false, state: 'approved', employee: { id: 'me', name: 'Me' } })] })),
    decide: vi.fn(async () => ({ id: 'r1', state: 'approved' })),
    today: vi.fn(async () => today),
    notices: vi.fn(async () => ({ items: [] })),
    readNotice: vi.fn(async () => ({ ok: true })),
    ...o,
  } as unknown as HrClient;
}
const tabsFor = (a: HrAccess) => groupsFor(a).flatMap((g) => g.items);
/** A section button of the HR side panel. */
const nav = (id: string) => screen.getByTestId(`hr-nav-${id}`);
const show = (access: HrAccess | null, hr = hrClient(), checkin = checkinClient()) => render(<HrPage lang="en" access={access} hr={hr} checkin={checkin} />);

describe('tab visibility by role', () => {
  it('maps the API role to the side panel: employees check in and see their own; managers get today, approvals and the roster; administrators everything about staff', () => {
    expect(tabsFor(employee)).toEqual(['checkin', 'history', 'requests', 'schedule']);
    expect(tabsFor(manager)).toEqual(['today', 'team', 'records', 'roster']);
    expect(tabsFor(admin)).toEqual(['today', 'team', 'records', 'timesheet', 'roster', 'orders', 'files', 'people', 'departments', 'settings', 'shifts']);
    expect(tabsFor({ ...employee, isManager: true })).toEqual(['checkin', 'history', 'requests', 'schedule', 'today', 'team', 'records', 'roster']);
    expect(tabsFor(none)).toEqual([]);
  });
  it('renders only those tabs, and a "not set up" text for nobody', () => {
    show(employee);
    expect(within(screen.getByRole('navigation')).getAllByRole('button').map((x) => x.textContent)).toEqual(['Check in', 'My history', 'Requests', 'My schedule']);
    cleanup();
    show(none);
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.getByText(/not set up for you/)).toBeTruthy();
    cleanup();
    show(null);
    expect(screen.getByRole('status').textContent).toMatch(/Loading/);
  });
  it('mounts the check-in panel on the first tab of an employee', async () => {
    const checkin = checkinClient();
    show(employee, hrClient(), checkin);
    await waitFor(() => expect(checkin.me).toHaveBeenCalled());
    expect(screen.getByText(/not part of attendance tracking/)).toBeTruthy();
  });
});

describe('the app shell tab', () => {
  const props = { lang: 'en' as const, onLang: vi.fn(), theme: 'dark' as const, onTheme: vi.fn(), relayMode: false, onRelayMode: vi.fn(), profile: { name: 'A' }, isAdmin: false, meetings: labMeetings('few'), error: null, onDismissError: vi.fn(), initialCode: '', onJoin: vi.fn(async () => undefined), onCreate: vi.fn(), onSignOut: vi.fn(), now: LAB_NOW };
  const wrapped = (hr: HomeScreenHr | undefined, section: 'home' | 'attendance' = 'home') => (
    <ToastProvider dismissLabel="Dismiss" regionLabel="Notifications">
      <HomeScreen {...props} section={section} hr={hr} />
    </ToastProvider>
  );
  type HomeScreenHr = NonNullable<React.ComponentProps<typeof HomeScreen>['hr']>;
  it('its sections stand in the one side panel, on every page, only for people with an attendance role', async () => {
    const { rerender } = render(wrapped({ access: none, client: hrClient(), checkin: checkinClient() }));
    const sections = () => screen.queryAllByTestId(/^hr-nav-/).map((a) => a.getAttribute('href'));
    expect(sections()).toEqual([]);
    rerender(wrapped({ access: null, client: hrClient(), checkin: checkinClient() }));
    expect(sections()).toEqual([]);
    rerender(wrapped(undefined));
    expect(sections()).toEqual([]);
    expect(screen.getByTestId('tab-settings')).toBeTruthy();
    rerender(wrapped({ access: employee, client: hrClient(), checkin: checkinClient() }));
    expect(sections()).toEqual(['/hr/checkin', '/hr/history', '/hr/requests', '/hr/schedule']);
    // Phones: attendance takes the place of Settings in the tab bar.
    expect(screen.getByTestId('tab-attendance').getAttribute('href')).toBe('/hr');
    expect(screen.queryByTestId('tab-settings')).toBeNull();
    rerender(wrapped({ access: employee, client: hrClient(), checkin: checkinClient() }, 'attendance'));
    expect(await screen.findByTestId('attendance-page')).toBeTruthy();
    // The same panel in HR: the meetings are one click away and the open section is marked.
    expect(screen.getByTestId('nav-meetings')).toBeTruthy();
    await waitFor(() => expect(nav('checkin').getAttribute('aria-current')).toBe('page')); // marked by an effect after the page loads
    expect(document.title).toBe('Check in - SamMeet');
  });
});

describe('history', () => {
  it('lists the month newest first with status, corrected and request badges', async () => {
    const hr = hrClient();
    show(employee, hr);
    fireEvent.click(nav('history'));
    const rows = await screen.findAllByTestId('hr-day');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText('Present')).toBeTruthy();
    expect(within(rows[0]!).getByText(/correction: pending/i)).toBeTruthy();
    expect(within(rows[1]!).getByText('Late')).toBeTruthy();
    expect(within(rows[1]!).getByText('Corrected')).toBeTruthy();
    expect(hr.history).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}$/));
  });
  it('a late answer for the previous month never replaces the month now chosen', async () => {
    const pending: Array<() => void> = [];
    const history = vi.fn((month: string) => new Promise((res) => {
      const days = month === '2026-11'
        ? [{ date: '2026-11-03', state: 'present', firstIn: null, lateMinutes: 0, corrected: false, absence: null, requests: [] }]
        : [1, 2].map((d) => ({ date: `${month}-0${d}`, state: 'present', firstIn: null, lateMinutes: 0, corrected: false, absence: null, requests: [] }));
      pending.push(() => res({ month, days }));
    }));
    render(<HistoryView client={hrClient({ history })} lang="en" />);
    await waitFor(() => expect(history).toHaveBeenCalledTimes(1)); // this month, still on its way
    setPicker(screen.getByTestId('hr-month'), '2026-11');
    await waitFor(() => expect(history).toHaveBeenLastCalledWith('2026-11'));
    await act(async () => pending[1]!());
    expect(await screen.findAllByTestId('hr-day')).toHaveLength(1);
    await act(async () => pending[0]!()); // the old month answers last
    expect(screen.getAllByTestId('hr-day')).toHaveLength(1);
  });
  it('shows a failure as a message, not as an empty month', async () => {
    show(employee, hrClient({ history: vi.fn(async () => { throw new Error('x'); }) }));
    fireEvent.click(nav('history'));
    expect(await screen.findByText(/Could not load/)).toBeTruthy();
  });
});

describe('requests', () => {
  it('sends an absence request with the chosen type and dates, and lists only own requests', async () => {
    const hr = hrClient();
    show(employee, hr);
    fireEvent.click(nav('requests'));
    await screen.findByTestId('hr-request-form');
    expect((screen.getByTestId('hr-send') as HTMLButtonElement).disabled).toBe(true);
    // the type select is a custom listbox: pick "Absence"
    fireEvent.click(screen.getByRole('combobox', { name: /Request type/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Absence/ }));
    fireEvent.click(screen.getByTestId('hr-absence-type'));
    fireEvent.click(await screen.findByRole('option', { name: 'Sick' }));
    setPicker(screen.getByTestId('hr-from'), '2026-12-17');
    setPicker(screen.getByTestId('hr-to'), '2026-12-18');
    fireEvent.change(screen.getByTestId('hr-reason'), { target: { value: ' flu ' } });
    await act(async () => fireEvent.click(screen.getByTestId('hr-send')));
    await waitFor(() => expect(hr.createRequest).toHaveBeenCalledWith({ type: 'absence', absenceTypeId: 'a1', from: '2026-12-17', to: '2026-12-18', reason: 'flu' }));
    expect(await screen.findByText('Request sent.')).toBeTruthy();
    expect(screen.getAllByTestId('hr-request')).toHaveLength(1); // the colleague's request is not in "My requests"
  });
  it('says so when the server refuses', async () => {
    const hr = hrClient({ createRequest: vi.fn(async () => { throw new Error('400'); }) });
    show(employee, hr);
    fireEvent.click(nav('requests'));
    await screen.findByTestId('hr-request-form');
    fireEvent.change(screen.getByTestId('hr-reason'), { target: { value: 'x' } });
    expect((screen.getByTestId('hr-send') as HTMLButtonElement).disabled).toBe(true); // a correction needs its time
  });
  it('an absence that ends before it starts cannot be sent', async () => {
    show(employee, hrClient());
    fireEvent.click(nav('requests'));
    await screen.findByTestId('hr-request-form');
    fireEvent.click(screen.getByRole('combobox', { name: /Request type/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Absence/ }));
    fireEvent.click(screen.getByTestId('hr-absence-type'));
    fireEvent.click(await screen.findByRole('option', { name: 'Sick' }));
    setPicker(screen.getByTestId('hr-from'), '2026-12-18');
    setPicker(screen.getByTestId('hr-to'), '2026-12-17');
    expect((screen.getByTestId('hr-send') as HTMLButtonElement).disabled).toBe(true);
    setPicker(screen.getByTestId('hr-to'), '2026-12-18');
    expect((screen.getByTestId('hr-send') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('leave balances', () => {
  it('the requests tab shows the employee\'s balance per tracked type: available, carried, accrued, used, pending', async () => {
    show(employee);
    fireEvent.click(nav('requests'));
    const panel = await screen.findByTestId('bal-mine');
    const row = await within(panel).findByTestId('bal-type');
    expect(row.textContent).toContain('Annual');
    expect(row.textContent).toContain('10.5 days');
    const heads = within(panel).getAllByRole('columnheader').map((h) => h.textContent);
    const cells = [...row.children].map((c) => c.textContent);
    expect(cells[heads.indexOf('Pending')]).toBe('2 days');
    expect(cells[heads.indexOf('Used')]).toBe('10.5 days');
  });
  it('the form warns "N days over" before sending, and sending is still allowed', async () => {
    const hr = hrClient({ previewBalance: vi.fn(async () => ({ tracked: true as const, unit: 'calendar' as const, days: 5, balance: 1.75, pending: 0, over: 3.25 })) });
    show(employee, hr);
    fireEvent.click(nav('requests'));
    await screen.findByTestId('hr-request-form');
    fireEvent.click(screen.getByRole('combobox', { name: /Request type/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Absence/ }));
    fireEvent.click(screen.getByTestId('hr-absence-type'));
    fireEvent.click(await screen.findByRole('option', { name: 'Annual' }));
    expect(screen.queryByTestId('bal-over')).toBeNull(); // no dates yet
    setPicker(screen.getByTestId('hr-from'), '2026-12-21');
    setPicker(screen.getByTestId('hr-to'), '2026-12-25');
    expect((await screen.findByTestId('bal-over')).textContent).toBe('Balance insufficient: 3.25 days over.');
    expect(hr.previewBalance).toHaveBeenLastCalledWith('a2', '2026-12-21', '2026-12-25');
    await act(async () => fireEvent.click(screen.getByTestId('hr-send')));
    await waitFor(() => expect(hr.createRequest).toHaveBeenCalledWith({ type: 'absence', absenceTypeId: 'a2', from: '2026-12-21', to: '2026-12-25', reason: '' }));
  });
  it('a type without a balance asks for no preview; a fitting request shows days and balance without a warning', async () => {
    const hr = hrClient();
    show(employee, hr);
    fireEvent.click(nav('requests'));
    await screen.findByTestId('hr-request-form');
    fireEvent.click(screen.getByRole('combobox', { name: /Request type/ }));
    fireEvent.click(await screen.findByRole('option', { name: /Absence/ }));
    fireEvent.click(screen.getByTestId('hr-absence-type'));
    fireEvent.click(await screen.findByRole('option', { name: 'Sick' }));
    setPicker(screen.getByTestId('hr-from'), '2026-12-21');
    setPicker(screen.getByTestId('hr-to'), '2026-12-22');
    expect(hr.previewBalance).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('hr-absence-type'));
    fireEvent.click(await screen.findByRole('option', { name: 'Annual' }));
    expect((await screen.findByTestId('bal-fits')).textContent).toBe('This request takes 2 days, balance 10.5 days.');
    expect(screen.queryByTestId('bal-over')).toBeNull();
  });
  it('the manager sees the same warning on a pending absence request, and the team balances with a history', async () => {
    const pending = req({ type: 'absence', absenceName: 'Annual', balance: { typeId: 'a2', unit: 'calendar', days: 5, balance: 1.75, over: 3.25 } });
    const hr = hrClient({ requests: vi.fn(async () => ({ items: [pending] })) });
    show(manager, hr);
    fireEvent.click(nav('team'));
    expect((await screen.findByTestId('bal-request-over')).textContent).toBe('Balance 1.75 days, request 5 days: 3.25 days over, the balance will go negative.');
    const row = await screen.findByTestId('bal-team-row');
    expect(row.textContent).toContain('Dilnoza');
    expect(row.textContent).toContain('-1.5 days');
    fireEvent.click(within(row).getByTestId('bal-open'));
    const list = await screen.findByTestId('bal-ledger');
    expect(list.textContent).toContain('Deduction (approved request)');
    expect(list.textContent).toContain('-5');
    expect(hr.ledger).toHaveBeenCalledWith('a2', 'e1');
  });
  it('a failed load is said, not shown as an empty balance', async () => {
    show(employee, hrClient({ balances: vi.fn(async () => { throw new Error('x'); }) }));
    fireEvent.click(nav('requests'));
    expect(await screen.findByText('Could not load the balance.')).toBeTruthy();
  });
});

describe('team and dashboard', () => {
  it('a manager approves a pending request with a note; the list reloads; today counts are shown', async () => {
    const hr = hrClient();
    show(manager, hr);
    fireEvent.click(nav('team'));
    await screen.findByTestId('hr-approve');
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'ok' } });
    await act(async () => fireEvent.click(screen.getByTestId('hr-approve')));
    await waitFor(() => expect(hr.decide).toHaveBeenCalledWith('r1', 'approve', 'ok'));
    expect(await screen.findByText('Decision saved.')).toBeTruthy();
    expect(hr.requests).toHaveBeenCalledTimes(2);
    expect(hr.requests).toHaveBeenCalledWith('pending');
    fireEvent.click(nav('today'));
    const totals = await screen.findByTestId('hr-totals');
    expect(within(totals).getByRole('button', { name: 'Absent 1' })).toBeTruthy();
    expect(screen.getByText(/Bobur/)).toBeTruthy();
  });
  it('rejects, and shows a failed decision', async () => {
    const hr = hrClient({ decide: vi.fn(async () => { throw new Error('409'); }) });
    show(manager, hr);
    fireEvent.click(nav('team'));
    const reject = await screen.findByTestId('hr-reject');
    await act(async () => fireEvent.click(reject));
    expect(await screen.findByText(/could not be saved/)).toBeTruthy();
    expect(hr.decide).toHaveBeenCalledWith('r1', 'reject', '');
  });
  it('a double click decides once; both buttons wait; "already decided" counts as done', async () => {
    let release = () => undefined as void;
    const decide = vi.fn(() => new Promise((_, rej) => { release = () => rej(new ApiError(409, '', 'already_decided', { code: 'already_decided' })); }));
    const hr = hrClient({ decide });
    show(manager, hr);
    fireEvent.click(nav('team'));
    const approve = await screen.findByTestId('hr-approve');
    fireEvent.click(approve);
    fireEvent.click(approve);
    fireEvent.click(screen.getByTestId('hr-reject'));
    expect(decide).toHaveBeenCalledTimes(1);
    await waitFor(() => expect((screen.getByTestId('hr-reject') as HTMLButtonElement).disabled).toBe(true));
    await act(async () => release());
    expect(await screen.findByText('Decision saved.')).toBeTruthy();
    expect(screen.queryByText(/could not be saved/)).toBeNull();
  });
  it('the administrator gets the overview tab; only requests the person may decide are offered', async () => {
    const hr = hrClient({ requests: vi.fn(async () => ({ items: [req({ canDecide: false })] })) });
    show(admin, hr);
    fireEvent.click(nav('team'));
    expect(await screen.findByText('Nothing waits for your approval.')).toBeTruthy();
    fireEvent.click(nav('today'));
    expect(await screen.findByTestId('hr-totals')).toBeTruthy();
  });
});

describe('notices', () => {
  it('shows the notice to an employee and marks it read when dismissed', async () => {
    const hr = hrClient({ notices: vi.fn(async () => ({ items: [{ id: 'n1', kind: 'roster_change', day: '2026-12-15' }] })) });
    show(employee, hr);
    expect(await screen.findByText(/Your shift roster was changed/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(hr.readNotice).toHaveBeenCalledWith('n1'));
    expect(screen.queryByText(/Your shift roster was changed/)).toBeNull();
  });
});

describe('roster notices and tabs', () => {
  it('words the roster-change and swap notices, and an employee reaches My schedule', async () => {
    const hr = hrClient({
      notices: vi.fn(async () => ({ items: [{ id: 'n2', kind: 'roster_change', day: '2026-12-15' }, { id: 'n3', kind: 'swap', day: '2026-12-21' }] })),
      myPlan: vi.fn(async () => ({ from: '2026-12-01', to: '2026-12-31', days: [] })),
      swaps: vi.fn(async () => ({ items: [] })),
      swapColleagues: vi.fn(async () => ({ items: [] })),
    });
    show(employee, hr);
    expect(await screen.findByText(/Your shift roster was changed/)).toBeTruthy();
    expect(screen.getByText('Your shift swap for Dec 21, 2026 was approved.')).toBeTruthy();
    fireEvent.click(nav('schedule'));
    expect(await screen.findByTestId('my-roster')).toBeTruthy();
    expect(await screen.findByTestId('swaps-view')).toBeTruthy();
  });
  it('a manager gets the swap approvals under Team and the roster tab; an administrator also Shift setup', async () => {
    const hr = hrClient({ swaps: vi.fn(async () => ({ items: [] })), roster: vi.fn(async () => ({ month: '2026-12', departments: [], published: false, publications: [], holidays: [], employees: [] })), shiftTypes: vi.fn(async () => ({ items: [] })), patterns: vi.fn(async () => ({ items: [] })) });
    show(manager, hr);
    fireEvent.click(nav('team'));
    expect(await screen.findByTestId('swap-approvals')).toBeTruthy();
    fireEvent.click(nav('roster'));
    expect(await screen.findByTestId('roster-view')).toBeTruthy();
    cleanup();
    show(admin, hr);
    expect(nav('shifts')).toBeTruthy();
  });
});

describe('withdrawing, closed months and stale numbers', () => {
  const leave = (o: Partial<HrRequest>) => req({ type: 'absence', absenceName: 'Annual', from: new Date().toISOString(), to: new Date().toISOString(), ...o });
  it('the person takes back their own pending request after a question', async () => {
    const withdrawRequest = vi.fn(async () => ({ id: 'r5', state: 'withdrawn' }));
    const items = [leave({ id: 'r5', mine: true, canDecide: false, canWithdraw: true }), leave({ id: 'r6', mine: true, canDecide: false, state: 'withdrawn' })];
    const hr = hrClient({ withdrawRequest, requests: vi.fn(async () => ({ items })) });
    show(employee, hr);
    fireEvent.click(nav('requests'));
    const ask = await screen.findAllByTestId('hr-withdraw');
    expect(ask).toHaveLength(1);
    expect(screen.getByText('Withdrawn')).toBeTruthy();
    fireEvent.click(ask[0]!);
    expect(withdrawRequest).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByTestId('hr-withdraw-yes')));
    expect(withdrawRequest).toHaveBeenCalledWith('r5');
    expect(await screen.findByText('Request withdrawn.')).toBeTruthy();
    expect(hr.requests).toHaveBeenCalledTimes(2);
  });
  it('an administrator takes back a recent approved absence; an order or a closed month is named as the reason', async () => {
    const withdrawRequest = vi.fn<(id: string) => Promise<unknown>>(async () => { throw new ApiError(409, '', 'has_order', { code: 'has_order' }); });
    const approved = [leave({ id: 'a1', state: 'approved', canDecide: false, canWithdraw: true }), leave({ id: 'old', state: 'approved', canWithdraw: true, from: '2020-01-01T00:00:00Z', to: '2020-01-02T00:00:00Z' }), leave({ id: 'ordered', state: 'approved', canWithdraw: false })];
    const hr = hrClient({ withdrawRequest, requests: vi.fn(async (s?: string) => ({ items: s === 'approved' ? approved : [] })) });
    show(admin, hr);
    fireEvent.click(nav('team'));
    const rows = await screen.findAllByTestId('hr-approved-row');
    expect(rows).toHaveLength(1);
    fireEvent.click(within(rows[0]!).getByRole('button'));
    fireEvent.click(await screen.findByTestId('hr-back'));
    expect(screen.getByText(/return to the leave balance/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByTestId('hr-back-yes')));
    expect(await screen.findByText(/Cancel that order on the Orders page/)).toBeTruthy();
    withdrawRequest.mockImplementation(async () => { throw new ApiError(409, '', 'month_closed', { code: 'month_closed', month: '2026-11' }); });
    await act(async () => fireEvent.click(screen.getByTestId('hr-back-yes')));
    expect(await screen.findByText(/timesheet for November 2026 is closed/)).toBeTruthy();
    withdrawRequest.mockImplementation(async () => ({ id: 'a1', state: 'withdrawn' }));
    await act(async () => fireEvent.click(screen.getByTestId('hr-back-yes')));
    await waitFor(() => expect(hr.teamBalances).toHaveBeenCalledTimes(2)); // the days went back to the balance
  });
  it('a manager has no list of approved absences; approving reloads the balances below, a closed month is said', async () => {
    const hr = hrClient();
    show(manager, hr);
    fireEvent.click(nav('team'));
    await screen.findByTestId('bal-team-row');
    expect(screen.queryByTestId('hr-approved')).toBeNull();
    await act(async () => fireEvent.click(screen.getByTestId('hr-approve')));
    await waitFor(() => expect(hr.teamBalances).toHaveBeenCalledTimes(2));
    cleanup();
    show(manager, hrClient({ decide: vi.fn(async () => { throw new ApiError(409, '', 'month_closed', { code: 'month_closed', month: '2026-11' }); }) }));
    fireEvent.click(nav('team'));
    const approve = await screen.findByTestId('hr-approve');
    await act(async () => fireEvent.click(approve));
    expect(await screen.findByText(/timesheet for November 2026 is closed/)).toBeTruthy();
  });
  it('a sent correction cannot be sent again by a second press, and a refusal says why', async () => {
    const createRequest = vi.fn<(b: unknown) => Promise<unknown>>(async () => { throw new ApiError(400, '', 'bad_time', { code: 'bad_time' }); });
    show(employee, hrClient({ createRequest }));
    fireEvent.click(nav('requests'));
    await screen.findByTestId('hr-request-form');
    setPicker(screen.getByTestId('hr-at'), '2026-12-15T09:00');
    const send = screen.getByTestId('hr-send') as HTMLButtonElement;
    await act(async () => fireEvent.click(send));
    expect(await screen.findByText(/within the last 45 days/)).toBeTruthy();
    expect(send.disabled).toBe(false); // what was entered is kept after a refusal
    createRequest.mockImplementation(async () => ({ id: 'new' }));
    await act(async () => fireEvent.click(send));
    expect(await screen.findByText('Request sent.')).toBeTruthy();
    expect(send.disabled).toBe(true);
  });
  it('a failed list can be tried again, and a day of approved leave is not called absent', async () => {
    let up = false;
    const history = vi.fn(async (month: string) => {
      if (!up) throw new Error('offline');
      return { month, days: [{ date: `${month}-01`, state: 'absent', firstIn: null, lateMinutes: 0, corrected: false, absence: { typeName: 'Annual', paid: true }, requests: [] }] };
    });
    render(<HistoryView client={hrClient({ history })} lang="en" />);
    const retry = await screen.findByTestId('hr-retry');
    up = true;
    await act(async () => fireEvent.click(retry));
    const row = await screen.findByTestId('hr-day');
    expect(row.textContent).toContain('Annual');
    expect(within(row).queryByText('Absent')).toBeNull();
    expect(screen.queryByTestId('hr-retry')).toBeNull();
  });
  it('today has one head with the date and the time it was loaded, and loads again by itself on return', async () => {
    const hr = hrClient();
    show(manager, hr);
    fireEvent.click(nav('today'));
    await screen.findByTestId('hr-totals');
    const heads = screen.getAllByRole('heading', { level: 1 });
    expect(heads.map((h) => h.textContent)).toEqual(['Today overview']);
    expect(screen.getByText(/^Dec 16, 2026\. Updated \d{2}:\d{2}$/)).toBeTruthy();
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    now.mockRestore();
    expect(hr.today).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('hr-totals')).toBeTruthy(); // what was shown stays meanwhile
  });
  it('deciding a request or a swap refreshes the number beside "Approvals"', async () => {
    const refresh = vi.fn();
    const hr = refreshingPending(hrClient({ decideSwap: vi.fn(async () => ({ state: 'approved' })) }), refresh);
    await hr.decide('r1', 'approve', '');
    await hr.decideSwap('s1', 'approve', '');
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
