// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../http';
import type { AdminClient, AttEmployee } from './client';
import { Attendance, CONSENT_VERSION, zoneInputError } from './Attendance';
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

const emp = (o: Partial<AttEmployee> = {}): AttEmployee => ({ id: 'e1', userId: null, displayName: 'Kiosk Person', email: null, departmentId: null, departmentName: null, scheduleId: null, remoteAllowed: false, active: true, photoCount: 0, createdAt: '2026-12-20T00:00:00Z', ...o });

function setup(over: Record<string, unknown> = {}) {
  const attendance = {
    listEmployees: vi.fn(async () => ({ items: [emp()] })),
    listSchedules: vi.fn(async () => ({ items: [], departments: [] })),
    listPhotos: vi.fn(async () => ({ items: [] })),
    photoBlob: vi.fn(async () => new Blob(['x'])),
    uploadPhoto: vi.fn(async () => ({ id: 'p1', quality: 0.9, consentAt: '2026-12-20T00:00:00Z', consentBy: 'u', consentVersion: 'v1', createdAt: '2026-12-20T00:00:00Z' })),
    addAccountless: vi.fn(async (displayName: string) => emp({ id: 'e2', displayName })),
    addMember: vi.fn(),
    listZones: vi.fn(async () => ({ items: [{ id: 'z1', name: 'HQ', lat: 41.3, lng: 69.2, radiusM: 150 }] })),
    createZone: vi.fn(async (z: object) => ({ id: 'z2', ...z })),
    getSettings: vi.fn(async () => ({ faceRequired: true, photoRetentionDays: null, computerCheckin: false })),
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

describe('Attendance admin section', () => {
  it('lists employees and adds an accountless one by name', async () => {
    const a = setup();
    expect(await screen.findByText(/Kiosk Person/)).toBeTruthy();
    fireEvent.change(screen.getByTestId('att-accountless-name'), { target: { value: '  New Kiosk ' } });
    fireEvent.submit(screen.getByTestId('att-add-accountless').closest('form')!);
    await waitFor(() => expect(a.addAccountless).toHaveBeenCalledWith('New Kiosk'));
    expect((await screen.findByRole('status')).textContent).toContain('New Kiosk');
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
    await waitFor(() => expect(a.putSettings).toHaveBeenCalledWith({ faceRequired: true, photoRetentionDays: null, computerCheckin: false }));
    fireEvent.click(keep);
    fireEvent.change(await screen.findByTestId('att-days'), { target: { value: '30' } });
    fireEvent.click(screen.getByTestId('att-settings-save'));
    await waitFor(() => expect(a.putSettings).toHaveBeenLastCalledWith({ faceRequired: true, photoRetentionDays: 30, computerCheckin: false }));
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
    fireEvent.change(screen.getByTestId('att-timesheet-month'), { target: { value: '2026-03' } });
    fireEvent.click(screen.getByRole('combobox', { name: /Format/ }));
    fireEvent.click(screen.getByRole('option', { name: 'CSV' }));
    fireEvent.click(screen.getByTestId('att-timesheet-download'));
    await waitFor(() => expect(exportTimesheet).toHaveBeenCalledWith('2026-03', 'csv'));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'timesheet-2026-03.csv'));
  });

  it('defaults to Excel and shows a failure without saving a file', async () => {
    const exportTimesheet = vi.fn(async () => {
      throw new ApiError(400, 'month must be YYYY-MM');
    });
    setup({ exportTimesheet });
    vi.mocked(saveBlob).mockClear();
    fireEvent.click(screen.getByTestId('att-timesheet-download'));
    await waitFor(() => expect(exportTimesheet).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}$/), 'xlsx'));
    expect((await screen.findByRole('alert')).textContent).toBe('Something went wrong');
    expect(saveBlob).not.toHaveBeenCalled();
  });
});
