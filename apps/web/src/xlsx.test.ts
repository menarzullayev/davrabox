// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { columnName, xlsxBytes } from './xlsx';

/** Reads a stored (not compressed) ZIP through its central directory, as Excel does. */
function unzip(b: Uint8Array): Record<string, string> {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const text = new TextDecoder();
  const end = b.length - 22;
  expect(v.getUint32(end, true)).toBe(0x06054b50);
  const out: Record<string, string> = {};
  let at = v.getUint32(end + 16, true);
  for (let i = 0; i < v.getUint16(end + 10, true); i++) {
    expect(v.getUint32(at, true)).toBe(0x02014b50);
    const size = v.getUint32(at + 24, true);
    const n = v.getUint16(at + 28, true);
    const local = v.getUint32(at + 42, true);
    expect(v.getUint32(local, true)).toBe(0x04034b50);
    out[text.decode(b.subarray(at + 46, at + 46 + n))] = text.decode(b.subarray(local + 30 + n, local + 30 + n + size));
    at += 46 + n;
  }
  return out;
}

describe('xlsx', () => {
  it('names columns like Excel', () => {
    expect([0, 25, 26, 51, 52, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA']);
  });

  it('writes a Date as a date cell in local time', () => {
    const files = unzip(xlsxBytes('A', ['Vaqt'], [[new Date(2026, 11, 31, 12, 0, 0)]]));
    expect(files['xl/worksheets/sheet1.xml']).toContain('<c r="A2" s="2"><v>46387.5</v></c>');
    expect(files['xl/styles.xml']).toContain('formatCode="dd.mm.yyyy hh:mm:ss"');
  });

  it('writes text as text and numbers as numbers', () => {
    const files = unzip(xlsxBytes('So‘rovnoma: [1]', ['Ism', 'Son'], [['=1+1 <b> & "Дилноза"', 7], [null, 0], ['a\u0000b', 1]]));
    const sheet = files['xl/worksheets/sheet1.xml']!;
    expect(sheet).toContain('<c r="A2" t="inlineStr"><is><t xml:space="preserve">=1+1 &lt;b&gt; &amp; &quot;Дилноза&quot;</t></is></c><c r="B2"><v>7</v></c>');
    expect(sheet).toContain('<row r="3"><c r="B3"><v>0</v></c></row>');
    expect(sheet).toContain('>ab</t>');
    expect(sheet).not.toContain('<f>');
    expect(files['xl/workbook.xml']).toContain('name="So‘rovnoma   1"');
    for (const x of Object.values(files)) expect(new DOMParser().parseFromString(x, 'application/xml').querySelector('parsererror')).toBeNull();
  });
});
