// Pure schedule rules for attendance (no I/O): which working day applies, whether one event is on time, and what a whole day
// adds up to. The later HR reports reuse dayStatus.

/** Wall-clock zone of every schedule. The organization has no time-zone setting yet; one place to change when it gets one. */
export const ATTENDANCE_TIME_ZONE = 'Asia/Tashkent';

export interface ScheduleDef {
  /** ISO weekday "1" (Monday) .. "7" -> "HH:MM" start and end; a missing day is a day off. */
  weekly: Record<string, { start: string; end: string }>;
  lunchStart: string | null;
  lunchEnd: string | null;
  graceMinutes: number;
}

/** A working day in minutes after local midnight. */
export interface WorkDay {
  startMin: number;
  endMin: number;
  lunch: [number, number] | null;
  graceMinutes: number;
}

export interface DayEvent {
  kind: 'in' | 'out';
  at: Date;
}

export type EventStatus = 'on_time' | 'late' | 'early' | 'overtime' | 'unscheduled';

const hm = (s: string): number => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function parts(at: Date, tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    fmtCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), h: Number(p.hour), mi: Number(p.minute), s: Number(p.second) };
}

/** The local calendar date ("YYYY-MM-DD") and minutes after local midnight of an instant. */
export function localTime(at: Date, tz: string = ATTENDANCE_TIME_ZONE): { date: string; minutes: number } {
  const p = parts(at, tz);
  return { date: `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`, minutes: p.h * 60 + p.mi };
}

/** ISO weekday (1 = Monday .. 7 = Sunday) of a "YYYY-MM-DD" date. */
export function isoWeekday(date: string): number {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** The instants [from, to) that make up the local calendar day (24 h, or 23/25 h across a daylight-saving change). */
export function localDayRange(date: string, tz: string = ATTENDANCE_TIME_ZONE): { from: Date; to: Date } {
  const start = (d: string): Date => {
    const guess = new Date(`${d}T00:00:00Z`).getTime();
    const p = parts(new Date(guess), tz);
    const offset = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - guess; // zone offset at about that moment
    const first = guess - offset;
    const q = parts(new Date(first), tz);
    return new Date(guess - (Date.UTC(q.y, q.mo - 1, q.d, q.h, q.mi, q.s) - first));
  };
  const next = new Date(new Date(`${date}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
  return { from: start(date), to: start(next) };
}

/** The working day that applies on a local date: the employee's own schedule, else the department's; null = day off or no schedule. */
export function resolveScheduleForDay(own: ScheduleDef | null | undefined, department: ScheduleDef | null | undefined, date: string): WorkDay | null {
  const s = own ?? department;
  const d = s?.weekly[String(isoWeekday(date))];
  if (!s || !d) return null;
  return { startMin: hm(d.start), endMin: hm(d.end), lunch: s.lunchStart && s.lunchEnd ? [hm(s.lunchStart), hm(s.lunchEnd)] : null, graceMinutes: s.graceMinutes };
}

/**
 * An arrival is late after start + grace. A departure is early before end - grace and overtime after end + grace.
 * shortcut: a shift that crosses midnight is not supported (a day is one local calendar date); upgrade with night shifts.
 */
export function eventStatus(kind: 'in' | 'out', at: Date, day: WorkDay | null, tz: string = ATTENDANCE_TIME_ZONE): EventStatus {
  if (!day) return 'unscheduled';
  const m = localTime(at, tz).minutes;
  if (kind === 'in') return m > day.startMin + day.graceMinutes ? 'late' : 'on_time';
  if (m < day.endMin - day.graceMinutes) return 'early';
  return m > day.endMin + day.graceMinutes ? 'overtime' : 'on_time';
}

export type DayState = 'day_off' | 'unscheduled' | 'absent' | 'unclosed' | 'late' | 'left_early' | 'present';

export interface DaySummary {
  state: DayState;
  firstIn: Date | null;
  lastOut: Date | null;
  lateMinutes: number;
  earlyMinutes: number;
  overtimeMinutes: number;
  /** Time between the first arrival and the last departure, minus the lunch break that falls inside it. */
  workedMinutes: number;
}

/** What one local date adds up to. Events of other dates are ignored; the day is judged by its first 'in' and its last 'out'. */
export function dayStatus(events: DayEvent[], schedule: { own?: ScheduleDef | null; department?: ScheduleDef | null }, date: string, tz: string = ATTENDANCE_TIME_ZONE): DaySummary {
  const todays = events.filter((e) => localTime(e.at, tz).date === date).sort((a, b) => a.at.getTime() - b.at.getTime());
  const firstIn = todays.find((e) => e.kind === 'in')?.at ?? null;
  const lastOut = [...todays].reverse().find((e) => e.kind === 'out' && (!firstIn || e.at > firstIn))?.at ?? null;
  const day = resolveScheduleForDay(schedule.own, schedule.department, date);
  const empty = { firstIn, lastOut, lateMinutes: 0, earlyMinutes: 0, overtimeMinutes: 0, workedMinutes: 0 };
  const hasSchedule = Boolean(schedule.own ?? schedule.department);
  if (!firstIn) return { ...empty, state: day ? 'absent' : hasSchedule ? 'day_off' : 'unscheduled' };

  const inMin = localTime(firstIn, tz).minutes;
  const outMin = lastOut ? localTime(lastOut, tz).minutes : null;
  let worked = outMin === null ? 0 : Math.max(0, outMin - inMin);
  if (day?.lunch && outMin !== null) worked -= Math.max(0, Math.min(outMin, day.lunch[1]) - Math.max(inMin, day.lunch[0]));
  const out = { ...empty, workedMinutes: Math.round(worked) };
  if (!day) return { ...out, state: lastOut ? 'unscheduled' : 'unclosed' };

  const late = Math.max(0, Math.round(inMin - day.startMin - day.graceMinutes));
  const early = outMin === null ? 0 : Math.max(0, Math.round(day.endMin - day.graceMinutes - outMin));
  const over = outMin === null ? 0 : Math.max(0, Math.round(outMin - day.endMin - day.graceMinutes));
  const r = { ...out, lateMinutes: late, earlyMinutes: early, overtimeMinutes: over };
  if (!lastOut) return { ...r, state: 'unclosed' };
  return { ...r, state: late > 0 ? 'late' : early > 0 ? 'left_early' : 'present' };
}

/**
 * Whether the person already worked for the organization on a local date: on or after their hire date ("YYYY-MM-DD"). No hire
 * date (null) = not known, every day counts (the behaviour before hire dates existed). Days before it are "not employed yet":
 * never absent, never expected, never counted.
 */
export function employedOn(hiredOn: string | null | undefined, date: string): boolean {
  return !hiredOn || date >= hiredOn;
}
