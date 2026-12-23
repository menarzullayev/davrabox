import { describe, expect, it } from 'vitest';
import { dayHours } from '../src/attendance/timesheet.hours.js';
import { planDayStatus, resolveDayPlan, type DayPlan, type ShiftTypeDef } from '../src/attendance/shifts.js';
import type { DayEvent, ScheduleDef } from '../src/attendance/schedule.js';

// Pure rules of the timesheet split (no database). Attendance zone is Asia/Tashkent (+05:00). Night window 22:00-06:00.
const NIGHT = { start: '22:00', end: '06:00' };
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00+05:00`);
const ev = (when: Date): DayEvent => ({ at: when });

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

const hours = (date: string, plan: DayPlan, prev: string, came?: Date) => dayHours(summarize(date, came ? [ev(came)] : [], plan, none(prev)), NIGHT.start, NIGHT.end);

describe('dayHours: the scheduled hours of a day the person came', () => {
  it('a normal day: the span minus lunch, whenever the person arrived; nothing worked without an arrival', () => {
    const plan = resolveDayPlan('2026-03-02', { weekly: { own: office, department: null }, holiday: null });
    expect(hours('2026-03-02', plan, '2026-03-01', at('2026-03-02', '08:55'))).toEqual({ planned: 480, worked: 480, night: 0, holiday: 0 });
    expect(hours('2026-03-02', plan, '2026-03-01', at('2026-03-02', '10:00'))).toEqual({ planned: 480, worked: 480, night: 0, holiday: 0 });
    expect(hours('2026-03-02', plan, '2026-03-01')).toEqual({ planned: 480, worked: 0, night: 0, holiday: 0 });
  });
  it('a night shift 22:00-06:00 is all night hours and belongs to the day it starts; night never exceeds the working minutes', () => {
    const plan = resolveDayPlan('2026-03-10', { override: nightShift, weekly: noSchedule, holiday: null });
    expect(hours('2026-03-10', plan, '2026-03-09', at('2026-03-10', '22:00'))).toEqual({ planned: 480, worked: 480, night: 480, holiday: 0 });
    const withBreak = resolveDayPlan('2026-03-10', { override: { ...nightShift, breakMinutes: 60 }, weekly: noSchedule, holiday: null });
    expect(hours('2026-03-10', withBreak, '2026-03-09', at('2026-03-10', '22:00'))).toEqual({ planned: 420, worked: 420, night: 420, holiday: 0 });
  });
  it('a shift on a public holiday is holiday hours; a holiday without a shift adds none', () => {
    const plan = resolveDayPlan('2026-03-08', { override: holidayShort, weekly: noSchedule, holiday: 'holiday' });
    expect(hours('2026-03-08', plan, '2026-03-07', at('2026-03-08', '08:55'))).toEqual({ planned: 240, worked: 240, night: 0, holiday: 240 });
    const free = resolveDayPlan('2026-03-08', { weekly: { own: office, department: null }, holiday: 'holiday' });
    expect(hours('2026-03-08', free, '2026-03-07')).toEqual({ planned: 0, worked: 0, night: 0, holiday: 0 });
  });
  it('without a plan there are no hours to count, only the day', () => {
    expect(hours('2026-03-02', none('2026-03-02'), '2026-03-01', at('2026-03-02', '09:00'))).toEqual({ planned: 0, worked: 0, night: 0, holiday: 0 });
  });
});
