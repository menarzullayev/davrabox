// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { HrClient } from './hrApi';
import { RequestsView } from './HrViews';

afterEach(cleanup);

const counts = { expected: 5, present: 3, late: 1, absent: 1, onAbsence: 1, remote: 0 };
const annual = { typeId: 'a2', name: 'Annual', unit: 'calendar', accrual: 'monthly', quotaDays: 21, carryOverCap: 0 };
const data: Record<string, unknown> = {
  requests: { items: [{ id: 'r1', type: 'absence', absenceName: 'Annual', from: '2026-12-15', to: '2026-12-17', reason: null, state: 'pending', note: null, employee: { id: 'e1', name: 'Dilnoza' }, mine: true, canDecide: false }] },
  absenceTypes: { items: [] },
  balances: { year: 2026, types: [annual], balances: [] },
  teamBalances: { year: 2026, types: [annual], items: [{ employeeId: 'e1', name: 'Dilnoza', departmentId: 'd1', hiredOn: null, balances: [{ typeId: 'a2', balance: 5, carriedIn: 0, accrued: 21, adjusted: 0, used: 16, pending: 0 }] }] },
  today: { date: '2026-12-16', totals: counts, departments: [{ ...counts, departmentId: 'd1', name: 'Sales' }], lists: { present: [], late: [], absent: [], remote: [], notArrived: [] } },
  shiftTypes: { items: [{ id: 't1', name: 'Day', start: '09:00', end: '18:00', breakMinutes: 60, graceMinutes: 10 }] },
  patterns: { items: [{ id: 'p1', name: '5/2', days: ['t1', 't1', null] }] },
  holidays: { items: [] },
};
const client = new Proxy({}, { get: (_t, k: string) => async () => data[k] ?? { items: [] } }) as unknown as HrClient;

describe('my requests', () => {
  it('are a table: what was asked, its state, and no name of the person themselves', async () => {
    render(<RequestsView client={client} lang="en" />);
    const row = (await screen.findAllByTestId('hr-request'))[0]!;
    expect(row.tagName).toBe('TR');
    expect(within(row).getByRole('rowheader').textContent).toMatch(/^Annual, /);
    expect(row.textContent).not.toContain('Dilnoza');
  });
});
