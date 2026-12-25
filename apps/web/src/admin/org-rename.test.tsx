// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AdminClient } from './client';
import { managedOrg, setManagedOrg } from '../platform/manage';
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

function setup(rename = vi.fn(async (name: string) => ({ name, slug: 'aziza' })), qc = new QueryClient()) {
  const client = { overview: async () => OVERVIEW, today: async () => TODAY, listDepartments: async () => [], attendance: { listSchedules: async () => ({ items: [], departments: [], defaultScheduleId: 's1' }), listZones: async () => ({ items: [{ id: 'z1' }] }), listEmployees: async () => ({ items: [{ photoCount: 1 }] }) }, renameOrganization: rename } as unknown as AdminClient;
  render(
    <QueryClientProvider client={qc}><AdminCtx.Provider value={{ client, lang: 'uz', report: () => 'admErrGeneric', me: undefined } as never}>
      <Overview todo={async () => ({ requests: 0, missing: 0, expiring: 0, letterhead: true })} />
    </AdminCtx.Provider></QueryClientProvider>,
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

  it('the new name reaches the side panel: the list of organisations is asked again, an opened organisation is renamed', async () => {
    history.replaceState({}, '', '/admin');
    setManagedOrg({ slug: 'aziza', name: 'Eski nom' });
    const qc = new QueryClient();
    qc.setQueryData(['orgs'], []);
    setup(undefined, qc);
    fireEvent.click(await screen.findByTestId('ov-org-rename'));
    fireEvent.change(screen.getByTestId('ov-org-name'), { target: { value: 'Acme MChJ' } });
    fireEvent.submit(screen.getByTestId('ov-org-save').closest('form')!);
    await waitFor(() => expect(qc.getQueryState(['orgs'])?.isInvalidated).toBe(true));
    expect(managedOrg()).toEqual({ slug: 'aziza', name: 'Acme MChJ' });
    expect(location.pathname).toBe('/admin');
    setManagedOrg(null);
    history.replaceState({}, '', '/');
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
