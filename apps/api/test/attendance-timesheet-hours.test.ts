import { describe, expect, it } from 'vitest';
import { dayHours } from '../src/attendance/timesheet.hours.js';
import { planDayStatus, resolveDayPlan, type DayPlan, type ShiftTypeDef } from '../src/attendance/shifts.js';
import type { DayEvent, ScheduleDef } from '../src/attendance/schedule.js';

// Pure rules of the timesheet split (no database). Attendance zone is Asia/Tashkent (+05:00). Night window 22:00-06:00.
const NIGHT = { start: '22:00', end: '06:00' };
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+05:00`);
const ev = (kind: 'in' | 'out', when: Date): DayEvent => ({ kind, at: when });

const office: ScheduleDef = {
  weekly: { '1': { start: '09:00', end: '18:00' }, '2': { start: '09:00', end: '18:00' }, '3': { start: '09:00', end: '18:00' }, '4': { start: '09:00', end: '18:00' }, '5': { start: '09:00', end: '18:00' } },
  lunchStart: '13:00',
  lunchEnd: '14:00',
  graceMinutes: 10,
};
const nightShift: ShiftTypeDef = { id: 'n', name: 'Night', start: '22:00', end: '06:00', breakMinutes: 0, graceMinutes: 0 };
const holidayShort: ShiftTypeDef = { id: 'h', name: 'Short', start: '09:00', end: '13:00', breakMinutes: 0, graceMinutes: 0 };

/** Summarizes one date's events against its plan, the way the timesheet does (previous day's plan included). */
function summarize(_date: string, events: DayEvent[], plan: DayPlan, prev: DayPlan) {
  return planDayStatus(events, { plan, prev, beforeMin: 120, afterMin: 240 });
}
const noSchedule = { own: null, department: null };
const none = (date: string) => resolveDayPlan(date, { weekly: noSchedule, holiday: null });

describe('dayHours: night shift crossing midnight', () => {
  it('22:00-06:00 started on 10 March, left at 06:30 on 11 March: night is the 8 h inside the window, overtime 30 min, belongs to 10 March', () => {
    const plan = resolveDayPlan('2026-03-10', { override: nightShift, weekly: noSchedule, holiday: null });
    const s = summarize('2026-03-10', [ev('in', at('2026-03-10', '22:00')), ev('out', at('2026-03-11', '06:30'))], plan, none('2026-03-09'));
    expect(s.state).toBe('present');
    expect(dayHours(s, NIGHT.start, NIGHT.end)).toEqual({ planned: 480, worked: 510, night: 480, holiday: 0, overtime: 30 });
  });

  it('night minutes are capped at worked minutes (a short night shift is all night, not more)', () => {
    const plan = resolveDayPlan('2026-03-10', { override: nightShift, weekly: noSchedule, holiday: null });
    const s = summarize('2026-03-10', [ev('in', at('2026-03-10', '23:00')), ev('out', at('2026-03-11', '02:00'))], plan, none('2026-03-09'));
    expect(dayHours(s, NIGHT.start, NIGHT.end)).toEqual({ planned: 480, worked: 180, night: 180, holiday: 0, overtime: 0 });
  });

  it('a day shift has no night minutes', () => {
    const plan = resolveDayPlan('2026-03-02', { weekly: { own: office, department: null }, holiday: null });
    const s = summarize('2026-03-02', [ev('in', at('2026-03-02', '08:55')), ev('out', at('2026-03-02', '18:30'))], plan, none('2026-03-01'));
    expect(dayHours(s, NIGHT.start, NIGHT.end).night).toBe(0);
  });
});

describe('dayHours: holiday and day-off work', () => {
  it('holiday work (a shift on a public holiday) is holiday hours, never overtime', () => {
    const plan = resolveDayPlan('2026-03-08', { override: holidayShort, weekly: noSchedule, holiday: 'holiday' });
    expect(plan.holidayWork).toBe(true);
    const s = summarize('2026-03-08', [ev('in', at('2026-03-08', '08:55')), ev('out', at('2026-03-08', '13:30'))], plan, none('2026-03-07'));
    expect(dayHours(s, NIGHT.start, NIGHT.end)).toEqual({ planned: 240, worked: 275, night: 0, holiday: 275, overtime: 0 });
  });

  it('work on a day off by weekly schedule is holiday hours', () => {
    const plan = resolveDayPlan('2026-03-01', { weekly: { own: office, department: null }, holiday: null });
    expect(plan.off).toBe(true);
    const s = summarize('2026-03-01', [ev('in', at('2026-03-01', '10:00')), ev('out', at('2026-03-01', '14:00'))], plan, none('2026-02-28'));
    expect(dayHours(s, NIGHT.start, NIGHT.end)).toEqual({ planned: 0, worked: 240, night: 0, holiday: 240, overtime: 0 });
  });

  it('an employee with no schedule at all: worked time is unscheduled, not holiday hours', () => {
    const plan = none('2026-03-02');
    const s = summarize('2026-03-02', [ev('in', at('2026-03-02', '09:00')), ev('out', at('2026-03-02', '17:00'))], plan, none('2026-03-01'));
    expect(dayHours(s, NIGHT.start, NIGHT.end)).toEqual({ planned: 0, worked: 480, night: 0, holiday: 0, overtime: 0 });
  });

  it('a public holiday without work adds no hours', () => {
    const plan = resolveDayPlan('2026-03-08', { weekly: { own: office, department: null }, holiday: 'holiday' });
    const s = summarize('2026-03-08', [], plan, none('2026-03-07'));
    expect(dayHours(s, NIGHT.start, NIGHT.end)).toEqual({ planned: 0, worked: 0, night: 0, holiday: 0, overtime: 0 });
  });
});

describe('dayHours: normal working day', () => {
  it('overtime is the time after planned end plus grace; planned is the span minus lunch', () => {
    const plan = resolveDayPlan('2026-03-02', { weekly: { own: office, department: null }, holiday: null });
    const s = summarize('2026-03-02', [ev('in', at('2026-03-02', '08:55')), ev('out', at('2026-03-02', '18:30'))], plan, none('2026-03-01'));
    expect(dayHours(s, NIGHT.start, NIGHT.end)).toEqual({ planned: 480, worked: 515, night: 0, holiday: 0, overtime: 20 });
  });

  it('leaving within grace after the planned end is no overtime', () => {
    const plan = resolveDayPlan('2026-03-02', { weekly: { own: office, department: null }, holiday: null });
    const s = summarize('2026-03-02', [ev('in', at('2026-03-02', '09:00')), ev('out', at('2026-03-02', '18:05'))], plan, none('2026-03-01'));
    expect(dayHours(s, NIGHT.start, NIGHT.end).overtime).toBe(0);
  });
});
