import { describe, expect, it } from 'vitest';
import { buildRosterXlsx, parseRosterXlsx, unpackedSize } from '../src/attendance/roster-xlsx.js';

describe('roster workbook', () => {
  const dates = ['2026-12-01', '2026-12-02'];
  it('reads its own template back', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const file = await buildRosterXlsx(dates, [{ id, name: 'Aziza', cells: ['Day', ''] }]);
    expect(unpackedSize(file)).toBeLessThan(200_000);
    expect(await parseRosterXlsx(file, dates)).toEqual({ errors: [], rows: [{ row: 2, employeeId: id, cells: [{ col: 3, date: dates[0], text: 'Day' }] }] });
  });
  it('refuses a small file that unpacks to a huge one before opening it', async () => {
    const file = await buildRosterXlsx(dates, []);
    const entry = file.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
    file.writeUInt32LE(500 * 1024 * 1024, entry + 24);
    expect(await parseRosterXlsx(file, dates)).toEqual({ errors: [{ row: 0, col: 0, code: 'bad_file' }], rows: [] });
    expect(unpackedSize(Buffer.from('not a zip'))).toBe(Infinity);
  });
});
