import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { detailsSchema, documentPatchSchema } from '../src/attendance/people-files.schema.js';
import { documentMime } from '../src/attendance/people-files.type.js';
import { emptyDetails, zipOf } from './people-files.fixtures.js';

const ftyp = (major: string, ...more: string[]) => {
  const b = Buffer.from(`\0\0\0\0ftyp${major}\0\0\0\0${more.join('')}`, 'latin1');
  b.writeUInt32BE(b.length, 0);
  return Buffer.concat([b, Buffer.alloc(40)]);
};
const ole = (stream: string) => Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(600), Buffer.from(stream, 'utf16le'), Buffer.alloc(80)]);
const TYPES = '[Content_Types].xml';

describe('what a document is, by its bytes', () => {
  it('knows the accepted kinds', async () => {
    expect(documentMime(Buffer.from('%PDF-1.7\n'))).toBe('application/pdf');
    expect(documentMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe('image/jpeg');
    expect(documentMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(documentMime(Buffer.from('RIFF\x10\0\0\0WEBPVP8 ', 'latin1'))).toBe('image/webp');
    expect(documentMime(ftyp('heic', 'mif1'))).toBe('image/heic');
    expect(documentMime(ftyp('mif1', 'mif1', 'heic'))).toBe('image/heic');
    expect(documentMime(ole('WordDocument'))).toBe('application/msword');
    expect(documentMime(zipOf([TYPES, 'word/document.xml']))).toMatch(/wordprocessingml/);
    const book = new ExcelJS.Workbook();
    book.addWorksheet('A').getCell('A1').value = 'x';
    expect(documentMime(Buffer.from(await book.xlsx.writeBuffer()))).toMatch(/spreadsheetml/);
  });

  it.each([
    ['nothing', Buffer.alloc(0)],
    ['text', Buffer.from('passport')],
    ['a web page', Buffer.from('<html><script>1</script>')],
    ['a program', Buffer.from('MZ\x90\0')],
    ['a PDF header that is not at the start', Buffer.from('MZ%PDF-1.7')],
    ['a video', ftyp('isom', 'mp42')],
    ['an AVIF picture', ftyp('avif', 'mif1')],
    ['another RIFF file', Buffer.from('RIFF\x10\0\0\0WAVEfmt ', 'latin1')],
    ['an old Excel file', ole('Workbook')],
    ['a plain ZIP', zipOf(['a.exe'])],
    ['a ZIP with one Word name', zipOf(['word/document.xml'])],
    ['a Word file with macros', zipOf([TYPES, 'word/document.xml', 'word/vbaProject.bin'])],
    ['a cut ZIP', zipOf([TYPES, 'word/document.xml']).subarray(0, 60)],
    ['a ZIP whose directory points outside', Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), Buffer.from('PK\x05\x06\0\0\0\0\x01\0\x01\0\xff\xff\xff\xff\xff\xff\xff\xff\0\0', 'latin1')])],
  ])('refuses %s', (_what, bytes) => {
    expect(documentMime(bytes)).toBeNull();
  });
});

describe('the details of a person', () => {
  it('accepts an empty form and real dates; refuses unknown, missing and too long values', () => {
    const ok = (over: object) => detailsSchema.safeParse({ ...emptyDetails, ...over }).success;
    expect(ok({})).toBe(true);
    expect(ok({ birthDate: '1968-02-29', awards: 'one\ntwo', work: [{ from: '2019', to: '', place: 'Shop' }] })).toBe(true);
    expect(ok({ salary: '1' })).toBe(false);
    expect(ok({ lastName: undefined })).toBe(false);
    expect(ok({ birthDate: '1990-02-30' })).toBe(false);
    expect(ok({ gender: 'x' })).toBe(false);
    expect(ok({ address: 'a'.repeat(301) })).toBe(false);
    expect(ok({ address: 'a\0b' })).toBe(false);
    expect(ok({ note: 'a'.repeat(4000) })).toBe(true);
    expect(ok({ work: Array(61).fill({ from: '', to: '', place: '' }) })).toBe(false);
    expect(ok({ relatives: [{ relation: 'ota', fullName: 'T', birth: '1950', job: '', address: '', phone: '1' }] })).toBe(false);
  });

  it('a document patch: any subset, an empty date clears it', () => {
    expect(documentPatchSchema.parse({ expiresOn: '' })).toEqual({ expiresOn: null });
    expect(documentPatchSchema.parse({ title: 'T', orderId: null })).toEqual({ title: 'T', orderId: null });
    expect(documentPatchSchema.safeParse({ name: 'x' }).success).toBe(false);
    expect(documentPatchSchema.safeParse({ kind: 'visa' }).success).toBe(false);
  });
});
