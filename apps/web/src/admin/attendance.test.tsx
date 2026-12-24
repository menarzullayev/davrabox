// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { pickOption, setPicker } from '../ui/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../http';
import type { AdminClient, AttEmployee, AttKiosk } from './client';
import { Attendance, CONSENT_VERSION, dayCountOk, hoursOf, zoneInputError } from './Attendance';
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

const emp = (o: Partial<AttEmployee> = {}): AttEmployee => ({ id: 'e1', userId: 'u1', displayName: 'Office Person', email: null, departmentId: null, departmentName: null, scheduleId: null, remoteAllowed: false, active: true, photoCount: 0, createdAt: '2026-12-20T00:00:00Z', ...o });

const kiosk = (o: Partial<AttKiosk> = {}): AttKiosk => ({ id: 'k1', name: 'Lobby', zoneId: 'z1', zoneName: 'HQ', state: 'paired', pairedAt: '2026-12-20T00:00:00Z', lastSeenAt: null, revokedAt: null, createdAt: '2026-12-20T00:00:00Z', ...o });

function setup(over: Record<string, unknown> = {}) {
  const attendance = {
    listEmployees: vi.fn(async () => ({ items: [emp()] })),
    listSchedules: vi.fn(async () => ({ items: [], departments: [], defaultScheduleId: null })),
    createSchedule: vi.fn(async (x: object) => ({ id: 's1', ...x })),
    setDefaultSchedule: vi.fn(async (id: string | null) => ({ defaultScheduleId: id })),
    listPhotos: vi.fn(async () => ({ items: [] })),
    photoBlob: vi.fn(async () => new Blob(['x'])),
    uploadPhoto: vi.fn(async () => ({ id: 'p1', quality: 0.9, consentAt: '2026-12-20T00:00:00Z', consentBy: 'u', consentVersion: 'v1', createdAt: '2026-12-20T00:00:00Z' })),
    addMember: vi.fn(),
    listZones: vi.fn(async () => ({ items: [{ id: 'z1', name: 'HQ', lat: 41.3, lng: 69.2, radiusM: 150 }] })),
    createZone: vi.fn(async (z: object) => ({ id: 'z2', ...z })),
    getSettings: vi.fn(async () => ({ faceRequired: true, photoRetentionDays: 365 })),
    listKiosks: vi.fn(async () => ({ items: [kiosk()] })),
    createKiosk: vi.fn(async (name: string, zoneId: string) => ({ id: 'k2', name, zoneId, pairingCode: 'ABCD-2345', pairingExpiresAt: '2099-01-01T00:00:00Z' })),
    revokeKiosk: vi.fn(async () => ({ ok: true as const })),
    deleteKiosk: vi.fn(async () => ({ ok: true as const })),
    putSettings: vi.fn(async (s: object) => s),
    ...over,
  };
  const client = { attendance, listDepartments: async () => [], listUsers: async () => ({ items: [], next: null }) } as unknown as AdminClient;
  render(
    <AdminCtx.Provider value={{ client, lang: 'en', report: () => 'errGeneric', me: undefined } as never}>
      <Attendance />
    </AdminCtx.Provider>,
  );
  return attendance;
}

describe('zone input rule (mirrors the API)', () => {
  it.each([[{ lat: 41, lng: 69, radiusM: 19 }], [{ lat: 41, lng: 69, radiusM: 5001 }], [{ lat: 91, lng: 69, radiusM: 100 }], [{ lat: 41, lng: -181, radiusM: 100 }], [{ lat: NaN, lng: 69, radiusM: 100 }], [{ lat: 41, lng: 69, radiusM: 10.5 }]])('refuses %j', (z) => {
    expect(zoneInputError(z)).toBe(true);
  });
  it('accepts the edges', () => {
    expect(zoneInputError({ lat: -90, lng: 180, radiusM: 20 })).toBe(false);
    expect(zoneInputError({ lat: 90, lng: -180, radiusM: 5000 })).toBe(false);
  });
});

