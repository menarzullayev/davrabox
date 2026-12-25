import { HIRED_ON } from './hired-on.js';
import type { Pool, PoolClient } from 'pg';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { AttendanceError } from './attendance.service.js';
import { employedOn, localDayRange, localTime, type DayEvent, type DayState, type EmploymentBreak } from './schedule.js';
import { addDays, dayStatusAt } from './shifts.js';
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
    totals: ['Kelgan kunlar', 'Kechikish (daq.)', 'Kelmagan kunlar', 'Sababli kunlar', 'Ish soati', 'Reja soat', 'Tungi soat', 'Bayram soat'],
    legend:
      'Belgilar: ✓ keldi, K kechikdi, ✕ kelmadi, T sababli kelmadi, kulrang katak dam olish yoki jadvalsiz kun. Ish soati: xodim kelgan kunlarning jadvaldagi soatlari, tushliksiz. Bayram soat: bayram kuniga qo‘yilgan smena soatlari.',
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
    totals: ['Days at work', 'Late minutes', 'Absent days', 'Leave days', 'Work hours', 'Planned hours', 'Night hours', 'Holiday hours'],
    legend:
      'Signs: ✓ present, L late, ✕ absent, E approved absence, a grey cell is a day off or not scheduled. Work hours: the scheduled hours of the days the employee came, without the lunch break. Holiday hours: shifts scheduled on a holiday.',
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
    totals: ['Явки, дн', 'Опозд., мин', 'Неявки, дн', 'По причине, дн', 'Рабочие часы', 'По плану, ч', 'Ночные, ч', 'Празд. дни, ч'],
    legend:
      'Знаки: ✓ явка, О опоздание, ✕ неявка, У одобренное отсутствие, серая ячейка - выходной или день вне графика. Рабочие часы: часы по графику за дни, когда сотрудник пришёл, без обеда. Празд. дни: смены, назначенные на праздник.',
    page: 'Стр. {p} из {n}',
  },
};

export interface TimesheetRow {
  employee: string;
  department: string;
  /** One code per day of the month: P, L, A, the absence type code, or "-" (day off or unscheduled). */
  cells: string[];
  /** The full name of the absence type by day of the month, for the days of an approved absence. */
  leaves: Record<number, string>;
  workedDays: number;
  lateMinutes: number;
  absentDays: number;
  /** Scheduled hours of the days the employee came. */
  workedHours: number;
  plannedHours: number;
  nightHours: number;
  /** Hours of shifts scheduled on a holiday, on days the employee came. */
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
  /** When the month was closed (its numbers no longer change); null while it is open. */
  closedAt?: string | null;
}

/** A closed month as it is kept: every employee, with what the department filter and an erasure need to find a row. */
/** userId: set when the person was removed from attendance, so that erasing the account still finds the row (deleteEmployee). */
type StoredRow = TimesheetRow & { employeeId: string; departmentId: string | null; userId?: string };
type StoredSheet = Omit<Timesheet, 'rows'> & { rows: StoredRow[] };

/** Cell code per day state. A day off and an unscheduled day both show "-"; a day whose start is still ahead is empty. */
const CODE: Record<DayState, string> = { present: 'P', late: 'L', waiting: '', absent: 'A', day_off: '-', unscheduled: '-' };

/**
 * One grid cell: an approved absence's type code on a day that would be absent, the state's code otherwise. A working day still
 * ahead (after `today`, the attendance zone's date) with no arrival is not an absence yet, and a day before the hire date is not
 * a working day of this person at all: both are an empty cell, not counted (`counted` false: no hours, no late minutes either).
 */
