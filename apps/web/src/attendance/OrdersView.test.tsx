// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../http';
import { setPicker } from '../ui/testing';
import type { HrClient, HrOrder, OrderPerson, OrderTemplate } from './hrApi';
import { OrdersView } from './OrdersView';

afterEach(() => {
  cleanup();
  delete (window as { Capacitor?: unknown }).Capacitor;
});
const order = (o: Partial<HrOrder> = {}): HrOrder => ({ id: 'o1', number: '7', date: '2026-12-20', kind: 'leave', employeeId: 'e1', employee: 'Dilnoza', department: 'Sales', from: '2026-12-21', to: '2026-12-25', body: 'By request', title: '', templateId: null, signedDocumentId: null, inTimesheet: true, absence: 'Annual', by: 'Boss', cancelledAt: null, ...o });
const template = (id: string, kind: OrderTemplate['kind'], name: string, body: string): OrderTemplate => ({ id, kind, name, body, updatedAt: '2026-12-20T10:00:00Z' });
const TEMPLATES = [
  template('t1', 'hire', 'On hiring', 'Hire {Full name} as {Position} from {Start date}.\nSalary: {Salary}. Trial until {Trial end date}.\n{Organisation}, order {Order number}'),
  template('t2', 'leave', 'Annual leave', '{Full name}: {From} to {To}, {Number of days} days. {Grounds}'),
];
const person = (id: string, position = 'Accountant'): OrderPerson => ({ employee: { id, name: id === 'e1' ? 'Dilnoza' : 'Bobur', department: 'Sales', hiredOn: null }, details: { lastName: 'Testov', firstName: id === 'e1' ? 'Dilnoza' : 'Bobur', middleName: '', birthDate: '', position, passportNumber: '', pinfl: '', address: '' } });
const HEAD = { fullName: 'Acme Limited Liability Company', city: 'Tashkent', address: 'Main street 1', tin: '123', headName: 'B. Boss', headPosition: 'Director' };
function show(o: Record<string, unknown> = {}) {
  const client = {
    orders: vi.fn(async () => ({ organization: 'Acme LLC', nextNumber: '8', employees: [{ id: 'e1', name: 'Dilnoza' }, { id: 'e2', name: 'Bobur' }], absenceTypes: [{ id: 'a1', name: 'Annual' }], items: [order(), order({ id: 'o2', number: '6', kind: 'hire', employee: 'Bobur', inTimesheet: false })] })),
    orderTemplates: vi.fn(async () => ({ items: TEMPLATES })),
    orderPerson: vi.fn(async (id: string) => person(id)),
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
    await waitFor(() => expect(c.createOrder).toHaveBeenCalledWith({ number: '8', date: '2026-12-25', kind: 'leave', employeeId: 'e2', from: '2026-12-28', to: '2026-12-30', title: '', templateId: null, body: '', absenceTypeId: 'a1' }));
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
    for (const x of ['Acme LLC', 'ORDER No. 7', 'By request']) expect(doc.getByText(x)).toBeTruthy();
    expect(doc.getAllByText('Dilnoza')).toHaveLength(2); // the facts of an order without a title, and the line to sign on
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

const openForm = async () => {
  await screen.findAllByTestId('order-row');
  await waitFor(() => expect(screen.getByRole('tab', { name: 'Templates 2' })).toBeTruthy());
  fireEvent.click(screen.getByTestId('order-add'));
};
const labels = () => screen.queryAllByTestId('order-place').map((x) => document.querySelector(`label[for="${x.id}"]`)?.textContent ?? x.getAttribute('aria-label') ?? '');
const save = () => screen.getByTestId('order-save') as HTMLButtonElement;
const type = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });

