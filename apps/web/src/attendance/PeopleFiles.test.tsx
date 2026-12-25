// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../http';
import { pickOption } from '../ui/testing';
import type { CheckinClient } from './api';
import { fullDetails, type Doc, type FilesClient, type PeopleFilesItem, type PersonFileData } from './filesApi';
import type { HrClient } from './hrApi';
import { HrPage } from './HrPage';
import { yearsText } from './Obyektivka';
import { PeopleFiles } from './PeopleFiles';
import { MAX_BYTES } from './PersonDocs';

const saved = vi.hoisted(() => vi.fn());
vi.mock('../admin/download', () => ({ saveBlob: saved }));

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:photo');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  saved.mockReset();
  history.replaceState({}, '', '/');
  delete (window as { Capacitor?: unknown }).Capacitor;
});

const ymd = (days: number) => new Date(Date.now() + 5 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);
const doc = (o: Partial<Doc> = {}): Doc => ({ id: 'd1', kind: 'passport', title: '', name: 'scan.pdf', mime: 'application/pdf', size: 2048, number: '', issuedOn: null, expiresOn: null, orderId: null, createdAt: '2026-12-01T00:00:00Z', by: 'Boss', ...o });
const person = (o: Partial<PersonFileData> = {}): PersonFileData => ({ employee: { id: 'e1', name: 'Dilnoza', department: 'Sales', hiredOn: '2020-09-01', active: true }, details: null, version: 0, requiredDocs: ['passport', 'medical086'], documents: [], ...o });
const item = (name: string, o: Partial<PeopleFilesItem> = {}): PeopleFilesItem => ({ employeeId: name.toLowerCase(), userId: null, name, department: 'Sales', position: 'Clerk', active: true, hasDetails: true, documents: [], ...o });
const SETTINGS = { fullName: 'Acme LLC', city: 'Samarqand', address: 'A', tin: '1', headName: 'H', headPosition: 'P', requiredDocs: ['passport' as const, 'workbook' as const] };

function fake(o: Record<string, unknown> = {}) {
  return {
    people: vi.fn(async () => ({
      requiredDocs: ['passport', 'workbook'],
      items: [
        item('Full', { documents: [{ kind: 'passport', expiresOn: ymd(900) }, { kind: 'workbook', expiresOn: null }] }),
        item('Late', { department: 'IT', documents: [{ kind: 'passport', expiresOn: ymd(-3) }] }),
        item('Soon', { documents: [{ kind: 'passport', expiresOn: ymd(5) }, { kind: 'workbook', expiresOn: null }] }),
        item('Empty', { department: null, position: null, hasDetails: false }),
        item('Gone', { active: false }),
      ],
    })),
    person: vi.fn(async () => person()),
    saveDetails: vi.fn(async () => ({ version: 1 })),
    upload: vi.fn(async (_e: string, kind: Doc['kind'], f: File) => doc({ id: 'new', kind, name: f.name })),
    patch: vi.fn(async (_e: string, id: string, p: Partial<Doc>) => doc({ id, ...p })),
    download: vi.fn(async () => new Blob(['x'])),
    remove: vi.fn(async () => ({ id: 'd1' })),
    settings: vi.fn(async () => ({ ...SETTINGS })),
    saveSettings: vi.fn(async () => ({})),
    ...o,
  };
}
function show(o: Record<string, unknown> = {}, at = '', tab = '', lang: 'en' | 'uz' = 'en') {
  const client = fake(o);
  function Host() {
    const [where, setWhere] = useState([at, tab]);
    return <PeopleFiles lang={lang} person={where[0]!} tab={where[1]!} onOpen={(p, x = '') => setWhere([p, x])} client={client as unknown as FilesClient} />;
  }
  render(<Host />);
  return client;
}
const file = (name = 'pass.pdf', size = 10) => {
  const f = new File(['x'], name);
  Object.defineProperty(f, 'size', { value: size });
  return f;
};
const choose = (...files: File[]) => fireEvent.change(screen.getByTestId('doc-input'), { target: { files } });
const type = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });

