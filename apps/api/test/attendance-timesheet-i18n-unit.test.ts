import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { employedOn } from '../src/attendance/schedule.js';
import { dayCell, parseTimesheetQuery, TIMESHEET_LABELS, TIMESHEET_LANGS, toCsv, toXlsx, type Timesheet } from '../src/attendance/timesheet.service.js';

// Unit (no database): the export files speak the requester's language; the data and the day codes do not change.
const sheet: Timesheet = {
  organization: 'Acme',
  departmentName: null,
  month: '2026-03',
  generatedAt: '2026-04-01T00:00:00.000Z',
  days: [1, 2],
  rows: [{ employee: 'Ali', department: 'Sotuv', cells: ['P', 'A'], workedHours: 8, lateMinutes: 0, absentDays: 1, overtimeHours: 0, plannedHours: 16, nightHours: 0, holidayHours: 0, leaveDays: 0 }],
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
    expect(uz).toContain('Xodim,Bo‘lim,1,2,Ishlangan soat');
    expect(uz.startsWith('\uFEFFTashkilot,Acme')).toBe(true);
    expect(toCsv(sheet, 'ru')).toContain('Сотрудник,Отдел,1,2,"Отработано, ч"');
    expect(toCsv(sheet)).toContain('Employee,Department,1,2,Worked hours');
    const row = (csv: string) => csv.split('\r\n').find((x) => x.startsWith('Ali,'));
    expect(row(uz)).toBe('Ali,Sotuv,P,A,8,0,1,0,16,0,0,0');
    expect(row(toCsv(sheet, 'ru'))).toBe(row(uz));
  });

  it('XLSX sheet name is localised', async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await toXlsx(sheet, 'uz')) as unknown as ArrayBuffer);
    expect(wb.worksheets[0]!.name).toBe('Tabel');
  });
});

describe('timesheet day cells', () => {
  it('a working day still ahead is empty and not counted as absent (found by the attendance e2e)', () => {
    expect(dayCell('absent', '2026-12-29', '2026-12-22', undefined)).toEqual({ code: '', absent: false, leave: false, counted: true });
    expect(dayCell('absent', '2026-12-22', '2026-12-22', undefined)).toEqual({ code: 'A', absent: true, leave: false, counted: true }); // today counts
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