describe('an order from a template', () => {
  it('asks only what is not known, names what is empty, and saves the finished text', async () => {
    const c = show();
    await openForm();
    pick('order-template', 'On hiring');
    expect(screen.queryByTestId('order-kind')).toBeNull();
    expect((screen.getByTestId('order-title') as HTMLInputElement).value).toBe('On hiring');
    expect(screen.getByTestId('order-left').textContent).toContain('Employee');
    pick('order-employee', 'Bobur');
    await waitFor(() => expect(screen.getByTestId('order-known').textContent).toContain('Accountant'));
    const questions = within(screen.getByTestId('order-questions'));
    expect(questions.getAllByTestId('order-place')).toHaveLength(3); // the start date, the salary and the end of the trial
    expect(screen.getByTestId('order-left').textContent).toMatch(/Start date, Salary, Trial end date$/);
    expect(save().disabled).toBe(true);
    setPicker(screen.getByTestId('order-date'), '2026-12-25');
    setPicker(screen.getByTestId('order-from'), '2026-12-28');
    const [salary, trial] = questions.getAllByTestId('order-place'); // the start date is the first working day now
    fireEvent.change(salary!, { target: { value: '5 {Position}' } });
    expect(trial!.getAttribute('data-mode')).toBe('date');
    setPicker(trial!, '2027-03-28');
    expect(screen.queryByTestId('order-left')).toBeNull();
    const body = 'Hire Testov Bobur as Accountant from Dec 28, 2026.\nSalary: 5 {Position}. Trial until Mar 28, 2027.\nAcme LLC, order 8';
    expect(screen.getByTestId('order-preview').textContent).toContain('Hire Testov Bobur as Accountant');
    fireEvent.click(save());
    await waitFor(() => expect(c.createOrder).toHaveBeenCalledWith({ number: '8', date: '2026-12-25', kind: 'hire', employeeId: 'e2', from: '2026-12-28', to: null, title: 'On hiring', templateId: 't1', body, absenceTypeId: null }));
  });
  it('drops a slow answer about the employee chosen before', async () => {
    const answer: Record<string, (p: OrderPerson) => void> = {};
    show({ orderPerson: vi.fn((id: string) => new Promise<OrderPerson>((r) => { answer[id] = r; })) });
    await openForm();
    pick('order-template', 'On hiring');
    pick('order-employee', 'Dilnoza');
    expect(labels()).not.toContain('Position'); // not asked while the answer is on its way
    pick('order-employee', 'Bobur');
    answer['e2']!(person('e2', 'Driver'));
    await waitFor(() => expect(screen.getByTestId('order-known').textContent).toContain('Driver'));
    answer['e1']!(person('e1', 'Accountant'));
    await Promise.resolve();
    await waitFor(() => expect(screen.getByTestId('order-known').textContent).toContain('Driver'));
    expect(screen.getByTestId('order-preview').textContent).not.toContain('Accountant');
  });
  it('asks for the details itself when they cannot be had, and forgets them with the employee', async () => {
    show({ orderPerson: vi.fn(async () => Promise.reject(new ApiError(500, 'x'))) });
    await openForm();
    pick('order-template', 'On hiring');
    pick('order-employee', 'Bobur');
    expect(await screen.findByText(/Could not get the employee/)).toBeTruthy();
    expect(screen.getByTestId('order-left').textContent).toContain('Position');
    fireEvent.change(within(screen.getByTestId('order-questions')).getAllByTestId('order-place')[0]!, { target: { value: 'Welder' } });
    expect(screen.getByTestId('order-preview').textContent).toContain('Welder');
    pick('order-employee', 'Dilnoza');
    await screen.findByText(/Could not get the employee/);
    expect(screen.getByTestId('order-preview').textContent).not.toContain('Welder');
  });
  it('a known value can be written over; emptied, it is asked for', async () => {
    show();
    await openForm();
    pick('order-template', 'On hiring');
    pick('order-employee', 'Bobur');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit: Position' }));
    const box = within(screen.getByTestId('order-known')).getByTestId('order-place') as HTMLInputElement;
    expect(box.value).toBe('Accountant');
    fireEvent.change(box, { target: { value: '' } });
    expect(screen.getByTestId('order-left').textContent).toContain('Position');
    fireEvent.change(box, { target: { value: 'Chief accountant' } });
    expect(screen.getByTestId('order-preview').textContent).toContain('as Chief accountant');
  });
  it('the text can be changed by hand; a later change of the details never overwrites it silently', async () => {
    const c = show();
    await openForm();
    pick('order-template', 'Annual leave');
    pick('order-employee', 'Bobur');
    setPicker(screen.getByTestId('order-date'), '2026-12-25');
    setPicker(screen.getByTestId('order-from'), '2026-12-28');
    setPicker(screen.getByTestId('order-to'), '2026-12-30');
    await waitFor(() => expect(screen.getByTestId('order-known').textContent).toContain('Number of days: 3'));
    fireEvent.change(within(screen.getByTestId('order-questions')).getByTestId('order-place'), { target: { value: 'Application' } });
    fireEvent.click(screen.getByTestId('order-edit-text'));
    const area = () => screen.getByTestId('order-text') as HTMLTextAreaElement;
    expect(area().value).toBe('Testov Bobur: Dec 28, 2026 to Dec 30, 2026, 3 days. Application');
    type('order-text', 'My own text');
    expect(save().disabled).toBe(false);
    setPicker(screen.getByTestId('order-to'), '2026-12-31');
    expect(area().value).toBe('My own text');
    expect(screen.getByText(/The text still has the old ones/)).toBeTruthy();
    expect(save().disabled).toBe(true);
    fireEvent.click(screen.getByTestId('order-refill'));
    expect(area().value).toBe('My own text'); // a question first
    fireEvent.click(screen.getByTestId('order-refill-yes'));
    expect(screen.queryByTestId('order-text')).toBeNull();
    fireEvent.click(screen.getByTestId('order-edit-text'));
    type('order-text', `${area().value} {Signature}`);
    expect(screen.getByTestId('order-left').textContent).toContain('Signature');
    type('order-text', 'Done by hand');
    setPicker(screen.getByTestId('order-to'), '2026-12-30');
    fireEvent.click(screen.getByTestId('order-keep-text'));
    fireEvent.click(save());
    await waitFor(() => expect(c.createOrder).toHaveBeenCalledWith(expect.objectContaining({ kind: 'leave', to: '2026-12-30', title: 'Annual leave', templateId: 't2', body: 'Done by hand' })));
  });
});

