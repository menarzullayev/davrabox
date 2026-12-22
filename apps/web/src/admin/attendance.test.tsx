// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { setPicker } from '../ui/testing';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../http';
import type { AdminClient, AttEmployee, AttKiosk } from './client';
import { Attendance, CONSENT_VERSION, dayCountOk, isCidr, zoneInputError } from './Attendance';
import { saveBlob } from './download';
import { AdminCtx } from './ui';

vi.mock('./download', () => ({ saveBlob: vi.fn() }));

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
    listSchedules: vi.fn(async () => ({ items: [], departments: [] })),
    listPhotos: vi.fn(async () => ({ items: [] })),
    photoBlob: vi.fn(async () => new Blob(['x'])),
    uploadPhoto: vi.fn(async () => ({ id: 'p1', quality: 0.9, consentAt: '2026-12-20T00:00:00Z', consentBy: 'u', consentVersion: 'v1', createdAt: '2026-12-20T00:00:00Z' })),
    addMember: vi.fn(),
    listZones: vi.fn(async () => ({ items: [{ id: 'z1', name: 'HQ', lat: 41.3, lng: 69.2, radiusM: 150 }] })),
    createZone: vi.fn(async (z: object) => ({ id: 'z2', ...z })),
    getSettings: vi.fn(async () => ({ faceRequired: true, photoRetentionDays: null, computerCheckin: false, officeCidrs: [] as string[] })),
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
    await screen.findByTestId('att-absence');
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
    await screen.findByTestId('att-absence');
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
    await waitFor(() => expect(a.adjustBalance).toHaveBeenCalledWith({ employeeId: 'e1', absenceTypeId: 'a1', days: -1, note: 'worked a holiday' }));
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

  it('will not upload a photo before the consent box is ticked, then sends the consent version', async () => {
    const a = setup();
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

  it('settings: "keep until deleted" is the default and is saved as null', async () => {
    const a = setup();
    fireEvent.click(await screen.findByRole('tab', { name: 'Settings' }));
    const keep = (await screen.findByTestId('att-keep')) as HTMLInputElement;
    expect(keep.checked).toBe(true);
    expect(screen.queryByTestId('att-days')).toBeNull();
    fireEvent.click(screen.getByTestId('att-settings-save'));
    await waitFor(() => expect(a.putSettings).toHaveBeenCalledWith({ faceRequired: true, photoRetentionDays: null, computerCheckin: false, officeCidrs: [] }));
    fireEvent.click(keep);
    fireEvent.change(await screen.findByTestId('att-days'), { target: { value: '30' } });
    fireEvent.click(screen.getByTestId('att-settings-save'));
    await waitFor(() => expect(a.putSettings).toHaveBeenLastCalledWith({ faceRequired: true, photoRetentionDays: 30, computerCheckin: false, officeCidrs: [] }));
  });

  it('settings: the office network list shows only with computer check-in, is checked before the server, and is saved one network per line', async () => {
    const a = setup();
    fireEvent.click(await screen.findByRole('tab', { name: 'Settings' }));
    expect(screen.queryByTestId('att-cidrs')).toBeNull();
    fireEvent.click(await screen.findByRole('checkbox', { name: /from a computer/ }));
    const box = await screen.findByTestId('att-cidrs');
    fireEvent.change(box, { target: { value: '203.0.113.0/24\nnot-a-network' } });
    fireEvent.click(screen.getByTestId('att-settings-save'));
    expect((await screen.findByRole('alert')).textContent).toContain('written wrongly');
    expect(a.putSettings).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '203.0.113.0/24\n2001:db8::/32' } });
    fireEvent.click(screen.getByTestId('att-settings-save'));
    await waitFor(() => expect(a.putSettings).toHaveBeenCalledWith({ faceRequired: true, photoRetentionDays: null, computerCheckin: true, officeCidrs: ['203.0.113.0/24', '2001:db8::/32'] }));
  });
});

describe('network rule (mirrors the API)', () => {
  it.each(['203.0.113.0/24', '10.0.0.0/8', '0.0.0.0/0', '2001:db8::/32', '::1/128'])('accepts %s', (c) => expect(isCidr(c)).toBe(true));
  it.each(['203.0.113.7', '10.0.0.0/33', '300.1.1.1/24', 'office', '2001:db8::/129', '1.2.3/8', '/8', ''])('refuses %s', (c) => expect(isCidr(c)).toBe(false));
});

