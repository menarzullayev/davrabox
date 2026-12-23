// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CheckinRecord, HrClient } from './hrApi';
import { RecordsView } from './RecordsView';

const rec = (id: string, over: Partial<CheckinRecord> = {}): CheckinRecord => ({ id, employeeId: 'e1', name: 'Ali', kind: 'in', at: '2026-12-21T04:05:00Z', scheduleStatus: 'late', outsideZone: false, zone: 'Main office', kiosk: null, distanceM: 4, hasPhoto: true, ...over });
beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});
afterEach(cleanup);
function show(over: Partial<Record<'records' | 'recordPhoto', unknown>> = {}) {
  const client = {
    records: vi.fn(async (f: { before?: string }) => ({ items: f.before ? [rec('b')] : [rec('a'), rec('n', { hasPhoto: false, kiosk: 'Door' })], more: !f.before, employees: f.before ? [] : [{ id: 'e1', name: 'Ali' }] })),
    recordPhoto: vi.fn(async () => new Blob(['x'])),
    ...over,
  };
  render(<RecordsView client={client as unknown as HrClient} lang="en" />);
  return client;
}

describe('check-in log', () => {
  it('lists the time, verdict and place of each check-in and opens a photo only when asked', async () => {
    const c = show();
    const rows = await screen.findAllByTestId('hr-rec');
    expect(rows[0]!.textContent).toMatch(/09:05.*Ali.*Arrived.*late.*Main office/);
    expect(rows[1]!.textContent).toMatch(/on the office tablet/);
    expect(screen.getAllByTestId('hr-rec-photo')).toHaveLength(1); // the record without a photo has no button
    expect(c.recordPhoto).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('hr-rec-photo'));
    expect((await screen.findByTestId('hr-photo-img')).getAttribute('src')).toBe('blob:x');
    expect(c.recordPhoto).toHaveBeenCalledWith('a');
  });
  it('loads the next page after the last row shown', async () => {
    const c = show();
    fireEvent.click(await screen.findByTestId('hr-rec-more'));
    await waitFor(() => expect(screen.getAllByTestId('hr-rec')).toHaveLength(3));
    expect(c.records).toHaveBeenLastCalledWith(expect.objectContaining({ before: 'n' }));
    expect(screen.queryByTestId('hr-rec-more')).toBeNull();
  });
  it('says so when a photo is gone, and when the list cannot be loaded', async () => {
    show({ recordPhoto: vi.fn(async () => Promise.reject(new Error('404'))) });
    fireEvent.click(await screen.findByTestId('hr-rec-photo'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/storage period is over/);
    cleanup();
    show({ records: vi.fn(async () => Promise.reject(new Error('x'))) });
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
