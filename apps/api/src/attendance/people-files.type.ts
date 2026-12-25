import { imageMime } from './attendance.service.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx']);
/** The name of the text stream in the directory of an old Word file; Excel, PowerPoint and installers share the container. */
const WORD_STREAM = Buffer.from('WordDocument', 'utf16le');
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

/** The entry names of a ZIP file from its central directory; null when it is damaged. */
function zipNames(b: Buffer): string[] | null {
  const end = b.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0 || end + 22 > b.length) return null;
  const names: string[] = [];
  let at = b.readUInt32LE(end + 16);
  for (let n = b.readUInt16LE(end + 10); n > 0; n--) {
    if (at + 46 > b.length || b.readUInt32LE(at) !== 0x02014b50) return null;
    const len = b.readUInt16LE(at + 28);
    names.push(b.toString('utf8', at + 46, at + 46 + len));
    at += 46 + len + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return names;
}

/** HEIC says so in its brands: iPhones write it as the main one, other programs as `mif1` with `heic` among the compatible ones. */
function isHeic(b: Buffer): boolean {
  if (b.length < 16 || b.toString('latin1', 4, 8) !== 'ftyp') return false;
  const end = Math.min(b.readUInt32BE(0), b.length, 256);
  for (let at = 8; at + 4 <= end; at += 4) if (at !== 12 && HEIC_BRANDS.has(b.toString('latin1', at, at + 4))) return true;
  return false;
}

/**
 * What a document really is, by its bytes (the name and the client's Content-Type are not trusted): PDF, JPEG, PNG, WEBP, HEIC, DOC,
 * DOCX or XLSX; null = anything else, an Office file with macros and a plain ZIP included.
 */
export function documentMime(b: Buffer): string | null {
  const image = imageMime(b);
  if (image) return image;
  if (b.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (isHeic(b)) return 'image/heic';
  if (b.subarray(0, 8).equals(OLE)) return b.includes(WORD_STREAM) ? 'application/msword' : null;
  if (b.toString('latin1', 0, 4) === 'PK\x03\x04') {
    const names = zipNames(b);
    if (!names?.includes('[Content_Types].xml') || names.some((n) => /vbaProject\.bin$/i.test(n))) return null;
    if (names.some((n) => /^word\/document\d*\.xml$/.test(n))) return DOCX;
    if (names.includes('xl/workbook.xml')) return XLSX;
  }
  return null;
}
