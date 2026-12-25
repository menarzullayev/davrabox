import ExcelJS from 'exceljs';
import { guardText } from './timesheet.service.js';

/** The cell that means "day off" in the roster template (a shift type name means that shift; an empty cell means "leave as it is"). */
export const OFF_TOKEN = 'OFF';
export const MAX_ROSTER_FILE_BYTES = 256 * 1024; // a 500-row month template is ~60 KB; small cap bounds in-memory unzip
export const MAX_ROSTER_ROWS = 500;
const MAX_UNPACKED_BYTES = 20 * 1024 * 1024;
const MAX_ERRORS = 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface RosterFileError {
  row: number;
  col: number;
  code: 'bad_file' | 'bad_header' | 'too_many_rows' | 'bad_employee_id' | 'duplicate_employee' | 'unknown_employee' | 'unknown_shift' | 'own_roster';
}
export interface RosterFileRow {
  row: number;
  employeeId: string;
  /** Non-empty cells only: col is the 1-based column of the sheet, text the trimmed content. */
  cells: Array<{ col: number; date: string; text: string }>;
}

/** What the archive says it unpacks to (its central directory); Infinity when it cannot be read. */
export function unpackedSize(zip: Buffer): number {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0 || end + 22 > zip.length) return Infinity;
  let total = 0;
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) return Infinity;
    total += zip.readUInt32LE(at + 24);
    at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return total;
}

/** Template: row 1 = employee_id, name, then one ISO date per day; one row per employee. */
export async function buildRosterXlsx(dates: string[], rows: Array<{ id: string; name: string; cells: string[] }>): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Roster');
  ws.addRow(['employee_id', 'name', ...dates]);
  for (const r of rows) ws.addRow([r.id, guardText(r.name), ...r.cells]);
  ws.getRow(1).font = { name: 'Calibri', size: 11, bold: true };
  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 1 }];
  ws.getColumn(1).width = 38;
  // Wide enough for the longest name and shift, so a filled neighbour cuts neither.
  const fit = (texts: string[], min: number, max: number) => Math.min(max, texts.reduce((n, x) => Math.max(n, x.length + 2), min));
  ws.getColumn(2).width = fit(rows.map((r) => r.name), 24, 60);
  for (let i = 0; i < dates.length; i++) ws.getColumn(3 + i).width = fit(rows.map((r) => r.cells[i] ?? ''), 12, 40);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Reads the template back. Structure errors are returned, never thrown; every employee row is returned for the caller to check. */
export async function parseRosterXlsx(file: Buffer, dates: string[]): Promise<{ errors: RosterFileError[]; rows: RosterFileRow[] }> {
  const errors: RosterFileError[] = [];
  const rows: RosterFileRow[] = [];
  if (unpackedSize(file) > MAX_UNPACKED_BYTES) return { errors: [{ row: 0, col: 0, code: 'bad_file' }], rows };
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(file as unknown as ArrayBuffer);
  } catch {
    return { errors: [{ row: 0, col: 0, code: 'bad_file' }], rows };
  }
  const ws = wb.worksheets[0];
  if (!ws) return { errors: [{ row: 0, col: 0, code: 'bad_file' }], rows };
  if (ws.rowCount > MAX_ROSTER_ROWS + 1) return { errors: [{ row: ws.rowCount, col: 0, code: 'too_many_rows' }], rows };
  const txt = (r: number, c: number) => ws.getRow(r).getCell(c).text.trim();
  if (txt(1, 1) !== 'employee_id') errors.push({ row: 1, col: 1, code: 'bad_header' });
  dates.forEach((d, i) => {
    if (txt(1, 3 + i) !== d) errors.push({ row: 1, col: 3 + i, code: 'bad_header' });
  });
  if (txt(1, 3 + dates.length) !== '') errors.push({ row: 1, col: 3 + dates.length, code: 'bad_header' }); // a column of another month
  if (errors.length) return { errors, rows };
  const seen = new Set<string>();
  for (let r = 2; r <= ws.rowCount; r++) {
    const cells = dates.map((date, i) => ({ col: 3 + i, date, text: txt(r, 3 + i) })).filter((c) => c.text !== '');
    const id = txt(r, 1).toLowerCase();
    if (!id && !cells.length) continue;
    if (!UUID_RE.test(id)) errors.push({ row: r, col: 1, code: 'bad_employee_id' });
    else if (seen.has(id)) errors.push({ row: r, col: 1, code: 'duplicate_employee' });
    else {
      seen.add(id);
      rows.push({ row: r, employeeId: id, cells });
    }
  }
  return { errors: errors.slice(0, MAX_ERRORS), rows };
}

export const capErrors = (e: RosterFileError[]): RosterFileError[] => e.slice(0, MAX_ERRORS);
