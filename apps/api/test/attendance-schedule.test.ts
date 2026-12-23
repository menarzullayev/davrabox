import { describe, expect, it } from 'vitest';
import { isoWeekday, localDayRange, localTime, resolveScheduleForDay, type ScheduleDef } from '../src/attendance/schedule.js';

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
