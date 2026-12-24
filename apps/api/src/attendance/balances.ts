// Pure leave-balance rules (no I/O): which days of a request are deducted, which accruals are due and which unused days expire at
// year rollover. balances.store.ts loads the inputs and writes the ledger; the rules live here so they can be unit-tested and, once
// HR or the lawyer confirms the legal rule, changed in one place.

import { isoWeekday } from './schedule.js';
import { addDays, type DayPlan } from './shifts.js';

export type LeaveUnit = 'calendar' | 'working';
export type AccrualMode = 'monthly' | 'upfront';

export interface BalanceRule {
  quotaDays: number;
  unit: LeaveUnit;
  accrual: AccrualMode;
  /** Most unused days that move into the next year: 0 = none, null = unlimited. */
  carryOverCap: number | null;
  /** First year that accrues (the year tracking was switched on). */
  fromYear: number;
}

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** What the counting rule needs to know about one date. */
export interface LeaveDay {
  /** A public holiday or a transferred day off: never deducted, in either unit. */
  holiday: boolean;
  /** The employee's day plan says work (a shift or the weekly schedule). */
  works: boolean;
}

/**
 * Days deducted for a request from..to (inclusive local dates). calendar: every day that is not a holiday. working: only days the
 * employee works and that are not holidays. This is the single place of the counting rule.
 */
export function countLeaveDays(from: string, to: string, unit: LeaveUnit, day: (date: string) => LeaveDay): number {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const x = day(d);
    if (x.holiday) continue;
    if (unit === 'calendar' || x.works) n++;
  }
  return n;
}

/** The day information of the counting rule from a resolved plan. With no shift and no weekly schedule at all, Monday to Friday work. */
export function leaveDayOf(plan: DayPlan): LeaveDay {
  return {
    holiday: plan.holidayKind === 'holiday' || plan.holidayKind === 'transferred_day_off',
    works: plan.source === 'none' ? isoWeekday(plan.date) <= 5 : !plan.off,
  };
}

export interface AccrualDue {
  year: number;
  /** "YYYY-MM" (monthly) or "YYYY" (upfront): the idempotency key. */
  period: string;
  days: number;
}

/**
 * Accruals owed from the employee's start date until `today`, whole calendar months (the start month counts in full): the start year
 * is pro-rated by (13 - start month) / 12. Monthly credits quota/12 at the start of each month, rounded so that the year adds up to
 * exactly the (pro-rated) quota; upfront credits the whole (pro-rated) quota for a year on 1 January, or on the first day.
 * `given` = the accruals already written. When the way of crediting changed, a year that has days from the other way gets only what
 * is still missing this year, and nothing for a closed year: otherwise the quota would be credited twice.
 */
export function accrualsDue(rule: BalanceRule, start: string, today: string, given: readonly AccrualDue[] = []): AccrualDue[] {
  const out: AccrualDue[] = [];
  const sy = Number(start.slice(0, 4));
  const sm = Number(start.slice(5, 7));
  const ty = Number(today.slice(0, 4));
  const tm = Number(today.slice(5, 7));
  if (rule.quotaDays <= 0 || start > today) return out;
  for (let y = Math.max(rule.fromYear, sy); y <= ty; y++) {
    const first = y === sy ? sm : 1;
    const before = given.filter((g) => g.year === y);
    if (before.some((g) => (g.period.length === 4) !== (rule.accrual === 'upfront'))) {
      if (y < ty) continue;
      const target = rule.accrual === 'upfront' ? 13 - first : tm - first + 1;
      const missing = round2((rule.quotaDays * target) / 12 - before.reduce((n, g) => n + g.days, 0));
      const period = rule.accrual === 'upfront' ? String(y) : today.slice(0, 7);
      if (!before.some((g) => g.period === period)) out.push({ year: y, period, days: missing });
      continue;
    }
    if (rule.accrual === 'upfront') {
      out.push({ year: y, period: String(y), days: round2((rule.quotaDays * (13 - first)) / 12) });
      continue;
    }
    for (let m = first; m <= (y === ty ? tm : 12); m++) {
      const days = round2((rule.quotaDays * (m - first + 1)) / 12) - round2((rule.quotaDays * (m - first)) / 12);
      if (days > 0) out.push({ year: y, period: `${y}-${String(m).padStart(2, '0')}`, days: round2(days) });
    }
  }
  return out.filter((x) => x.days > 0);
}

export interface ExpiryDue {
  year: number;
  days: number;
}

/**
 * Unused days that do not move into the next year. `net` = the ledger total per year (new accruals included, expiries already
 * written included); `expired` = the years whose expiry is already written. A year closes when the current year is later: what the
 * balance holds above the cap at its end expires; a negative balance moves on in full (later accruals repay it).
 */
export function expiriesDue(rule: Pick<BalanceRule, 'carryOverCap'>, net: ReadonlyMap<number, number>, expired: ReadonlySet<number>, currentYear: number): ExpiryDue[] {
  const out: ExpiryDue[] = [];
  const years = [...net.keys()];
  if (!years.length || rule.carryOverCap === null) return out;
  let total = 0;
  for (let y = Math.min(...years); y < currentYear; y++) {
    total = round2(total + (net.get(y) ?? 0));
    if (!expired.has(y) && total > rule.carryOverCap) {
      out.push({ year: y, days: round2(total - rule.carryOverCap) });
      total = rule.carryOverCap;
    }
  }
  return out;
}
