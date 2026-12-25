// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createQueryClient } from '../data/freshness';
import type { AdminClient } from './client';
import { Departments } from './Departments';
import { AdminCtx } from './ui';
import { Users } from './Users';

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
  history.replaceState({}, '', '/');
});

const user = { id: 'u1', email: '', login: 'dilnoza', displayName: 'Dilnoza Karimova', role: 'member', disabled: false, departmentId: null, createdAt: '2026-12-01T00:00:00Z', lastSeenAt: null };
const known: Record<string, unknown> = {
  listDepartments: [{ id: 'd1', name: 'Sales', userCount: 2 }],
  listUsers: { items: [user], next: null },
};
const client = new Proxy({}, { get: (_t, k: string) => async () => known[k] ?? { items: [], next: null } }) as unknown as AdminClient;
const show = (page: React.ReactNode) => render(<QueryClientProvider client={createQueryClient()}><AdminCtx.Provider value={{ client, lang: 'en', report: () => 'admErrGeneric', me: undefined } as never}>{page}</AdminCtx.Provider></QueryClientProvider>);

describe('employees and departments', () => {
  it('a department with people sends the administrator to the employees page', async () => {
    history.replaceState({}, '', '/hr/departments');
    show(<Departments />);
    fireEvent.click(await screen.findByTestId('row-more'));
    fireEvent.click(await screen.findByTestId('dept-delete'));
    const text = await screen.findByTestId('dept-not-empty');
    fireEvent.click(text.parentElement!.querySelector('.modal-actions button:last-child')!);
    expect(location.pathname).toBe('/hr/people');
  });
  it('blocking an employee without an email names them', async () => {
    show(<Users />);
    fireEvent.click(await screen.findByTestId('user-more'));
    fireEvent.click(await screen.findByTestId('user-toggle'));
    await waitFor(() => expect(screen.getByText(/Disable employee Dilnoza Karimova\?/)).toBeTruthy());
  });
});
