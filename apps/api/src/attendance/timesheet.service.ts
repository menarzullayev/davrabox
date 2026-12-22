import type { Pool, PoolClient } from 'pg';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { AttendanceError } from './attendance.service.js';
import { employedOn, localDayRange, localTime, type DayEvent, type DayState } from './schedule.js';
import { planDayStatus } from './shifts.js';
import { dayHours } from './timesheet.hours.js';
import { loadPlans } from './shifts.store.js';

/** json = the same sheet for the on-screen month grid (HR page); the others are downloads. */
export const TIMESHEET_FORMATS = ['csv', 'xlsx', 'pdf', 'json'] as const;
export type TimesheetFormat = (typeof TIMESHEET_FORMATS)[number];
export const TIMESHEET_LANGS = ['uz', 'en', 'ru'] as const;
export type TimesheetLang = (typeof TIMESHEET_LANGS)[number];

export interface TimesheetQuery {
  month: string;
  format: TimesheetFormat;
  departmentId: string | null;
  /** Language of the column headers and labels in the file (the requester's UI language); English when not given. */
  lang: TimesheetLang;
}

/** Every text of an exported file that is not data. Uzbek is the product's default language. */
export interface TimesheetLabels {
  title: string;
  sheet: string;
  organization: string;
  month: string;
  generatedAt: string;
  department: string;
  employee: string;
  totals: [string, string, string, string, string, string, string, string];
  legend: string;
  page: string;
}
export const TIMESHEET_LABELS: Record<TimesheetLang, TimesheetLabels> = {
  uz: {
    title: 'Davomat tabeli',
    sheet: 'Tabel',
    organization: 'Tashkilot',
    month: 'Oy',
    generatedAt: 'Tuzilgan vaqt',
    department: 'Bo‘lim',
    employee: 'Xodim',
    totals: ['Ishlangan soat', 'Kechikish (daq.)', 'Kelmagan kunlar', 'Qo‘shimcha soat', 'Reja soat', 'Tungi soat', 'Bayram soat', 'Ta’til kunlari'],
    legend:
      'Kodlar: P keldi, L kechikdi, E erta ketdi, A kelmadi, U kelgan, lekin ketgani belgilanmagan, - dam olish yoki jadvalsiz kun, 3 harfli kod = tasdiqlangan sababli kelmaslik turi. Ishlangan va qo‘shimcha soatlarga tushlik kirmaydi. Bayram soat: bayram, dam olish yoki bayramdagi ish kunida ishlangan.',
    page: 'Sahifa {p} / {n}',
  },
  en: {
    title: 'Attendance timesheet',
    sheet: 'Timesheet',
    organization: 'Organisation',
    month: 'Month',
    generatedAt: 'Generated at',
    department: 'Department',
    employee: 'Employee',
    totals: ['Worked hours', 'Late minutes', 'Absent days', 'Overtime hours', 'Planned hours', 'Night hours', 'Holiday hours', 'Leave days'],
    legend:
      'Codes: P present, L late, E left early, A absent, U check-in without check-out, - day off or not scheduled, 3-letter code = approved absence type. Worked and overtime hours exclude the lunch break. Holiday hours: worked on a holiday, a day off or a day with holiday work.',
    page: 'Page {p} of {n}',
  },
  ru: {
    title: 'Табель учёта рабочего времени',
    sheet: 'Табель',
    organization: 'Организация',
    month: 'Месяц',
    generatedAt: 'Сформирован',
    department: 'Отдел',
    employee: 'Сотрудник',
    totals: ['Отработано, ч', 'Опоздания, мин', 'Неявки, дн', 'Сверхурочно, ч', 'По плану, ч', 'Ночные, ч', 'Праздничные, ч', 'Отпуск, дн'],
    legend:
      'Коды: P явка, L опоздание, E ранний уход, A неявка, U приход без ухода, - выходной или вне графика, код из 3 букв = одобренный вид отсутствия. Отработанные и сверхурочные часы без обеда. Праздничные часы: работа в праздник, выходной или в день праздничной работы.',
    page: 'Стр. {p} из {n}',
  },
};

