// Pure schedule rules for attendance (no I/O): which working day applies on a date, and what a day can add up to
// (planDayStatus in shifts.ts works it out).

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

/** An arrival. Departures are not recorded (owner decision 2026-12-23): the day is judged by when the person came. */
export interface DayEvent {
  at: Date;
}

/** How an arrival compares with the plan. (Rows written before 2026-12-23 may also hold 'early' and 'overtime': departures, no longer read.) */
export type EventStatus = 'on_time' | 'late' | 'unscheduled';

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

/** The working day that applies on a local date: the employee's own schedule, else the department's (or the organisation's); null = day off or no schedule. */
export function resolveScheduleForDay(own: ScheduleDef | null | undefined, department: ScheduleDef | null | undefined, date: string): WorkDay | null {
  const s = own ?? department;
  const d = s?.weekly[String(isoWeekday(date))];
  if (!s || !d) return null;
  return { startMin: hm(d.start), endMin: hm(d.end), lunch: s.lunchStart && s.lunchEnd ? [hm(s.lunchStart), hm(s.lunchEnd)] : null, graceMinutes: s.graceMinutes };
}

/** `waiting`: a working day whose start (with the grace minutes) is still ahead and nobody has come yet (owner decision 2026-12-25). */
export type DayState = 'day_off' | 'unscheduled' | 'waiting' | 'absent' | 'late' | 'present';

export interface DaySummary {
  state: DayState;
  firstIn: Date | null;
  lateMinutes: number;
}

/** Days between a last working day and the return to work, both ends included (attendance_employees.breaks). */
export interface EmploymentBreak {
  from: string;
  to: string;
}

/**
 * Whether the person already worked for the organization on a local date: on or after their hire date ("YYYY-MM-DD"). No hire
 * date (null) = not known, every day counts (the behaviour before hire dates existed). Days before it are "not employed yet":
 * never absent, never expected, never counted. The same goes for the days after the last working day, when there is one.
 */
export function employedOn(hiredOn: string | null | undefined, date: string, endedOn?: string | null, breaks?: readonly EmploymentBreak[]): boolean {
  return (!hiredOn || date >= hiredOn) && (!endedOn || date <= endedOn) && !breaks?.some((b) => date >= b.from && date <= b.to);
}
