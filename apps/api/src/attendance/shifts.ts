// Pure shift rules for attendance (no I/O): the one day-plan resolver, the plan-aware day summary, the check-in window and the
// night-minute splitter. shifts.store.ts loads the inputs; everything that needs "what is planned for this employee on this day"
// goes through resolveDayPlan.

import { ATTENDANCE_TIME_ZONE, localDayRange, resolveScheduleForDay, type DayEvent, type DayState, type DaySummary, type EventStatus, type ScheduleDef } from './schedule.js';

export type HolidayKind = 'holiday' | 'transferred_day_off' | 'working_day';
export type PlanSource = 'override' | 'pattern' | 'weekly' | 'none';

/** Fixed-date Uzbekistan public holidays, added to every organization's calendar (month-day, name). Movable ones (Hayit) are added by the admin. */
export const FIXED_HOLIDAYS: ReadonlyArray<readonly [string, string]> = [
  ['01-01', 'Yangi yil'],
  ['03-08', 'Xalqaro xotin-qizlar kuni'],
  ['03-21', 'Navro‘z bayrami'],
  ['05-09', 'Xotira va qadrlash kuni'],
  ['09-01', 'Mustaqillik kuni'],
  ['10-01', 'O‘qituvchi va murabbiylar kuni'],
  ['12-08', 'O‘zbekiston Respublikasi Konstitutsiyasi kuni'],
];

export interface ShiftTypeDef {
  id: string;
  name: string;
  /** "HH:MM"; end <= start means the shift crosses midnight (equal = 24 hours). */
  start: string;
  end: string;
  breakMinutes: number;
  graceMinutes: number;
}

/** What is planned for one employee on one local date. off = nothing to work; source 'none' = no shift and no weekly schedule at all. */
export interface DayPlan {
  date: string;
  source: PlanSource;
  off: boolean;
  shiftTypeId: string | null;
  shiftName: string | null;
  /** Absolute instants in the attendance time zone; null on an off day. A night shift ends on the next calendar day. */
  start: Date | null;
  end: Date | null;
  /** Planned working minutes: the span minus the break or lunch. */
  plannedMinutes: number;
  isNight: boolean;
  holidayKind: HolidayKind | null;
  /** An override scheduled a shift on a holiday or a transferred day off: the hours are holiday work. */
  holidayWork: boolean;
  graceMinutes: number;
  /** Weekly-schedule lunch as instants (not worked); shifts use breakMinutes instead. */
  lunch: { from: Date; to: Date } | null;
  breakMinutes: number;
}

export interface PlanInput {
  /** undefined = no published override for the day; null = the override says day off. */
  override?: ShiftTypeDef | null;
  /** undefined = no published assignment covers the day; null = the pattern says day off on this cycle day. */
  pattern?: ShiftTypeDef | null;
  /** department = the department's schedule, or the organisation's working hours when the department has none. */
  weekly: { own: ScheduleDef | null; department: ScheduleDef | null };
  holiday: HolidayKind | null;
}

const MIN = 60_000;
const hm = (s: string): number => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

export const addDays = (date: string, n: number): string => new Date(new Date(`${date}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);

/** Day index of a date inside a cycle that starts on anchor (also correct for dates before the anchor). */
export function patternIndex(anchor: string, date: string, cycleDays: number): number {
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${anchor}T00:00:00Z`)) / 86_400_000);
  return ((days % cycleDays) + cycleDays) % cycleDays;
}

/**
 * The hours a normally-off weekday gets when the calendar marks it a working day: the weekly template's Monday hours, else the
 * most common hours of its working days (ties: the earliest weekday).
 */
export function workingDayTemplate(def: ScheduleDef): { start: string; end: string } | null {
  const mon = def.weekly['1'];
  if (mon) return mon;
  const counts = new Map<string, { n: number; v: { start: string; end: string } }>();
  for (const k of Object.keys(def.weekly).sort()) {
    const v = def.weekly[k]!;
    const key = `${v.start}-${v.end}`;
    const c = counts.get(key);
    if (c) c.n++;
    else counts.set(key, { n: 1, v });
  }
  let best: { n: number; v: { start: string; end: string } } | null = null;
  for (const c of counts.values()) if (!best || c.n > best.n) best = c;
  return best?.v ?? null;
}

const offPlan = (date: string, source: PlanSource, holidayKind: HolidayKind | null): DayPlan => ({
  date, source, off: true, shiftTypeId: null, shiftName: null, start: null, end: null, plannedMinutes: 0, isNight: false, holidayKind, holidayWork: false, graceMinutes: 0, lunch: null, breakMinutes: 0,
});

/**
 * The one day-plan resolver. Priority: published override > published pattern assignment > the employee's or department's weekly
 * schedule > none. A holiday or transferred day off makes the day off unless an override schedules a shift (holiday work). A
 * working_day row turns a day off in the weekly schedule into a working day with the template's hours.
 * Wall-clock times are turned into instants with the zone's offset at local midnight: the attendance zone has no daylight saving.
 */
