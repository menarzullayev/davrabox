import type { Pool } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { openWith } from '../files/crypto.js';
import { KeyUnavailableError, type KeyResolver } from '../byok/key-resolver.js';
import { AttendanceError, imageMime } from './attendance.service.js';
import { loadScope } from './hr.service.js';
import { localDayRange } from './schedule.js';
import type { AttendanceStore } from './store.js';

type Row = Record<string, any>;
export const RECORDS_PAGE = 50;

/**
 * The check-in journal: every arrival with its time, place and photo. Administrators see everyone, a department's
 * manager its employees, an employee their own. A photo is opened one at a time and each view of someone else's is audited.
 */
export class RecordsService {
  constructor(private readonly pool: Pool, private readonly storage: { store: AttendanceStore; keys: KeyResolver } | null) {}

  list(a: AuthedUser, f: { month: string; employeeId?: string; before?: string }) {
    const [y, m] = f.month.split('-').map(Number) as [number, number];
    const from = localDayRange(`${f.month}-01`).from;
    const to = localDayRange(new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10)).from;
    return withTenant(this.pool, a.orgId, async (c) => {
      const s = await loadScope(c, a);
      if (!s.admin && !s.managed.length && !s.employee) throw new AttendanceError(403, 'not_an_employee', { code: 'not_an_employee' });
      const mine = '($1::boolean OR e.department_id = ANY($2::uuid[]) OR e.id = $3::uuid)';
      const scope = [s.admin, s.managed, s.employee?.id ?? null];
      const name = "COALESCE(NULLIF(u.display_name, ''), e.display_name)";
      // Keyset paging: "before" is the last row of the previous page.
      const rows = (
        await c.query(
          `SELECT k.id, k.employee_id, ${name} AS name, k.at, k.schedule_status, k.outside_zone, k.distance_m, z.name AS zone, q.name AS kiosk, k.crop_object_key IS NOT NULL AS has_photo
             FROM attendance_checkins k JOIN attendance_employees e ON e.id = k.employee_id LEFT JOIN users u ON u.id = e.user_id
             LEFT JOIN attendance_zones z ON z.id = k.zone_id LEFT JOIN attendance_kiosks q ON k.device = 'kiosk:' || q.id
            WHERE ${mine} AND k.at >= $4 AND k.at < $5 AND k.kind = 'in' AND k.status <> 'rejected' AND ($6::uuid IS NULL OR k.employee_id = $6)
              AND ($7::uuid IS NULL OR (k.at, k.id) < (SELECT b.at, b.id FROM attendance_checkins b WHERE b.id = $7))
            ORDER BY k.at DESC, k.id DESC LIMIT ${RECORDS_PAGE + 1}`,
          [...scope, from, to, f.employeeId ?? null, f.before ?? null],
        )
      ).rows as Row[];
      const employees = f.before ? [] : ((await c.query(`SELECT e.id, ${name} AS name FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id WHERE ${mine} ORDER BY lower(${name}), e.id`, scope)).rows as Row[]);
      // The month's numbers for the same filter, once with the first page.
      const sum = f.before
        ? null
        : ((
            await c.query(
              `SELECT count(*)::int AS total, count(*) FILTER (WHERE k.schedule_status = 'on_time')::int AS on_time, count(*) FILTER (WHERE k.schedule_status = 'late')::int AS late, count(*) FILTER (WHERE k.outside_zone)::int AS outside
                 FROM attendance_checkins k JOIN attendance_employees e ON e.id = k.employee_id
                WHERE ${mine} AND k.at >= $4 AND k.at < $5 AND k.kind = 'in' AND k.status <> 'rejected' AND ($6::uuid IS NULL OR k.employee_id = $6)`,
              [...scope, from, to, f.employeeId ?? null],
            )
          ).rows[0] as Row);
      return {
        summary: sum && { total: sum.total as number, onTime: sum.on_time as number, late: sum.late as number, outside: sum.outside as number },
        more: rows.length > RECORDS_PAGE,
        employees: employees.map((r) => ({ id: r.id as string, name: r.name as string })),
        items: rows.slice(0, RECORDS_PAGE).map((r) => ({
          id: r.id as string,
          employeeId: r.employee_id as string,
          name: r.name as string,
          at: (r.at as Date).toISOString(),
          scheduleStatus: (r.schedule_status ?? null) as string | null,
          outsideZone: r.outside_zone as boolean,
          zone: (r.zone ?? null) as string | null,
          kiosk: (r.kiosk ?? null) as string | null,
          distanceM: r.distance_m === null ? null : Math.round(r.distance_m as number),
          hasPhoto: r.has_photo as boolean,
        })),
      };
    });
  }

  async photo(a: AuthedUser, id: string): Promise<{ data: Buffer; mime: string }> {
    if (!this.storage) throw new AttendanceError(503, 'attendance photo storage is not configured');
    const row = await withTenant(this.pool, a.orgId, async (c) => {
      const s = await loadScope(c, a);
      const r = (
        await c.query(
          `SELECT k.crop_object_key AS key, k.crop_wrapped_key AS wrapped, k.crop_kek_id AS kek, k.employee_id FROM attendance_checkins k JOIN attendance_employees e ON e.id = k.employee_id
            WHERE k.id = $4 AND k.crop_object_key IS NOT NULL AND ($1::boolean OR e.department_id = ANY($2::uuid[]) OR e.id = $3::uuid)`,
          [s.admin, s.managed, s.employee?.id ?? null, id],
        )
      ).rows[0] as { key: string; wrapped: string; kek: string | null; employee_id: string } | undefined;
      if (!r) throw new AttendanceError(404, 'photo not found'); // the same answer for "missing", "expired" and "not yours"
      if (r.employee_id !== s.employee?.id) {
        await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, 'attendance.checkin.photo.view', `${r.employee_id}:${id}`]);
      }
      return r;
    });
    try {
      const data = await openWith(await this.storage.keys.wrapperForRead(a.orgId, row.kek), id, await this.storage.store.get(row.key), row.wrapped);
      return { data, mime: imageMime(data) ?? 'application/octet-stream' };
    } catch (e) {
      if (e instanceof KeyUnavailableError) throw new AttendanceError(e.status, e.message);
      throw new AttendanceError(500, 'stored photo failed its integrity check');
    }
  }
}
