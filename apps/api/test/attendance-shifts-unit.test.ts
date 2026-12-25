import { describe, expect, it } from 'vitest';
import type { ScheduleDef } from '../src/attendance/schedule.js';
import { dayStatusAt, inCheckinWindow, nightMinutes, patternIndex, planDayStatus, planForInstant, resolveDayPlan, statusForPlan, workingDayTemplate, type PlanCtx, type ShiftTypeDef } from '../src/attendance/shifts.js';

// Tashkent is UTC+5 all year (no daylight saving): 09:00 local = 04:00Z.
const day: ShiftTypeDef = { id: 'day', name: 'Day', start: '08:00', end: '20:00', breakMinutes: 60, graceMinutes: 5 };
const night: ShiftTypeDef = { id: 'night', name: 'Night', start: '20:00', end: '08:00', breakMinutes: 60, graceMinutes: 5 };
const weekly: ScheduleDef = {
  weekly: Object.fromEntries(['1', '2', '3', '4', '5'].map((d) => [d, { start: '09:00', end: '18:00' }])),
  lunchStart: '13:00',
  lunchEnd: '14:00',
  graceMinutes: 10,
};
const none = { own: null, department: null };
const MON = '2026-12-21';
const SAT = '2026-12-26';
const iso = (d: Date | null) => d?.toISOString();

describe('resolveDayPlan', () => {
  it('weekly schedule is used when nothing else applies, with lunch taken off the planned minutes', () => {
    const p = resolveDayPlan(MON, { weekly: { own: weekly, department: null }, holiday: null });
    expect(p).toMatchObject({ source: 'weekly', off: false, plannedMinutes: 480, isNight: false, graceMinutes: 10, holidayKind: null });
    expect(iso(p.start)).toBe('2026-12-21T04:00:00.000Z');
    expect(iso(p.end)).toBe('2026-12-21T13:00:00.000Z');
  });
  it('no schedule at all is source none; a weekly day off is off with source weekly', () => {
    expect(resolveDayPlan(MON, { weekly: none, holiday: null })).toMatchObject({ source: 'none', off: true, start: null });
    expect(resolveDayPlan(SAT, { weekly: { own: weekly, department: null }, holiday: null })).toMatchObject({ source: 'weekly', off: true });
  });
  it('priority: override > pattern > weekly', () => {
    const base = { weekly: { own: weekly, department: null }, holiday: null };
    expect(resolveDayPlan(MON, { ...base, pattern: night, override: day }).shiftTypeId).toBe('day');
    expect(resolveDayPlan(MON, { ...base, pattern: night }).source).toBe('pattern');
    expect(resolveDayPlan(MON, { ...base, pattern: null })).toMatchObject({ source: 'pattern', off: true }); // the pattern's day off beats the weekly day
    expect(resolveDayPlan(MON, { ...base, override: null })).toMatchObject({ source: 'override', off: true });
  });
  it('a night shift ends on the next calendar day and is flagged', () => {
    const p = resolveDayPlan(MON, { weekly: none, pattern: night, holiday: null });
    expect(p).toMatchObject({ isNight: true, plannedMinutes: 660, source: 'pattern' });
    expect(iso(p.start)).toBe('2026-12-21T15:00:00.000Z'); // 20:00 local
    expect(iso(p.end)).toBe('2026-12-22T03:00:00.000Z'); // 08:00 local next day
  });
  it('end equal to start is a 24 hour shift', () => {
    const p = resolveDayPlan(MON, { weekly: none, pattern: { ...day, start: '08:00', end: '08:00', breakMinutes: 0 }, holiday: null });
    expect(p.plannedMinutes).toBe(1440);
    expect(p.isNight).toBe(true);
  });
  it('a holiday or transferred day off is off; a pattern shift on it is off too', () => {
    for (const kind of ['holiday', 'transferred_day_off'] as const) {
      expect(resolveDayPlan(MON, { weekly: { own: weekly, department: null }, holiday: kind })).toMatchObject({ off: true, source: 'weekly', holidayKind: kind });
      expect(resolveDayPlan(MON, { weekly: none, pattern: day, holiday: kind })).toMatchObject({ off: true, source: 'pattern', holidayKind: kind });
    }
    expect(resolveDayPlan(MON, { weekly: none, holiday: 'holiday' })).toMatchObject({ off: true, source: 'none' });
  });
  it('an override on a holiday schedules the shift and flags holiday work', () => {
    expect(resolveDayPlan(MON, { weekly: none, override: day, holiday: 'holiday' })).toMatchObject({ off: false, holidayWork: true, source: 'override' });
    expect(resolveDayPlan(MON, { weekly: none, override: day, holiday: null }).holidayWork).toBe(false);
  });
  it('a working_day row turns a weekly day off into a working day with the template hours', () => {
    const p = resolveDayPlan(SAT, { weekly: { own: weekly, department: null }, holiday: 'working_day' });
    expect(p).toMatchObject({ off: false, source: 'weekly', holidayKind: 'working_day', plannedMinutes: 480 });
    expect(iso(p.start)).toBe('2026-12-26T04:00:00.000Z');
    expect(resolveDayPlan(SAT, { weekly: none, holiday: 'working_day' }).off).toBe(true); // no schedule: nothing to borrow hours from
  });
  it('the department schedule is used when the employee has none', () => {
    expect(resolveDayPlan(MON, { weekly: { own: null, department: weekly }, holiday: null }).source).toBe('weekly');
  });
});

