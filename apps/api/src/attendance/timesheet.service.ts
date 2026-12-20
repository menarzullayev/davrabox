import type { Pool, PoolClient } from 'pg';
import ExcelJS from 'exceljs';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { AttendanceError } from './attendance.service.js';
import { ATTENDANCE_TIME_ZONE, dayStatus, localDayRange, localTime, type DayEvent, type DayState, type ScheduleDef } from './schedule.js';

export const TIMESHEET_FORMATS = ['csv', 'xlsx'] as const;
export type TimesheetFormat = (typeof TIMESHEET_FORMATS)[number];

export interface TimesheetQuery {
  month: string;
  format: TimesheetFormat;
  departmentId: string | null;
}

export interface TimesheetRow {
  employee: string;
  department: string;
  /** One code per day of the month: P, L, E, A, U, the absence type code, or "-" (day off or unscheduled). */
  cells: string[];
  workedHours: number;
  lateMinutes: number;
  absentDays: number;
  overtimeHours: number;
}

export interface Timesheet {
  organization: string;
  month: string;
  generatedAt: string;
  /** Day-of-month numbers, one per cell. */
  days: number[];
  rows: TimesheetRow[];
}

/** Cell code per day state. A day off and an unscheduled day both show "-". */
const CODE: Record<DayState, string> = { present: 'P', late: 'L', left_early: 'E', absent: 'A', unclosed: 'U', day_off: '-', unscheduled: '-' };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** Checks the query string of the export. Throws AttendanceError 400 with the reason. */
export function parseTimesheetQuery(month: unknown, format: unknown, departmentId: unknown): TimesheetQuery {
  if (typeof month !== 'string' || !MONTH_RE.test(month)) throw new AttendanceError(400, 'month must be YYYY-MM');
  if (typeof format !== 'string' || !(TIMESHEET_FORMATS as readonly string[]).includes(format)) throw new AttendanceError(400, 'format must be csv or xlsx');
  if (departmentId !== undefined && (typeof departmentId !== 'string' || !UUID_RE.test(departmentId))) throw new AttendanceError(400, 'departmentId must be a UUID');
  return { month, format: format as TimesheetFormat, departmentId: (departmentId as string | undefined) ?? null };
}