describe('leave balance rule editor', () => {
  const annual = { id: 'a1', name: 'Annual', paid: true, tracksBalance: false, quotaDays: 0, unit: 'calendar' as const, accrual: 'monthly' as const, carryOverCap: 0 };
  it('turns tracking on with the rule fields and saves them; the other fields stay out of an untracked save', async () => {
    const a = setup({ listAbsenceTypes: vi.fn(async () => ({ items: [annual] })), updateAbsenceType: vi.fn(async () => annual) }) as unknown as Record<'updateAbsenceType', ReturnType<typeof vi.fn>>;
    fireEvent.click(await screen.findByRole('tab', { name: 'Absence types' }));
    fireEvent.click(await screen.findByTestId('att-absence-edit'));
    expect(screen.queryByTestId('att-rule-quota')).toBeNull();
    fireEvent.click(screen.getByTestId('att-rule-tracks'));
    fireEvent.change(screen.getByTestId('att-rule-quota'), { target: { value: '25' } });
    fireEvent.click(screen.getByTestId('att-rule-unlimited'));
    fireEvent.submit(screen.getByTestId('att-rule'));
    await waitFor(() => expect(a.updateAbsenceType).toHaveBeenCalledWith('a1', 'Annual', true, { tracksBalance: true, quotaDays: 25, unit: 'calendar', accrual: 'monthly', carryOverCap: null }));
  });
  it('refuses a quota outside 0..366 or with more than two decimals before the server', async () => {
    const a = setup({ listAbsenceTypes: vi.fn(async () => ({ items: [annual] })), updateAbsenceType: vi.fn() }) as unknown as Record<'updateAbsenceType', ReturnType<typeof vi.fn>>;
    fireEvent.click(await screen.findByRole('tab', { name: 'Absence types' }));
    fireEvent.click(await screen.findByTestId('att-absence-edit'));
    fireEvent.click(screen.getByTestId('att-rule-tracks'));
    for (const bad of ['367', '-1', '1.234', '']) {
      fireEvent.change(screen.getByTestId('att-rule-quota'), { target: { value: bad } });
      fireEvent.submit(screen.getByTestId('att-rule'));
      expect((await screen.findByRole('alert')).textContent).toContain('0 to 366');
    }
    expect(a.updateAbsenceType).not.toHaveBeenCalled();
    expect(dayCountOk('0')).toBe(true);
    expect(dayCountOk('366')).toBe(true);
    expect(dayCountOk('12.5')).toBe(true);
  });
  it('the balances tab lists everyone, opens a ledger, requires a note and a non-zero amount for an adjustment, and saves it', async () => {
    const team = { year: 2026, types: [{ typeId: 'a1', name: 'Annual', unit: 'calendar', accrual: 'monthly', quotaDays: 21, carryOverCap: 0 }], items: [{ employeeId: 'e1', name: 'Office Person', departmentId: null, hiredOn: null, balances: [{ typeId: 'a1', balance: 4, carriedIn: 0, accrued: 21, adjusted: 0, used: 17, pending: 1 }] }] };
    const a = setup({
      balancesTeam: vi.fn(async () => team),
      balanceLedger: vi.fn(async () => ({ items: [{ id: 'l1', kind: 'adjustment', days: 2, year: 2026, period: null, requestId: null, note: 'extra', by: 'Admin', createdAt: '2026-12-10T08:00:00Z' }] })),
      adjustBalance: vi.fn(async () => ({ id: 'x', balance: 3 })),
      setHiredOn: vi.fn(async () => ({ employeeId: 'e1', hiredOn: '2026-03-01' })),
    }) as unknown as Record<'adjustBalance' | 'setHiredOn', ReturnType<typeof vi.fn>>;
    fireEvent.click(await screen.findByRole('tab', { name: 'Leave balances' }));
    const row = await screen.findByTestId('att-bal-row');
    expect(row.textContent).toContain('4 days');
    fireEvent.click(screen.getByTestId('att-bal-open'));
    expect((await screen.findByTestId('bal-ledger')).textContent).toContain('extra');
    fireEvent.change(screen.getByTestId('att-adj-days'), { target: { value: '-1' } });
    fireEvent.submit(screen.getByTestId('att-adj-save').closest('form')!);
    expect((await screen.findByRole('alert')).textContent).toContain('a note is required');
    expect(a.adjustBalance).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('att-adj-note'), { target: { value: ' worked a holiday ' } });
    fireEvent.submit(screen.getByTestId('att-adj-save').closest('form')!);
    fireEvent.submit(screen.getByTestId('att-adj-save').closest('form')!); // a double click
    await waitFor(() => expect(a.adjustBalance).toHaveBeenCalledWith({ employeeId: 'e1', absenceTypeId: 'a1', days: -1, note: 'worked a holiday' }));
    expect(a.adjustBalance).toHaveBeenCalledTimes(1);
    setPicker(screen.getByTestId('att-hired'), '2026-03-01');
    fireEvent.click(screen.getByTestId('att-hired-save'));
    await waitFor(() => expect(a.setHiredOn).toHaveBeenCalledWith('e1', '2026-03-01'));
  });
});

