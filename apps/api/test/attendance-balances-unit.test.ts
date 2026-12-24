import { describe, expect, it } from 'vitest';
import { accrualsDue, countLeaveDays, expiriesDue, leaveDayOf, type BalanceRule } from '../src/attendance/balances.js';
import type { ScheduleDef } from '../src/attendance/schedule.js';
import { resolveDayPlan, type HolidayKind, type ShiftTypeDef } from '../src/attendance/shifts.js';

const weekly: ScheduleDef = { weekly: Object.fromEntries(['1', '2', '3', '4', '5'].map((d) => [d, { start: '09:00', end: '18:00' }])), lunchStart: null, lunchEnd: null, graceMinutes: 0 };
const dayShift: ShiftTypeDef = { id: 's', name: 'Day', start: '08:00', end: '20:00', breakMinutes: 0, graceMinutes: 0 };
const rule = (o: Partial<BalanceRule> = {}): BalanceRule => ({ quotaDays: 21, unit: 'calendar', accrual: 'monthly', carryOverCap: 0, fromYear: 2026, ...o });
const sum = (xs: Array<{ days: number }>) => Math.round(xs.reduce((a, x) => a + x.days, 0) * 100) / 100;

/** The counting rule over the real resolver: a weekly Monday-to-Friday schedule and a calendar of holidays. */
const days = (from: string, to: string, unit: 'calendar' | 'working', holidays: Record<string, HolidayKind> = {}, w: ScheduleDef | null = weekly) =>
  countLeaveDays(from, to, unit, (d) => leaveDayOf(resolveDayPlan(d, { weekly: { own: w, department: null }, holiday: holidays[d] ?? null })));

describe('countLeaveDays', () => {
  it('calendar unit counts every day, weekends included', () => {
    expect(days('2026-12-21', '2026-12-27', 'calendar')).toBe(7); // Monday to Sunday
    expect(days('2026-12-21', '2026-12-21', 'calendar')).toBe(1);
  });
  it('calendar unit leaves out holidays and transferred days off, but not a working_day row', () => {
    const cal: Record<string, HolidayKind> = { '2027-01-01': 'holiday', '2027-01-02': 'transferred_day_off', '2027-01-03': 'working_day' };
    expect(days('2026-12-31', '2027-01-04', 'calendar', cal)).toBe(3); // 31 Dec, 3 Jan, 4 Jan
  });
  it('working unit counts only the days the day plan works', () => {
    expect(days('2026-12-18', '2026-12-22', 'working')).toBe(3); // Fri, (Sat, Sun), Mon, Tue
    expect(days('2026-12-19', '2026-12-20', 'working')).toBe(0);
  });
  it('working unit: a holiday on a working weekday is not counted; a working_day Saturday is', () => {
    const cal: Record<string, HolidayKind> = { '2026-12-22': 'holiday', '2026-12-19': 'working_day' };
    expect(days('2026-12-18', '2026-12-22', 'working', cal)).toBe(3); // Fri, Sat (working_day), Mon
  });
  it('working unit follows a shift roster: an off day of the pattern is not counted, a shift on a weekend is', () => {
    const rosterOff = resolveDayPlan('2026-12-21', { pattern: null, weekly: { own: weekly, department: null }, holiday: null });
    const rosterOn = resolveDayPlan('2026-12-26', { pattern: dayShift, weekly: { own: weekly, department: null }, holiday: null }); // a Saturday
    expect(leaveDayOf(rosterOff)).toEqual({ holiday: false, works: false });
    expect(leaveDayOf(rosterOn)).toEqual({ holiday: false, works: true });
  });
  it('a shift scheduled on a holiday (holiday work) is still not deducted', () => {
    const p = resolveDayPlan('2027-01-01', { override: dayShift, weekly: { own: weekly, department: null }, holiday: 'holiday' });
    expect(p.off).toBe(false);
    expect(leaveDayOf(p)).toEqual({ holiday: true, works: true });
  });
  it('an employee with no schedule at all counts Monday to Friday as working days', () => {
    expect(days('2026-12-18', '2026-12-22', 'working', {}, null)).toBe(3);
  });
});

