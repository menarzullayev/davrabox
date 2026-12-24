// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { optionValues, pickOption } from '../ui/testing';
import type { HistoryDay, HrClient, TimesheetGrid } from './hrApi';
import { HistoryView, monthTotals } from './HrViews';
import { isWeekend, TimesheetView } from './TimesheetView';

afterEach(cleanup);

const grid = (departmentId?: string): TimesheetGrid => ({
  organization: 'Acme',
  departmentName: departmentId ? 'Sales' : null,
  month: '2026-12',
  generatedAt: '2026-12-22T00:00:00Z',
  days: [1, 2, 3, 4],
  rows: [
    { employee: 'Dilnoza', department: 'Sales', cells: ['P', 'L', 'A', 'SIC'], leaves: { 4: 'Sick leave' }, workedDays: 2, workedHours: 16, lateMinutes: 20, absentDays: 1, plannedHours: 32, nightHours: 0, holidayHours: 0, leaveDays: 1 },
    ...(departmentId ? [] : [{ employee: 'Bobur', department: 'IT', cells: ['-', 'P', 'L', 'P'], workedDays: 3, workedHours: 24, lateMinutes: 5, absentDays: 0, plannedHours: 24, nightHours: 0, holidayHours: 0, leaveDays: 0 }]),
  ],
  departments: [{ id: 'd1', name: 'Sales' }, { id: 'd2', name: 'IT' }],
});

function client(o: Partial<Record<keyof HrClient, unknown>> = {}) {
  return {
    timesheet: vi.fn(async (_m: string, d?: string) => grid(d)),
    exportTimesheet: vi.fn(async () => ({ blob: new Blob(['x']), filename: 'timesheet-2026-12.xlsx' })),
    ...o,
  } as unknown as HrClient & { timesheet: ReturnType<typeof vi.fn>; exportTimesheet: ReturnType<typeof vi.fn> };
}

describe('TimesheetView (HR month grid)', () => {
  it('shows employees by days with the codes and the totals', async () => {
    const c = client();
    render(<TimesheetView client={c} lang="en" />);
    const table = await screen.findByTestId('ts-grid');
    const heads = within(table).getAllByRole('columnheader').map((x) => x.textContent);
    expect(heads).toEqual(['Employee', '1', '2', '3', '4', 'Days', 'Late, min', 'Absent', 'On leave', 'Hours']);
    const rows = screen.getAllByTestId('ts-row');
    expect(rows).toHaveLength(2);
    const cells = within(rows[0]!).getAllByRole('cell').map((x) => x.textContent);
    expect(cells).toEqual(['present', 'L', 'absent', 'E', '2', '20', '1', '1', '16']);
    expect(within(rows[0]!).getAllByRole('cell')[2]!.className).toBe('ts-day ts-A');
    expect(within(rows[0]!).getAllByRole('cell')[3]!.className).toBe('ts-day ts-leave');
    expect(within(screen.getByRole('list')).getAllByRole('listitem').map((x) => x.textContent)).toEqual([' present', 'L late', ' absent', 'E approved absence', '\u00a0 day off']);
    fireEvent.click(within(rows[0]!).getByRole('button', { name: 'E: Sick leave' }));
    expect(screen.getByTestId('ts-note').textContent).toMatch(/^Dilnoza, .*: Sick leave$/);
    expect(c.timesheet).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}$/), undefined);
  });

  it('filters by department from the list the server sent', async () => {
    const c = client();
    render(<TimesheetView client={c} lang="en" />);
    await screen.findByTestId('ts-grid');
    expect(optionValues(screen.getByTestId('ts-dept'))).toEqual(['', 'd1', 'd2']);
    pickOption('ts-dept', 'd1');
    await waitFor(() => expect(c.timesheet).toHaveBeenLastCalledWith(expect.any(String), 'd1'));
    await waitFor(() => expect(screen.getAllByTestId('ts-row')).toHaveLength(1));
  });

  it('downloads the chosen file in the admin language, with the department filter', async () => {
    const c = client();
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    render(<TimesheetView client={c} lang="ru" />);
    await screen.findByTestId('ts-grid');
    pickOption('ts-format', 'pdf');
    pickOption('ts-dept', 'd2');
    await waitFor(() => expect(c.timesheet).toHaveBeenLastCalledWith(expect.any(String), 'd2'));
    fireEvent.click(screen.getByTestId('ts-download'));
    await waitFor(() => expect(c.exportTimesheet).toHaveBeenCalledWith(expect.any(String), 'pdf', 'ru', 'd2'));
  });

  it('says so when the month has no employees, and when loading fails', async () => {
    render(<TimesheetView client={client({ timesheet: vi.fn(async () => ({ ...grid(), rows: [] })) })} lang="uz" />);
    expect(await screen.findByText('Bu oy uchun xodimlar yo‘q.')).toBeTruthy();
    cleanup();
    render(<TimesheetView client={client({ timesheet: vi.fn(async () => Promise.reject(new Error('x'))) })} lang="en" />);
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});

describe("the employee's own month", () => {
  const d = (o: Partial<HistoryDay>): HistoryDay => ({ date: '2026-12-01', state: 'present', firstIn: null, lateMinutes: 0, corrected: false, absence: null, requests: [], ...o });
  it('adds up days present, late, absent (approved leave is not absence) and the total lateness', () => {
    expect(
      monthTotals([
        d({ state: 'present' }),
        d({ state: 'late', lateMinutes: 15 }),
        d({ state: 'absent' }),
        d({ state: 'absent', absence: { typeName: 'Sick', paid: true } }),
        d({ state: 'day_off' }),
      ]),
    ).toEqual({ present: 2, late: 1, absent: 1, lateMinutes: 15 });
  });
  it('shows the summary above the day list', async () => {
    const hr = { history: vi.fn(async (month: string) => ({ month, days: [d({ date: `${month}-01`, state: 'late', lateMinutes: 80 })] })) } as unknown as HrClient;
    render(<HistoryView client={hr} lang="en" />);
    const sum = await screen.findByTestId('hr-month-summary');
    expect(sum.textContent).toContain('Days present1');
    expect(sum.textContent).toContain('Days late1');
    expect(sum.textContent).toContain('Total lateness1 h 20 min');
  });
});

describe('timesheet weekend columns', () => {
  it('shades Saturday and Sunday of the shown month, and nothing for a malformed month', () => {
    expect(isWeekend('2026-12', 26)).toBe(true);
    expect(isWeekend('2026-12', 27)).toBe(true);
    expect(isWeekend('2026-12', 28)).toBe(false);
    expect(isWeekend('2027-02', 6)).toBe(true);
    expect(isWeekend('bad', 6)).toBe(false);
  });
  it('keeps the employee and the department apart in the row header', async () => {
    render(<TimesheetView client={client()} lang="en" />);
    const row = (await screen.findAllByTestId('ts-row'))[0]!;
    const head = within(row).getByRole('rowheader');
    expect(head.querySelector('.ts-name')).toBeTruthy();
    expect(head.querySelector('.ts-dept')?.textContent).toMatch(/^, ?\S/);
  });
});
