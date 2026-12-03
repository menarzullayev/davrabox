import { describe, expect, it } from 'vitest';
import { detailsOf } from './DevicesPage';

const log = (level: string, message: string) => ({ level, message });

describe('detailsOf (why a connection check says Problem)', () => {
  it('keeps only warnings and errors, errors first, trimmed and without duplicates', () => {
    expect(detailsOf({ logs: [log('info', 'connected'), log('warning', '  low   bitrate '), log('error', 'camera denied'), log('warning', 'low bitrate')] })).toEqual(['camera denied', 'low bitrate']);
  });
  it('is empty for a clean check and caps long text and the number of lines', () => {
    expect(detailsOf({ logs: [log('info', 'ok'), log('debug', 'x')] })).toEqual([]);
    const many = detailsOf({ logs: Array.from({ length: 6 }, (_, i) => log('error', `e${i}`)) });
    expect(many).toHaveLength(3);
    expect(detailsOf({ logs: [log('error', 'x'.repeat(500))] })[0]).toHaveLength(200);
  });
});
