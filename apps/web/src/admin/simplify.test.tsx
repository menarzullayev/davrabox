// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AdminClient } from './client';
import { GROUPS } from './AdminApp';
import { ApiError } from '../http';
import { t } from '../i18n';
import { Overview } from './Overview';
import { AdminCtx } from './ui';

beforeAll(() => {
  // jsdom has no modal dialogs (see modal.test.tsx).
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

const OVERVIEW = { org: { name: 'Namuna MChJ', slug: 'namuna' }, users: 8, seatsLimit: 25, meetingsLast30d: 42, liveMeetings: 2, pendingInvitations: 0, kmsStatus: null, failedWebhooks7d: 0 };

const person = (employeeId: string, name: string, departmentId: string, lateMinutes = 0) => ({ employeeId, name, department: departmentId === 'd1' ? 'Savdo' : 'Ombor', departmentId, firstIn: null, lateMinutes });
const counts = { expected: 1, present: 1, late: 0, absent: 0, onAbsence: 0, remote: 0 };
const TODAY = {
  date: '2026-12-25',
  totals: { ...counts, expected: 2, present: 2, late: 1 },
  departments: [{ departmentId: 'd1', name: 'Savdo', ...counts }, { departmentId: 'd2', name: 'Ombor', ...counts, late: 1 }],
  lists: { present: [person('e1', 'Ali Valiyev', 'd1')], late: [person('e2', 'Olim Salimov', 'd2', 12)], notArrived: [], absent: [], remote: [] },
};

function renderOverview(over: Record<string, unknown> = {}) {
  const client = { overview: async () => OVERVIEW, today: async () => TODAY, listDepartments: async () => [{ id: 'd1', name: 'Savdo' }], ...over } as unknown as AdminClient;
  return render(
    <AdminCtx.Provider value={{ client, lang: 'uz', report: () => 'admErrGeneric', me: undefined } as never}>
      <Overview />
    </AdminCtx.Provider>,
  );
}

describe('admin, simpler for a manager (2026-12-09)', () => {
  it('the overview names the organization without its technical slug', async () => {
    renderOverview();
    await waitFor(() => expect(screen.getByTestId('ov-org').textContent).toContain('Namuna MChJ'));
    expect(screen.getByTestId('ov-org').textContent).not.toContain('namuna');
  });

  it('coming back to the tab after more than a minute loads the numbers again', async () => {
    const today = vi.fn(async () => TODAY);
    renderOverview({ today });
    await screen.findByTestId('ov-totals');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(today).toHaveBeenCalledTimes(1);
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(today).toHaveBeenCalledTimes(2));
    now.mockRestore();
  });

  it('the admin panel is about today: departments first, a number or a department opens its people', async () => {
    renderOverview();
    fireEvent.click(await screen.findByRole('button', { name: 'Ombor' }));
    expect(screen.getByText('Olim Salimov')).toBeTruthy();
    expect(screen.queryByText('Ali Valiyev')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t('uz', 'tsAllDepartments') }));
    expect(screen.getByText('Ali Valiyev')).toBeTruthy();
    fireEvent.click(screen.getByTestId('day-late'));
    expect(screen.queryByText('Ali Valiyev')).toBeNull();
  });

  it('somebody already on SamMeet: found by the exact login, asked, and never added at once', async () => {
    const inviteAccount = vi.fn(async () => ({ invitation: {} }));
    const findAccount = vi.fn(async (key: string) => {
      if (key !== 'ali.valiyev') throw new ApiError(404, '', 'no_such_account');
      return { name: 'Ali V.', member: false };
    });
    renderOverview({ findAccount, inviteAccount });
    fireEvent.click(await screen.findByTestId('add-user'));
    fireEvent.click(screen.getByTestId('account-open'));
    const key = screen.getByTestId('acc-key');
    fireEvent.change(key, { target: { value: 'ali.val' } });
    fireEvent.click(screen.getByTestId('acc-find'));
    expect(await screen.findByText(t('uz', 'admAccNone'))).toBeTruthy();
    fireEvent.change(key, { target: { value: ' Ali.Valiyev ' } });
    fireEvent.click(screen.getByTestId('acc-find'));
    expect((await screen.findByTestId('acc-found')).textContent).toContain('Ali V.');
    expect(inviteAccount).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('acc-dept'));
    fireEvent.click(await screen.findByRole('option', { name: 'Savdo' }));
    fireEvent.click(screen.getByTestId('acc-ask'));
    expect(await screen.findByText(t('uz', 'admAccAsked').replace('{name}', 'Ali V.'))).toBeTruthy();
    expect(inviteAccount).toHaveBeenCalledWith({ key: 'ali.valiyev', departmentId: 'd1' });
  });

  it('a member is not asked again', async () => {
    const inviteAccount = vi.fn();
    renderOverview({ findAccount: async () => ({ name: 'Ali V.', member: true }), inviteAccount });
    fireEvent.click(await screen.findByTestId('add-user'));
    fireEvent.click(screen.getByTestId('account-open'));
    fireEvent.change(screen.getByTestId('acc-key'), { target: { value: 'ali.valiyev' } });
    fireEvent.click(screen.getByTestId('acc-find'));
    expect(await screen.findByText(t('uz', 'admAccMember'))).toBeTruthy();
    expect((screen.getByTestId('acc-ask') as HTMLButtonElement).disabled).toBe(true);
  });

  it('keys and connected systems wait in the last menu group', () => {
    expect([...GROUPS[GROUPS.length - 1]!.sections]).toEqual(['integrations', 'encryption', 'assistant']);
    expect([...GROUPS[0]!.sections]).toEqual(['overview', 'settings', 'audit']);
  });
});