export function resolveDayPlan(date: string, i: PlanInput, tz: string = ATTENDANCE_TIME_ZONE): DayPlan {
  const dayOff = i.holiday === 'holiday' || i.holiday === 'transferred_day_off';
  const midnight = localDayRange(date, tz).from.getTime();
  const shiftPlan = (source: PlanSource, s: ShiftTypeDef, holidayWork: boolean): DayPlan => {
    const a = hm(s.start);
    const b = hm(s.end);
    const night = b <= a;
    const start = midnight + a * MIN;
    const end = night ? localDayRange(addDays(date, 1), tz).from.getTime() + b * MIN : midnight + b * MIN;
    const span = a === b ? 1440 : night ? 1440 - a + b : b - a;
    return { date, source, off: false, shiftTypeId: s.id, shiftName: s.name, start: new Date(start), end: new Date(end), plannedMinutes: Math.max(0, span - s.breakMinutes), isNight: night, holidayKind: i.holiday, holidayWork, graceMinutes: s.graceMinutes, lunch: null, breakMinutes: s.breakMinutes };
  };

  if (i.override !== undefined) return i.override ? shiftPlan('override', i.override, dayOff) : offPlan(date, 'override', i.holiday);
  if (i.pattern !== undefined) return i.pattern && !dayOff ? shiftPlan('pattern', i.pattern, false) : offPlan(date, 'pattern', i.holiday);

  const def = i.weekly.own ?? i.weekly.department;
  if (!def) return offPlan(date, 'none', i.holiday);
  if (dayOff) return offPlan(date, 'weekly', i.holiday);
  let w = resolveScheduleForDay(i.weekly.own, i.weekly.department, date);
  if (!w && i.holiday === 'working_day') {
    const t = workingDayTemplate(def);
    if (t) w = { startMin: hm(t.start), endMin: hm(t.end), lunch: def.lunchStart && def.lunchEnd ? [hm(def.lunchStart), hm(def.lunchEnd)] : null, graceMinutes: def.graceMinutes };
  }
  if (!w) return offPlan(date, 'weekly', i.holiday);
  const start = midnight + w.startMin * MIN;
  const end = midnight + w.endMin * MIN;
  const lunch = w.lunch ? { from: new Date(midnight + w.lunch[0] * MIN), to: new Date(midnight + w.lunch[1] * MIN) } : null;
  const lunchMin = lunch ? Math.max(0, Math.min(end, lunch.to.getTime()) - Math.max(start, lunch.from.getTime())) / MIN : 0;
  return { date, source: 'weekly', off: false, shiftTypeId: null, shiftName: null, start: new Date(start), end: new Date(end), plannedMinutes: Math.max(0, (end - start) / MIN - lunchMin), isNight: false, holidayKind: i.holiday, holidayWork: false, graceMinutes: w.graceMinutes, lunch, breakMinutes: 0 };
}

/** Full minutes after start + grace; 0 = on time. Seconds never count, so the answer at the door and the timesheet agree. */
export function lateMinutesOf(at: Date, plan: Pick<DayPlan, 'start' | 'graceMinutes'>): number {
  return plan.start ? Math.max(0, Math.floor((at.getTime() - plan.start.getTime()) / MIN) - plan.graceMinutes) : 0;
}

/** An arrival is late after start + grace. Off or missing plan = unscheduled. */
export function statusForPlan(at: Date, plan: DayPlan | null): EventStatus {
  if (!plan || plan.off || !plan.start || !plan.end) return 'unscheduled';
  return lateMinutesOf(at, plan) > 0 ? 'late' : 'on_time';
}

