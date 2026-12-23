// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Person, TodayView } from './hrApi';
import { matches, SEARCH_FROM, TodayPeople } from './TodayPeople';

afterEach(cleanup);

const p = (o: Partial<Person> & { employeeId: string; name: string }): Person => ({ departmentId: null, department: null, firstIn: null, lateMinutes: 0, expectedAt: null, source: null, ...o });
const counts = { expected: 4, present: 3, late: 1, absent: 1, onAbsence: 0, remote: 0 };
const aziza = p({ employeeId: 'e1', name: 'Aziza Karimova', departmentId: 'd1', department: 'Sotuv bo‘limi', firstIn: '2026-12-22T04:05:00Z', lateMinutes: 5, source: { kind: 'kiosk', name: 'Lobby' } });
const bobur = p({ employeeId: 'e2', name: 'Bobur', firstIn: '2026-12-22T03:55:00Z', source: { kind: 'zone', name: 'Head office' } });
const dilnoza = p({ employeeId: 'e3', name: 'Dilnoza', firstIn: '2026-12-22T03:50:00Z', source: { kind: 'remote', name: null } });
const anvar = p({ employeeId: 'e4', name: 'Anvar', expectedAt: '2026-12-22T04:00:00Z' });
const view = (lists: Partial<TodayView['lists']> = {}): TodayView => ({
  date: '2026-12-22',
  totals: counts,
  departments: [],
  lists: { present: [aziza, bobur, dilnoza], late: [aziza], absent: [anvar], remote: [dilnoza], notArrived: [anvar], ...lists },
});
const group = (id: string) => screen.getByTestId(`hr-group-${id}`);

describe('TodayPeople', () => {
  it('opens "Arrived" with name, department, check-in time (Tashkent), source and a late badge', () => {
    render(<TodayPeople v={view()} lang="en" />);
    const came = group('present');
    expect(came.hasAttribute('open')).toBe(true);
    expect(within(came).getByText('Arrived')).toBeTruthy();
    expect(within(came).getByText('3')).toBeTruthy(); // the count beside the title
    const rows = within(came).getAllByTestId('hr-person');
    expect(rows.map((r) => r.querySelector('.hr-person__name')?.textContent)).toEqual(['Aziza Karimova', 'Bobur', 'Dilnoza']);
    expect(rows[0]!.textContent).toContain('Sotuv bo‘limi');
    expect(rows[0]!.textContent).toContain('In: 09:05');
    expect(rows[0]!.textContent).toContain('Kiosk: Lobby');
    expect(within(rows[0]!).getByText('Late: 5 min')).toBeTruthy();
    expect(rows[1]!.textContent).toContain('Zone: Head office');
    expect(rows[1]!.textContent).toContain('No department');
  });

  it('the other groups start closed; "Not arrived yet" shows the start and the absent badge; nobody is shown as gone', () => {
    render(<TodayPeople v={view()} lang="en" />);
    for (const id of ['late', 'notArrived', 'remote']) expect(group(id).hasAttribute('open')).toBe(false);
    expect(screen.queryByTestId('hr-group-left')).toBeNull();
    const notArrived = within(group('notArrived')).getByTestId('hr-person');
    expect(notArrived.textContent).toContain('Starts: 09:00');
    expect(within(notArrived).getByText('Absent')).toBeTruthy();
    expect(within(group('remote')).getByTestId('hr-person').textContent).toContain('In: 08:50');
    cleanup();
    render(<TodayPeople v={view({ remote: [] })} lang="en" />);
    expect(within(group('remote')).getByText('Nobody.')).toBeTruthy();
  });

  it('a long list gets a search by name or department; apostrophes do not matter; no match says so', () => {
    const many = Array.from({ length: SEARCH_FROM + 2 }, (_, i) => p({ employeeId: `m${i}`, name: `Person ${i}`, department: i === 3 ? 'Bo‘lim A' : 'Ombor', firstIn: '2026-12-22T04:00:00Z' }));
    render(<TodayPeople v={view({ present: many })} lang="en" />);
    expect(within(group('late')).queryByRole('searchbox')).toBeNull(); // short list: no search
    const box = within(group('present')).getByRole('searchbox', { name: 'Search by name or department' });
    fireEvent.change(box, { target: { value: "bo'lim" } });
    expect(within(group('present')).getAllByTestId('hr-person').map((r) => r.querySelector('.hr-person__name')?.textContent)).toEqual(['Person 3']);
    fireEvent.change(box, { target: { value: 'nobody here' } });
    expect(within(group('present')).getByText('No one found.')).toBeTruthy();
  });

  it('speaks Uzbek and Russian', () => {
    render(<TodayPeople v={view()} lang="uz" />);
    expect(within(group('present')).getByText('Kelgan')).toBeTruthy();
    expect(within(group('present')).getAllByTestId('hr-person')[0]!.textContent).toContain('Keldi: 09:05');
    cleanup();
    render(<TodayPeople v={view()} lang="ru" />);
    expect(within(group('present')).getByText('Пришли')).toBeTruthy();
    expect(within(group('present')).getAllByTestId('hr-person')[0]!.textContent).toContain('Киоск: Lobby');
  });

  it('matches by name or department, case and apostrophe free', () => {
    expect(matches(aziza, 'SOTUV BOLIMI')).toBe(true);
    expect(matches(aziza, 'karim')).toBe(true);
    expect(matches(bobur, 'sotuv')).toBe(false);
    expect(matches(bobur, '  ')).toBe(true);
  });
});