describe('patternIndex and workingDayTemplate', () => {
  it('counts from the anchor, also for dates before it', () => {
    expect(patternIndex('2026-12-01', '2026-12-01', 4)).toBe(0);
    expect(patternIndex('2026-12-01', '2026-12-06', 4)).toBe(1);
    expect(patternIndex('2026-12-01', '2026-11-30', 4)).toBe(3);
    expect(patternIndex('2026-12-01', '2026-11-27', 4)).toBe(0);
    expect(patternIndex('2026-12-01', '2027-01-15', 62)).toBe(45 % 62);
  });
  it('template: Monday if worked, else the most common hours, ties to the earliest weekday', () => {
    expect(workingDayTemplate(weekly)).toEqual({ start: '09:00', end: '18:00' });
    const w = (o: Record<string, { start: string; end: string }>) => ({ ...weekly, weekly: o });
    expect(workingDayTemplate(w({ '2': { start: '10:00', end: '19:00' }, '3': { start: '08:00', end: '17:00' }, '4': { start: '08:00', end: '17:00' } }))).toEqual({ start: '08:00', end: '17:00' });
    expect(workingDayTemplate(w({ '2': { start: '10:00', end: '19:00' }, '3': { start: '08:00', end: '17:00' } }))).toEqual({ start: '10:00', end: '19:00' });
  });
});

describe('statusForPlan, window and nearest plan', () => {
  const p = resolveDayPlan(MON, { weekly: none, pattern: night, holiday: null }); // 20:00 .. 08:00, grace 5
  const at = (s: string) => new Date(s);
  it('lateness is judged against absolute instants; no plan or a day off is unscheduled', () => {
    expect(statusForPlan(at('2026-12-21T15:04:00Z'), p)).toBe('on_time');
    expect(statusForPlan(at('2026-12-21T15:10:00Z'), p)).toBe('late');
    expect(statusForPlan(at('2026-12-21T20:00:00Z'), p)).toBe('late'); // 01:00 the next morning
    // seconds do not count, and the timesheet says the same
    expect(statusForPlan(at('2026-12-21T15:05:40Z'), p)).toBe('on_time');
    expect(planDayStatus([{ at: at('2026-12-21T15:05:40Z') }], { plan: p, prev: null, beforeMin: 120, afterMin: 240 })).toMatchObject({ state: 'present', lateMinutes: 0 });
    expect(statusForPlan(at('2026-12-21T15:06:00Z'), p)).toBe('late');
    expect(statusForPlan(at('2026-12-21T15:00:00Z'), null)).toBe('unscheduled');
    expect(statusForPlan(at('2026-12-21T15:00:00Z'), resolveDayPlan(MON, { weekly: none, holiday: 'holiday' }))).toBe('unscheduled');
  });
  it('the check-in window is 2 h before the start to 4 h after the end by default', () => {
    expect(inCheckinWindow(p, at('2026-12-21T13:00:00Z'), 120, 240)).toBe(true); // 18:00 local
    expect(inCheckinWindow(p, at('2026-12-21T12:59:00Z'), 120, 240)).toBe(false);
    expect(inCheckinWindow(p, at('2026-12-22T07:00:00Z'), 120, 240)).toBe(true); // 12:00 local, end + 4 h
    expect(inCheckinWindow(p, at('2026-12-22T07:01:00Z'), 120, 240)).toBe(false);
  });
  it("yesterday's night shift is the nearest plan in the early morning", () => {
    const today = resolveDayPlan('2026-12-22', { weekly: none, pattern: night, holiday: null });
    expect(planForInstant([p, today], at('2026-12-22T02:00:00Z'))?.date).toBe(MON);
    expect(planForInstant([p, today], at('2026-12-22T14:00:00Z'))?.date).toBe('2026-12-22');
    expect(planForInstant([resolveDayPlan(MON, { weekly: none, holiday: null })], at('2026-12-22T02:00:00Z'))).toBeNull();
  });
});

