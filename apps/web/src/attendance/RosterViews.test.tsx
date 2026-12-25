// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setPicker } from '../ui/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../http';
import { t } from '../i18n';
import type { HrClient, PlanDay, RosterGrid, Swap } from './hrApi';
import { thisMonth } from './HrViews';
import { MyRoster, RosterView, SwapApprovals, SwapsView, weekendDate } from './RosterViews';
import { RosterSetup } from './ShiftSetup';

afterEach(cleanup);

const month = thisMonth();
const dates = Array.from({ length: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
const day = (date: string, o: Partial<PlanDay> = {}): PlanDay => ({ date, source: 'none', off: true, shiftTypeId: null, shiftName: null, start: null, end: null, plannedMinutes: 0, isNight: false, holidayKind: null, holidayWork: false, ...o });
const shiftDay = (date: string, source: PlanDay['source'] = 'pattern'): PlanDay =>
  day(date, { source, off: false, shiftTypeId: 't1', shiftName: 'Day 8-20', start: `${date}T03:00:00.000Z`, end: `${date}T15:00:00.000Z`, plannedMinutes: 660 });
const grid = (published: boolean, over: Partial<RosterGrid> = {}): RosterGrid => ({
  month,
  departments: [{ id: 'd1', name: 'Sales' }],
  published,
  publications: published ? [{ departmentId: 'd1', publishedAt: '2026-12-01T00:00:00Z' }] : [],
  holidays: [],
  employees: [
    { id: 'e1', name: 'Dilnoza', departmentId: 'd1', published, days: dates.map((d, i) => (i === 0 ? shiftDay(d, 'override') : i === 1 ? shiftDay(d) : day(d, { source: 'pattern' }))) },
    { id: 'e2', name: 'Bobur', departmentId: 'd1', published, days: dates.map((d) => day(d)) },
  ],
  ...over,
});
const swap = (o: Partial<Swap> = {}): Swap => ({
  id: 's1', requester: { id: 'e1', name: 'Dilnoza' }, partner: { id: 'e2', name: 'Bobur' }, requesterDay: '2026-12-21', partnerDay: '2026-12-22', reason: 'family', state: 'pending_partner', note: null, createdAt: '2026-12-10T00:00:00Z', mine: false, incoming: false, canDecide: false, ...o,
});
function client(o: Partial<Record<keyof HrClient, unknown>> = {}): HrClient {
  return {
    roster: vi.fn(async () => grid(false)),
    publish: vi.fn(async () => ({ published: true })),
    unpublish: vi.fn(async () => ({ published: false })),
    shiftTypes: vi.fn(async () => ({ items: [{ id: 't1', name: 'Day 8-20', start: '08:00', end: '20:00', breakMinutes: 60, graceMinutes: 0 }] })),
    patterns: vi.fn(async () => ({ items: [{ id: 'p1', name: '2/2', days: ['t1', 't1', null, null] }] })),
    assignments: vi.fn(async () => ({ items: [] })),
    createAssignment: vi.fn(async () => ({})),
    updateAssignment: vi.fn(async () => ({})),
    setOverride: vi.fn(async () => ({})),
    overrides: vi.fn(async () => ({ items: [{ id: 'o1', employeeId: 'e1', day: dates[0], shiftTypeId: 't1' }] })),
    deleteOverride: vi.fn(async () => ({ ok: true })),
    deleteAssignment: vi.fn(async () => ({ ok: true })),
    exportRoster: vi.fn(async () => ({ blob: new Blob(['x']), filename: 'roster.xlsx' })),
    importRoster: vi.fn(async () => ({ applied: true, changed: 2, unchanged: 5 })),
    myPlan: vi.fn(async () => ({ from: dates[0], to: dates[dates.length - 1], days: dates.map((d, i) => (i === 0 ? shiftDay(d) : i === 1 ? day(d, { source: 'pattern' }) : i === 2 ? day(d, { source: 'weekly', holidayKind: 'holiday' }) : day(d))) })),
    swaps: vi.fn(async () => ({ items: [] })),
    swapColleagues: vi.fn(async () => ({ items: [{ id: 'e2', name: 'Bobur' }] })),
    createSwap: vi.fn(async () => ({ id: 's9' })),
    answerSwap: vi.fn(async () => ({ state: 'pending_manager' })),
    cancelSwap: vi.fn(async () => ({ state: 'cancelled' })),
    decideSwap: vi.fn(async () => ({ state: 'approved' })),
    shiftSettings: vi.fn(async () => ({ nightStart: '22:00', nightEnd: '06:00', checkinBeforeMin: 120, checkinAfterMin: 240 })),
    putShiftSettings: vi.fn(async (s: object) => s),
    holidays: vi.fn(async () => ({ items: [{ id: 'h1', day: '2026-09-01', name: 'Independence Day', kind: 'holiday' }] })),
    createHoliday: vi.fn(async () => ({})),
    updateHoliday: vi.fn(async () => ({})),
    deleteHoliday: vi.fn(async () => ({ ok: true })),
    createShiftType: vi.fn(async () => ({})),
    updateShiftType: vi.fn(async () => ({})),
    deleteShiftType: vi.fn(async () => ({ ok: true })),
    createPattern: vi.fn(async () => ({})),
    updatePattern: vi.fn(async () => ({})),
    deletePattern: vi.fn(async () => ({ ok: true })),
    ...o,
  } as unknown as HrClient;
}
const pick = async (name: RegExp | string, option: RegExp | string) => {
  fireEvent.click(screen.getByRole('combobox', { name }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
};
const mount = (ui: React.ReactNode) => render(<>{ui}</>);

describe('roster grid', () => {
  it('shows employees by day with the resolved plan, marks manual changes, and starts as a draft', async () => {
    const c = client();
    mount(<RosterView client={c} lang="en" isAdmin={false} />);
    await waitFor(() => expect(c.roster).toHaveBeenCalledWith(month, 'd1')); // a manager works one department
    const cells = await screen.findAllByTestId('roster-cell');
    expect(cells).toHaveLength(dates.length * 2);
    expect(cells[0]!.textContent).toContain('Day 8-20');
    expect(cells[0]!.textContent).toContain('•'); // an override
    expect(cells[1]!.textContent).not.toContain('•');
    expect(cells[2]!.textContent).toBe('Off');
    expect(cells[0]!.getAttribute('aria-label')).toMatch(/Dilnoza.*changed by hand/);
    expect(screen.getByTestId('roster-state').textContent).toBe('Draft');
    expect(screen.getByRole('region', { name: /scrolls sideways/ }).getAttribute('tabindex')).toBe('0');
  });

  it('the publish button follows the state: Publish on a draft, Unpublish once published', async () => {
    let published = false;
    const c = client({
      roster: vi.fn(async () => grid(published)),
      publish: vi.fn(async () => { published = true; return { published: true }; }),
      unpublish: vi.fn(async () => { published = false; return { published: false }; }),
    });
    mount(<RosterView client={c} lang="en" isAdmin={false} />);
    const btn = await screen.findByTestId('roster-publish');
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false)); // once the department is chosen
    expect(btn.textContent).toBe('Publish');
    await act(async () => fireEvent.click(btn));
    await waitFor(() => expect(c.publish).toHaveBeenCalledWith(month, 'd1'));
    await waitFor(() => expect(screen.getByTestId('roster-publish').textContent).toBe('Unpublish'));
    expect(screen.getByTestId('roster-state').textContent).toBe('Published');
    await act(async () => fireEvent.click(screen.getByTestId('roster-publish')));
    expect(c.unpublish).not.toHaveBeenCalled(); // asked first: it takes the whole month away from everybody
    await act(async () => fireEvent.click(await screen.findByTestId('roster-unpublish-yes')));
    await waitFor(() => expect(c.unpublish).toHaveBeenCalledWith(month, 'd1'));
    await waitFor(() => expect(screen.getByTestId('roster-publish').textContent).toBe('Publish'));
  });

  it('an administrator can publish every department at once', async () => {
    const c = client();
    mount(<RosterView client={c} lang="en" isAdmin />);
    const btn = await screen.findByTestId('roster-publish');
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
    await act(async () => fireEvent.click(btn));
    await waitFor(() => expect(c.publish).toHaveBeenCalledWith(month, 'all'));
  });

  it('edits a cell: the dialog sets a shift type or a day off; a manual change can be cleared', async () => {
    const c = client();
    mount(<RosterView client={c} lang="en" isAdmin={false} />);
    const cells = await screen.findAllByTestId('roster-cell');
    fireEvent.click(cells[2]!); // Dilnoza, day 3, off by pattern
    await pick(/Shift type/, /Day 8-20/);
    await act(async () => fireEvent.click(screen.getByTestId('roster-save')));
    await waitFor(() => expect(c.setOverride).toHaveBeenCalledWith({ employeeId: 'e1', day: dates[2], shiftTypeId: 't1' }));
    fireEvent.click((await screen.findAllByTestId('roster-cell'))[3]!);
    await pick(/Shift type/, 'Day off');
    await act(async () => fireEvent.click(screen.getByTestId('roster-save')));
    await waitFor(() => expect(c.setOverride).toHaveBeenLastCalledWith({ employeeId: 'e1', day: dates[3], shiftTypeId: null }));
    fireEvent.click((await screen.findAllByTestId('roster-cell'))[0]!); // the overridden day
    const clear = await screen.findByTestId('roster-clear');
    await act(async () => fireEvent.click(clear));
    await waitFor(() => expect(c.deleteOverride).toHaveBeenCalledWith('o1'));
  });

  it('lists the patterns an employee has, gives one an end date and takes one away', async () => {
    const c = client({ assignments: vi.fn(async () => ({ items: [{ id: 'a1', employeeId: 'e1', patternId: 'p1', startDate: '2026-12-01', endDate: null }] })) });
    mount(<RosterView client={c} lang="en" isAdmin={false} />);
    await screen.findAllByTestId('roster-cell');
    await pick(/^Employee/, 'Dilnoza');
    expect((await screen.findByTestId('roster-assignment')).textContent).toContain('2/2');
    fireEvent.click(screen.getByTestId('roster-assignment-end'));
    setPicker(await screen.findByTestId('roster-assignment-date'), '2026-12-20');
    await act(async () => fireEvent.click(screen.getByTestId('roster-assignment-save')));
    await waitFor(() => expect(c.updateAssignment).toHaveBeenCalledWith('a1', { patternId: 'p1', startDate: '2026-12-01', endDate: '2026-12-20' }));
    fireEvent.click(await screen.findByTestId('roster-assignment-delete'));
    expect(c.deleteAssignment).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(await screen.findByTestId('roster-assignment-delete-yes')));
    await waitFor(() => expect(c.deleteAssignment).toHaveBeenCalledWith('a1'));
  });

  it('assigns a pattern from a date and ends an earlier open assignment the day before', async () => {
    const c = client({ assignments: vi.fn(async () => ({ items: [{ id: 'a1', employeeId: 'e1', patternId: 'p0', startDate: '2026-01-01', endDate: null }] })) });
    mount(<RosterView client={c} lang="en" isAdmin={false} />);
    await screen.findAllByTestId('roster-cell');
    const form = within(screen.getByTestId('roster-assign-form'));
    expect((form.getByTestId('roster-assign') as HTMLButtonElement).disabled).toBe(true);
    await pick(/^Employee/, 'Dilnoza');
    await pick(/^Shift pattern/, '2/2');
    setPicker(form.getByTestId('roster-assign-start'), '2026-12-10');
    await act(async () => fireEvent.click(form.getByTestId('roster-assign')));
    await waitFor(() => expect(c.createAssignment).toHaveBeenCalledWith({ employeeId: 'e1', patternId: 'p1', startDate: '2026-12-10', endDate: null }));
    expect(c.updateAssignment).toHaveBeenCalledWith('a1', { patternId: 'p0', startDate: '2026-01-01', endDate: '2026-12-09' });
  });

  const assign = async (c: HrClient, start: string) => {
    mount(<RosterView client={c} lang="en" isAdmin={false} />);
    await screen.findAllByTestId('roster-cell');
    const form = within(screen.getByTestId('roster-assign-form'));
    await pick(/^Employee/, 'Dilnoza');
    await pick(/^Shift pattern/, '2/2');
    setPicker(form.getByTestId('roster-assign-start'), start);
    await act(async () => fireEvent.click(form.getByTestId('roster-assign')));
  };
  it('an assignment starting the same day is replaced in place, and a later one is kept', async () => {
    const c = client({ assignments: vi.fn(async () => ({ items: [
      { id: 'a1', employeeId: 'e1', patternId: 'p0', startDate: '2026-12-10', endDate: '2026-12-31' },
      { id: 'a2', employeeId: 'e1', patternId: 'p0', startDate: '2027-01-01', endDate: null },
    ] })) });
    await assign(c, '2026-12-10');
    await waitFor(() => expect(c.updateAssignment).toHaveBeenCalledWith('a1', { patternId: 'p1', startDate: '2026-12-10', endDate: '2026-12-31' }));
    expect(c.updateAssignment).toHaveBeenCalledTimes(1);
    expect(c.createAssignment).not.toHaveBeenCalled();
    expect(await screen.findByText("Pattern assigned.")).toBeTruthy();
  });
  it('a failed create puts the shortened assignment back', async () => {
    const c = client({
      assignments: vi.fn(async () => ({ items: [{ id: 'a1', employeeId: 'e1', patternId: 'p0', startDate: '2026-01-01', endDate: null }] })),
      createAssignment: vi.fn(async () => { throw new Error('500'); }),
    });
    await assign(c, '2026-12-10');
    await waitFor(() => expect(c.updateAssignment).toHaveBeenCalledTimes(2));
    expect(c.updateAssignment).toHaveBeenLastCalledWith('a1', { patternId: 'p0', startDate: '2026-01-01', endDate: null });
  });
  it('publishing twice quickly sends one request', async () => {
    let release = () => undefined as void;
    const publish = vi.fn(() => new Promise<{ published: true }>((r) => { release = () => r({ published: true }); }));
    const c = client({ publish });
    mount(<RosterView client={c} lang="en" isAdmin={false} />);
    const btn = await screen.findByTestId('roster-publish');
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(publish).toHaveBeenCalledTimes(1);
    await act(async () => release());
  });

  it('Excel: downloads the template, applies a good file, and lists the errors of a bad one', async () => {
    const importRoster = vi.fn()
      .mockResolvedValueOnce({ applied: true, changed: 2, unchanged: 5 })
      .mockResolvedValueOnce({ applied: false, errors: [{ row: 3, col: 7, code: 'unknown_shift' }, { row: 4, col: 1, code: 'unknown_employee' }] });
    const c = client({ importRoster });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    mount(<RosterView client={c} lang="en" isAdmin={false} />);
    await screen.findAllByTestId('roster-cell');
    await waitFor(() => expect((screen.getByTestId('roster-export') as HTMLButtonElement).disabled).toBe(false)); // once the department is chosen
    await act(async () => fireEvent.click(screen.getByTestId('roster-export')));
    await waitFor(() => expect(c.exportRoster).toHaveBeenCalledWith(month, 'd1'));
    const input = screen.getByTestId('roster-import') as HTMLInputElement;
    const file = new File(['x'], 'r.xlsx');
    await act(async () => fireEvent.change(input, { target: { files: [file] } }));
    await waitFor(() => expect(importRoster).toHaveBeenCalledWith(month, 'd1', file));
    expect(await screen.findByText(/2 day\(s\) changed, 5 unchanged/)).toBeTruthy();
    await act(async () => fireEvent.change(input, { target: { files: [file] } }));
    const list = await screen.findByTestId('roster-import-errors');
    expect(within(list).getByText('row 3, column 7: no such shift type')).toBeTruthy();
    expect(within(list).getByText('row 4, column 1: no such employee in this department')).toBeTruthy();
    expect(screen.getByText(/nothing changed/)).toBeTruthy();
  });

  it('says so when the roster cannot be loaded', async () => {
    mount(<RosterView client={client({ roster: vi.fn(async () => { throw new Error('x'); }) })} lang="en" isAdmin />);
    expect(await screen.findByText(/Could not load/)).toBeTruthy();
  });
});

describe('own roster', () => {
  it('lists the published days of the month with shift hours, off days, holidays', async () => {
    const c = client();
    mount(<MyRoster client={c} lang="en" />);
    const rows = await screen.findAllByTestId('my-roster-day');
    expect(rows).toHaveLength(dates.length);
    expect(rows[0]!.textContent).toContain('Day 8-20');
    expect(rows[1]!.textContent).toContain('Off');
    expect(within(rows[2]!).getByText('Holiday')).toBeTruthy();
    expect(c.myPlan).toHaveBeenCalledWith(dates[0], dates[dates.length - 1]);
  });
});

describe('swaps', () => {
  it('sends a request for a colleague and two days', async () => {
    const c = client();
    mount(<SwapsView client={c} lang="en" />);
    await screen.findByTestId('swap-form');
    expect((screen.getByTestId('swap-send') as HTMLButtonElement).disabled).toBe(true);
    await pick(/Colleague/, 'Bobur');
    setPicker(screen.getByTestId('swap-mine'), '2026-12-21');
    setPicker(screen.getByTestId('swap-theirs'), '2026-12-22');
    await act(async () => fireEvent.click(screen.getByTestId('swap-send')));
    await waitFor(() => expect(c.createSwap).toHaveBeenCalledWith({ partnerId: 'e2', requesterDay: '2026-12-21', partnerDay: '2026-12-22', reason: '' }));
    expect(await screen.findByText(/Request sent/)).toBeTruthy();
  });

  it('shows the answer to a request made of you, and my own requests with cancel', async () => {
    const c = client({ swaps: vi.fn(async () => ({ items: [swap({ incoming: true }), swap({ id: 's2', mine: true, state: 'pending_manager', requester: { id: 'e2', name: 'Bobur' }, partner: { id: 'e3', name: 'Anvar' } }), swap({ id: 's3', mine: true, state: 'approved' })] })) });
    mount(<SwapsView client={c} lang="en" />);
    const accept = await screen.findByTestId('swap-accept');
    await act(async () => fireEvent.click(accept));
    await waitFor(() => expect(c.answerSwap).toHaveBeenCalledWith('s1', 'accept'));
    await act(async () => fireEvent.click(screen.getAllByTestId('swap-cancel')[0]!));
    await waitFor(() => expect(c.cancelSwap).toHaveBeenCalledWith('s2'));
    expect(screen.getByText('Waiting for the manager')).toBeTruthy();
    expect(screen.getByText('Approved')).toBeTruthy();
    expect(screen.getAllByTestId('swap-cancel')).toHaveLength(1); // a decided swap cannot be cancelled
  });

  it('a manager sees only the swaps waiting for a decision and approves with a note', async () => {
    const c = client({ swaps: vi.fn(async () => ({ items: [swap({ state: 'pending_manager', canDecide: true }), swap({ id: 's2', state: 'pending_manager', canDecide: false })] })) });
    mount(<SwapApprovals client={c} lang="en" />);
    const approve = await screen.findByTestId('swap-approve');
    expect(screen.getAllByTestId('swap-line')).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'ok' } });
    await act(async () => fireEvent.click(approve));
    await waitFor(() => expect(c.decideSwap).toHaveBeenCalledWith('s1', 'approve', 'ok'));
    await act(async () => fireEvent.click(screen.getByTestId('swap-reject')));
    await waitFor(() => expect(c.decideSwap).toHaveBeenLastCalledWith('s1', 'reject', 'ok'));
  });

  it('says so when the server refuses a request', async () => {
    mount(<SwapsView client={client({ createSwap: vi.fn(async () => { throw new Error('409'); }) })} lang="en" />);
    await screen.findByTestId('swap-form');
    await pick(/Colleague/, 'Bobur');
    setPicker(screen.getByTestId('swap-mine'), '2026-12-21');
    setPicker(screen.getByTestId('swap-theirs'), '2026-12-22');
    await act(async () => fireEvent.click(screen.getByTestId('swap-send')));
    expect(await screen.findByText(/Could not send the request/)).toBeTruthy();
  });
});

