// A small Excel (.xlsx) writer for files made in the browser: one sheet, a bold frozen header row, column widths.
// Every text is written as text (never as a formula), so a value like "=1+1" stays harmless. No dependency: an .xlsx is a
// ZIP of a few XML files, stored without compression.

/** A Date becomes a real date cell (local time), so Excel can sort and filter by it. */
export type Cell = string | number | Date | null;
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const enc = new TextEncoder();
/** XML text; characters XML 1.0 forbids are dropped (they would make Excel refuse the file). */
// eslint-disable-next-line no-control-regex
const xml = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A, B … Z, AA … */
export function columnName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zip(files: Array<[string, string]>): Uint8Array {
  const parts: Uint8Array[] = [];
  const dir: Uint8Array[] = [];
  let at = 0;
  for (const [name, text] of files) {
    const n = enc.encode(name);
    const body = enc.encode(text);
    const common = new DataView(new ArrayBuffer(26)); // version … extra length: the same bytes in both headers
    common.setUint16(0, 20, true);
    common.setUint16(8, 0x21, true); // 1980-01-01, the earliest date ZIP knows
    common.setUint32(10, crc32(body), true);
    common.setUint32(14, body.length, true);
    common.setUint32(18, body.length, true);
    common.setUint16(22, n.length, true);
    const mid = new Uint8Array(common.buffer);
    parts.push(Uint8Array.of(0x50, 0x4b, 3, 4), mid, n, body);
    const tail = new DataView(new ArrayBuffer(14)); // comment, disk, attributes, offset
    tail.setUint32(10, at, true);
    dir.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), mid, new Uint8Array(tail.buffer), n);
    at += 30 + n.length + body.length;
  }
  const size = dir.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  const out = new Uint8Array(at + size + 22);
  let o = 0;
  for (const p of [...parts, ...dir, new Uint8Array(end.buffer)]) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org';

/** Excel's day number: days since 1899-12-30, in local time. */
const serial = (d: Date) => (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()) - Date.UTC(1899, 11, 30)) / 86_400_000;
const DATE_FORMAT = 'dd.mm.yyyy hh:mm:ss';

/** The bytes of a workbook with one sheet: `header` is the bold first row, which stays in view while scrolling. */
export function xlsxBytes(sheet: string, header: string[], rows: Cell[][]): Uint8Array {
  const widths = header.map((h, i) => Math.min(60, Math.max(10, h.length + 2, ...rows.slice(0, 500).map((r) => (r[i] instanceof Date ? DATE_FORMAT : String(r[i] ?? '')).length + 2))));
  const line = (r: Cell[], n: number, bold = false) =>
    `<row r="${n}">${r
      .map((v, i) => (v === null || v === '' ? '' : v instanceof Date ? `<c r="${columnName(i)}${n}" s="2"><v>${serial(v)}</v></c>` : typeof v === 'number' && Number.isFinite(v) ? `<c r="${columnName(i)}${n}"><v>${v}</v></c>` : `<c r="${columnName(i)}${n}" t="inlineStr"${bold ? ' s="1"' : ''}><is><t xml:space="preserve">${xml(String(v))}</t></is></c>`))
      .join('')}</row>`;
  // Excel's limits for a sheet name: 31 characters, none of []:*?/\
  const name = xml(sheet.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31).trim() || 'Sheet1');
  return zip([
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${XLSX_TYPE}.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${NS}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${HEAD}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="${DATE_FORMAT}"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`],
    ['xl/worksheets/sheet1.xml', `${HEAD}<worksheet xmlns="${NS}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${line(header, 1, true)}${rows.map((r, i) => line(r, i + 2)).join('')}</sheetData></worksheet>`],
  ]);
}

export function xlsxFile(sheet: string, header: string[], rows: Cell[][]): Blob {
  return new Blob([xlsxBytes(sheet, header, rows) as BlobPart], { type: XLSX_TYPE });
}