describe('a shift that starts at midnight', () => {
  const at = (iso: string) => new Date(iso);
  const mid: ShiftTypeDef = { ...night, id: 'mid', name: 'Mid', start: '00:00', end: '08:00' };
  const D = '2026-12-22';
  const next = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const plan = (d: string, s: ShiftTypeDef | null) => resolveDayPlan(d, { weekly: none, pattern: s, holiday: null });
  const ctx = (d: string, prev: ShiftTypeDef | null, s: ShiftTypeDef | null, nx: ShiftTypeDef | null): PlanCtx => ({ plan: plan(d, s), prev: plan(next(d, -1), prev), next: plan(next(d, 1), nx), beforeMin: 120, afterMin: 240 });
  const early = [{ at: at('2026-12-21T18:50:00Z') }]; // 23:50 on the 21st

  it('an arrival at 23:50 is the next day\u2019s, on time, and nothing on the day it happened', () => {
    expect(planDayStatus(early, ctx(D, null, mid, null))).toMatchObject({ state: 'present', lateMinutes: 0, firstIn: early[0]!.at });
    expect(planDayStatus(early, ctx(MON, null, null, mid))).toMatchObject({ state: 'day_off', firstIn: null });
  });
  it('every day the same shift: each arrival counts once', () => {
    const c = [ctx(MON, mid, mid, mid), ctx(D, mid, mid, mid), ctx(next(D, 1), mid, mid, mid)];
    expect(c.map((x) => planDayStatus(early, x).state)).toEqual(['absent', 'present', 'absent']);
  });
  it('without a shift on the next day the evening stays with its own date', () => {
    expect(planDayStatus(early, ctx(MON, null, null, null)).firstIn).toEqual(early[0]!.at);
  });
  it('a missed night shift is not covered by the next morning\u2019s arrival', () => {
    const day: ShiftTypeDef = { ...night, id: 'day', name: 'Day', start: '08:00', end: '17:00' };
    const morning = [{ at: at('2026-12-22T02:55:00Z') }]; // 07:55 on the 22nd
    expect(planDayStatus(morning, ctx(MON, null, night, day)).state).toBe('absent');
    expect(planDayStatus(morning, ctx(D, night, day, null)).state).toBe('present');
  });
});