export interface TimesheetRow {
  employee: string;
  department: string;
  /** One code per day of the month: P, L, E, A, U, the absence type code, or "-" (day off or unscheduled). */
  cells: string[];
  workedHours: number;
  lateMinutes: number;
  absentDays: number;
  overtimeHours: number;
  plannedHours: number;
  nightHours: number;
  /** Worked hours on holidays, days off and days with holiday work. */
  holidayHours: number;
  /** Days covered by an approved absence request (leave). */
  leaveDays: number;
}

export interface Timesheet {
  organization: string;
  /** Set when the export is filtered by department. */
  departmentName: string | null;
  month: string;
  generatedAt: string;
  /** Day-of-month numbers, one per cell. */
  days: number[];
  rows: TimesheetRow[];
  /** The organization's departments, for the department filter of the on-screen grid. */
  departments: Array<{ id: string; name: string }>;
}

/** Cell code per day state. A day off and an unscheduled day both show "-". */
const CODE: Record<DayState, string> = { present: 'P', late: 'L', left_early: 'E', absent: 'A', unclosed: 'U', day_off: '-', unscheduled: '-' };

/**
 * One grid cell: an approved absence's type code on a day that would be absent, the state's code otherwise. A working day still
 * ahead (after `today`, the attendance zone's date) with no arrival is not an absence yet, and a day before the hire date is not
 * a working day of this person at all: both are an empty cell, not counted (`counted` false: no hours, no late minutes either).
 */
