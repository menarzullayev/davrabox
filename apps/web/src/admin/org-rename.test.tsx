// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AdminClient } from './client';
import { Overview } from './Overview';
import { AdminCtx } from './ui';

afterEach(cleanup);
beforeAll(() => {
  // jsdom has no modal dialogs (see modal.test.tsx).
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});

const OVERVIEW = { org: { name: 'Aziza Karimova jamoasi', slug: 'aziza' }, users: 1, seatsLimit: 10, meetingsLast30d: 0, liveMeetings: 0, pendingInvitations: 0, kmsStatus: null, failedWebhooks7d: 0 };

const TODAY = { date: '2026-12-25', totals: { expected: 2, present: 1, late: 1, absent: 1, onAbsence: 0, remote: 0 }, departments: [{ departmentId: 'd1', name: 'Savdo', expected: 2, present: 1, late: 1, absent: 1, onAbsence: 0, remote: 0 }], lists: { present: [], late: [], notArrived: [], absent: [], remote: [] } };

function setup(rename = vi.fn(async (name: string) => ({ name, slug: 'aziza' }))) {
  const client = { overview: async () => OVERVIEW, today: async () => TODAY, listDepartments: async () => [], renameOrganization: rename } as unknown as AdminClient;
  render(
    <AdminCtx.Provider value={{ client, lang: 'uz', report: () => 'admErrGeneric', me: undefined } as never}>
      <Overview />
    </AdminCtx.Provider>,
  );
  return rename;
}

describe('organization rename (owner decision 2026-12-16)', () => {
  it('the admin renames the organization from the overview: trimmed, shown at once and announced', async () => {
    const rename = setup();
    fireEvent.click(await screen.findByTestId('ov-org-rename'));
    fireEvent.change(screen.getByTestId('ov-org-name'), { target: { value: '  Acme   MChJ ' } });
    fireEvent.submit(screen.getByTestId('ov-org-save').closest('form')!);
    await waitFor(() => expect(screen.getByTestId('ov-org').textContent).toBe('Acme MChJ'));
    expect(rename).toHaveBeenCalledWith('Acme MChJ');
    expect(screen.getByRole('status').textContent).toContain('Acme MChJ');
  });

  it('an unchanged name closes without a request; a one-letter name is refused before the server', async () => {
    const rename = setup();
    fireEvent.click(await screen.findByTestId('ov-org-rename'));
    fireEvent.submit(screen.getByTestId('ov-org-save').closest('form')!);
    await waitFor(() => expect(screen.queryByTestId('ov-org-name')).toBeNull());
    fireEvent.click(screen.getByTestId('ov-org-rename'));
    fireEvent.change(screen.getByTestId('ov-org-name'), { target: { value: 'A' } });
    fireEvent.submit(screen.getByTestId('ov-org-save').closest('form')!);
    expect(await screen.findByText('Nom kamida 2 ta belgidan iborat bo‘lsin')).toBeTruthy();
    expect(rename).not.toHaveBeenCalled();
  });
});
