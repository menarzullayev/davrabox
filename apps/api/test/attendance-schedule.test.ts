import { describe, expect, it } from 'vitest';
import { dayStatus, eventStatus, isoWeekday, localDayRange, localTime, resolveScheduleForDay, type ScheduleDef } from '../src/attendance/schedule.js';

// Tashkent is UTC+5 all year: 09:00 local = 04:00Z.
const at = (iso: string) => new Date(iso);
const sched = (over: Partial<ScheduleDef> = {}): ScheduleDef => ({
  weekly: { '1': { start: '09:00', end: '18:00' }, '2': { start: '09:00', end: '18:00' }, '3': { start: '09:00', end: '18:00' }, '4': { start: '09:00', end: '18:00' }, '5': { start: '09:00', end: '18:00' } },
  lunchStart: '13:00',
  lunchEnd: '14:00',
  graceMinutes: 10,
  ...over,
});
const MON = '2026-12-21'; // a Monday
const SAT = '2026-12-26';
const day = resolveScheduleForDay(sched(), null, MON)!;

describe('local time', () => {
  it('reads wall-clock date and minutes in Asia/Tashkent', () => {
    expect(localTime(at('2026-12-21T04:00:00Z'))).toEqual({ date: MON, minutes: 540 });
  });
  it('a UTC evening is already the next local date (midnight edge)', () => {
    expect(localTime(at('2026-12-20T19:00:00Z')).date).toBe(MON); // 00:00 local
    expect(localTime(at('2026-12-20T18:59:59Z')).date).toBe('2026-12-20'); // 23:59:59 local
    expect(localTime(at('2026-12-20T19:00:00Z')).minutes).toBe(0);
  });
  it('weekday is ISO (Sunday = 7)', () => {
    expect(isoWeekday(MON)).toBe(1);
    expect(isoWeekday('2026-12-27')).toBe(7);
  });
  it('the local day range is 24 h from local midnight, and a zone with a daylight-saving shift gives 23 h', () => {
    const r = localDayRange(MON);
    expect(r.from.toISOString()).toBe('2026-12-20T19:00:00.000Z');
    expect(r.to.toISOString()).toBe('2026-12-21T19:00:00.000Z');
    const dst = localDayRange('2026-03-29', 'Europe/Berlin');
    expect((dst.to.getTime() - dst.from.getTime()) / 3_600_000).toBe(23);
  });
});

describe('resolveScheduleForDay', () => {
  it('uses the employee schedule over the department one, falls back, and returns null on a day off or without any', () => {
    const own = sched({ graceMinutes: 0 });
    const dept = sched({ graceMinutes: 30 });
    expect(resolveScheduleForDay(own, dept, MON)?.graceMinutes).toBe(0);
    expect(resolveScheduleForDay(null, dept, MON)?.graceMinutes).toBe(30);
    expect(resolveScheduleForDay(own, dept, SAT)).toBeNull();
    expect(resolveScheduleForDay(null, null, MON)).toBeNull();
  });
  it('returns minutes after midnight and the lunch window', () => {
    expect(day).toEqual({ startMin: 540, endMin: 1080, lunch: [780, 840], graceMinutes: 10 });
  });
});

describe('eventStatus', () => {
  it.each([
    ['in', '2026-12-21T04:00:00Z', 'on_time'],
    ['in', '2026-12-21T04:10:59Z', 'on_time'], // 09:10:59: still within the 10 min grace (minute 550.98)
    ['in', '2026-12-21T04:11:30Z', 'late'],
    ['in', '2026-12-21T03:00:00Z', 'on_time'], // early arrival
    ['out', '2026-12-21T12:49:00Z', 'early'], // 17:49 < 18:00 - 10
    ['out', '2026-12-21T12:50:00Z', 'on_time'],
    ['out', '2026-12-21T13:10:00Z', 'on_time'],
    ['out', '2026-12-21T13:11:00Z', 'overtime'],
  ] as const)('%s at %s is %s', (kind, iso, want) => {
    expect(eventStatus(kind, at(iso), day)).toBe(want);
  });
  it('is unscheduled without a working day', () => {
    expect(eventStatus('in', at('2026-12-21T04:00:00Z'), null)).toBe('unscheduled');
  });
});