describe('Attendance admin section', () => {
  it('lists employees; there is no way to add one without an account, a legacy one is tagged', async () => {
    const a = setup({ listEmployees: vi.fn(async () => ({ items: [emp(), emp({ id: 'e9', userId: null, displayName: 'Old Timer', active: false })] })) });
    expect(await screen.findByText(/Office Person/)).toBeTruthy();
    expect(screen.getByText(/Old Timer \(no account\)/)).toBeTruthy();
    expect(screen.queryByTestId('att-accountless-name')).toBeNull();
    expect(screen.queryByTestId('att-add-accountless')).toBeNull();
    expect(screen.getByTestId('att-add-member')).toBeTruthy();
    expect('addAccountless' in a).toBe(false);
  });

  it('the list is read-only; the edit window sends only what changed, on Save', async () => {
    const updateEmployee = vi.fn(async () => emp());
    setup({ updateEmployee });
    const row = await screen.findByTestId('att-employee');
    expect(within(row).queryByRole('combobox')).toBeNull();
    expect(within(row).queryByRole('checkbox')).toBeNull();
    fireEvent.click(within(row).getByTestId('att-emp-edit'));
    const save = (await screen.findByTestId('att-emp-save')) as HTMLButtonElement;
    expect(save.disabled).toBe(true); // nothing changed yet
    const was = (screen.getByTestId('att-emp-remote') as HTMLInputElement).checked;
    fireEvent.click(screen.getByTestId('att-emp-remote'));
    expect(updateEmployee).not.toHaveBeenCalled();
    fireEvent.submit(screen.getByTestId('att-emp-form'));
    await waitFor(() => expect(updateEmployee).toHaveBeenCalledWith(emp().id, { remoteAllowed: !was }));
    await waitFor(() => expect(screen.queryByTestId('att-emp-form')).toBeNull());
  });

  it('will not upload a photo before the consent box is ticked, then sends the consent version', async () => {
    const a = setup();
    fireEvent.click(await screen.findByTestId('row-more'));
    fireEvent.click(await screen.findByTestId('att-photos-open'));
    const btn = (await screen.findByTestId('att-upload')) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    const input = screen.getByTestId('att-file') as HTMLInputElement;
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'face.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    fireEvent.click(screen.getByTestId('att-consent'));
    await waitFor(() => expect(btn.disabled).toBe(false));
    fireEvent.click(btn);
    await waitFor(() => expect(a.uploadPhoto).toHaveBeenCalledWith('e1', file, CONSENT_VERSION));
  });

  it('shows the face service refusal reason', async () => {
    setup({ uploadPhoto: vi.fn(async () => { throw new ApiError(422, 'photo refused: no_face', undefined, { reason: 'no_face' }); }) });
    fireEvent.click(await screen.findByTestId('row-more'));
    fireEvent.click(await screen.findByTestId('att-photos-open'));
    Object.defineProperty(screen.getByTestId('att-file'), 'files', { value: [new File(['x'], 'a.jpg')], configurable: true });
    fireEvent.click(await screen.findByTestId('att-consent'));
    fireEvent.click(screen.getByTestId('att-upload'));
    expect((await screen.findByRole('alert')).textContent).toBe('No face found in the photo');
  });

  it('zones: a bad radius is refused before the server, a good zone is created', async () => {
    const a = setup();
    fireEvent.click(await screen.findByRole('tab', { name: 'Zones' }));
    expect(await screen.findByText('HQ')).toBeTruthy();
    fireEvent.click(screen.getByTestId('att-zone-add'));
    fireEvent.change(screen.getByTestId('att-zone-name'), { target: { value: 'Annex' } });
    fireEvent.change(screen.getByTestId('att-zone-lat'), { target: { value: '41.31' } });
    fireEvent.change(screen.getByTestId('att-zone-lng'), { target: { value: '69.21' } });
    fireEvent.change(screen.getByTestId('att-zone-radius'), { target: { value: '10' } });
    fireEvent.submit(screen.getByTestId('att-zone-save').closest('form')!);
    expect((await screen.findByRole('alert')).textContent).toContain('radius 20');
    expect(a.createZone).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('att-zone-radius'), { target: { value: '120' } });
    fireEvent.submit(screen.getByTestId('att-zone-save').closest('form')!);
    await waitFor(() => expect(a.createZone).toHaveBeenCalledWith({ name: 'Annex', lat: 41.31, lng: 69.21, radiusM: 120 }));
  });

  it('settings: the photo storage period is always a number of days, checked before it is saved', async () => {
    const a = setup();
    fireEvent.click(await screen.findByRole('tab', { name: 'Face check' }));
    const days = (await screen.findByTestId('att-days')) as HTMLInputElement;
    expect(days.value).toBe('365');
    fireEvent.change(days, { target: { value: '' } });
    fireEvent.click(screen.getByTestId('att-settings-save'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(a.putSettings).not.toHaveBeenCalled();
    fireEvent.change(days, { target: { value: '30' } });
    fireEvent.click(screen.getByTestId('att-settings-save'));
    await waitFor(() => expect(a.putSettings).toHaveBeenLastCalledWith({ faceRequired: true, photoRetentionDays: 30 }));
  });
});

describe('kiosks tab', () => {
  it('lists kiosks with their state and last seen, and creates one: the pairing code is shown once', async () => {
    const a = setup({ listKiosks: vi.fn(async () => ({ items: [kiosk({ lastSeenAt: '2026-12-20T05:00:00Z' }), kiosk({ id: 'k3', name: 'Gate', state: 'waiting' }), kiosk({ id: 'k4', name: 'Old', state: 'revoked', revokedAt: '2026-12-20T00:00:00Z' })] })) });
    fireEvent.click(await screen.findByRole('tab', { name: 'Kiosks' }));
    expect(await screen.findByText('Lobby')).toBeTruthy();
    expect(screen.getAllByTestId('att-kiosk')).toHaveLength(3);
    expect(screen.getByText('Waiting to be paired')).toBeTruthy();
    expect(screen.getByText('Revoked')).toBeTruthy();
    const revocable: boolean[] = [];
    for (const more of screen.getAllByTestId('att-kiosk-more')) {
      fireEvent.click(more);
      revocable.push(screen.queryByTestId('att-kiosk-revoke') !== null);
      fireEvent.click(more);
    }
    expect(revocable.filter(Boolean)).toHaveLength(2); // a revoked kiosk has nothing left to revoke
    fireEvent.click(screen.getByTestId('att-kiosk-add'));
    fireEvent.change(screen.getByTestId('att-kiosk-name'), { target: { value: ' Front door ' } });
    expect(screen.getByRole('combobox', { name: /Zone/ }).textContent).toContain('HQ'); // the only zone is already chosen
    fireEvent.submit(screen.getByTestId('att-kiosk-create').closest('form')!);
    await waitFor(() => expect(a.createKiosk).toHaveBeenCalledWith('Front door', 'z1'));
    expect((await screen.findByTestId('att-kiosk-code')).textContent).toBe('ABCD-2345');
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!); // the footer button; the X has the same name
    await waitFor(() => expect(screen.queryByTestId('att-kiosk-code')).toBeNull()); // gone for good: the list never carries it
  });
  it('revoking asks first, then revokes; deleting asks too', async () => {
    const a = setup();
    fireEvent.click(await screen.findByRole('tab', { name: 'Kiosks' }));
    fireEvent.click(await screen.findByTestId('att-kiosk-more'));
    fireEvent.click(await screen.findByTestId('att-kiosk-revoke'));
    expect(a.revokeKiosk).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke access' }));
    await waitFor(() => expect(a.revokeKiosk).toHaveBeenCalledWith('k1'));
    fireEvent.click(screen.getByTestId('att-kiosk-more'));
    fireEvent.click(await screen.findByTestId('att-kiosk-delete'));
    expect(a.deleteKiosk).not.toHaveBeenCalled();
    const sure = await screen.findByRole('dialog');
    fireEvent.click(within(sure).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(a.deleteKiosk).toHaveBeenCalledWith('k1'));
  });
  it('without a zone it says to add one first', async () => {
    setup({ listKiosks: vi.fn(async () => ({ items: [] })), listZones: vi.fn(async () => ({ items: [] })) });
    fireEvent.click(await screen.findByRole('tab', { name: 'Kiosks' }));
    expect(await screen.findByText(/Add a zone in the Zones tab first/)).toBeTruthy();
    expect(screen.queryByTestId('att-kiosk-add')).toBeNull();
  });
});

