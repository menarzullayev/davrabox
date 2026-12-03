import { describe, expect, it } from 'vitest';
import { formatFileSize } from './fileSize';

describe('formatFileSize', () => {
  it.each([
    [0, '0 B'],
    [37, '37 B'],
    [1023, '1023 B'],
    [1024, '1.0 KB'],
    [2048, '2.0 KB'],
    [10239, '10.0 KB'],
    [10240, '10 KB'],
    [512 * 1024, '512 KB'],
    [1024 * 1024, '1.0 MB'],
    [5 * 1024 * 1024 + 300000, '5.3 MB'],
    [25 * 1024 * 1024, '25 MB'],
  ])('%d bytes is %s', (n, text) => expect(formatFileSize(n)).toBe(text));
  it('shows nothing for a missing or negative size', () => {
    expect(formatFileSize(Number.NaN)).toBe('');
    expect(formatFileSize(-1)).toBe('');
  });
});
