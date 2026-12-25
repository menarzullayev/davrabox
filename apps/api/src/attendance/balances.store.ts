import type { PoolClient } from 'pg';
import { ATTENDANCE_TIME_ZONE, localTime, type EmploymentBreak } from './schedule.js';
import { accrualsDue, countLeaveDays, expiriesDue, leaveDayOf, round2, type AccrualMode, type BalanceRule, type LeaveUnit } from './balances.js';
import { HIRED_ON } from './hired-on.js';
import { loadPlans } from './shifts.store.js';

type Row = Record<string, any>;
const ORG = "nullif(current_setting('app.current_org', true), '')::uuid";

export interface TrackedType extends BalanceRule {
  id: string;
  name: string;
}
const toType = (r: Row): TrackedType => ({
  id: r.id,
  name: r.name,
  quotaDays: Number(r.quota_days),
  unit: r.unit as LeaveUnit,
  accrual: r.accrual as AccrualMode,
  carryOverCap: r.carry_over_cap === null ? null : Number(r.carry_over_cap),
  fromYear: r.balance_from_year ?? 2000,
});

/** The absence types that keep a balance (RLS limits them to the organization); an archived one only when it is asked for by id. */
export async function trackedTypes(c: PoolClient, ids?: string[]): Promise<TrackedType[]> {
  const r = await c.query('SELECT id, name, quota_days, unit, accrual, carry_over_cap, balance_from_year FROM attendance_absence_types WHERE tracks_balance AND (CASE WHEN $1::uuid[] IS NULL THEN NOT archived ELSE id = ANY($1::uuid[]) END) ORDER BY lower(name)', [ids ?? null]);
  return r.rows.map(toType);
}

/**
 * Writes the accruals and year-end expiries owed up to `today` for the given employees. Idempotent: every row has a unique period key,
 * so repeated or racing calls add nothing twice. Called by every balance read (no daily job to miss a day). Past entries are never
 * rewritten: a changed quota or start date applies from the next period on; an admin corrects history with an adjustment.
 */
export async function syncBalances(c: PoolClient, employeeIds: string[], today: string): Promise<void> {
  if (!employeeIds.length) return;
  const types = await trackedTypes(c);
  if (!types.length) return;
  const emps = (await c.query(`SELECT e.id, COALESCE(${HIRED_ON}, (e.created_at AT TIME ZONE '${ATTENDANCE_TIME_ZONE}')::date)::text AS start, e.ended_on::text AS ended_on, e.breaks FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id WHERE e.id = ANY($1::uuid[])`, [employeeIds])).rows as Row[];
  const led = (await c.query('SELECT employee_id, absence_type_id, kind, year, period, days FROM attendance_balance_entries WHERE employee_id = ANY($1::uuid[])', [employeeIds])).rows as Row[];
  const rows: Array<[string, string, string, number, number, string]> = []; // employee, type, kind, days, year, period
  for (const e of emps) {
    // Nothing is earned after the last working day, nor in a month spent away from the job altogether.
    const end = e.ended_on && e.ended_on < today ? (e.ended_on as string) : today;
    const away = (period: string) => period.length === 7 && ((e.breaks ?? []) as EmploymentBreak[]).some((b) => b.from <= `${period}-01` && b.to >= `${period}-31`.slice(0, 8) + String(new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)).getUTCDate()));
    for (const t of types) {
      const mine = led.filter((x) => x.employee_id === e.id && x.absence_type_id === t.id);
      const have = new Set(mine.filter((x) => x.period !== null).map((x) => `${x.kind}|${x.period}`));
      const net = new Map<number, number>();
      const add = (y: number, d: number) => net.set(y, round2((net.get(y) ?? 0) + d));
      for (const x of mine) add(x.year, Number(x.days));
      for (const a of accrualsDue(t, e.start, end, mine.filter((x) => x.kind === 'accrual').map((x) => ({ year: x.year as number, period: x.period as string, days: Number(x.days) })))) {
        if (have.has(`accrual|${a.period}`) || away(a.period)) continue;
        rows.push([e.id, t.id, 'accrual', a.days, a.year, a.period]);
        add(a.year, a.days);
      }
      const expired = new Set<number>(mine.filter((x) => x.kind === 'expiry').map((x) => x.year as number));
      for (const x of expiriesDue(t, net, expired, Number(end.slice(0, 4)))) rows.push([e.id, t.id, 'expiry', -x.days, x.year, String(x.year)]);
    }
  }
  if (!rows.length) return;
  await c.query(
    `INSERT INTO attendance_balance_entries (org_id, employee_id, absence_type_id, kind, days, year, period)
     SELECT ${ORG}, e, t, k, d, y, p FROM unnest($1::uuid[], $2::uuid[], $3::text[], $4::numeric[], $5::int[], $6::text[]) AS u(e, t, k, d, y, p)
     ON CONFLICT DO NOTHING`,
    [0, 1, 2, 3, 4, 5].map((i) => rows.map((r) => r[i])),
  );
}