describe('the sheet and its signed copy', () => {
  const page = (o: Partial<HrOrder>) => vi.fn(async () => ({ organization: 'Acme LLC', letterhead: HEAD, nextNumber: '8', employees: [], absenceTypes: [], items: [order(o)] }));
  it('stands on the letterhead, with the title and the signatures', async () => {
    show({ orders: page({ title: 'On annual leave', body: 'I HEREBY ORDER:\nTo grant leave.' }) });
    fireEvent.click(await screen.findByTestId('order-open'));
    const doc = screen.getByTestId('order-doc');
    for (const x of ['Acme Limited Liability Company', 'Main street 1', 'TIN: 123', 'Tashkent', 'On annual leave', 'Director', 'B. Boss', 'To grant leave.']) expect(within(doc).getByText(x)).toBeTruthy();
    expect(doc.querySelector('dl')).toBeNull();
    expect(doc.querySelector('[data-verb]')?.textContent).toBe('I HEREBY ORDER:');
  });
  it('takes a scan and then offers it; a refused one says why', async () => {
    const addSignedOrder = vi.fn().mockRejectedValueOnce(new ApiError(415, 'x', 'bad_type')).mockResolvedValue('d9');
    const signedOrder = vi.fn(async () => Promise.reject(new ApiError(500, 'x')));
    show({ addSignedOrder, signedOrder, orders: page({}) });
    fireEvent.click(await screen.findByTestId('order-open'));
    const file = new File(['x'], 'scan.pdf');
    fireEvent.change(screen.getByTestId('order-signed-file'), { target: { files: [file] } });
    expect(await screen.findByText(/type of file is not accepted/)).toBeTruthy();
    fireEvent.change(screen.getByTestId('order-signed-file'), { target: { files: [file] } });
    fireEvent.click(await screen.findByTestId('order-signed-get'));
    expect(addSignedOrder).toHaveBeenLastCalledWith('e1', 'o1', file);
    expect(signedOrder).toHaveBeenCalledWith('e1', 'd9', '2026-12-20_7');
    expect(await screen.findByText(/Could not download/)).toBeTruthy();
  });
  it('an order about nobody has no place for a scan', async () => {
    show({ orders: page({ employeeId: null, employee: null }) });
    fireEvent.click(await screen.findByTestId('order-open'));
    expect(screen.queryByTestId('order-signed')).toBeNull();
  });
});