describe('setup', () => {
  it('saves the windows, lists and adds shift types and holidays', async () => {
    const c = client();
    mount(<RosterSetup client={c} lang="en" />);
    fireEvent.change(await screen.findByLabelText('Before the shift (min)'), { target: { value: '90' } });
    await act(async () => fireEvent.click(screen.getByTestId('shift-settings-save')));
    await waitFor(() => expect(c.putShiftSettings).toHaveBeenCalledWith({ nightStart: '22:00', nightEnd: '06:00', checkinBeforeMin: 90, checkinAfterMin: 240 }));
    expect((await screen.findAllByTestId('shift-type'))[0]!.textContent).toContain('Day 8-20');
    fireEvent.click(screen.getByTestId('shift-type-add'));
    fireEvent.change(screen.getByTestId('shift-type-name'), { target: { value: 'Night' } });
    await act(async () => fireEvent.click(screen.getByTestId('shift-type-save')));
    await waitFor(() => expect(c.createShiftType).toHaveBeenCalledWith({ name: 'Night', start: '08:00', end: '17:00', breakMinutes: 60, graceMinutes: 10 }));
    expect((await screen.findAllByTestId('shift-pattern'))[0]!.textContent).toContain('2/2Day 8-20Day 8-20OffOff');
    expect((await screen.findByTestId('holiday')).textContent).toContain('Independence Day');
    fireEvent.click(screen.getByTestId('holiday-add'));
    setPicker(screen.getByTestId('holiday-date'), '2026-03-20');
    fireEvent.change(screen.getByTestId('holiday-name'), { target: { value: 'Hayit' } });
    await act(async () => fireEvent.click(screen.getByTestId('holiday-save')));
    await waitFor(() => expect(c.createHoliday).toHaveBeenCalledWith({ day: '2026-03-20', name: 'Hayit', kind: 'holiday' }));
  });

  it('shows a refusal (a type in use cannot be deleted) as a message', async () => {
    const c = client({ deleteShiftType: vi.fn(async () => { throw new Error('409'); }) });
    mount(<RosterSetup client={c} lang="en" />);
    const li = (await screen.findAllByTestId('shift-type'))[0]!;
    fireEvent.click(within(li).getByTestId('row-more'));
    await act(async () => fireEvent.click(await screen.findByTestId('row-delete')));
    expect(c.deleteShiftType).not.toHaveBeenCalled(); // asked first
    await act(async () => fireEvent.click(await screen.findByTestId('confirm-delete')));
    expect(c.deleteShiftType).toHaveBeenCalledWith('t1');
    expect(await screen.findByText(/in use cannot be deleted/)).toBeTruthy();
  });

  it('deleting a pattern or a holiday asks first; Cancel deletes nothing', async () => {
    const c = client();
    mount(<RosterSetup client={c} lang="en" />);
    const pat = (await screen.findAllByTestId('shift-pattern'))[0]!;
    fireEvent.click(within(pat).getByTestId('row-more'));
    fireEvent.click(await screen.findByTestId('row-delete'));
    expect(await screen.findByText(/Delete “2\/2”\? This cannot be undone/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('confirm-delete')).toBeNull();
    expect(c.deletePattern).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByTestId('holiday')).getByTestId('row-more'));
    fireEvent.click(await screen.findByTestId('row-delete'));
    await act(async () => fireEvent.click(await screen.findByTestId('confirm-delete')));
    await waitFor(() => expect(c.deleteHoliday).toHaveBeenCalledWith('h1'));
  });

  it('editing a shift type, pattern or holiday opens it in a dialog; Cancel changes nothing', async () => {
    const c = client();
    mount(<RosterSetup client={c} lang="en" />);
    await screen.findAllByTestId('shift-type');
    expect(screen.queryByTestId('shift-type-form')).toBeNull();
    fireEvent.click(within((await screen.findAllByTestId('shift-type'))[0]!).getByRole('button', { name: /^Edit/ }));
    expect((screen.getByTestId('shift-type-name') as HTMLInputElement).value).toBe('Day 8-20');
    expect(screen.getByTestId('shift-type-save').textContent).toBe('Save');
    fireEvent.click(screen.getByTestId('shift-type-cancel'));
    expect(screen.queryByTestId('shift-type-form')).toBeNull();
    fireEvent.click(screen.getByTestId('shift-type-add'));
    expect((screen.getByTestId('shift-type-name') as HTMLInputElement).value).toBe(''); // a new one starts empty
    expect(screen.getByTestId('shift-type-save').textContent).toBe('Add');
    fireEvent.click(screen.getByTestId('shift-type-cancel'));

    fireEvent.click(within((await screen.findAllByTestId('shift-pattern'))[0]!).getByRole('button', { name: /^Edit/ }));
    expect((screen.getByTestId('shift-pattern-name') as HTMLInputElement).value).toBe('2/2');
    fireEvent.click(screen.getByTestId('shift-pattern-cancel'));
    expect(screen.queryByTestId('shift-pattern-form')).toBeNull();

    fireEvent.click(within(await screen.findByTestId('holiday')).getByRole('button', { name: /^Edit/ }));
    expect((screen.getByTestId('holiday-name') as HTMLInputElement).value).toBe('Independence Day');
    fireEvent.click(screen.getByTestId('holiday-cancel'));
    expect(screen.queryByTestId('holiday-form')).toBeNull();
    expect(c.updateShiftType).not.toHaveBeenCalled();
    expect(c.updatePattern).not.toHaveBeenCalled();
    expect(c.updateHoliday).not.toHaveBeenCalled();
  });

  it('the holiday calendar goes a year back or forward', async () => {
    const c = client();
    mount(<RosterSetup client={c} lang="en" />);
    await screen.findByTestId('holiday');
    const year = Number(screen.getByTestId('holiday-year').textContent);
    fireEvent.click(screen.getByTestId('holiday-next'));
    await waitFor(() => expect(c.holidays).toHaveBeenLastCalledWith(year + 1));
    expect(screen.getByTestId('holiday-year').textContent).toBe(String(year + 1));
  });
});