export interface BalanceSummary {
  employeeId: string;
  typeId: string;
  /** The ledger total: what can still be taken (negative = over). */
  balance: number;
  /** Net of earlier years (carry-over after expiry). */
  carriedIn: number;
  accrued: number;
  adjusted: number;
  used: number;
  /** Days of the employee's pending requests of the type. */
  pending: number;
}

/** Per employee and tracked type: totals of the ledger and the days still waiting for approval. Call syncBalances first. */
export async function summaries(c: PoolClient, employeeIds: string[], year: number): Promise<BalanceSummary[]> {
  if (!employeeIds.length) return [];
  const sums = (await c.query(
    `SELECT employee_id, absence_type_id, sum(days) AS balance,
            coalesce(sum(days) FILTER (WHERE year < $2), 0) AS carried,
            coalesce(sum(days) FILTER (WHERE kind = 'accrual' AND year = $2), 0) AS accrued,
            coalesce(sum(days) FILTER (WHERE kind = 'adjustment' AND year = $2), 0) AS adjusted,
            coalesce(-sum(days) FILTER (WHERE kind = 'deduction' AND year = $2), 0) AS used
       FROM attendance_balance_entries WHERE employee_id = ANY($1::uuid[]) GROUP BY employee_id, absence_type_id`,
    [employeeIds, year],
  )).rows as Row[];
  const types = await trackedTypes(c);
  const pend = (await c.query("SELECT employee_id, absence_type_id, from_at, to_at FROM attendance_requests WHERE type = 'absence' AND state = 'pending' AND employee_id = ANY($1::uuid[]) AND absence_type_id = ANY($2::uuid[])", [employeeIds, types.map((t) => t.id)])).rows as Row[];
  const unit = new Map(types.map((t) => [t.id, t.unit]));
  const pendDays = await requestDays(c, pend.map((p) => ({ employeeId: p.employee_id, unit: unit.get(p.absence_type_id)!, fromAt: p.from_at, toAt: p.to_at })));
  const out: BalanceSummary[] = [];
  for (const id of employeeIds) {
    for (const t of types) {
      const s = sums.find((x) => x.employee_id === id && x.absence_type_id === t.id);
      let pending = 0;
      pend.forEach((p, i) => {
        if (p.employee_id === id && p.absence_type_id === t.id) pending += pendDays[i]!;
      });
      out.push({ employeeId: id, typeId: t.id, balance: round2(Number(s?.balance ?? 0)), carriedIn: round2(Number(s?.carried ?? 0)), accrued: round2(Number(s?.accrued ?? 0)), adjusted: round2(Number(s?.adjusted ?? 0)), used: round2(Number(s?.used ?? 0)), pending });
    }
  }
  return out;
}

/** The deducted days of each request (the counting rule of balances.ts over the employee's day plans); one load of plans for all. */
export async function requestDays(c: PoolClient, items: Array<{ employeeId: string; unit: LeaveUnit; fromAt: Date; toAt: Date }>): Promise<number[]> {
  if (!items.length) return [];
  const ids = [...new Set(items.map((i) => i.employeeId))];
  const emps = (await c.query('SELECT id, schedule_id, department_id FROM attendance_employees WHERE id = ANY($1::uuid[])', [ids])).rows.map((r: Row) => ({ id: r.id as string, scheduleId: r.schedule_id as string | null, departmentId: r.department_id as string | null }));
  const spans = items.map((i) => [localTime(i.fromAt).date, localTime(i.toAt).date] as const);
  const book = await loadPlans(c, emps, spans.reduce((m, s) => (s[0] < m ? s[0] : m), spans[0]![0]), spans.reduce((m, s) => (s[1] > m ? s[1] : m), spans[0]![1]));
  return items.map((i, k) => countLeaveDays(spans[k]![0], spans[k]![1], i.unit, (d) => leaveDayOf(book.plan(i.employeeId, d))));
}