describe('department managers tab', () => {
  it('lists a department\'s managers, removes one and adds another', async () => {
    const attendance = {
      listManagers: vi.fn(async () => ({ items: [{ departmentId: 'd1', userId: 'u1', name: 'Ali' }] })),
      addManager: vi.fn(async () => ({ departmentId: 'd1', userId: 'u2' })),
      removeManager: vi.fn(async () => ({ ok: true as const })),
    };
    const users = [{ id: 'u1', email: 'a@t', displayName: 'Ali', disabled: false }, { id: 'u2', email: 'b@t', displayName: 'Vali', disabled: false }];
    const client = { attendance, listDepartments: async () => [{ id: 'd1', name: 'Sales', userCount: 2 }], listUsers: async () => ({ items: users, next: null }) } as unknown as AdminClient;
    render(
      <AdminCtx.Provider value={{ client, lang: 'en', report: () => 'errGeneric', me: undefined } as never}>
        <Attendance />
      </AdminCtx.Provider>,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Managers' }));
    expect(await screen.findByText('Ali')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Delete: Ali/ }));
    expect(attendance.removeManager).not.toHaveBeenCalled(); // asked first
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(attendance.removeManager).toHaveBeenCalledWith('d1', 'u1'));
    expect((screen.getByTestId('att-manager-add') as HTMLButtonElement).disabled).toBe(true); // nobody chosen yet
    fireEvent.click(screen.getByRole('combobox', { name: /^Manager/ }));
    fireEvent.click(await screen.findByRole('option', { name: 'Vali' }));
    fireEvent.click(screen.getByTestId('att-manager-add'));
    await waitFor(() => expect(attendance.addManager).toHaveBeenCalledWith('d1', 'u2'));
  });
});