describe('planDayStatus', () => {
  const ctxOf = (date: string, shift: ShiftTypeDef | null | undefined, prev: ShiftTypeDef | null | undefined, w: ScheduleDef | null = null, holiday = null as null | 'holiday'): PlanCtx => ({
    plan: resolveDayPlan(date, { weekly: { own: w, department: null }, pattern: shift, holiday }),
    prev: resolveDayPlan(new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10), { weekly: { own: w, department: null }, pattern: prev, holiday: null }),
    beforeMin: 120,
    afterMin: 240,
  });
  const ev = (iso: string) => ({ at: new Date(iso) });

  it('a night shift is one day: the evening arrival belongs to it, and so does a late one after midnight', () => {
    expect(planDayStatus([ev('2026-12-21T15:00:00Z')], ctxOf('2026-12-21', night, undefined))).toMatchObject({ state: 'present', lateMinutes: 0 });
    const afterMidnight = [ev('2026-12-21T20:00:00Z')]; // 01:00 on the 22nd
    expect(planDayStatus(afterMidnight, ctxOf('2026-12-21', night, undefined))).toMatchObject({ state: 'late', lateMinutes: 295 });
    expect(planDayStatus(afterMidnight, ctxOf('2026-12-22', null, night))).toMatchObject({ state: 'day_off', firstIn: null });
    expect(planDayStatus([], ctxOf('2026-12-21', night, undefined)).state).toBe('absent');
  });
  it('the first arrival counts, a later one changes nothing', () => {
    const first = ev('2026-12-21T04:00:00Z');
    expect(planDayStatus([ev('2026-12-21T09:00:00Z'), first], ctxOf(MON, undefined, undefined, weekly))).toMatchObject({ state: 'present', firstIn: first.at });
  });
  it('a holiday is never absent; coming to work on it, or without any schedule, is a day at work', () => {
    const h = ctxOf('2026-12-21', undefined, undefined, weekly, 'holiday');
    expect(planDayStatus([], h).state).toBe('day_off');
    expect(planDayStatus([ev('2026-12-21T06:00:00Z')], h)).toMatchObject({ state: 'present', lateMinutes: 0 });
    expect(planDayStatus([ev('2026-12-21T06:00:00Z')], ctxOf(MON, undefined, undefined, null)).state).toBe('present');
  });
  it('nobody yet: expected until the start and the grace minutes are over, absent after that', () => {
    const w = ctxOf(MON, undefined, undefined, weekly);
    const deadline = w.plan.start!.getTime() + w.plan.graceMinutes * 60_000;
    expect(dayStatusAt([], w, new Date(deadline)).state).toBe('waiting');
    expect(dayStatusAt([], w, new Date(deadline + 1)).state).toBe('absent');
    expect(dayStatusAt([ev('2026-12-21T03:50:00Z')], w, new Date(deadline)).state).toBe('present');
    expect(dayStatusAt([], ctxOf(SAT, undefined, undefined, weekly), new Date(0)).state).toBe('day_off');
  });
  it('weekly schedule: late after grace, absent, day off, unscheduled without any schedule', () => {
    const w = ctxOf(MON, undefined, undefined, weekly);
    expect(planDayStatus([ev('2026-12-21T04:00:00Z')], w).state).toBe('present');
    expect(planDayStatus([ev('2026-12-21T04:40:00Z')], w)).toMatchObject({ state: 'late', lateMinutes: 30 });
    expect(planDayStatus([], w).state).toBe('absent');
    expect(planDayStatus([], ctxOf(MON, undefined, undefined, null)).state).toBe('unscheduled');
    expect(planDayStatus([], ctxOf(SAT, undefined, undefined, weekly)).state).toBe('day_off');
  });
  it('the same arrival is on time at a 09:00 organisation and late at an 08:00 one', () => {
    const early: ScheduleDef = { ...weekly, weekly: Object.fromEntries(Object.entries(weekly.weekly).map(([k, v]) => [k, { ...v, start: '08:00' }])) };
    const came = [ev('2026-12-21T03:55:00Z')]; // 08:55
    expect(planDayStatus(came, ctxOf(MON, undefined, undefined, weekly)).state).toBe('present');
    expect(planDayStatus(came, ctxOf(MON, undefined, undefined, early)).state).toBe('late');
  });
});

describe('nightMinutes', () => {
  const n = (a: string, b: string, s = '22:00', e = '06:00') => nightMinutes(new Date(a), new Date(b), s, e);
  it('splits an interval across the 22:00-06:00 window', () => {
    // 20:00..08:00 local = 15:00Z..03:00Z -> 22:00..06:00 is 8 h
    expect(n('2026-12-21T15:00:00Z', '2026-12-22T03:00:00Z')).toBe(480);
    expect(n('2026-12-21T04:00:00Z', '2026-12-21T13:00:00Z')).toBe(0); // 09:00..18:00
    expect(n('2026-12-21T16:00:00Z', '2026-12-21T18:00:00Z')).toBe(60); // 21:00..23:00 local: only 22:00..23:00 is night
  });
  it('counts the early-morning part of the first date and the evening part of the last', () => {
    expect(n('2026-12-20T20:00:00Z', '2026-12-21T01:30:00Z')).toBe(300); // 01:00..06:30 local: 01:00..06:00 is night
  });
  it('a custom daytime window and an empty one', () => {
    expect(n('2026-12-21T19:00:00Z', '2026-12-21T21:00:00Z', '00:00', '05:00')).toBe(120); // 00:00..02:00 local
    expect(n('2026-12-21T15:00:00Z', '2026-12-22T03:00:00Z', '22:00', '22:00')).toBe(0);
    expect(n('2026-12-22T03:00:00Z', '2026-12-21T15:00:00Z')).toBe(0);
  });
  it('a 24 hour interval always has 8 night hours', () => {
    expect(n('2026-12-21T07:00:00Z', '2026-12-22T07:00:00Z')).toBe(480);
  });
});