/** Of the given plans (yesterday's night shift, today's), the working one nearest to the instant; null when none works. */
export function planForInstant(plans: DayPlan[], at: Date): DayPlan | null {
  let best: DayPlan | null = null;
  let bestD = Infinity;
  for (const p of plans) {
    if (p.off || !p.start || !p.end) continue;
    const t = at.getTime();
    const d = t < p.start.getTime() ? p.start.getTime() - t : t > p.end.getTime() ? t - p.end.getTime() : 0;
    if (d < bestD) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

/** A check-in is allowed from beforeMin before the shift start until afterMin after its end. */
export function inCheckinWindow(plan: DayPlan, at: Date, beforeMin: number, afterMin: number): boolean {
  if (!plan.start || !plan.end) return true;
  return at.getTime() >= plan.start.getTime() - beforeMin * MIN && at.getTime() <= plan.end.getTime() + afterMin * MIN;
}

/**
 * When a shift that starts at or soon after midnight begins to take arrivals, if that is on the evening before its date; null for
 * every other plan. The evening is shared with the previous day's plan: until the middle between its end and this start (or the end
 * of its window) an arrival belongs to that one, the way planForInstant picks the nearest.
 */
export function eveningOpening(plan: DayPlan, prev: DayPlan | null, beforeMin: number, afterMin: number, tz: string = ATTENDANCE_TIME_ZONE): Date | null {
  if (plan.off || !plan.start || (plan.source !== 'override' && plan.source !== 'pattern')) return null;
  const start = plan.start.getTime();
  let open = start - beforeMin * MIN;
  if (prev && !prev.off && prev.end) open = Math.max(open, Math.min((prev.end.getTime() + start) / 2, prev.end.getTime() + afterMin * MIN));
  return open < localDayRange(plan.date, tz).from.getTime() ? new Date(open) : null;
}

export interface PlanCtx {
  plan: DayPlan;
  /** The previous calendar day's plan: a night shift that started then owns the early hours of this date. */
  prev: DayPlan | null;
  /** The next calendar day's plan: a shift that starts at midnight opens on this date's evening. */
  next?: DayPlan | null;
  beforeMin: number;
  afterMin: number;
}

/**
 * What one local date adds up to, judged by the first arrival that belongs to it. Times are compared as instants, so an arrival after
 * midnight still belongs to a night shift that began the evening before, and a day off by calendar (holiday) is never "absent".
 */
export function planDayStatus(events: DayEvent[], ctx: PlanCtx, tz: string = ATTENDANCE_TIME_ZONE): DaySummary & { plan: DayPlan } {
  const { plan, prev, next } = ctx;
  const range = localDayRange(plan.date, tz);
  let from = range.from.getTime();
  let to = range.to.getTime();
  const early = eveningOpening(plan, prev, ctx.beforeMin, ctx.afterMin, tz);
  if (early) from = early.getTime();
  else if (prev && !prev.off && prev.isNight && prev.end) {
    let cut = prev.end.getTime() + ctx.afterMin * MIN;
    if (plan.start) cut = Math.min(cut, plan.start.getTime() - ctx.beforeMin * MIN);
    from = Math.max(from, cut);
  }
  if (plan.isNight && plan.end) {
    // The same cut the next day uses for its beginning, so one arrival never counts for both days.
    let cut = plan.end.getTime() + ctx.afterMin * MIN;
    if (next?.start) cut = Math.min(cut, next.start.getTime() - ctx.beforeMin * MIN);
    to = Math.max(to, cut);
  }
  const nextOpens = next ? eveningOpening(next, plan, ctx.beforeMin, ctx.afterMin, tz) : null;
  if (nextOpens) to = Math.min(to, nextOpens.getTime());
  const todays = events.filter((e) => e.at.getTime() >= from && e.at.getTime() < to).sort((a, b) => a.at.getTime() - b.at.getTime());
  const firstIn = todays[0]?.at ?? null;
  const res = (state: DayState, lateMinutes = 0) => ({ state, firstIn, lateMinutes, plan });
  if (!firstIn) return res(!plan.off ? 'absent' : plan.source === 'none' ? 'unscheduled' : 'day_off');
  if (plan.off || !plan.start || !plan.end) return res('present'); // came on a day without a plan: it still counts as a day at work
  const lateMinutes = lateMinutesOf(firstIn, plan);
  return res(lateMinutes > 0 ? 'late' : 'present', lateMinutes);
}

/** Nobody has come, and the start plus the grace minutes is not over yet: expected, not absent. */
export function stillAwaited(plan: DayPlan, now: Date): boolean {
  return !plan.off && plan.start !== null && now.getTime() <= plan.start.getTime() + plan.graceMinutes * MIN;
}

/** planDayStatus as it stands at `now`: "absent" only once the start (with the grace minutes) has passed. */
export function dayStatusAt(events: DayEvent[], ctx: PlanCtx, now: Date, tz: string = ATTENDANCE_TIME_ZONE): DaySummary & { plan: DayPlan } {
  const s = planDayStatus(events, ctx, tz);
  return s.state === 'absent' && stillAwaited(s.plan, now) ? { ...s, state: 'waiting' } : s;
}

/**
 * Minutes of [from, to) that fall inside the night window (nightStart .. nightEnd local time, crossing midnight when end <= start).
 * Equal start and end = no night window.
 */
export function nightMinutes(from: Date, to: Date, nightStart: string, nightEnd: string, tz: string = ATTENDANCE_TIME_ZONE): number {
  if (to <= from || nightStart === nightEnd) return 0;
  const a = hm(nightStart);
  const b = hm(nightEnd);
  const firstDay = addDays(new Date(from.getTime()).toISOString().slice(0, 10), -2); // generous: the local date is within a day of the UTC one
  const lastDay = addDays(new Date(to.getTime()).toISOString().slice(0, 10), 1);
  let total = 0;
  for (let d = firstDay; d <= lastDay; d = addDays(d, 1)) {
    const m = localDayRange(d, tz).from.getTime();
    const ws = m + a * MIN;
    const we = b > a ? m + b * MIN : localDayRange(addDays(d, 1), tz).from.getTime() + b * MIN;
    total += Math.max(0, Math.min(to.getTime(), we) - Math.max(from.getTime(), ws));
  }
  return Math.round(total / MIN);
}
