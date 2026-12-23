import type { Key } from '../i18n';

/**
 * Which message a failed file upload gets, from the server's English detail. "Antivirus is unavailable" and "rejected by the
 * antivirus" both mention the antivirus: the first must NOT be shown as "your file was rejected" (decision 51).
 */
export function fileErrorKey(detail: string): Key {
  if (/sending is turned off/i.test(detail)) return 'clFilesOff';
  if (/turned off in end-to-end/i.test(detail)) return 'e2eeNoFiles';
  if (/not configured/i.test(detail)) return 'errFilesOff';
  if (/antivirus is unavailable/i.test(detail)) return 'errFileScanDown';
  if (/antivirus/i.test(detail)) return 'errFileVirus';
  if (/type is not allowed/i.test(detail)) return 'errFileType';
  if (/too large/i.test(detail)) return 'errFileSize';
  return 'errGeneric';
}