describe('choosing a person in a large organisation', () => {
  it('offers everybody, not only the first page, and finds them by any part of the name', async () => {
    const person = (n: number) => ({ id: `u${n}`, email: `p${n}@t`, displayName: `Person ${n}`, disabled: false });
    const listUsers = vi.fn(async ({ cursor }: { cursor?: string | null }) => (cursor ? { items: [{ ...person(200), displayName: 'Oldest Karimov' }], next: null } : { items: Array.from({ length: 100 }, (_, i) => person(i)), next: 'c1' }));
    const attendance = { listManagers: vi.fn(async () => ({ items: [] })), addManager: vi.fn(async () => ({})) };
    const client = { attendance, listDepartments: async () => [{ id: 'd1', name: 'Sales', userCount: 2 }], listUsers } as unknown as AdminClient;
    render(
      <AdminCtx.Provider value={{ client, lang: 'en', report: () => 'errGeneric', me: undefined } as never}>
        <Attendance />
      </AdminCtx.Provider>,
    );
    fireEvent.click(await screen.findByRole('tab', { name: 'Managers' }));
    fireEvent.click(await screen.findByRole('combobox', { name: /^Manager/ }));
    fireEvent.change(await screen.findByRole('combobox', { name: 'Search' }), { target: { value: 'karim' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Oldest Karimov']);
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Search' }), { key: 'Enter' });
    fireEvent.click(screen.getByTestId('att-manager-add'));
    await waitFor(() => expect(attendance.addManager).toHaveBeenCalledWith('d1', 'u200'));
  });
});

describe('working hours of the organisation', () => {
  const day = (start: string, end: string) => ({ start, end });
  const office = { id: 's1', name: 'Office', weekly: { 1: day('08:00', '17:00'), 2: day('08:00', '17:00'), 3: day('08:00', '17:00'), 4: day('08:00', '17:00'), 5: day('08:00', '17:00'), 6: day('09:00', '13:00') }, lunchStart: null, lunchEnd: null, graceMinutes: 10 };

  it('says the days in a row with the same hours together', () => {
    expect(hoursOf(office.weekly, 'uz')).toBe('Du–Ju 08:00–17:00, Sh 09:00–13:00');
    expect(hoursOf({ 1: day('09:00', '18:00'), 3: day('09:00', '18:00') }, 'en')).toBe('Mon 09:00–18:00, Wed 09:00–18:00');
  });

  it('the first schedule becomes the hours of the whole organisation', async () => {
    const a = setup();
    fireEvent.click(await screen.findByRole('tab', { name: 'Working hours' }));
    expect(await screen.findByText('Working hours are not set yet')).toBeTruthy();
    fireEvent.click(screen.getByTestId('att-sched-add'));
    fireEvent.click(await screen.findByTestId('att-sched-save'));
    await waitFor(() => expect(a.setDefaultSchedule).toHaveBeenCalledWith('s1'));
    expect(a.createSchedule).toHaveBeenCalledWith(expect.objectContaining({ name: 'Main working hours', weekly: expect.objectContaining({ 1: day('09:00', '18:00'), 5: day('09:00', '18:00') }) }));
  });

  it('shows the hours, warns while none is chosen, and saves the choice', async () => {
    const a = setup({ listSchedules: vi.fn(async () => ({ items: [office], departments: [], defaultScheduleId: null })) });
    fireEvent.click(await screen.findByRole('tab', { name: 'Working hours' }));
    expect((await screen.findByTestId('att-schedule')).textContent).toContain('Mon–Fri 08:00–17:00, Sat 09:00–13:00');
    expect(screen.getByText(/No working hours chosen/)).toBeTruthy();
    pickOption('att-org-hours', 's1');
    await waitFor(() => expect(a.setDefaultSchedule).toHaveBeenCalledWith('s1'));
  });
});