describe('weekend columns', () => {
  it('marks Saturdays and Sundays only', () => {
    expect(weekendDate('2026-12-26')).toBe(true); // Saturday
    expect(weekendDate('2026-12-27')).toBe(true); // Sunday
    expect(weekendDate('2026-12-28')).toBe(false); // Monday
    expect(weekendDate('2026-12-25')).toBe(false); // Friday
  });
});

describe('messages that say what happened', () => {
  it('a manager assigning a pattern to themselves is told the rule, not to check the date', async () => {
    const hr = client({ createAssignment: vi.fn(async () => { throw new ApiError(403, '', 'own_roster', { code: 'own_roster' }); }) });
    render(<RosterView client={hr} lang="en" isAdmin />);
    const emp = await screen.findByTestId('roster-assign-emp');
    await waitFor(() => expect((emp as HTMLButtonElement).disabled).toBeFalsy());
    fireEvent.click(emp);
    fireEvent.click(await screen.findByRole('option', { name: 'Dilnoza' }));
    fireEvent.click(screen.getByTestId('roster-assign-pattern'));
    fireEvent.click(await screen.findByRole('option', { name: '2/2' }));
    setPicker(screen.getByTestId('roster-assign-start'), dates[4]!);
    setPicker(screen.getByTestId('roster-assign-end'), dates[2]!);
    expect(screen.getByText('The end date is before the start date.')).toBeTruthy();
    setPicker(screen.getByTestId('roster-assign-end'), dates[6]!);
    await act(async () => fireEvent.click(screen.getByTestId('roster-assign')));
    expect(await screen.findByText(t('en', 'roOwnRoster'))).toBeTruthy();
  });
  it('answering a swap confirms it, and a failure is not called a failure to send', async () => {
    const answerSwap = vi.fn<() => Promise<unknown>>(async () => ({ state: 'pending_manager' }));
    render(<SwapsView client={client({ answerSwap, swaps: vi.fn(async () => ({ items: [swap({ incoming: true })] })) })} lang="en" />);
    fireEvent.click(await screen.findByTestId('swap-accept'));
    expect(await screen.findByText(t('en', 'roSaved'))).toBeTruthy();
    answerSwap.mockImplementation(async () => { throw new Error('offline'); });
    fireEvent.click(screen.getByTestId('swap-decline'));
    expect(await screen.findByText(t('en', 'roSaveFailed'))).toBeTruthy();
    expect(screen.queryByText(t('en', 'roSwapFailed'))).toBeNull();
  });
});