describe('kiosks tab', () => {
  it('lists kiosks with their state and last seen, and creates one: the pairing code is shown once', async () => {
    const a = setup({ listKiosks: vi.fn(async () => ({ items: [kiosk({ lastSeenAt: '2026-12-20T05:00:00Z' }), kiosk({ id: 'k3', name: 'Gate', state: 'waiting' }), kiosk({ id: 'k4', name: 'Old', state: 'revoked', revokedAt: '2026-12-20T00:00:00Z' })] })) });
    fireEvent.click(await screen.findByRole('tab', { name: 'Kiosks' }));
    expect(await screen.findByText('Lobby')).toBeTruthy();
    expect(screen.getAllByTestId('att-kiosk')).toHaveLength(3);
    expect(screen.getByText('waiting to be paired')).toBeTruthy();
    expect(screen.getByText('revoked')).toBeTruthy();
    expect(screen.getAllByTestId('att-kiosk-revoke')).toHaveLength(2); // a revoked kiosk has nothing left to revoke
    expect((screen.getByTestId('att-kiosk-create') as HTMLButtonElement).disabled).toBe(true); // no zone chosen yet
    fireEvent.change(screen.getByTestId('att-kiosk-name'), { target: { value: ' Front door ' } });
    fireEvent.click(screen.getByRole('combobox', { name: /Zone/ }));
    fireEvent.click(await screen.findByRole('option', { name: 'HQ' }));
    fireEvent.submit(screen.getByTestId('att-kiosk-create').closest('form')!);
    await waitFor(() => expect(a.createKiosk).toHaveBeenCalledWith('Front door', 'z1'));
    expect((await screen.findByTestId('att-kiosk-code')).textContent).toBe('ABCD-2345');
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!); // the footer button; the X has the same name
    await waitFor(() => expect(screen.queryByTestId('att-kiosk-code')).toBeNull()); // gone for good: the list never carries it
  });
  it('revoking asks first, then revokes; deleting needs no code', async () => {
    const a = setup();
    fireEvent.click(await screen.findByRole('tab', { name: 'Kiosks' }));
    fireEvent.click(await screen.findByTestId('att-kiosk-revoke'));
    expect(a.revokeKiosk).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke access' }));
    await waitFor(() => expect(a.revokeKiosk).toHaveBeenCalledWith('k1'));
    fireEvent.click(screen.getByTestId('att-kiosk-delete'));
    await waitFor(() => expect(a.deleteKiosk).toHaveBeenCalledWith('k1'));
  });
  it('without a zone it says to add one first', async () => {
    setup({ listKiosks: vi.fn(async () => ({ items: [] })), listZones: vi.fn(async () => ({ items: [] })) });
    fireEvent.click(await screen.findByRole('tab', { name: 'Kiosks' }));
    expect(await screen.findByText(/Add a zone in the Zones tab first/)).toBeTruthy();
    expect(screen.queryByTestId('att-kiosk-create')).toBeNull();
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
    await waitFor(() => expect(attendance.removeManager).toHaveBeenCalledWith('d1', 'u1'));
    expect((screen.getByTestId('att-manager-add') as HTMLButtonElement).disabled).toBe(true); // nobody chosen yet
    fireEvent.click(screen.getByRole('combobox', { name: /Choose a manager/ }));
    fireEvent.click(await screen.findByRole('option', { name: 'Vali' }));
    fireEvent.click(screen.getByTestId('att-manager-add'));
    await waitFor(() => expect(attendance.addManager).toHaveBeenCalledWith('d1', 'u2'));
  });
});

describe('timesheet download', () => {
  it('downloads the chosen month in the chosen format and saves the file', async () => {
    const exportTimesheet = vi.fn(async () => ({ blob: new Blob(['x']), filename: 'timesheet-2026-03.csv' }));
    setup({ exportTimesheet });
    setPicker(screen.getByTestId('att-timesheet-month'), '2026-03');
    fireEvent.click(screen.getByRole('combobox', { name: /Format/ }));
    fireEvent.click(screen.getByRole('option', { name: 'CSV' }));
    fireEvent.click(screen.getByTestId('att-timesheet-download'));
    await waitFor(() => expect(exportTimesheet).toHaveBeenCalledWith('2026-03', 'csv', expect.stringMatching(/^(uz|en|ru)$/)));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'timesheet-2026-03.csv'));
  });

  it('defaults to Excel and shows a failure without saving a file', async () => {
    const exportTimesheet = vi.fn(async () => {
      throw new ApiError(400, 'month must be YYYY-MM');
    });
    setup({ exportTimesheet });
    vi.mocked(saveBlob).mockClear();
    fireEvent.click(screen.getByTestId('att-timesheet-download'));
    await waitFor(() => expect(exportTimesheet).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}$/), 'xlsx', expect.stringMatching(/^(uz|en|ru)$/)));
    expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong');
    expect(saveBlob).not.toHaveBeenCalled();
  });
});
