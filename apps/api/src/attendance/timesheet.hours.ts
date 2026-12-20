import type { DaySummary } from './schedule.js';
import { nightMinutes, type DayPlan } from './shifts.js';

export interface DayHours {
  /** Planned working minutes of the day's plan; 0 on a day off. */
  planned: number;
  /** Worked minutes (the existing rule: first arrival to last departure, minus lunch or break). */
  worked: number;
  /** Worked minutes inside the organization night window. */
  night: number;
  /** Worked minutes on a day off, a holiday, a transferred day off, or a day with holiday work. */
  holiday: number;
  /** Minutes beyond the planned end plus grace on a working day. Holiday work never counts here. */
  overtime: number;
}

/**
 * The one split of a day's minutes used by the timesheet.
 * Holiday hours: any worked minute on a non-working day (plan off, which covers holidays and transferred days off with no shift,
 * not an employee with no schedule at all) or on a day with holiday work. Those minutes are not overtime.
 * Overtime: the plan's overtime (after planned end + grace) on working days only, so no minute is counted twice.
 * Night: the worked interval [first arrival, last departure] inside the night window, capped at worked minutes, because breaks
 * have no fixed position in a shift. A night shift belongs to the day it starts (planDayStatus assigns its events).
 */
export function dayHours(s: DaySummary & { plan: DayPlan }, nightStart: string, nightEnd: string): DayHours {
  const p = s.plan;
  const planned = p.off ? 0 : p.plannedMinutes;
  const worked = s.workedMinutes;
  // No schedule at all (source 'none') is unscheduled work, not day-off work.
  const nonWorking = (p.off && p.source !== 'none') || p.holidayKind === 'holiday' || p.holidayKind === 'transferred_day_off' || p.holidayWork;
  const night = s.firstIn && s.lastOut ? Math.min(worked, nightMinutes(s.firstIn, s.lastOut, nightStart, nightEnd)) : 0;
  return {
    planned,
    worked,
    night,
    holiday: nonWorking ? worked : 0,
    overtime: nonWorking ? 0 : s.overtimeMinutes,
  };
}