describe('accrualsDue', () => {
  it('monthly: a full year adds up to the quota exactly, one row per month, credited at the start of the month', () => {
    const a = accrualsDue(rule(), '2025-06-01', '2026-12-16');
    expect(a.map((x) => x.period)).toEqual(Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`));
    expect(sum(a)).toBe(21);
    expect(a[0]!.days).toBe(1.75);
  });
  it('monthly: only the months that have begun', () => {
    expect(accrualsDue(rule(), '2025-01-01', '2026-03-31').map((x) => x.period)).toEqual(['2026-01', '2026-02', '2026-03']);
  });
  it('rounding never loses days: 20 days over 12 months still totals 20', () => {
    expect(sum(accrualsDue(rule({ quotaDays: 20 }), '2025-01-01', '2026-12-31'))).toBe(20);
    expect(sum(accrualsDue(rule({ quotaDays: 15 }), '2025-01-01', '2026-12-31'))).toBe(15);
  });
  it('pro-rates the start year by whole months, the start month counted: from July = 6/12 of the quota', () => {
    const a = accrualsDue(rule(), '2026-07-20', '2026-12-31');
    expect(a.map((x) => x.period)).toEqual(['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
    expect(sum(a)).toBe(10.5);
    expect(accrualsDue(rule({ accrual: 'upfront' }), '2026-07-20', '2026-12-31')).toEqual([{ year: 2026, period: '2026', days: 10.5 }]);
  });
  it('upfront: the whole quota for each year, from the year of the start, once per year', () => {
    expect(accrualsDue(rule({ accrual: 'upfront' }), '2025-01-01', '2027-02-01')).toEqual([
      { year: 2026, period: '2026', days: 21 },
      { year: 2027, period: '2027', days: 21 },
    ]);
  });
  it('the way of crediting changed during the year: only what is missing is credited, never the quota twice', () => {
    const monthly = accrualsDue(rule(), '2025-01-01', '2026-06-10');
    const up = accrualsDue(rule({ accrual: 'upfront' }), '2025-01-01', '2026-06-10', monthly);
    expect(up).toEqual([{ year: 2026, period: '2026', days: 10.5 }]);
    expect(accrualsDue(rule({ accrual: 'upfront' }), '2025-01-01', '2026-06-10', [...monthly, ...up])).toEqual([]);
    const full = [{ year: 2026, period: '2026', days: 21 }];
    expect(accrualsDue(rule(), '2025-01-01', '2026-12-31', full)).toEqual([]);
    expect(sum(accrualsDue(rule(), '2025-01-01', '2027-02-01', full))).toBe(3.5); // the next year is monthly again
  });
  it('years before the year tracking began are never back-filled; a start later than today owes nothing; quota 0 owes nothing', () => {
    expect(accrualsDue(rule({ fromYear: 2027 }), '2020-01-01', '2026-12-31')).toEqual([]);
    expect(accrualsDue(rule(), '2027-01-01', '2026-12-31')).toEqual([]);
    expect(accrualsDue(rule({ quotaDays: 0 }), '2020-01-01', '2026-12-31')).toEqual([]);
  });
  it('a start before the tracking year gets full years from the tracking year (no pro-rating)', () => {
    expect(sum(accrualsDue(rule({ fromYear: 2026 }), '2019-09-09', '2026-12-31'))).toBe(21);
  });
});

describe('expiriesDue', () => {
  const net = (o: Record<number, number>) => new Map(Object.entries(o).map(([k, v]) => [Number(k), v]));
  it('cap 0: the unused days of a closed year expire; the current year never does', () => {
    expect(expiriesDue({ carryOverCap: 0 }, net({ 2026: 16 }), new Set(), 2027)).toEqual([{ year: 2026, days: 16 }]);
    expect(expiriesDue({ carryOverCap: 0 }, net({ 2026: 16 }), new Set(), 2026)).toEqual([]);
  });
  it('cap 5 keeps up to 5 days; at or under the cap nothing expires', () => {
    expect(expiriesDue({ carryOverCap: 5 }, net({ 2026: 16 }), new Set(), 2027)).toEqual([{ year: 2026, days: 11 }]);
    expect(expiriesDue({ carryOverCap: 5 }, net({ 2026: 5 }), new Set(), 2027)).toEqual([]);
  });
  it('unlimited cap: nothing ever expires', () => {
    expect(expiriesDue({ carryOverCap: null }, net({ 2026: 100 }), new Set(), 2030)).toEqual([]);
  });
  it('a negative balance moves on in full', () => {
    expect(expiriesDue({ carryOverCap: 0 }, net({ 2026: -3.25 }), new Set(), 2027)).toEqual([]);
  });
  it('already written expiries are not repeated (their amount is inside the year net)', () => {
    expect(expiriesDue({ carryOverCap: 0 }, net({ 2026: 0 }), new Set([2026]), 2027)).toEqual([]);
  });
  it('several closed years chain: what is kept in one year counts toward the next', () => {
    // 2026 ends with 8 (cap 5 -> expire 3, keep 5); 2027 accrued 21 and used 4 -> 5 + 17 = 22, expire 17.
    expect(expiriesDue({ carryOverCap: 5 }, net({ 2026: 8, 2027: 17 }), new Set(), 2028)).toEqual([
      { year: 2026, days: 3 },
      { year: 2027, days: 17 },
    ]);
  });
});
