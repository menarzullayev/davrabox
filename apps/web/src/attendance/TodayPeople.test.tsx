// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Person, TodayView } from './hrApi';
import { matches, PAGE, rowsOf, TodayPeople } from './TodayPeople';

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
const show = (v = view(), lang: 'en' | 'uz' | 'ru' = 'en') => render(<TodayPeople rows={rowsOf(v.lists)} lang={lang} />);
const rows = () => screen.queryAllByTestId('hr-person');
const names = () => rows().map((r) => r.querySelector('th')?.textContent);
const filter = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const search = () => screen.getByRole('searchbox', { name: 'Search by name or department' });

describe('TodayPeople', () => {
  it('lists everybody once with department, time (Tashkent), place and state', () => {
    show();
    expect(names()).toEqual(['Anvar', 'Aziza Karimova', 'Bobur', 'Dilnoza']);
    const [a, z, b] = rows().map((r) => r.textContent ?? '');
    expect(a).toContain('09:00'); // the planned start
    expect(a).toContain('absent');
    for (const x of ['Sotuv bo‘limi', '09:05', '5 min', 'Kiosk: Lobby', 'late']) expect(z).toContain(x);
    expect(b).toContain('Zone: Head office');
    expect(b).toContain('No department');
  });

  it('a filter shows its people and their number; nobody says so', () => {
    show(view({ onAbsence: [p({ employeeId: 'e5', name: 'Eldor' })] }));
    expect(screen.getByRole('button', { name: 'All 5' })).toBeTruthy();
    filter(/^Late 1$/);
    expect(names()).toEqual(['Aziza Karimova']);
    filter(/^Not arrived yet 1$/);
    expect(names()).toEqual(['Anvar']);
    filter(/^Outside the office 1$/);
    expect(names()).toEqual(['Dilnoza']);
    cleanup();
    show(view({ remote: [] }));
    filter(/^Outside the office 0$/);
    expect(screen.getByText('Nobody.')).toBeTruthy();
  });

  it('expected later is not absent', () => {
    show(view({ absent: [] }));
    expect(rows()[0]!.textContent).toContain('Expected later');
  });

  it('searches by name or department; apostrophes do not matter; no match says so', () => {
    show();
    fireEvent.change(search(), { target: { value: "bo'lim" } });
    expect(names()).toEqual(['Aziza Karimova']);
    fireEvent.change(search(), { target: { value: 'nobody here' } });
    expect(screen.getByText('No one found.')).toBeTruthy();
  });

  it('a long list is shown in parts; a picked department narrows it', () => {
    const many = Array.from({ length: PAGE + 2 }, (_, i) => p({ employeeId: `m${i}`, name: `Person ${i}`, departmentId: i === 3 ? 'd3' : null, firstIn: '2026-12-22T04:00:00Z' }));
    show(view({ present: many, late: [], absent: [], remote: [], notArrived: [] }));
    expect(rows()).toHaveLength(PAGE);
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(rows()).toHaveLength(PAGE + 2);
    cleanup();
    render(<TodayPeople rows={rowsOf(view({ present: many }).lists)} lang="en" department={{ id: 'd3', name: 'Store' }} />);
    expect(names()).toEqual(['Person 3']);
  });

  it('speaks Uzbek and Russian', () => {
    show(view(), 'uz');
    expect(screen.getByRole('button', { name: 'Kelgan 3' })).toBeTruthy();
    cleanup();
    show(view(), 'ru');
    expect(rows()[1]!.textContent).toContain('Киоск: Lobby');
  });

  it('matches by name or department, case and apostrophe free', () => {
    expect(matches(aziza, 'SOTUV BOLIMI')).toBe(true);
    expect(matches(aziza, 'karim')).toBe(true);
    expect(matches(bobur, 'sotuv')).toBe(false);
    expect(matches(bobur, '  ')).toBe(true);
  });
});