describe('the list of employees and their documents', () => {
  const count = (id: string) => Number(screen.getByTestId(`files-${id}`).querySelector('strong')!.textContent);
  const names = () => screen.queryAllByTestId('files-open').map((b) => b.textContent);
  it('every number is exactly the rows it shows, also after a search and a department', async () => {
    show();
    await screen.findAllByTestId('files-row');
    const check = () => {
      for (const id of ['all', 'complete', 'missing', 'expiring']) {
        fireEvent.click(screen.getByTestId(`files-${id}`));
        expect(names()).toHaveLength(count(id));
      }
    };
    expect(['all', 'complete', 'missing', 'expiring'].map(count)).toEqual([4, 2, 2, 2]);
    check();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'it' } });
    expect(count('all')).toBe(1);
    check();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    pickOption('files-department', 'Sales');
    expect(['all', 'missing'].map(count)).toEqual([2, 0]);
    check();
  });
  it('names what is missing and what is out of date; people who left are one choice away', async () => {
    show();
    const rows = await screen.findAllByTestId('files-row');
    const late = rows.find((r) => r.textContent?.includes('Late'))!;
    expect(within(late).getByText('Missing: Employment record book')).toBeTruthy();
    expect(within(late).getByText('Expired: Passport or ID card')).toBeTruthy();
    expect(names()).not.toContain('Gone');
    pickOption('files-people', 'left');
    expect(names()).toEqual(['Gone']);
  });
  it('the required documents are saved with the rest of the settings as it is now', async () => {
    const settings = vi.fn(async () => ({ ...SETTINGS }));
    const c = show({ settings });
    await screen.findAllByTestId('files-row');
    fireEvent.click(screen.getByTestId('files-required'));
    fireEvent.click(await screen.findByTestId('required-workbook'));
    fireEvent.click(screen.getByTestId('required-diploma'));
    expect(screen.getByText(/only for the documents the law allows/)).toBeTruthy();
    settings.mockResolvedValue({ ...SETTINGS, city: 'Buxoro' });
    fireEvent.click(screen.getByTestId('required-save'));
    await waitFor(() => expect(c.saveSettings).toHaveBeenCalledWith({ ...SETTINGS, city: 'Buxoro', requiredDocs: ['passport', 'diploma'] }));
    await waitFor(() => expect(c.people).toHaveBeenCalledTimes(2));
  });
  it('opens a file and comes back to the same list', async () => {
    show();
    await screen.findAllByTestId('files-row');
    fireEvent.click(screen.getByTestId('files-missing'));
    fireEvent.click(screen.getAllByTestId('files-open')[0]!);
    expect(await screen.findByRole('heading', { name: 'Dilnoza' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('file-back'));
    await screen.findAllByTestId('files-row');
    expect(screen.getByTestId('files-missing').getAttribute('aria-pressed')).toBe('true');
  });
  it('the address names the employee and the tab; Back returns to the list', async () => {
    history.replaceState({}, '', '/hr/files');
    const client = fake();
    render(<HrPage lang="en" access={{ isEmployee: false, isManager: false, isAdmin: true, managedDepartments: [] }} hr={{} as HrClient} checkin={{} as CheckinClient} filesClient={client as unknown as FilesClient} />);
    fireEvent.click((await screen.findAllByTestId('files-open'))[0]!);
    expect(location.pathname).toBe('/hr/files/empty');
    fireEvent.click(await screen.findByRole('tab', { name: 'Personal details' }));
    expect(location.hash).toBe('#details');
    type('d-phone', '1');
    fireEvent.click(screen.getByTestId('file-back'));
    expect(location.pathname).toBe('/hr/files/empty'); // asks first
    fireEvent.click(screen.getByTestId('file-leave'));
    expect(location.pathname).toBe('/hr/files');
    expect((await screen.findAllByTestId('files-row')).length).toBe(4);
  });
  it('says that there is no such employee, and tries again after a failure', async () => {
    show({ person: vi.fn(async () => Promise.reject(new ApiError(404, ''))) }, 'x');
    expect(await screen.findByText('There is no such employee')).toBeTruthy();
    cleanup();
    show({ person: vi.fn(async () => Promise.reject(new Error('offline'))) }, 'x');
    expect(await screen.findByTestId('hr-retry')).toBeTruthy();
  });
});

