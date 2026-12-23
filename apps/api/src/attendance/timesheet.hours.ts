import type { DaySummary } from './schedule.js';
import { nightMinutes, type DayPlan } from './shifts.js';

export interface DayHours {
  /** Planned working minutes of the day's plan; 0 on a day off. */
  planned: number;
  /** The planned minutes of a day the person came to work. Departures are not recorded, so the schedule is the measure. */
  worked: number;
  /** Those minutes inside the organization night window. */
  night: number;
  /** Those minutes when the shift was scheduled on a holiday or a transferred day off. */
  holiday: number;
}

/**
 * The one split of a day's minutes used by the timesheet. Night minutes are capped at the working minutes, because breaks have no
 * fixed position in a shift. A night shift belongs to the day it starts. Lateness is reported on its own and not taken off here.
 */
export function dayHours(s: DaySummary & { plan: DayPlan }, nightStart: string, nightEnd: string): DayHours {
  const p = s.plan;
  const planned = p.off ? 0 : p.plannedMinutes;
  const worked = s.firstIn ? planned : 0;
  const night = worked && p.start && p.end ? Math.min(worked, nightMinutes(p.start, p.end, nightStart, nightEnd)) : 0;
  return { planned, worked, night, holiday: p.holidayWork ? worked : 0 };
}