/** The local dates of a month, "YYYY-MM-DD", in order. */
export function monthDates(month: string): string[] {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

function nextDate(d: string): string {
  return new Date(new Date(`${d}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
}

const toDef = (r: Record<string, any>): ScheduleDef => ({ weekly: r.weekly, lunchStart: r.lunch_start, lunchEnd: r.lunch_end, graceMinutes: r.grace_minutes });

/**
 * Formula-injection guard: a text cell that starts with = + - @ or a tab/CR gets a leading apostrophe, so Excel and
 * LibreOffice show it as text. The bare "-" is the day-off code and cannot start a formula, so it is left as it is.
 */
export function guardText(s: string): string {
  return /^[=+\-@\t\r]/.test(s) && s !== '-' ? `'${s}` : s;
}

/** RFC 4180 field: quoted when it holds a comma, a quote or a line break; quotes doubled. */
function csvField(v: string | number): string {
  if (typeof v === 'number') return String(v);
  const s = guardText(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function headerRows(t: Timesheet): Array<Array<string | number>> {
  return [
    ['Organization', t.organization],
    ['Month', t.month],
    ['Generated at', t.generatedAt],
    [],
  ];
}

function tableRows(t: Timesheet): Array<Array<string | number>> {
  return [
    ['Employee', 'Department', ...t.days, 'Worked hours', 'Late minutes', 'Absent days', 'Overtime hours'],
    ...t.rows.map((r) => [r.employee, r.department, ...r.cells, r.workedHours, r.lateMinutes, r.absentDays, r.overtimeHours]),
  ];
}

/** UTF-8 with a BOM so Excel opens Cyrillic and Uzbek text correctly. */
export function toCsv(t: Timesheet): string {
  const lines = [...headerRows(t), ...tableRows(t)].map((row) => row.map(csvField).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export async function toXlsx(t: Timesheet): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Timesheet');
  const text = (row: Array<string | number>) => row.map((v) => (typeof v === 'string' ? guardText(v) : v));
  const header = headerRows(t);
  for (const row of header) ws.addRow(text(row));
  const first = ws.rowCount + 1;
  const rows = tableRows(t);
  for (const row of rows) ws.addRow(text(row));
  ws.getRow(first).font = { bold: true };
  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: first }];
  ws.getColumn(1).width = 28;
  ws.getColumn(2).width = 18;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export class TimesheetService {
  constructor(private readonly pool: Pool) {}

  /** Builds the month's sheet and writes the audit entry in the same tenant transaction. */
  export(a: AuthedUser, q: TimesheetQuery): Promise<Timesheet> {
    return withTenant(this.pool, a.orgId, async (c) => {
      const sheet = await this.build(c, a.orgId, q);
      await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, 'attendance.timesheet.export', `${q.month}:${q.format}`]);
      return sheet;
    });
  }

  private async build(c: PoolClient, orgId: string, q: TimesheetQuery): Promise<Timesheet> {
    const dates = monthDates(q.month);
    const from = localDayRange(dates[0]!).from;
    const to = localDayRange(dates[dates.length - 1]!).to;
    const org = (await c.query('SELECT name FROM organizations WHERE id = $1', [orgId])).rows[0];

    const schedules = new Map<string, ScheduleDef>();
    for (const r of (await c.query('SELECT * FROM attendance_schedules')).rows) schedules.set(r.id, toDef(r));
    const deptSchedules = new Map<string, ScheduleDef>();
    for (const r of (await c.query('SELECT department_id, schedule_id FROM attendance_department_schedules')).rows) {
      const s = schedules.get(r.schedule_id);
      if (s) deptSchedules.set(r.department_id, s);
    }

    const emps = (
      await c.query(
        `SELECT e.id, COALESCE(NULLIF(u.display_name, ''), e.display_name) AS name, d.name AS department, e.schedule_id, e.department_id
         FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id LEFT JOIN departments d ON d.id = e.department_id
         WHERE e.active AND ($1::uuid IS NULL OR e.department_id = $1::uuid)
         ORDER BY lower(COALESCE(NULLIF(u.display_name, ''), e.display_name)), e.id`,
        [q.departmentId],
      )
    ).rows;

    const events = new Map<string, DayEvent[]>();
    for (const r of (
      await c.query(
        // Approved corrections are separate records (originals stay untouched); they count like check-ins.
        "SELECT employee_id, kind, at FROM attendance_checkins WHERE at >= $1 AND at < $2 AND status <> 'rejected' UNION ALL SELECT employee_id, kind, at FROM attendance_corrections WHERE at >= $1 AND at < $2 ORDER BY at",
        [from, to],
      )
    ).rows) {
      const list = events.get(r.employee_id) ?? [];
      list.push({ kind: r.kind, at: r.at });
      events.set(r.employee_id, list);
    }

    // Approved absence requests, expanded to the local dates they cover. Corrections are not applied (see the report).
    const absences = new Map<string, string>();
    const absenceRows = await c.query(
      `SELECT r.employee_id, r.from_at, r.to_at, t.name AS type_name
       FROM attendance_requests r LEFT JOIN attendance_absence_types t ON t.id = r.absence_type_id
       WHERE r.type = 'absence' AND r.state = 'approved' AND r.from_at < $2 AND r.to_at >= $1`,
      [from, to],
    );
    for (const r of absenceRows.rows) {
      const code = r.type_name ? String(r.type_name).slice(0, 3).toUpperCase() : 'ABS';
      const last = localTime(r.to_at).date;
      for (let d = localTime(r.from_at).date; d <= last; d = nextDate(d)) absences.set(`${r.employee_id}|${d}`, code);
    }

    const rows: TimesheetRow[] = emps.map((e) => {
      const schedule = {
        own: e.schedule_id ? (schedules.get(e.schedule_id) ?? null) : null,
        department: e.department_id ? (deptSchedules.get(e.department_id) ?? null) : null,
      };
      const evs = events.get(e.id) ?? [];
      const row: TimesheetRow = { employee: e.name, department: e.department ?? '', cells: [], workedHours: 0, lateMinutes: 0, absentDays: 0, overtimeHours: 0 };
      let worked = 0;
      let overtime = 0;
      for (const date of dates) {
        const s = dayStatus(evs, schedule, date, ATTENDANCE_TIME_ZONE);
        const absence = absences.get(`${e.id}|${date}`);
        if (s.state === 'absent' && absence) {
          row.cells.push(absence);
        } else {
          if (s.state === 'absent') row.absentDays += 1;
          row.cells.push(CODE[s.state]);
        }
        worked += s.workedMinutes;
        row.lateMinutes += s.lateMinutes;
        overtime += s.overtimeMinutes;
      }
      row.workedHours = Math.round((worked / 60) * 100) / 100;
      row.overtimeHours = Math.round((overtime / 60) * 100) / 100;
      return row;
    });

    return {
      organization: org?.name ?? '',
      month: q.month,
      generatedAt: new Date().toISOString(),
      days: dates.map((d) => Number(d.slice(8))),
      rows,
    };
  }
}
