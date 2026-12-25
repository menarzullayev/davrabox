// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../http';
import { setPicker } from '../ui/testing';
import type { HrClient, HrOrder } from './hrApi';
import { OrdersView } from './OrdersView';

afterEach(() => {
  cleanup();
  delete (window as { Capacitor?: unknown }).Capacitor;
});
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
  it('a closed month is named, when an order is cancelled too', async () => {
    show({ cancelOrder: vi.fn(async () => Promise.reject(new ApiError(409, 'x', 'month_closed', { month: '2026-12' }))) });
    fireEvent.click((await screen.findAllByTestId('order-open'))[0]!);
    fireEvent.click(screen.getByTestId('order-revoke'));
    fireEvent.click(screen.getByTestId('order-revoke-yes'));
    expect(await screen.findByText(/timesheet of December 2026 is closed/)).toBeTruthy();
  });
  it('prints a copy that stands outside the dialog; the Android app, which cannot print, says where to', async () => {
    show();
    fireEvent.click((await screen.findAllByTestId('order-open'))[0]!);
    const paper = screen.getByTestId('order-paper');
    expect(paper.parentElement).toBe(document.body);
    expect(paper.textContent).toBe(screen.getByTestId('order-doc').textContent);
    cleanup();
    (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    show();
    fireEvent.click((await screen.findAllByTestId('order-open'))[0]!);
    expect(screen.queryByTestId('order-print')).toBeNull();
    expect(screen.getByText(/open it on a computer/)).toBeTruthy();
  });
  it('says that the end is before the start, and what the timesheet choice does', async () => {
    show();
    await screen.findAllByTestId('order-row');
    fireEvent.click(screen.getByTestId('order-add'));
    expect(screen.getByText(/stays in the list only/)).toBeTruthy();
    pick('order-absence', 'Annual');
    expect(screen.getByText(/leave the leave balance/)).toBeTruthy();
    setPicker(screen.getByTestId('order-to'), '2026-12-10');
    expect(screen.queryByText(/before the start/)).toBeNull();
    setPicker(screen.getByTestId('order-from'), '2026-12-20');
    expect(screen.getByText(/before the start/)).toBeTruthy();
  });
  it("a date in another year brings that year's number, never over a typed one", async () => {
    const next = new Date().getFullYear() + 1;
    const c = show({ orders: vi.fn(async (y: number) => ({ organization: 'Acme LLC', nextNumber: y === next ? '1' : '58', employees: [], absenceTypes: [], items: [order()] })) });
    await screen.findAllByTestId('order-row');
    fireEvent.click(screen.getByTestId('order-add'));
    const number = () => (screen.getByTestId('order-number') as HTMLInputElement).value;
    setPicker(screen.getByTestId('order-date'), `${next}-01-05`);
    await waitFor(() => expect(number()).toBe('1'));
    fireEvent.change(screen.getByTestId('order-number'), { target: { value: '9-K' } });
    const calls = c.orders.mock.calls.length;
    setPicker(screen.getByTestId('order-date'), `${next + 1}-01-05`);
    expect(number()).toBe('9-K');
    expect(c.orders.mock.calls.length).toBe(calls);
  });
  it('asks before it drops what was entered; an untouched form just closes', async () => {
    show();
    await screen.findAllByTestId('order-row');
    fireEvent.click(screen.getByTestId('order-add'));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('order-form')).toBeNull();
    fireEvent.click(screen.getByTestId('order-add'));
    pick('order-employee', 'Bobur');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByTestId('order-form')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByTestId('order-leave'));
    expect(screen.queryByTestId('order-form')).toBeNull();
  });
});