export function dayCell(state: DayState, date: string, today: string, absence: string | undefined, hiredOn: string | null = null, endedOn: string | null = null, breaks: readonly EmploymentBreak[] = []): { code: string; absent: boolean; leave: boolean; counted: boolean } {
  if (!employedOn(hiredOn, date, endedOn, breaks)) return { code: '', absent: false, leave: false, counted: false };
  if ((state === 'absent' || state === 'waiting') && absence) return { code: absence, absent: false, leave: true, counted: true };
  if (state === 'absent' && date > today) return { code: '', absent: false, leave: false, counted: true };
  return { code: CODE[state], absent: state === 'absent', leave: false, counted: true };
}
/** The signs people see in the Excel and PDF files and in the grid on screen; the codes above stay in the API's JSON and CSV. */
const SIGN: Record<TimesheetLang, { late: string; leave: string }> = { uz: { late: 'K', leave: 'T' }, en: { late: 'L', leave: 'E' }, ru: { late: 'О', leave: 'У' } };
export function daySign(code: string, lang: TimesheetLang): string {
  if (code === '' || code === '-') return '';
  if (code === 'P') return '✓';
  if (code === 'A') return '✕';
  return SIGN[lang][code === 'L' ? 'late' : 'leave'];
}
/** The cell's colour in the files, RRGGBB; none for a normal day at work and for a day that has not come yet. */
export function dayFill(code: string): string | null {
  if (code === '' || code === 'P') return null;
  return code === 'L' ? 'FCE9C8' : code === 'A' ? 'F9D5D7' : code === '-' ? 'ECEEF2' : 'D3F1EC';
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

/** The month of a path parameter, checked. */
export function checkMonth(month: string): string {
  if (!MONTH_RE.test(month)) throw new AttendanceError(400, 'month must be YYYY-MM');
  return month;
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

/** "26.12.2026 02:30" in the attendance zone: the time the file was made, as its reader's clock shows it. */
export function madeAt(iso: string): string {
  const { date, minutes } = localTime(new Date(iso));
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.split('-').reverse().join('.')} ${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

function headerRows(t: Timesheet, l: TimesheetLabels): Array<Array<string | number>> {
  return [
    [l.organization, t.organization],
    [l.month, t.month],
    [l.generatedAt, madeAt(t.generatedAt)],
    [],
  ];
}

const totalValues = (r: TimesheetRow): Array<string | number> => [r.workedDays, r.lateMinutes, r.absentDays, r.leaveDays, r.workedHours, r.plannedHours, r.nightHours, r.holidayHours];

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
  t.rows.forEach((r, i) => {
    r.cells.forEach((code, d) => {
      const cell = ws.getCell(first + 1 + i, 3 + d);
      cell.value = daySign(code, lang) || null;
      cell.alignment = { horizontal: 'center' };
      const fill = dayFill(code);
      if (fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${fill}` } };
      const leave = r.leaves[t.days[d]!];
      if (leave) cell.note = leave; // the kind of absence, shown when the cell is pointed at
    });
  });
  t.days.forEach((_, d) => {
    ws.getColumn(3 + d).width = 4;
    ws.getCell(first, 3 + d).alignment = { horizontal: 'center' };
  });
  // The grid's colours and signs need their key in the file too.
  ws.addRow([]);
  ws.addRow([l.legend]);
  // The font is named: a font with only "bold" loses its face and size in some programs.
  ws.getRow(first).font = { name: 'Calibri', size: 11, bold: true };
  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: first }];
  // Every name and heading is read whole: a filled neighbour cuts a text that is wider than its column.
  const fit = (texts: string[], min: number, max: number) => Math.min(max, Math.max(min, ...texts.map((x) => x.length + 2)));
  ws.getColumn(1).width = fit(t.rows.map((r) => r.employee), 28, 60);
  ws.getColumn(2).width = fit(t.rows.map((r) => r.department), 18, 60);
  l.totals.forEach((label, i) => {
    ws.getColumn(3 + t.days.length + i).width = fit([label], 10, 24);
    ws.getCell(first, 3 + t.days.length + i).alignment = { horizontal: 'right' }; // over its numbers
  });
  // On paper: the whole month across one landscape page, the heading on each page.
  ws.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: `${first}:${first}` };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

// DejaVu Sans covers Latin (incl. U+2018 for o‘ / g‘) and Cyrillic; pdfkit embeds the used glyphs as a subset.
const require = createRequire(import.meta.url);
const PDF_FONT = join(dirname(require.resolve('dejavu-fonts-ttf/package.json')), 'ttf', 'DejaVuSans.ttf');
const PDF_MARGIN = 14;
const PDF_NAME_W = 110;
const PDF_DEPT_W = 62;
const PDF_TOTAL_W = 33;
const PDF_HEAD_H = 26;
const PDF_ROW_H = 17;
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
    const dayW = (width - 2 * PDF_MARGIN - PDF_NAME_W - PDF_DEPT_W - l.totals.length * PDF_TOTAL_W) / t.days.length;
    // Column i: 0 employee, 1 department, then one per day, then the total columns.
    const widths = [PDF_NAME_W, PDF_DEPT_W, ...t.days.map(() => dayW), ...l.totals.map(() => PDF_TOTAL_W)];
    const xs = widths.reduce<number[]>((acc, w, i) => [...acc, i === 0 ? PDF_MARGIN : acc[i - 1]! + widths[i - 1]!], []);
    const limit = height - PDF_MARGIN - PDF_FOOT_H;

    const cell = (text: string, i: number, y: number, h: number, align: 'left' | 'center' | 'right', size: number, pad = 2) =>
      doc.fontSize(size).text(text, xs[i]! + pad, y + 2, { width: widths[i]! - 2 * pad, height: h - 4, align, ellipsis: true });

    /** A name or a department: one line, or two smaller ones when it is long, so that two people never look the same. */
    const nameCell = (text: string, i: number, y: number) => {
      const w = widths[i]! - 4;
      const long = doc.fontSize(7).widthOfString(text) > w;
      doc.fontSize(long ? 5.8 : 7).text(text, xs[i]! + 2, y + (long ? 1.5 : 4), { width: w, height: PDF_ROW_H - 2, align: 'left', ellipsis: true });
    };

    const headerRow = (y: number) => {
      doc.rect(PDF_MARGIN, y, width - 2 * PDF_MARGIN, PDF_HEAD_H).fill('#e5e7eb').fillColor('#000');
      const labels = [l.employee, l.department, ...t.days.map(String), ...l.totals];
      labels.forEach((label, i) => cell(label, i, y, PDF_HEAD_H, i < 2 ? 'left' : 'center', i < 2 + t.days.length ? 6.5 : 5.3, i < 2 || i >= 2 + t.days.length ? 2 : 0));
    };

    const bodyRow = (values: string[], y: number, codes: string[]) => {
      codes.forEach((code, d) => {
        const fill = dayFill(code);
        if (fill) doc.rect(xs[2 + d]!, y, dayW, PDF_ROW_H).fill(`#${fill}`).fillColor('#000');
      });
      values.forEach((v, i) => (i < 2 ? nameCell(v, i, y) : i < 2 + t.days.length ? cell(v, i, y + 2, PDF_ROW_H, 'center', v.length > 1 ? 5 : 6.5, 0.2) : cell(v, i, y + 2, PDF_ROW_H, 'center', 7)));
      doc.moveTo(PDF_MARGIN, y + PDF_ROW_H).lineTo(width - PDF_MARGIN, y + PDF_ROW_H).lineWidth(0.3).stroke('#9ca3af');
    };

    // Title block on the first page only; the table header repeats on every page.
    doc.fontSize(11).text(l.title, PDF_MARGIN, PDF_MARGIN, { lineBreak: false });
    const info = [`${l.organization}: ${t.organization}`, `${l.month}: ${t.month}`, `${l.generatedAt}: ${madeAt(t.generatedAt)}`, ...(t.departmentName ? [`${l.department}: ${t.departmentName}`] : [])];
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
      bodyRow([r.employee, r.department, ...r.cells.map((c) => daySign(c, lang)), ...totalValues(r).map((v) => (lang === 'en' ? String(v) : String(v).replace('.', ',')))], y, r.cells);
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
      const sheet = await this.sheet(c, a.orgId, q);
      await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, 'attendance.timesheet.export', `${q.month}:${q.format}`]);
      return sheet;
    });
  }

  /** Closes a month that is over: from now on its sheet is the one of this moment. */
  close(a: AuthedUser, month: string): Promise<{ closedAt: string }> {
    const last = monthDates(checkMonth(month)).at(-1)!;
    if (localTime(new Date()).date <= last) throw new AttendanceError(409, 'the month is not over yet', { code: 'month_not_over' });
    return withTenant(this.pool, a.orgId, async (c) => {
      const sheet = await this.build(c, a.orgId, { month, departmentId: null });
      const r = await c.query('INSERT INTO attendance_closed_months (org_id, month, closed_by, sheet) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING closed_at', [a.orgId, month, a.userId, JSON.stringify(sheet)]);
      if (!r.rows[0]) throw new AttendanceError(409, 'the month is already closed', { code: 'month_closed' });
      await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, 'attendance.timesheet.close', month]);
      return { closedAt: (r.rows[0].closed_at as Date).toISOString() };
    });
  }

  /** Opens a closed month again: its sheet is worked out from the current data. */
  reopen(a: AuthedUser, month: string): Promise<{ closedAt: null }> {
    checkMonth(month);
    return withTenant(this.pool, a.orgId, async (c) => {
      const r = await c.query('DELETE FROM attendance_closed_months WHERE month = $1', [month]);
      if (!r.rowCount) throw new AttendanceError(404, 'the month is not closed');
      await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, 'attendance.timesheet.reopen', month]);
      return { closedAt: null };
    });
  }

  private async sheet(c: PoolClient, orgId: string, q: Pick<TimesheetQuery, 'month' | 'departmentId'>): Promise<Timesheet> {
    const kept = (await c.query<{ sheet: StoredSheet; closed_at: Date }>('SELECT sheet, closed_at FROM attendance_closed_months WHERE month = $1', [q.month])).rows[0];
    const s = kept?.sheet ?? (await this.build(c, orgId, q));
    return {
      ...s,
      departmentName: q.departmentId ? (s.departments.find((d) => d.id === q.departmentId)?.name ?? null) : null,
      rows: s.rows.filter((r) => !q.departmentId || r.departmentId === q.departmentId).map(({ employeeId: _e, departmentId: _d, userId: _u, ...r }) => r),
      closedAt: kept ? kept.closed_at.toISOString() : null,
    };
  }

  private async build(c: PoolClient, orgId: string, q: Pick<TimesheetQuery, 'month' | 'departmentId'>): Promise<StoredSheet> {
    const dates = monthDates(q.month);
    const from = localDayRange(dates[0]!).from;
    const to = localDayRange(dates[dates.length - 1]!).to;
    const org = (await c.query('SELECT name FROM organizations WHERE id = $1', [orgId])).rows[0];
    const departments = (await c.query('SELECT id, name FROM departments ORDER BY lower(name), id')).rows.map((r) => ({ id: r.id as string, name: r.name as string }));
    const departmentName = q.departmentId ? (departments.find((d) => d.id === q.departmentId)?.name ?? null) : null;

    const emps = (
      await c.query(
        `SELECT e.id, COALESCE(NULLIF(u.display_name, ''), e.display_name) AS name, d.name AS department, e.schedule_id, e.department_id, (${HIRED_ON})::text AS hired_on, e.ended_on::text AS ended_on, e.breaks
         FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id LEFT JOIN departments d ON d.id = e.department_id
         -- A person who left stays in the months they worked; an erased one is in none.
         WHERE (CASE WHEN e.ended_on IS NULL THEN e.active ELSE e.ended_on >= $2::date END) AND u.erased_at IS NULL AND ($1::uuid IS NULL OR e.department_id = $1::uuid)
         ORDER BY lower(COALESCE(NULLIF(u.display_name, ''), e.display_name)), e.id`,
        [q.departmentId, dates[0]!],
      )
    ).rows;

    const book = await loadPlans(c, emps.map((e) => ({ id: e.id, scheduleId: e.schedule_id, departmentId: e.department_id })), dates[0]!, dates[dates.length - 1]!);
    // An arrival can fall on the next date (late to a night shift) or on the previous one (early to a shift that starts at midnight).
    const eventsFrom = localDayRange(addDays(dates[0]!, -1)).from;
    const eventsTo = localDayRange(nextDate(dates[dates.length - 1]!)).to;
    const events = new Map<string, DayEvent[]>();
    for (const r of (
      await c.query(
        // Approved corrections are separate records (originals stay untouched); they count like check-ins.
        "SELECT employee_id, at FROM attendance_checkins WHERE kind = 'in' AND at >= $1 AND at < $2 AND status <> 'rejected' UNION ALL SELECT employee_id, at FROM attendance_corrections WHERE kind = 'in' AND at >= $1 AND at < $2 ORDER BY at",
        [eventsFrom, eventsTo],
      )
    ).rows) {
      const list = events.get(r.employee_id) ?? [];
      list.push({ at: r.at });
      events.set(r.employee_id, list);
    }

    // Approved absence requests, expanded to the local dates they cover. Corrections are not applied (see the report).
    const absences = new Map<string, { code: string; name: string }>();
    const absenceRows = await c.query(
      `SELECT r.employee_id, r.from_at, r.to_at, t.name AS type_name
       FROM attendance_requests r LEFT JOIN attendance_absence_types t ON t.id = r.absence_type_id
       WHERE r.type = 'absence' AND r.state = 'approved' AND r.from_at < $2 AND r.to_at >= $1`,
      [from, to],
    );
    for (const r of absenceRows.rows) {
      const code = r.type_name ? String(r.type_name).slice(0, 3).toUpperCase() : 'ABS';
      const last = localTime(r.to_at).date;
      for (let d = localTime(r.from_at).date; d <= last; d = nextDate(d)) absences.set(`${r.employee_id}|${d}`, { code, name: r.type_name ? String(r.type_name) : '' });
    }

    const now = new Date();
    const today = localTime(now).date;
    const rows: StoredRow[] = emps.map((e) => {
      const evs = events.get(e.id) ?? [];
      const row: StoredRow = { employeeId: e.id, departmentId: e.department_id ?? null, employee: e.name, department: e.department ?? '', cells: [], leaves: {}, workedDays: 0, lateMinutes: 0, absentDays: 0, workedHours: 0, plannedHours: 0, nightHours: 0, holidayHours: 0, leaveDays: 0 };
      const sum = { planned: 0, worked: 0, night: 0, holiday: 0 };
      for (const date of dates) {
        const s = dayStatusAt(evs, book.ctx(e.id, date), now);
        const absence = absences.get(`${e.id}|${date}`);
        const cell = dayCell(s.state, date, today, absence?.code, e.hired_on ?? null, e.ended_on ?? null, e.breaks ?? []);
        row.cells.push(cell.code);
        if (cell.leave && absence?.name) row.leaves[Number(date.slice(8))] = absence.name;
        if (!cell.counted) continue; // before the hire date or after the last working day: nothing of this day counts
        if (s.firstIn) row.workedDays += 1;
        if (cell.absent) row.absentDays += 1;
        if (cell.leave) row.leaveDays += 1;
        row.lateMinutes += s.lateMinutes;
        const h = dayHours(s, book.settings.nightStart, book.settings.nightEnd);
        for (const k of Object.keys(sum) as Array<keyof typeof sum>) sum[k] += h[k];
      }
      const hours = (min: number) => Math.round((min / 60) * 100) / 100;
      row.workedHours = hours(sum.worked);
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
