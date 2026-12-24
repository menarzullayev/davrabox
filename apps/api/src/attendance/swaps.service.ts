import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { AttendanceError } from './attendance.service.js';
import { localTime } from './schedule.js';
import type { DayPlan } from './shifts.js';
import { loadPlans, type PlanBook } from './shifts.store.js';

type Row = Record<string, any>;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const refuse = (status: number, code: string) => new AttendanceError(status, code, { code });
export const MAX_OPEN_SWAPS = 10;
const LIST_CAP = 200;

export type SwapState = 'pending_partner' | 'pending_manager' | 'approved' | 'declined' | 'rejected' | 'cancelled' | 'expired';
const OPEN: SwapState[] = ['pending_partner', 'pending_manager'];

interface Emp {
  id: string;
  userId: string | null;
  name: string;
  departmentId: string | null;
  scheduleId: string | null;
}
const toEmp = (r: Row): Emp => ({ id: r.id, userId: r.user_id, name: r.name, departmentId: r.department_id, scheduleId: r.schedule_id });
const EMP_SELECT = `SELECT e.id, e.user_id, COALESCE(NULLIF(u.display_name, ''), e.display_name) AS name, e.department_id, e.schedule_id
  FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id`;

interface Scope {
  admin: boolean;
  employee: Emp | null;
  managed: string[];
}

/** What one of the two gives away: the shift as it was when the swap was asked for. */
export interface AgreedShift {
  name: string;
  start: string;
  end: string;
}
const agreedShift = (p: DayPlan): AgreedShift | null => (p.off || !p.start || !p.end ? null : { name: p.shiftName ?? '', start: p.start.toISOString(), end: p.end.toISOString() });
const agreedOf = (book: PlanBook, requester: string, partner: string, ra: string, pb: string) => ({ requester: agreedShift(book.plan(requester, ra)), partner: agreedShift(book.plan(partner, pb)) });
const sameHours = (x: AgreedShift | null, y: AgreedShift | null) => x?.start === y?.start && x?.end === y?.end;

/** Both of the colleagues' plans must come from the roster (an override or a pattern, published) on the days they swap. */
const rostered = (p: { source: string }) => p.source === 'override' || p.source === 'pattern';

/**
 * Shift swaps. On each of the two days the requester and the partner exchange their planned shifts. With one day (both days equal)
 * they exchange that day's plans; with two different days the requester works on the partner's day instead of his own and the
 * partner on the requester's: the requester must work on his day while the partner is off, and the partner on his day while the
 * requester is off. Flow: partner accepts or declines, then the department manager (or an administrator) approves or rejects, and
 * approval writes day overrides for both. A swap not approved before its first day starts expires.
 */
export class SwapsService {
  private readonly now: () => Date;
  constructor(private readonly pool: Pool, deps: { now?: () => Date } = {}) {
    this.now = deps.now ?? (() => new Date());
  }

  private run<T>(a: AuthedUser, fn: (c: PoolClient) => Promise<T>): Promise<T> {
    return withTenant(this.pool, a.orgId, fn).catch((e) => {
      if ((e as { code?: string }).code === '23505') throw refuse(409, 'already_exists');
      throw e;
    });
  }

