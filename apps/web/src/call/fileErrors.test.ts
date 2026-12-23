import { describe, expect, it } from 'vitest';
import { fileErrorKey } from './fileErrors';

describe('fileErrorKey (decision 51)', () => {
  it('says "unavailable" when the antivirus is down, not "rejected"', () => {
    expect(fileErrorKey('antivirus is unavailable, the file was not stored')).toBe('errFileScanDown');
  });
  it('says "rejected" only when the antivirus really refused the file', () => {
    expect(fileErrorKey('the file was rejected by the antivirus')).toBe('errFileVirus');
  });
  it.each([
    ['file sharing is not configured', 'errFilesOff'],
    ['file sending is turned off in this meeting', 'clFilesOff'],
    ['file sharing is turned off in end-to-end encrypted meetings', 'e2eeNoFiles'],
    ['this file type is not allowed', 'errFileType'],
    ['file too large', 'errFileSize'],
    ['something else', 'errGeneric'],
    ['', 'errGeneric'],
  ])('maps "%s" to %s', (detail, key) => expect(fileErrorKey(detail)).toBe(key));
});
