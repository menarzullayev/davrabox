// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Person, TodayView } from './hrApi';
import { matches, SEARCH_FROM, TodayPeople } from './TodayPeople';

afterEach(cleanup);

const p = (o: Partial<Person> & { employeeId: string; name: string }): Person => ({ departmentId: null, department: null, firstIn: null, lastOut: null, lateMinutes: 0, expectedAt: null, source: null, ...o });
const counts = { expected: 4, present: 3, late: 1, absent: 1, onAbsence: 0, remote: 0, unclosed: 0 };
const aziza = p({ employeeId: 'e1', name: 'Aziza Karimova', departmentId: 'd1', department: 'Sotuv bo‘limi', firstIn: '2026-12-22T04:05:00Z', lateMinutes: 5, source: { kind: 'kiosk', name: 'Lobby' } });
const bobur = p({ employeeId: 'e2', name: 'Bobur', firstIn: '2026-12-22T03:55:00Z', source: { kind: 'zone', name: 'Head office' } });
const dilnoza = p({ employeeId: 'e3', name: 'Dilnoza', firstIn: '2026-12-22T03:50:00Z', lastOut: '2026-12-22T08:30:00Z', source: { kind: 'remote', name: null } });
const anvar = p({ employeeId: 'e4', name: 'Anvar', expectedAt: '2026-12-22T04:00:00Z' });
const view = (lists: Partial<TodayView['lists']> = {}): TodayView => ({
  date: '2026-12-22',
  totals: counts,
  departments: [],
  lists: { present: [aziza, bobur, dilnoza], late: [aziza], absent: [anvar], remote: [], unclosed: [], atWork: [aziza, bobur], left: [dilnoza], notArrived: [anvar], ...lists },
});
const group = (id: string) => screen.getByTestId(`hr-group-${id}`);

describe('TodayPeople', () => {
  it('opens "At work now" with name, department, check-in time (Tashkent), source and a late badge', () => {
    render(<TodayPeople v={view()} lang="en" />);
    const atWork = group('atWork');
    expect(atWork.hasAttribute('open')).toBe(true);
    expect(within(atWork).getByText('At work now')).toBeTruthy();
    expect(within(atWork).getByText('2')).toBeTruthy(); // the count beside the title
    const rows = within(atWork).getAllByTestId('hr-person');
    expect(rows.map((r) => r.querySelector('.hr-person__name')?.textContent)).toEqual(['Aziza Karimova', 'Bobur']);
    expect(rows[0]!.textContent).toContain('Sotuv bo‘limi');
    expect(rows[0]!.textContent).toContain('In: 09:05');
    expect(rows[0]!.textContent).toContain('Kiosk: Lobby');
    expect(within(rows[0]!).getByText('Late: 5 min')).toBeTruthy();
    expect(rows[1]!.textContent).toContain('Zone: Head office');
    expect(rows[1]!.textContent).toContain('No department');
  });

  it('the other groups start closed; "Not arrived yet" shows the start and the absent badge; "Left" shows the check-out', () => {
    render(<TodayPeople v={view()} lang="en" />);
    for (const id of ['late', 'notArrived', 'left', 'remote', 'unclosed']) expect(group(id).hasAttribute('open')).toBe(false);
    const notArrived = within(group('notArrived')).getByTestId('hr-person');
    expect(notArrived.textContent).toContain('Starts: 09:00');
    expect(within(notArrived).getByText('Absent')).toBeTruthy();
    const left = within(group('left')).getByTestId('hr-person');
    expect(left.textContent).toContain('In: 08:50');
    expect(left.textContent).toContain('Out: 13:30');
    expect(left.textContent).toContain('Outside the office');
    expect(within(group('remote')).getByText('Nobody.')).toBeTruthy();
  });

  it('a long list gets a search by name or department; apostrophes do not matter; no match says so', () => {
    const many = Array.from({ length: SEARCH_FROM + 2 }, (_, i) => p({ employeeId: `m${i}`, name: `Person ${i}`, department: i === 3 ? 'Bo‘lim A' : 'Ombor', firstIn: '2026-12-22T04:00:00Z' }));
    render(<TodayPeople v={view({ atWork: many })} lang="en" />);
    expect(within(group('late')).queryByRole('searchbox')).toBeNull(); // short list: no search
    const box = within(group('atWork')).getByRole('searchbox', { name: 'Search by name or department' });
    fireEvent.change(box, { target: { value: "bo'lim" } });
    expect(within(group('atWork')).getAllByTestId('hr-person').map((r) => r.querySelector('.hr-person__name')?.textContent)).toEqual(['Person 3']);
    fireEvent.change(box, { target: { value: 'nobody here' } });
    expect(within(group('atWork')).getByText('No one found.')).toBeTruthy();
  });

  it('speaks Uzbek and Russian', () => {
    render(<TodayPeople v={view()} lang="uz" />);
    expect(within(group('atWork')).getByText('Hozir ishda')).toBeTruthy();
    expect(within(group('atWork')).getAllByTestId('hr-person')[0]!.textContent).toContain('Keldi: 09:05');
    cleanup();
    render(<TodayPeople v={view()} lang="ru" />);
    expect(within(group('atWork')).getByText('Сейчас на работе')).toBeTruthy();
    expect(within(group('atWork')).getAllByTestId('hr-person')[0]!.textContent).toContain('Киоск: Lobby');
  });

  it('an older API without the people lists falls back to the counted ones', () => {
    const v = view();
    delete v.lists.atWork;
    delete v.lists.notArrived;
    render(<TodayPeople v={v} lang="en" />);
    expect(within(group('atWork')).getAllByTestId('hr-person')).toHaveLength(3); // everyone who came today
    expect(within(group('notArrived')).getByText('Anvar')).toBeTruthy();
  });

  it('matches by name or department, case and apostrophe free', () => {
    expect(matches(aziza, 'SOTUV BOLIMI')).toBe(true);
    expect(matches(aziza, 'karim')).toBe(true);
    expect(matches(bobur, 'sotuv')).toBe(false);
    expect(matches(bobur, '  ')).toBe(true);
  });
});
