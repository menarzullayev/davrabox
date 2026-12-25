// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../http';
import { setPicker } from '../ui/testing';
import type { HrClient, HrOrder } from './hrApi';
import { OrdersView } from './OrdersView';

afterEach(cleanup);
const order = (o: Partial<HrOrder> = {}): HrOrder => ({ id: 'o1', number: '7', date: '2026-12-20', kind: 'leave', employeeId: 'e1', employee: 'Dilnoza', department: 'Sales', from: '2026-12-21', to: '2026-12-25', body: 'By request', inTimesheet: true, absence: 'Annual', by: 'Boss', cancelledAt: null, ...o });
function show(o: Record<string, unknown> = {}) {
  const client = {
    orders: vi.fn(async () => ({ organization: 'Acme LLC', nextNumber: '8', employees: [{ id: 'e1', name: 'Dilnoza' }, { id: 'e2', name: 'Bobur' }], absenceTypes: [{ id: 'a1', name: 'Annual' }], items: [order(), order({ id: 'o2', number: '6', kind: 'hire', employee: 'Bobur', inTimesheet: false })] })),
    createOrder: vi.fn(async () => ({ id: 'n' })),
    cancelOrder: vi.fn(async () => ({ id: 'o1' })),
    ...o,
  };
  render(<OrdersView client={client as unknown as HrClient} lang="en" />);
  return client;
}
const pick = (testId: string, name: string) => {
  fireEvent.click(screen.getByTestId(testId));
  fireEvent.click(screen.getByRole('option', { name }));
};

describe('HR orders', () => {
  it('lists the year and finds an order by employee', async () => {
    show();
    expect(await screen.findAllByTestId('order-row')).toHaveLength(2);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bob' } });
    expect(screen.getAllByTestId('order-row')).toHaveLength(1);
  });
  it('a leave order carries its days and the timesheet mark; the next number is filled in', async () => {
    const c = show();
    await screen.findAllByTestId('order-row');
    fireEvent.click(screen.getByTestId('order-add'));
    expect((screen.getByTestId('order-save') as HTMLButtonElement).disabled).toBe(true);
    pick('order-employee', 'Bobur');
    setPicker(screen.getByTestId('order-date'), '2026-12-25');
    setPicker(screen.getByTestId('order-from'), '2026-12-28');
    setPicker(screen.getByTestId('order-to'), '2026-12-30');
    pick('order-absence', 'Annual');
    fireEvent.click(screen.getByTestId('order-save'));
    await waitFor(() => expect(c.createOrder).toHaveBeenCalledWith({ number: '8', date: '2026-12-25', kind: 'leave', employeeId: 'e2', from: '2026-12-28', to: '2026-12-30', body: '', absenceTypeId: 'a1' }));
  });
  it('says why an order was refused and keeps what was typed', async () => {
    show({ createOrder: vi.fn(async () => Promise.reject(new ApiError(409, 'x', 'number_taken'))) });
    await screen.findAllByTestId('order-row');
    fireEvent.click(screen.getByTestId('order-add'));
    pick('order-kind', 'Other');
    setPicker(screen.getByTestId('order-date'), '2026-12-25');
    fireEvent.click(screen.getByTestId('order-save'));
    expect(await screen.findByText(/already used this year/)).toBeTruthy();
    expect((screen.getByTestId('order-number') as HTMLInputElement).value).toBe('8');
  });
  it('opens an order as a document and cancels it after a question', async () => {
    const c = show();
    fireEvent.click((await screen.findAllByTestId('order-open'))[0]!);
    const doc = within(screen.getByTestId('order-doc'));
    for (const x of ['Acme LLC', 'ORDER No. 7', 'Dilnoza', 'By request']) expect(doc.getByText(x)).toBeTruthy();
    fireEvent.click(screen.getByTestId('order-revoke'));
    expect(c.cancelOrder).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('order-revoke-yes'));
    await waitFor(() => expect(c.cancelOrder).toHaveBeenCalledWith('o1'));
  });
});
