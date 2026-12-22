import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { parseTimesheetQuery, TIMESHEET_LABELS, TIMESHEET_LANGS, toCsv, toXlsx, type Timesheet } from '../src/attendance/timesheet.service.js';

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