/** Deducts the days of an approved request from the ledger (once per request, whatever the retries). Returns the days, or null when the type keeps no balance. */
export async function deductForApproval(c: PoolClient, actorId: string, r: { id: string; employeeId: string; absenceTypeId: string | null; fromAt: Date; toAt: Date }): Promise<number | null> {
  if (!r.absenceTypeId) return null;
  const t = (await trackedTypes(c, [r.absenceTypeId]))[0];
  if (!t) return null;
  const year = Number(localTime(r.fromAt).date.slice(0, 4));
  const days = (await requestDays(c, [{ employeeId: r.employeeId, unit: t.unit, fromAt: r.fromAt, toAt: r.toAt }]))[0]!;
  await c.query(
    `INSERT INTO attendance_balance_entries (org_id, employee_id, absence_type_id, kind, days, year, request_id, created_by)
     VALUES (${ORG}, $1, $2, 'deduction', $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
    [r.employeeId, t.id, -days, year, r.id, actorId],
  );
  // Leave of a closed year, approved after its unused days expired: those days would leave the balance twice. They come back here.
  const closed = (await c.query(
    `SELECT coalesce(-sum(days) FILTER (WHERE kind = 'expiry'), 0) AS expired, coalesce(sum(days) FILTER (WHERE kind = 'adjustment' AND created_by IS NULL), 0) AS returned
       FROM attendance_balance_entries WHERE employee_id = $1 AND absence_type_id = $2 AND year = $3`,
    [r.employeeId, t.id, year],
  )).rows[0] as Row;
  const back = round2(Math.min(days, Number(closed.expired) - Number(closed.returned)));
  if (back > 0) {
    await c.query(
      `INSERT INTO attendance_balance_entries (org_id, employee_id, absence_type_id, kind, days, year, note) VALUES (${ORG}, $1, $2, 'adjustment', $3, $4, $5)`,
      [r.employeeId, t.id, back, year, String(year)],
    );
  }
  return days;
}

/**
 * Gives the days of a request back (an approved absence that was taken back). In a year whose unused days already expired, the
 * days above the carry-over cap expire again at once: they would otherwise stay for good.
 */
export async function returnDeduction(c: PoolClient, actorId: string, requestId: string, note: string): Promise<void> {
  const d = (await c.query("SELECT employee_id, absence_type_id, days, year FROM attendance_balance_entries WHERE request_id = $1 AND kind = 'deduction'", [requestId])).rows[0] as Row | undefined;
  const days = -Number(d?.days ?? 0);
  if (!d || days <= 0) return;
  const key = [d.employee_id, d.absence_type_id];
  await c.query(`INSERT INTO attendance_balance_entries (org_id, employee_id, absence_type_id, kind, days, year, note, created_by) VALUES (${ORG}, $1, $2, 'adjustment', $3, $4, $5, $6)`, [...key, days, d.year, note, actorId]);
  const s = (await c.query("SELECT coalesce(sum(days), 0) AS total, count(*) FILTER (WHERE kind = 'expiry' AND year = $3)::int AS closed FROM attendance_balance_entries WHERE employee_id = $1 AND absence_type_id = $2 AND year <= $3", [...key, d.year])).rows[0] as Row;
  const cap = (await trackedTypes(c, [d.absence_type_id]))[0]?.carryOverCap ?? null;
  if (!s.closed || cap === null) return; // an open year, or one whose expiry is still to be written
  const over = round2(Math.min(days, Number(s.total) - cap));
  if (over > 0) await c.query(`INSERT INTO attendance_balance_entries (org_id, employee_id, absence_type_id, kind, days, year, note) VALUES (${ORG}, $1, $2, 'adjustment', $3, $4, $5)`, [...key, -over, d.year, String(d.year)]);
}

/**
 * What a leave that starts in a later year can count on: of today's balance only what may be carried over, plus the days earned
 * from 1 January until it starts. A leave of this year has today's balance.
 */
export async function balanceAt(c: PoolClient, employeeId: string, t: TrackedType, balance: number, from: string, today: string): Promise<number> {
  const year = Number(today.slice(0, 4));
  if (Number(from.slice(0, 4)) <= year) return balance;
  const e = (await c.query(`SELECT COALESCE(${HIRED_ON}, (e.created_at AT TIME ZONE '${ATTENDANCE_TIME_ZONE}')::date)::text AS start FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id WHERE e.id = $1`, [employeeId])).rows[0] as Row | undefined;
  const carried = t.carryOverCap === null ? balance : Math.min(balance, t.carryOverCap);
  return round2(carried + (e ? accrualsDue(t, e.start, from).filter((x) => x.year > year).reduce((n, x) => n + x.days, 0) : 0));
}

export interface RequestBalance {
  typeId: string;
  unit: LeaveUnit;
  days: number;
  balance: number;
  /** Days the request would take beyond the balance (0 when it fits). */
  over: number;
}

/** For the pending absence requests of balance-tracked types among `rows`: the days, the balance now and how far over it would go. */
export async function pendingWarnings(c: PoolClient, rows: Row[], today: string): Promise<Map<string, RequestBalance>> {
  const out = new Map<string, RequestBalance>();
  const open = rows.filter((x) => x.type === 'absence' && x.state === 'pending' && x.absence_type_id);
  if (!open.length) return out;
  const types = new Map((await trackedTypes(c, [...new Set(open.map((x) => x.absence_type_id as string))])).map((t) => [t.id, t]));
  const mine = open.filter((x) => types.has(x.absence_type_id));
  if (!mine.length) return out;
  const empIds = [...new Set(mine.map((x) => x.employee_id as string))];
  await syncBalances(c, empIds, today);
  const sums = await summaries(c, empIds, Number(today.slice(0, 4)));
  const days = await requestDays(c, mine.map((x) => ({ employeeId: x.employee_id, unit: types.get(x.absence_type_id)!.unit, fromAt: x.from_at, toAt: x.to_at })));
  for (const [i, x] of mine.entries()) {
    const now = sums.find((s) => s.employeeId === x.employee_id && s.typeId === x.absence_type_id)?.balance ?? 0;
    const balance = await balanceAt(c, x.employee_id, types.get(x.absence_type_id)!, now, localTime(x.from_at).date, today);
    out.set(x.id, { typeId: x.absence_type_id, unit: types.get(x.absence_type_id)!.unit, days: days[i]!, balance, over: round2(Math.max(0, days[i]! - balance)) });
  }
  return out;
}