describe('order templates', () => {
  const openTab = async (o: Record<string, unknown> = {}) => {
    const c = show({ createTemplate: vi.fn(async () => ({ id: 'n' })), updateTemplate: vi.fn(async () => ({ id: 't1' })), deleteTemplate: vi.fn(async () => ({ id: 't1' })), ...o });
    await screen.findAllByTestId('order-row');
    fireEvent.click(screen.getByRole('tab', { name: /^Templates/ }));
    return c as typeof c & Record<'createTemplate' | 'updateTemplate' | 'deleteTemplate', ReturnType<typeof vi.fn>>;
  };
  it('writes a template: a known place at the cursor, what will be asked, and a broken brace', async () => {
    const c = await openTab();
    expect(screen.queryByTestId('order-add')).toBeNull(); // one main button for each tab
    fireEvent.click(screen.getByTestId('order-tpl-add'));
    type('order-tpl-name', 'Bonus');
    type('order-tpl-text', 'Pay  {Amount');
    expect(screen.getByText(/Line 1: “\{” is not closed/)).toBeTruthy();
    expect((screen.getByTestId('order-tpl-save') as HTMLButtonElement).disabled).toBe(true);
    type('order-tpl-text', 'Pay  {Amount}');
    const area = screen.getByTestId('order-tpl-text') as HTMLTextAreaElement;
    area.focus();
    fireEvent.focus(area);
    area.setSelectionRange(4, 4);
    fireEvent.click(screen.getByRole('button', { name: 'Full name' }));
    expect(area.value).toBe('Pay {Full name} {Amount}');
    expect(area.selectionStart).toBe(15);
    expect(screen.getByTestId('order-tpl-places').textContent).toMatch(/Filled automaticallyFull name.*Will be askedAmount/);
    fireEvent.click(screen.getByTestId('order-tpl-save'));
    await waitFor(() => expect(c.createTemplate).toHaveBeenCalledWith({ kind: 'hire', name: 'Bonus', body: 'Pay {Full name} {Amount}' }));
  });
  it('edits, and deletes after a question', async () => {
    const c = await openTab({ updateTemplate: vi.fn(async () => Promise.reject(new ApiError(409, 'x', 'name_taken'))) });
    fireEvent.click(screen.getAllByTestId('order-tpl-edit')[0]!);
    type('order-tpl-name', 'Annual leave');
    fireEvent.click(screen.getByTestId('order-tpl-save'));
    expect(await screen.findByText(/already a template with this name/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByTestId('order-tpl-leave'));
    fireEvent.click(screen.getAllByTestId('order-tpl-more')[0]!);
    fireEvent.click(screen.getByTestId('order-tpl-delete'));
    expect(c.deleteTemplate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('order-tpl-delete-yes'));
    await waitFor(() => expect(c.deleteTemplate).toHaveBeenCalledWith('t1'));
  });
  it('offers the samples that are not there yet', async () => {
    const c = await openTab();
    expect(screen.getByTestId('order-samples').textContent).toContain('(9)'); // "On hiring" is there
    fireEvent.click(screen.getByTestId('order-samples'));
    await waitFor(() => expect(c.createTemplate).toHaveBeenCalledTimes(9));
    await waitFor(() => expect(c.orderTemplates).toHaveBeenCalledTimes(2));
  });
  it('the letterhead keeps the list of required documents as it is now', async () => {
    const putHrSettings = vi.fn(async () => ({}));
    await openTab({
      orders: vi.fn(async () => ({ organization: 'Acme LLC', letterhead: HEAD, nextNumber: '8', employees: [], absenceTypes: [], items: [order()] })),
      hrSettings: vi.fn(async () => ({ ...HEAD, requiredDocs: ['passport', 'diploma'] })),
      putHrSettings,
    });
    fireEvent.click(screen.getByTestId('order-head-edit'));
    type('order-head-city', ' Samarkand ');
    fireEvent.click(screen.getByTestId('order-head-save'));
    await waitFor(() => expect(putHrSettings).toHaveBeenCalledWith({ ...HEAD, city: 'Samarkand', requiredDocs: ['passport', 'diploma'] }));
  });
});