  private audit(c: PoolClient, a: AuthedUser, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, action, target.slice(0, 500)]);
  }

  private async scope(c: PoolClient, a: AuthedUser): Promise<Scope> {
    const e = (await c.query(`${EMP_SELECT} WHERE e.user_id = $1 AND e.active`, [a.userId])).rows[0];
    const m = await c.query('SELECT department_id FROM attendance_department_managers WHERE user_id = $1', [a.userId]);
    return { admin: a.role === 'org_admin', employee: e ? toEmp(e) : null, managed: m.rows.map((r: Row) => r.department_id as string) };
  }

  private notice(c: PoolClient, a: AuthedUser, e: Pick<Emp, 'id' | 'userId'>, kind: 'swap' | 'swap_request' | 'swap_refused', day: string) {
    if (!e.userId) return;
    return c.query(
      `INSERT INTO attendance_notices (org_id, employee_id, user_id, kind, day) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (employee_id, kind, day) DO UPDATE SET read_at = NULL`,
      [a.orgId, e.id, e.userId, kind, day],
    );
  }

  private today(): string {
    return localTime(this.now()).date;
  }

  /** Open swaps whose first day has started can no longer be done. */
  private async expire(c: PoolClient): Promise<void> {
    await c.query("UPDATE attendance_shift_swaps SET state = 'expired' WHERE state = ANY($1::text[]) AND least(requester_day, partner_day) <= $2", [OPEN, this.today()]);
  }

  private async lockedSwap(c: PoolClient, id: string): Promise<Row> {
    if (!UUID_RE.test(id)) throw new AttendanceError(404, 'swap not found');
    await this.expire(c);
    const r = (await c.query('SELECT id, requester_id, partner_id, requester_day::text AS requester_day, partner_day::text AS partner_day, state, agreed FROM attendance_shift_swaps WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!r) throw new AttendanceError(404, 'swap not found');
    return r;
  }

  /** Throws unless the swap can be done on the published roster as it is now. */
  private check(book: PlanBook, a: string, b: string, ra: string, pb: string): void {
    const need = refuse(409, 'plan_mismatch');
    const cells = [book.plan(a, ra), book.plan(b, ra), book.plan(a, pb), book.plan(b, pb)];
    if (!cells.every(rostered)) throw refuse(409, 'no_plan');
    if (ra === pb) {
      const [x, y] = cells as [typeof cells[0], typeof cells[0]];
      if ((x.off && y.off) || (x.off === y.off && x.shiftTypeId === y.shiftTypeId)) throw refuse(409, 'nothing_to_swap');
      return;
    }
    if (book.plan(a, ra).off || !book.plan(b, ra).off || book.plan(b, pb).off || !book.plan(a, pb).off) throw need;
  }

  private async load(c: PoolClient, ids: string[], from: string, to: string) {
    const emps = (await c.query(`${EMP_SELECT} WHERE e.id = ANY($1::uuid[]) AND e.active`, [ids])).rows.map(toEmp);
    return { emps, book: await loadPlans(c, emps, from, to) };
  }

  private view(r: Row, s: Scope) {
    const manages = s.admin || (r.department_id !== null && s.managed.includes(r.department_id));
    const party = s.employee !== null && (s.employee.id === r.requester_id || s.employee.id === r.partner_id);
    return {
      id: r.id as string,
      requester: { id: r.requester_id as string, name: r.requester_name as string },
      partner: { id: r.partner_id as string, name: r.partner_name as string },
      requesterDay: r.requester_day as string,
      partnerDay: r.partner_day as string,
      requesterShift: (r.agreed?.requester ?? null) as AgreedShift | null,
      partnerShift: (r.agreed?.partner ?? null) as AgreedShift | null,
      reason: r.reason as string,
      state: r.state as SwapState,
      note: (r.decision_note as string) || null,
      createdAt: (r.created_at as Date).toISOString(),
      mine: s.employee?.id === r.requester_id,
      incoming: s.employee?.id === r.partner_id && r.state === 'pending_partner',
      canDecide: r.state === 'pending_manager' && manages && !party,
    };
  }

  private async fetchView(c: PoolClient, s: Scope, where: string, args: unknown[]) {
    const rows = (await c.query(
      `SELECT w.id, w.requester_id, w.partner_id, w.requester_day::text AS requester_day, w.partner_day::text AS partner_day, w.reason, w.state, w.agreed, w.decision_note, w.created_at,
              COALESCE(NULLIF(ru.display_name, ''), re.display_name) AS requester_name, COALESCE(NULLIF(pu.display_name, ''), pe.display_name) AS partner_name, re.department_id
         FROM attendance_shift_swaps w
         JOIN attendance_employees re ON re.id = w.requester_id LEFT JOIN users ru ON ru.id = re.user_id
         JOIN attendance_employees pe ON pe.id = w.partner_id LEFT JOIN users pu ON pu.id = pe.user_id
        WHERE ${where} ORDER BY w.created_at DESC, w.id LIMIT ${LIST_CAP}`,
      args,
    )).rows as Row[];
    return rows.map((r) => this.view(r, s));
  }

  /** Colleagues of the same department a swap can be asked of. */
  colleagues(a: AuthedUser) {
    return this.run(a, async (c) => {
      const me = (await this.scope(c, a)).employee;
      if (!me) throw refuse(403, 'not_an_employee');
      const r = await c.query(`${EMP_SELECT} WHERE e.active AND e.id <> $1 AND e.department_id IS NOT DISTINCT FROM $2::uuid ORDER BY lower(COALESCE(NULLIF(u.display_name, ''), e.display_name))`, [me.id, me.departmentId]);
      return { items: r.rows.map((x: Row) => ({ id: x.id as string, name: x.name as string })) };
    });
  }

  /** My swaps (asked by me or of me) and, for a manager or administrator, those of their departments. */
  list(a: AuthedUser, state?: SwapState) {
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      if (!s.employee && !s.admin && !s.managed.length) throw refuse(403, 'not_an_employee');
      await this.expire(c);
      const items = await this.fetchView(
        c,
        s,
        `($1::text IS NULL OR w.state = $1) AND ($2::uuid IS NOT NULL AND (w.requester_id = $2 OR w.partner_id = $2) OR $3::boolean OR re.department_id = ANY($4::uuid[]))`,
        [state ?? null, s.employee?.id ?? null, s.admin, s.managed],
      );
      return { items };
    });
  }

  create(a: AuthedUser, i: { partnerId: string; requesterDay: string; partnerDay: string; reason: string }) {
    return this.run(a, async (c) => {
      const me = (await this.scope(c, a)).employee;
      if (!me) throw refuse(403, 'not_an_employee');
      if (i.partnerId === me.id) throw refuse(400, 'same_employee');
      const partner = (await c.query(`${EMP_SELECT} WHERE e.id = $1 AND e.active`, [i.partnerId])).rows[0];
      if (!partner) throw new AttendanceError(404, 'employee not found');
      if ((partner.department_id ?? null) !== me.departmentId) throw refuse(403, 'not_same_department');
      const today = this.today();
      if (i.requesterDay <= today || i.partnerDay <= today) throw refuse(409, 'day_started');
      await this.expire(c);
      await c.query('SELECT 1 FROM attendance_employees WHERE id = $1 FOR UPDATE', [me.id]); // serializes the open-swap count of one requester
      const open = (await c.query('SELECT count(*)::int AS n FROM attendance_shift_swaps WHERE requester_id = $1 AND state = ANY($2::text[])', [me.id, OPEN])).rows[0].n as number;
      if (open >= MAX_OPEN_SWAPS) throw refuse(409, 'too_many_open');
      const [lo, hi] = [i.requesterDay, i.partnerDay].sort() as [string, string];
      const { book } = await this.load(c, [me.id, i.partnerId], lo, hi);
      this.check(book, me.id, i.partnerId, i.requesterDay, i.partnerDay);
      const id = (await c.query('INSERT INTO attendance_shift_swaps (org_id, requester_id, partner_id, requester_day, partner_day, reason, agreed) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [a.orgId, me.id, i.partnerId, i.requesterDay, i.partnerDay, i.reason, JSON.stringify(agreedOf(book, me.id, i.partnerId, i.requesterDay, i.partnerDay))])).rows[0].id as string;
      await this.notice(c, a, toEmp(partner), 'swap_request', i.partnerDay);
      await this.audit(c, a, 'attendance.shift_swap.create', `${id}:${me.id}:${i.partnerId}:${i.requesterDay}:${i.partnerDay}`);
      return { id, state: 'pending_partner' as const };
    });
  }

  /** The colleague asked accepts (the swap then waits for the manager) or declines. */
  partnerDecide(a: AuthedUser, id: string, decision: 'accept' | 'decline') {
    return this.run(a, async (c) => {
      const me = (await this.scope(c, a)).employee;
      if (!me) throw refuse(403, 'not_an_employee');
      const sw = await this.lockedSwap(c, id);
      if (sw.partner_id !== me.id) throw new AttendanceError(404, 'swap not found'); // the same answer for "missing" and "not yours"
      if (sw.state === 'expired') throw refuse(409, 'expired');
      if (sw.state !== 'pending_partner') throw refuse(409, 'not_pending');
      const state: SwapState = decision === 'accept' ? 'pending_manager' : 'declined';
      await c.query('UPDATE attendance_shift_swaps SET state = $2, partner_at = now() WHERE id = $1', [id, state]);
      if (decision === 'decline') {
        const asked = (await c.query(`${EMP_SELECT} WHERE e.id = $1`, [sw.requester_id])).rows[0];
        if (asked) await this.notice(c, a, toEmp(asked), 'swap_refused', sw.requester_day);
      }
      await this.audit(c, a, `attendance.shift_swap.${decision}`, `${id}:${sw.requester_id}:${me.id}`);
      return { id, state };
    });
  }

  cancel(a: AuthedUser, id: string) {
    return this.run(a, async (c) => {
      const me = (await this.scope(c, a)).employee;
      if (!me) throw refuse(403, 'not_an_employee');
      const sw = await this.lockedSwap(c, id);
      if (sw.requester_id !== me.id) throw new AttendanceError(404, 'swap not found');
      if (!OPEN.includes(sw.state)) throw refuse(409, sw.state === 'expired' ? 'expired' : 'not_pending');
      await c.query("UPDATE attendance_shift_swaps SET state = 'cancelled' WHERE id = $1", [id]);
      await this.audit(c, a, 'attendance.shift_swap.cancel', `${id}:${me.id}`);
      return { id, state: 'cancelled' as const };
    });
  }

  /** The department manager (or an administrator, never a party to the swap) approves or rejects. Approval writes the overrides. */
  decide(a: AuthedUser, id: string, decision: 'approve' | 'reject', note: string) {
    return this.run(a, async (c) => {
      const s = await this.scope(c, a);
      const sw = await this.lockedSwap(c, id);
      const pair = (await c.query(`${EMP_SELECT} WHERE e.id = ANY($1::uuid[])`, [[sw.requester_id, sw.partner_id]])).rows.map(toEmp);
      const A = pair.find((e) => e.id === sw.requester_id);
      const B = pair.find((e) => e.id === sw.partner_id);
      if (!A || !B) throw new AttendanceError(404, 'swap not found');
      const manages = s.admin || (A.departmentId !== null && s.managed.includes(A.departmentId));
      if (!manages) throw refuse(403, 'not_your_department');
      if (a.userId === A.userId || a.userId === B.userId) throw refuse(403, 'own_swap');
      if (sw.state === 'expired') throw refuse(409, 'expired');
      if (sw.state !== 'pending_manager') throw refuse(409, 'not_pending');
      if (decision === 'reject') {
        await c.query("UPDATE attendance_shift_swaps SET state = 'rejected', decided_by = $2, decided_at = now(), decision_note = $3 WHERE id = $1", [id, a.userId, note]);
        for (const [e, d] of [[A, sw.requester_day], [B, sw.partner_day]] as const) await this.notice(c, a, e, 'swap_refused', d);
        await this.audit(c, a, 'attendance.shift_swap.reject', `${id}:${A.id}:${B.id}`);
        return { id, state: 'rejected' as const };
      }
      if (A.departmentId !== B.departmentId) throw refuse(409, 'not_same_department');
      const ra = sw.requester_day as string;
      const pb = sw.partner_day as string;
      const days = [...new Set([ra, pb])].sort();
      await c.query('SELECT 1 FROM attendance_employees WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [[A.id, B.id]]);
      const book = await loadPlans(c, [A, B], days[0]!, days[days.length - 1]!);
      this.check(book, A.id, B.id, ra, pb);
      // They agreed on these hours: a shift changed since then needs a new question, not a silent approval.
      const now = agreedOf(book, A.id, B.id, ra, pb);
      if (sw.agreed && !(sameHours(sw.agreed.requester, now.requester) && sameHours(sw.agreed.partner, now.partner))) throw refuse(409, 'plan_changed');
      const rows: Array<{ emp: string; day: string; type: string | null }> = [];
      for (const d of days) {
        rows.push({ emp: A.id, day: d, type: book.plan(B.id, d).shiftTypeId }, { emp: B.id, day: d, type: book.plan(A.id, d).shiftTypeId });
      }
      await c.query(
        `INSERT INTO attendance_shift_overrides (org_id, employee_id, day, shift_type_id, set_by) SELECT $1, t.e, t.d, t.s, $2 FROM unnest($3::uuid[], $4::date[], $5::uuid[]) AS t(e, d, s)
         ON CONFLICT (employee_id, day) DO UPDATE SET shift_type_id = excluded.shift_type_id, set_by = excluded.set_by, updated_at = now()`,
        [a.orgId, a.userId, rows.map((r) => r.emp), rows.map((r) => r.day), rows.map((r) => r.type)],
      );
      // Published months: the change is logged for the roster history; it is marked as told because both people get a swap notice below.
      await c.query(
        `INSERT INTO attendance_roster_changes (org_id, month, employee_id, kind, action, detail, actor_id, notified_at)
         SELECT $1, m.month, e.id, 'override', 'update', $4, $5, now() FROM attendance_roster_months m
           JOIN attendance_employees e ON e.id = ANY($2::uuid[]) AND e.department_id IS NOT DISTINCT FROM m.department_id WHERE m.month = ANY($3::text[])`,
        [a.orgId, [A.id, B.id], [...new Set(days.map((d) => d.slice(0, 7)))], `swap ${days.join(',')}`.slice(0, 300), a.userId],
      );
      for (const e of [A, B]) {
        for (const d of days) await this.notice(c, a, e, 'swap', d);
      }
      await c.query("UPDATE attendance_shift_swaps SET state = 'approved', decided_by = $2, decided_at = now(), decision_note = $3 WHERE id = $1", [id, a.userId, note]);
      await this.audit(c, a, 'attendance.shift_swap.approve', `${id}:${A.id}:${B.id}:${days.join(',')}`);
      return { id, state: 'approved' as const };
    });
  }
}
