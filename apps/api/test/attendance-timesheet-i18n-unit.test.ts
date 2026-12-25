import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { employedOn } from '../src/attendance/schedule.js';
import { dayCell, daySign, parseTimesheetQuery, TIMESHEET_LABELS, TIMESHEET_LANGS, toCsv, toPdf, toXlsx, type Timesheet } from '../src/attendance/timesheet.service.js';

// Unit (no database): the export files speak the requester's language; the data and the day codes do not change.
const sheet: Timesheet = {
  organization: 'Acme',
  departmentName: null,
  month: '2026-03',
  generatedAt: '2026-04-01T00:00:00.000Z',
  days: [1, 2],
  rows: [{ employee: 'Ali', department: 'Sotuv', cells: ['P', 'A'], leaves: {}, workedDays: 1, lateMinutes: 0, absentDays: 1, workedHours: 8, plannedHours: 16, nightHours: 0, holidayHours: 0, leaveDays: 0 }],
  departments: [],
};

describe('timesheet labels', () => {
  it('every language has the same shape: 8 total columns and a page label with both numbers', () => {
    for (const l of TIMESHEET_LANGS) {
      expect(TIMESHEET_LABELS[l].totals).toHaveLength(8);
      expect(TIMESHEET_LABELS[l].page).toContain('{p}');
      expect(TIMESHEET_LABELS[l].page).toContain('{n}');
    }
  });

  it('parses lang, defaults to English and refuses an unknown one', () => {
    expect(parseTimesheetQuery('2026-03', 'csv', undefined).lang).toBe('en');
    expect(parseTimesheetQuery('2026-03', 'json', undefined, 'uz')).toEqual({ month: '2026-03', format: 'json', departmentId: null, lang: 'uz' });
    expect(() => parseTimesheetQuery('2026-03', 'csv', undefined, 'de')).toThrow(/lang/);
  });

  it('CSV headers follow the language, the row stays the same', () => {
    const uz = toCsv(sheet, 'uz');
    expect(uz).toContain('Xodim,Bo‘lim,1,2,Kelgan kunlar');
    expect(uz.startsWith('\uFEFFTashkilot,Acme')).toBe(true);
    expect(toCsv(sheet, 'ru')).toContain('Сотрудник,Отдел,1,2,"Явки, дн"');
    expect(toCsv(sheet)).toContain('Employee,Department,1,2,Days at work');
    const row = (csv: string) => csv.split('\r\n').find((x) => x.startsWith('Ali,'));
    expect(row(uz)).toBe('Ali,Sotuv,P,A,1,0,1,0,8,16,0,0');
    expect(row(toCsv(sheet, 'ru'))).toBe(row(uz));
  });

  it('XLSX sheet name is localised', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await toXlsx(sheet, 'uz')) as unknown as ArrayBuffer);
    expect(wb.worksheets[0]!.name).toBe('Tabel');
  });

  it('the Excel file: local time, whole names and headings, one landscape page across', async () => {
    const name = 'Константин Владимирович Белоусов-Кравченко';
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await toXlsx({ ...sheet, rows: [{ ...sheet.rows[0]!, employee: name }] }, 'uz')) as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    expect(ws.getCell('B3').value).toBe('01.04.2026 05:00'); // Tashkent, not the server's UTC
    expect(ws.getColumn(1).width).toBeGreaterThan(name.length);
    TIMESHEET_LABELS.uz.totals.forEach((label, i) => expect(ws.getColumn(5 + i).width).toBeGreaterThan(label.length));
    expect(ws.pageSetup).toMatchObject({ orientation: 'landscape', fitToWidth: 1, fitToHeight: 0, printTitlesRow: '5:5' });
    expect((await toPdf(sheet, 'uz')).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('the Excel file has signs instead of codes, the colours, and the kind of absence as a note', async () => {
    const month: Timesheet = { ...sheet, days: [1, 2, 3, 4, 5, 6], rows: [{ ...sheet.rows[0]!, cells: ['P', 'L', 'A', 'MEH', '-', ''], leaves: { 4: 'Mehnat ta’tili' } }] };
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await toXlsx(month, 'uz')) as unknown as ArrayBuffer);
    const row = wb.worksheets[0]!.getRow(6);
    expect([3, 4, 5, 6, 7, 8].map((c) => row.getCell(c).value)).toEqual(['✓', 'K', '✕', 'T', null, null]);
    expect(JSON.stringify(row.getCell(6).note)).toContain('Mehnat ta’tili');
    const filled = (c: number) => (row.getCell(c).fill as { pattern?: string } | undefined)?.pattern === 'solid';
    expect([3, 4, 5, 6, 7, 8].map(filled)).toEqual([false, true, true, true, true, false]); // a day off is grey, a day to come is empty
    expect(row.getCell(9).value).toBe(1); // the totals stay where they were
    expect(daySign('L', 'ru')).toBe('О');
    expect(daySign('MEH', 'en')).toBe('E');
  });
});

describe('timesheet day cells', () => {
  it('a working day still ahead is empty and not counted as absent (found by the attendance e2e)', () => {
    expect(dayCell('absent', '2026-12-29', '2026-12-22', undefined)).toEqual({ code: '', absent: false, leave: false, counted: true });
    expect(dayCell('absent', '2026-12-22', '2026-12-22', undefined)).toEqual({ code: 'A', absent: true, leave: false, counted: true }); // today counts
    expect(dayCell('waiting', '2026-12-22', '2026-12-22', undefined)).toEqual({ code: '', absent: false, leave: false, counted: true }); // the start is still ahead
    expect(dayCell('waiting', '2026-12-22', '2026-12-22', 'VAC').leave).toBe(true);
    expect(dayCell('absent', '2026-12-15', '2026-12-22', undefined)).toEqual({ code: 'A', absent: true, leave: false, counted: true });
  });
  it('approved leave keeps its type code, also ahead; other states keep their code', () => {
    expect(dayCell('absent', '2026-12-29', '2026-12-22', 'VAC')).toEqual({ code: 'VAC', absent: false, leave: true, counted: true });
    expect(dayCell('present', '2026-12-22', '2026-12-22', undefined)).toEqual({ code: 'P', absent: false, leave: false, counted: true });
    expect(dayCell('day_off', '2026-12-29', '2026-12-22', undefined).code).toBe('-');
  });
});

describe('hire date cut-off', () => {
  it('a day before the hire date is empty and counts nothing, whatever the state (owner decision 2026-12-22)', () => {
    expect(dayCell('absent', '2026-12-01', '2026-12-22', undefined, '2026-12-10')).toEqual({ code: '', absent: false, leave: false, counted: false });
    expect(dayCell('present', '2026-12-09', '2026-12-22', undefined, '2026-12-10')).toEqual({ code: '', absent: false, leave: false, counted: false });
    expect(dayCell('absent', '2026-12-01', '2026-12-22', 'VAC', '2026-12-10').code).toBe('');
  });
  it('from the hire date on, and without one, days count as before', () => {
    expect(dayCell('absent', '2026-12-10', '2026-12-22', undefined, '2026-12-10')).toEqual({ code: 'A', absent: true, leave: false, counted: true });
    expect(dayCell('absent', '2026-12-01', '2026-12-22', undefined, null)).toEqual({ code: 'A', absent: true, leave: false, counted: true });
    expect(employedOn(null, '1999-01-01')).toBe(true);
    expect(employedOn('2026-12-10', '2026-12-09')).toBe(false);
    expect(employedOn('2026-12-10', '2026-12-10')).toBe(true);
  });
});
