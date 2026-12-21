// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TeamBalancesView } from './BalancesViews';
import type { HrClient } from './hrApi';
import { RequestsView, TodayOverview } from './HrViews';
import { RosterSetup } from './RosterViews';

afterEach(cleanup);

const counts = { expected: 5, present: 3, late: 1, absent: 1, onAbsence: 1, remote: 0, unclosed: 0 };
const annual = { typeId: 'a2', name: 'Annual', unit: 'calendar', accrual: 'monthly', quotaDays: 21, carryOverCap: 0 };
const data: Record<string, unknown> = {
  requests: { items: [{ id: 'r1', type: 'absence', correctionKind: null, absenceName: 'Annual', from: '2026-12-15', to: '2026-12-17', reason: null, state: 'pending', note: null, employee: { id: 'e1', name: 'Dilnoza' }, mine: true, canDecide: false }] },
  absenceTypes: { items: [] },
  balances: { year: 2026, types: [annual], balances: [] },
  teamBalances: { year: 2026, types: [annual], items: [{ employeeId: 'e1', name: 'Dilnoza', departmentId: 'd1', hiredOn: null, balances: [{ typeId: 'a2', balance: 5, carriedIn: 0, accrued: 21, adjusted: 0, used: 16, pending: 0 }] }] },
  today: { date: '2026-12-16', totals: counts, departments: [{ ...counts, departmentId: 'd1', name: 'Sales' }], lists: { present: [], late: [], absent: [], remote: [], unclosed: [] } },
  shiftTypes: { items: [{ id: 't1', name: 'Day', start: '09:00', end: '18:00', breakMinutes: 60, graceMinutes: 10 }] },
  patterns: { items: [{ id: 'p1', name: '5/2', days: ['t1', 't1', null] }] },
  holidays: { items: [] },
};
const client = new Proxy({}, { get: (_t, k: string) => async () => data[k] ?? { items: [] } }) as unknown as HrClient;

/** The first text of a card is its title row: no text node of a list card may start with punctuation like ": ". */
const stray = () => [...document.querySelectorAll('.hr-list > li')].flatMap((li) => [...li.childNodes].filter((n) => n.nodeType === 3 && /^\s*[:,;]/.test(n.textContent ?? '')).map((n) => n.textContent));

describe('list cards', () => {
  it.each([
    ['my requests', <RequestsView client={client} lang="en" />, 'hr-request'],
    ['department counts', <TodayOverview client={client} lang="en" />, 'hr-totals'],
    ['team balances', <TeamBalancesView client={client} lang="en" />, 'bal-team-row'],
    ['shift patterns', <RosterSetup client={client} lang="en" />, 'shift-pattern'],
  ])('%s: a line does not start with a stray colon', async (_n, ui, testId) => {
    render(ui);
    await waitFor(() => expect(screen.getAllByTestId(testId).length).toBeGreaterThan(0));
    expect(document.querySelectorAll('.hr-list > li').length).toBeGreaterThan(0);
    expect(stray()).toEqual([]);
  });
});