export function dayCell(state: DayState, date: string, today: string, absence: string | undefined, hiredOn: string | null = null): { code: string; absent: boolean; leave: boolean; counted: boolean } {
  if (!employedOn(hiredOn, date)) return { code: '', absent: false, leave: false, counted: false };
  if (state === 'absent' && absence) return { code: absence, absent: false, leave: true, counted: true };
  if (state === 'absent' && date > today) return { code: '', absent: false, leave: false, counted: true };
  return { code: CODE[state], absent: state === 'absent', leave: false, counted: true };
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** Checks the query string of the export. Throws AttendanceError 400 with the reason. */
export function parseTimesheetQuery(month: unknown, format: unknown, departmentId: unknown, lang?: unknown): TimesheetQuery {
  if (typeof month !== 'string' || !MONTH_RE.test(month)) throw new AttendanceError(400, 'month must be YYYY-MM');
  if (typeof format !== 'string' || !(TIMESHEET_FORMATS as readonly string[]).includes(format)) throw new AttendanceError(400, 'format must be csv, xlsx, pdf or json');
  if (departmentId !== undefined && (typeof departmentId !== 'string' || !UUID_RE.test(departmentId))) throw new AttendanceError(400, 'departmentId must be a UUID');
  if (lang !== undefined && (typeof lang !== 'string' || !(TIMESHEET_LANGS as readonly string[]).includes(lang))) throw new AttendanceError(400, 'lang must be uz, en or ru');
  return { month, format: format as TimesheetFormat, departmentId: (departmentId as string | undefined) ?? null, lang: (lang as TimesheetLang | undefined) ?? 'en' };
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

function headerRows(t: Timesheet, l: TimesheetLabels): Array<Array<string | number>> {
  return [
    [l.organization, t.organization],
    [l.month, t.month],
    [l.generatedAt, t.generatedAt],
    [],
  ];
}

const totalValues = (r: TimesheetRow): Array<string | number> => [r.workedHours, r.lateMinutes, r.absentDays, r.overtimeHours, r.plannedHours, r.nightHours, r.holidayHours, r.leaveDays];

function tableRows(t: Timesheet, l: TimesheetLabels): Array<Array<string | number>> {
  return [
    [l.employee, l.department, ...t.days, ...l.totals],
    ...t.rows.map((r) => [r.employee, r.department, ...r.cells, ...totalValues(r)]),
  ];
}

/** UTF-8 with a BOM so Excel opens Cyrillic and Uzbek text correctly. */
export function toCsv(t: Timesheet, lang: TimesheetLang = 'en'): string {
  const l = TIMESHEET_LABELS[lang];
  const lines = [...headerRows(t, l), ...tableRows(t, l)].map((row) => row.map(csvField).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export async function toXlsx(t: Timesheet, lang: TimesheetLang = 'en'): Promise<Buffer> {
  const l = TIMESHEET_LABELS[lang];
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(l.sheet);
  const text = (row: Array<string | number>) => row.map((v) => (typeof v === 'string' ? guardText(v) : v));
  const header = headerRows(t, l);
  for (const row of header) ws.addRow(text(row));
  const first = ws.rowCount + 1;
  const rows = tableRows(t, l);
  for (const row of rows) ws.addRow(text(row));
  ws.getRow(first).font = { bold: true };
  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: first }];
  ws.getColumn(1).width = 28;
  ws.getColumn(2).width = 18;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// DejaVu Sans covers Latin (incl. U+2018 for o‘ / g‘) and Cyrillic; pdfkit embeds the used glyphs as a subset.
const require = createRequire(import.meta.url);
const PDF_FONT = join(dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf', 'DejaVuSans.ttf');
const PDF_MARGIN = 14;
const PDF_NAME_W = 115;
const PDF_DEPT_W = 80;
const PDF_TOTAL_W = 32;
const PDF_HEAD_H = 26;
const PDF_ROW_H = 15;
const PDF_FOOT_H = 24;

/** A4 landscape PDF of the same sheet the CSV and XLSX use. Text is drawn by pdfkit, so no HTML or layout engine is involved. */
export function toPdf(t: Timesheet, lang: TimesheetLang = 'en'): Promise<Buffer> {
  const l = TIMESHEET_LABELS[lang];
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: PDF_MARGIN, bufferPages: true, info: { Title: `${l.title} ${t.month}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.font(PDF_FONT);

    const width = doc.page.width;
    const height = doc.page.height;
    const dayW = (width - 2 * PDF_MARGIN - PDF_NAME_W - PDF_DEPT_W - 4 * PDF_TOTAL_W) / t.days.length;
    // Column i: 0 employee, 1 department, then one per day, then the total columns.
    const widths = [PDF_NAME_W, PDF_DEPT_W, ...t.days.map(() => dayW), ...l.totals.map(() => PDF_TOTAL_W)];
    const xs = widths.reduce<number[]>((acc, w, i) => [...acc, i === 0 ? PDF_MARGIN : acc[i - 1]! + widths[i - 1]!], []);
    const limit = height - PDF_MARGIN - PDF_FOOT_H;

    const cell = (text: string, i: number, y: number, h: number, align: 'left' | 'center' | 'right', size: number, pad = 2) =>
      doc.fontSize(size).text(text, xs[i]! + pad, y + 2, { width: widths[i]! - 2 * pad, height: h - 4, align, ellipsis: true });

    const headerRow = (y: number) => {
      doc.rect(PDF_MARGIN, y, width - 2 * PDF_MARGIN, PDF_HEAD_H).fill('#e5e7eb').fillColor('#000');
      const labels = [l.employee, l.department, ...t.days.map(String), ...l.totals];
      labels.forEach((label, i) => cell(label, i, y, PDF_HEAD_H, i < 2 ? 'left' : 'center', 6.5));
    };

    const bodyRow = (values: string[], y: number) => {
      values.forEach((v, i) => (i >= 2 && i < 2 + t.days.length ? cell(v, i, y, PDF_ROW_H, 'center', 6.5, 0.5) : cell(v, i, y, PDF_ROW_H, i < 2 ? 'left' : 'center', 7)));
      doc.moveTo(PDF_MARGIN, y + PDF_ROW_H).lineTo(width - PDF_MARGIN, y + PDF_ROW_H).lineWidth(0.3).stroke('#9ca3af');
    };

    // Title block on the first page only; the table header repeats on every page.
    doc.fontSize(11).text(l.title, PDF_MARGIN, PDF_MARGIN, { lineBreak: false });
    const info = [`${l.organization}: ${t.organization}`, `${l.month}: ${t.month}`, `${l.generatedAt}: ${t.generatedAt}`, ...(t.departmentName ? [`${l.department}: ${t.departmentName}`] : [])];
    doc.fontSize(8);
    info.forEach((line, i) => doc.text(line, PDF_MARGIN, PDF_MARGIN + 18 + i * 11, { lineBreak: false }));
    const legendY = PDF_MARGIN + 18 + info.length * 11;
    doc.fontSize(7).text(
      l.legend,
      PDF_MARGIN,
      legendY,
      { width: width - 2 * PDF_MARGIN },
    );
    let y = legendY + 30; // room for a legend that wraps to up to three lines

    headerRow(y);
    y += PDF_HEAD_H;
    for (const r of t.rows) {
      if (y + PDF_ROW_H > limit) {
        doc.addPage();
        y = PDF_MARGIN;
        headerRow(y);
        y += PDF_HEAD_H;
      }
      bodyRow([r.employee, r.department, ...r.cells, ...totalValues(r).map(String)], y);
      y += PDF_ROW_H;
    }

    // Page numbers after all pages exist (bufferPages), so the total is known.
    const range = doc.bufferedPageRange();
    // No width option: with one, pdfkit wraps the footer and can add a page after the last one.
    for (let p = range.start; p < range.start + range.count; p++) {
      doc.switchToPage(p);
      const label = l.page.replace('{p}', String(p + 1)).replace('{n}', String(range.count));
      doc.fontSize(7).text(label, width - PDF_MARGIN - doc.widthOfString(label), height - PDF_MARGIN - 8, { lineBreak: false });
    }
    doc.end();
  });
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
    const departments = (await c.query('SELECT id, name FROM departments ORDER BY lower(name), id')).rows.map((r) => ({ id: r.id as string, name: r.name as string }));
    const departmentName = q.departmentId ? (departments.find((d) => d.id === q.departmentId)?.name ?? null) : null;

    const emps = (
      await c.query(
        `SELECT e.id, COALESCE(NULLIF(u.display_name, ''), e.display_name) AS name, d.name AS department, e.schedule_id, e.department_id, to_char(u.hired_on, 'YYYY-MM-DD') AS hired_on
         FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id LEFT JOIN departments d ON d.id = e.department_id
         WHERE e.active AND ($1::uuid IS NULL OR e.department_id = $1::uuid)
         ORDER BY lower(COALESCE(NULLIF(u.display_name, ''), e.display_name)), e.id`,
        [q.departmentId],
      )
    ).rows;

    const book = await loadPlans(c, emps.map((e) => ({ id: e.id, scheduleId: e.schedule_id, departmentId: e.department_id })), dates[0]!, dates[dates.length - 1]!);
    const eventsTo = localDayRange(nextDate(dates[dates.length - 1]!)).from; // a night shift's departure falls on the next date
    const events = new Map<string, DayEvent[]>();
    for (const r of (
      await c.query(
        // Approved corrections are separate records (originals stay untouched); they count like check-ins.
        "SELECT employee_id, kind, at FROM attendance_checkins WHERE at >= $1 AND at < $2 AND status <> 'rejected' UNION ALL SELECT employee_id, kind, at FROM attendance_corrections WHERE at >= $1 AND at < $2 ORDER BY at",
        [from, eventsTo],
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

    const today = localTime(new Date()).date;
    const rows: TimesheetRow[] = emps.map((e) => {
      const evs = events.get(e.id) ?? [];
      const row: TimesheetRow = { employee: e.name, department: e.department ?? '', cells: [], workedHours: 0, lateMinutes: 0, absentDays: 0, overtimeHours: 0, plannedHours: 0, nightHours: 0, holidayHours: 0, leaveDays: 0 };
      const sum = { planned: 0, worked: 0, night: 0, holiday: 0, overtime: 0 };
      for (const date of dates) {
        const s = planDayStatus(evs, book.ctx(e.id, date));
        const cell = dayCell(s.state, date, today, absences.get(`${e.id}|${date}`), e.hired_on ?? null);
        row.cells.push(cell.code);
        if (!cell.counted) continue; // before the hire date: nothing of this day counts
        if (cell.absent) row.absentDays += 1;
        if (cell.leave) row.leaveDays += 1;
        row.lateMinutes += s.lateMinutes;
        const h = dayHours(s, book.settings.nightStart, book.settings.nightEnd);
        for (const k of Object.keys(sum) as Array<keyof typeof sum>) sum[k] += h[k];
      }
      const hours = (min: number) => Math.round((min / 60) * 100) / 100;
      row.workedHours = hours(sum.worked);
      row.overtimeHours = hours(sum.overtime);
      row.plannedHours = hours(sum.planned);
      row.nightHours = hours(sum.night);
      row.holidayHours = hours(sum.holiday);
      return row;
    });

    return {
      organization: org?.name ?? '',
      departmentName,
      month: q.month,
      generatedAt: new Date().toISOString(),
      days: dates.map((d) => Number(d.slice(8))),
      rows,
      departments,
    };
  }
}