describe('dayStatus', () => {
  const ev = (kind: 'in' | 'out', iso: string) => ({ kind, at: at(iso) });
  const s = { own: sched() };
  it('present: on time in and out, lunch is not worked time', () => {
    const r = dayStatus([ev('in', '2026-12-21T04:00:00Z'), ev('out', '2026-12-21T13:00:00Z')], s, MON);
    expect(r).toMatchObject({ state: 'present', lateMinutes: 0, earlyMinutes: 0, overtimeMinutes: 0, workedMinutes: 480 });
  });
  it('late: minutes counted past the grace', () => {
    const r = dayStatus([ev('in', '2026-12-21T04:30:00Z'), ev('out', '2026-12-21T13:00:00Z')], s, MON);
    expect(r).toMatchObject({ state: 'late', lateMinutes: 20 });
  });
  it('left early', () => {
    const r = dayStatus([ev('in', '2026-12-21T04:00:00Z'), ev('out', '2026-12-21T11:00:00Z')], s, MON);
    expect(r).toMatchObject({ state: 'left_early', earlyMinutes: 110 });
  });
  it('overtime minutes beyond end + grace', () => {
    const r = dayStatus([ev('in', '2026-12-21T04:00:00Z'), ev('out', '2026-12-21T14:00:00Z')], s, MON);
    expect(r).toMatchObject({ state: 'present', overtimeMinutes: 50 });
  });
  it('unclosed: an arrival without a departure', () => {
    expect(dayStatus([ev('in', '2026-12-21T04:00:00Z')], s, MON)).toMatchObject({ state: 'unclosed', workedMinutes: 0 });
  });
  it('absent on a working day without events; day off on a weekend; unscheduled without a schedule', () => {
    expect(dayStatus([], s, MON).state).toBe('absent');
    expect(dayStatus([], s, SAT).state).toBe('day_off');
    expect(dayStatus([], {}, MON).state).toBe('unscheduled');
    expect(dayStatus([ev('in', '2026-12-21T04:00:00Z'), ev('out', '2026-12-21T13:00:00Z')], {}, MON).state).toBe('unscheduled');
  });
  it('uses the department schedule when the employee has none', () => {
    expect(dayStatus([], { department: sched() }, MON).state).toBe('absent');
  });
  it('midnight edge: 23:30 local belongs to its own date, and events of other dates are ignored', () => {
    const lateNight = ev('in', '2026-12-21T18:30:00Z'); // 23:30 local on Monday
    expect(dayStatus([lateNight], s, MON).firstIn).toEqual(lateNight.at);
    expect(dayStatus([lateNight], s, '2026-12-22').state).toBe('absent');
    const justAfter = ev('in', '2026-12-21T19:00:00Z'); // 00:00 local Tuesday
    expect(dayStatus([justAfter], s, MON).state).toBe('absent');
    expect(dayStatus([justAfter], s, '2026-12-22').firstIn).toEqual(justAfter.at);
  });
  it('an out before the first in does not close the day; the last out wins', () => {
    const r = dayStatus([ev('out', '2026-12-21T03:00:00Z'), ev('in', '2026-12-21T04:00:00Z'), ev('out', '2026-12-21T09:00:00Z'), ev('out', '2026-12-21T13:00:00Z')], s, MON);
    expect(r.lastOut).toEqual(at('2026-12-21T13:00:00Z'));
    expect(r.state).toBe('present');
    expect(dayStatus([ev('out', '2026-12-21T03:00:00Z'), ev('in', '2026-12-21T04:00:00Z')], s, MON).state).toBe('unclosed');
  });
});