describe('documents', () => {
  it('shows the required ones first with their state, and what form 086 is', async () => {
    show({ person: vi.fn(async () => person({ documents: [doc({ expiresOn: ymd(-1) }), doc({ id: 'd2', kind: 'diploma', title: 'Bachelor' })] })) }, 'e1');
    expect((await screen.findByTestId('need-passport')).textContent).toContain('Expired');
    const med = screen.getByTestId('need-medical086');
    expect(med.textContent).toContain('Medical certificate (form 086)');
    expect(med.textContent).toContain('A clinic issues this certificate');
    expect(med.textContent).toContain('Missing');
    expect(within(screen.getByTestId('docs-others')).getByText('Bachelor')).toBeTruthy();
  });
  it('uploads with the kind of the row, then its number and dates, then reloads', async () => {
    const c = show({}, 'e1');
    fireEvent.click(await screen.findByTestId('need-medical086-add'));
    const f = file('086.pdf');
    choose(f);
    type('doc-number', ' 12 ');
    type('doc-issued', '01.12.2026');
    type('doc-expires', '01.12.2027');
    fireEvent.click(screen.getByTestId('doc-save'));
    await waitFor(() => expect(c.person).toHaveBeenCalledTimes(2));
    expect(c.upload).toHaveBeenCalledWith('e1', 'medical086', f);
    expect(c.patch).toHaveBeenCalledWith('e1', 'new', { number: '12', issuedOn: '2026-12-01', expiresOn: '2027-12-01' });
    expect(screen.queryByTestId('doc-form')).toBeNull();
  });
  it('takes dropped files one after another', async () => {
    const c = show({}, 'e1');
    const zone = await screen.findByTestId('docs-drop');
    fireEvent.drop(zone, { dataTransfer: { types: ['Files'], files: [file('a.pdf'), file('b.pdf')] } });
    expect(screen.getByRole('dialog').textContent).toContain('1 more');
    fireEvent.click(screen.getByTestId('doc-save'));
    await waitFor(() => expect(screen.getByTestId('doc-form').textContent).toContain('b.pdf'));
    fireEvent.click(screen.getByTestId('doc-save'));
    await waitFor(() => expect(screen.queryByTestId('doc-form')).toBeNull());
    expect(c.upload.mock.calls.map((x) => x[2].name)).toEqual(['a.pdf', 'b.pdf']);
    expect(c.patch).not.toHaveBeenCalled();
  });
  it.each([
    [new ApiError(415, '', 'bad_type'), /not accepted/],
    [new ApiError(413, '', 'too_large'), /15 MB/],
    [new ApiError(422, '', 'infected'), /virus was found/],
    [new ApiError(503, '', 'scan_unavailable'), /cannot be checked right now/],
    [new ApiError(409, '', 'too_many'), /up to 100 documents/],
    [new TypeError('Failed to fetch'), /internet connection/],
  ])('says why a file was refused and keeps what was typed (%s)', async (error, text) => {
    const c = show({ upload: vi.fn(async () => Promise.reject(error)) }, 'e1');
    await screen.findByTestId('docs-drop');
    choose(file());
    type('doc-title', 'Mine');
    fireEvent.click(screen.getByTestId('doc-save'));
    expect(within(await screen.findByRole('alert')).getByText(text)).toBeTruthy();
    expect((screen.getByTestId('doc-title') as HTMLInputElement).value).toBe('Mine');
    expect(c.patch).not.toHaveBeenCalled();
  });
  it('does not send a file that is too large, empty or of another type', async () => {
    const c = show({}, 'e1');
    await screen.findByTestId('docs-drop');
    for (const f of [file('a.pdf', MAX_BYTES + 1), file('a.pdf', 0), file('a.exe')]) {
      choose(f);
      expect((screen.getByTestId('doc-save') as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    }
    expect(c.upload).not.toHaveBeenCalled();
  });
  it('a stored file is not sent twice when only its words failed', async () => {
    const patch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(doc({ id: 'new', title: 'Mine' }));
    const c = show({ patch }, 'e1');
    await screen.findByTestId('docs-drop');
    choose(file());
    type('doc-title', 'Mine');
    fireEvent.click(screen.getByTestId('doc-save'));
    expect(await screen.findByText(/The file is stored/)).toBeTruthy();
    fireEvent.click(screen.getByTestId('doc-save'));
    await waitFor(() => expect(screen.queryByTestId('doc-form')).toBeNull());
    expect(c.upload).toHaveBeenCalledTimes(1);
    expect(patch).toHaveBeenCalledTimes(2);
  });
  it('replacing stores the new file first and keeps the tie to the order; deleting asks', async () => {
    const calls: string[] = [];
    const c = show(
      {
        person: vi.fn(async () => person({ documents: [doc({ kind: 'signedOrder', orderId: 'o1', title: 'Order' })] })),
        upload: vi.fn(async () => (calls.push('upload'), doc({ id: 'new', kind: 'signedOrder' }))),
        patch: vi.fn(async () => (calls.push('patch'), doc({ id: 'new' }))),
        remove: vi.fn(async () => (calls.push('remove'), { id: 'd1' })),
      },
      'e1',
    );
    fireEvent.click(await screen.findByTestId('doc-more'));
    fireEvent.click(screen.getByTestId('doc-replace'));
    choose(file('b.pdf'));
    fireEvent.click(screen.getByTestId('doc-save'));
    await waitFor(() => expect(calls).toEqual(['upload', 'patch', 'remove']));
    expect(c.patch).toHaveBeenCalledWith('e1', 'new', { title: 'Order', orderId: 'o1' });
    await waitFor(() => expect(screen.queryByTestId('doc-form')).toBeNull());
    fireEvent.click(screen.getByTestId('doc-more'));
    fireEvent.click(screen.getByTestId('doc-delete'));
    expect(calls).toHaveLength(3);
    fireEvent.click(screen.getByTestId('doc-delete-yes'));
    await waitFor(() => expect(calls).toHaveLength(4));
  });
  it('editing sends only what changed and refuses an end before the start; downloading keeps the name', async () => {
    const c = show({ person: vi.fn(async () => person({ documents: [doc({ number: 'AA', issuedOn: '2020-01-01' })] })) }, 'e1');
    fireEvent.click(await screen.findByTestId('doc-download'));
    await waitFor(() => expect(saved).toHaveBeenCalledWith(expect.any(Blob), 'scan.pdf'));
    expect(saved.mock.calls[0]![0].type).toBe('application/pdf');
    fireEvent.click(screen.getByTestId('doc-more'));
    fireEvent.click(screen.getByTestId('doc-edit'));
    type('doc-expires', '01.01.2019');
    fireEvent.click(screen.getByTestId('doc-save'));
    expect(screen.getByText('It cannot expire before it was issued.')).toBeTruthy();
    type('doc-expires', '01.01.2030');
    fireEvent.click(screen.getByTestId('doc-save'));
    await waitFor(() => expect(c.patch).toHaveBeenCalledWith('e1', 'd1', { expiresOn: '2030-01-01' }));
    expect(c.upload).not.toHaveBeenCalled();
  });
  it('a phone gets a button for the camera', async () => {
    (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    show({}, 'e1');
    expect(await screen.findByTestId('doc-photo')).toBeTruthy();
    const camera = screen.getByTestId('doc-camera');
    expect(camera.getAttribute('capture')).toBe('environment');
    expect(camera.getAttribute('accept')).toBe('image/*');
  });
});

describe('personal details', () => {
  it('saves everything at once; an unusual number is only remarked on, a wrong date is not saved', async () => {
    const c = show({}, 'e1', 'details');
    await screen.findByTestId('d-pinfl');
    type('d-pinfl', '123');
    expect(screen.getByText(/usually has 14 digits/)).toBeTruthy();
    type('d-birthDate', '31.02.1990');
    fireEvent.click(screen.getByTestId('details-save'));
    expect(c.saveDetails).not.toHaveBeenCalled();
    expect(screen.getByText(/Correct the dates/)).toBeTruthy();
    type('d-birthDate', '28.02.1990');
    fireEvent.click(screen.getByTestId('work-add'));
    fireEvent.click(screen.getByTestId('work-add'));
    const places = () => screen.getAllByLabelText('Organisation and position') as HTMLInputElement[];
    fireEvent.change(places()[0]!, { target: { value: 'First' } });
    fireEvent.change(places()[1]!, { target: { value: 'Second' } });
    fireEvent.click(screen.getAllByTestId('work-down')[0]!);
    expect(places().map((p) => p.value)).toEqual(['Second', 'First']);
    fireEvent.click(screen.getAllByTestId('work-remove')[1]!);
    fireEvent.click(screen.getByTestId('details-save'));
    await screen.findByText('Saved');
    expect(c.saveDetails).toHaveBeenCalledWith('e1', 0, fullDetails({ pinfl: '123', birthDate: '1990-02-28', work: [{ from: '', to: '', place: 'Second' }] }));
  });
  it('somebody else saved meanwhile: nothing typed is lost, and the next save carries the new version', async () => {
    const before = fullDetails({ phone: '1', address: 'Old', position: 'Clerk' });
    const read = vi.fn().mockResolvedValueOnce(person({ details: before, version: 3 })).mockResolvedValue(person({ details: { ...before, address: 'Theirs', position: 'Chief' }, version: 4 }));
    const save = vi.fn().mockRejectedValueOnce(new ApiError(409, '', 'changed')).mockResolvedValue({ version: 5 });
    show({ person: read, saveDetails: save }, 'e1', 'details');
    await screen.findByTestId('d-phone');
    type('d-phone', '2');
    type('d-address', 'Mine');
    fireEvent.click(screen.getByTestId('details-save'));
    expect(await screen.findByText(/Another administrator saved these details/)).toBeTruthy();
    expect(screen.getByText('Registered address, theirs: Theirs')).toBeTruthy();
    const value = (id: string) => (screen.getByTestId(id) as HTMLInputElement).value;
    expect(['d-phone', 'd-address', 'd-position'].map(value)).toEqual(['2', 'Mine', 'Chief']);
    fireEvent.click(screen.getByTestId('details-save'));
    await screen.findByText('Saved');
    expect(save).toHaveBeenLastCalledWith('e1', 4, { ...before, phone: '2', address: 'Mine', position: 'Chief' });
  });
  it('asks before another tab drops what was typed', async () => {
    show({}, 'e1', 'details');
    await screen.findByTestId('d-phone');
    type('d-phone', '2');
    fireEvent.click(screen.getByRole('tab', { name: 'Documents' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect((screen.getByTestId('d-phone') as HTMLInputElement).value).toBe('2');
    fireEvent.click(screen.getByRole('tab', { name: 'Documents' }));
    fireEvent.click(screen.getByTestId('file-leave'));
    expect(await screen.findByTestId('docs-drop')).toBeTruthy();
  });
});

describe('obyektivka', () => {
  const details = fullDetails({ lastName: 'Karimova', firstName: 'Dilnoza', birthDate: '1990-04-17', nationality: '<img src=x onerror=alert(1)>', position: 'Buxgalter', work: [{ from: '2015', to: '2019', place: 'Old firm' }], relatives: [{ relation: 'Otasi', fullName: 'K. N.', birth: '1960', job: 'Nafaqada', address: 'Samarqand' }] });
  it('is made of the details, with the customary «yo‘q», the photo and the present job; text stays text', async () => {
    const photo = doc({ id: 'p', kind: 'photo', mime: 'image/jpeg' });
    const c = show({ person: vi.fn(async () => person({ details, version: 1, documents: [photo, doc({ id: 'h', kind: 'photo', mime: 'image/heic', createdAt: '2026-12-20T00:00:00Z' })] })) }, 'e1', 'sheet', 'uz');
    const sheet = await screen.findByTestId('sheet');
    await waitFor(() => expect(sheet.querySelector('img')).toBeTruthy());
    expect(c.download).toHaveBeenCalledWith('e1', 'p');
    await waitFor(() => expect(sheet.textContent).toContain('Acme LLC, Sales, Buxgalter'));
    for (const x of ['MA’LUMOTNOMA', 'Karimova Dilnoza', '2020-yil 1-sentabrdan:', '17.04.1990', 'Partiyaviyligi:yo‘q', '2015–2019 yy.', 'Old firm', 'yaqin qarindoshlari haqida', 'Nafaqada']) expect(sheet.textContent).toContain(x);
    expect(sheet.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(sheet.querySelectorAll('img')).toHaveLength(1);
    const paper = screen.getByTestId('sheet-paper');
    expect(paper.parentElement).toBe(document.body);
    expect(paper.textContent).toBe(sheet.textContent);
    const blank = screen.getByTestId('sheet-blank').textContent!;
    expect(blank).toContain('Tug‘ilgan joyi');
    expect(blank).not.toContain('Millati');
    expect(screen.getByTestId('sheet-no').textContent).toContain('Partiyaviyligi');
    pickOption('sheet-lang', 'ru');
    expect(sheet.textContent).toContain('Партийность:нет');
    expect(sheet.textContent).toContain('С 1 сентября 2020 года:');
  });
  it('an unfinished line of the work history is the present job; the Android app says where to print', async () => {
    (window as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    show({ person: vi.fn(async () => person({ details: { ...details, work: [...details.work, { from: '2021', to: '', place: 'New firm, chief' }] } })) }, 'e1', 'sheet');
    const sheet = await screen.findByTestId('sheet');
    expect(sheet.textContent).toContain('2021-yildan:New firm, chief');
    expect(sheet.textContent).toContain('2021 y. – h.v.');
    expect(screen.queryByTestId('sheet-print')).toBeNull();
    expect(screen.getByText(/open it on a computer/)).toBeTruthy();
  });
  it('prints free text of the years as it was written', () => {
    expect([yearsText('uz', '2019', ''), yearsText('uz', '01.2019', '05.2020'), yearsText('ru', '2019', '2020'), yearsText('uz', '', '')]).toEqual(['2019 y. – h.v.', '01.2019 – 05.2020', '2019–2020 гг.', '']);
  });
});
