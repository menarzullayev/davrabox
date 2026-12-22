// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../http';
import type { AdminClient, AdminUser } from './client';
import { EmployeeDialog } from './EmployeeDialog';
import { attendanceToday, employeeError, generatePassword, validateEmployee } from './employee-helpers';
import { setPicker } from '../ui/testing';
import { weakPassword } from '../landing/passwordRules';
import { AdminCtx } from './ui';

afterEach(cleanup);
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  // jsdom's File cannot go into the runtime's FormData (a known vitest/jsdom gap): a small stand-in keeps the parts as given.
  class PartsForm {
    parts: Array<[string, unknown]> = [];
    append(k: string, v: unknown) {
      this.parts.push([k, v]);
    }
    entries() {
      return this.parts[Symbol.iterator]();
    }
    keys() {
      return this.parts.map(([k]) => k)[Symbol.iterator]();
    }
    getAll(k: string) {
      return this.parts.filter(([x]) => x === k).map(([, v]) => v);
    }
  }
  vi.stubGlobal('FormData', PartsForm);
  URL.createObjectURL = () => 'blob:test'; // Node's own refuses jsdom blobs
  URL.revokeObjectURL = () => undefined;
});

const PW = 'Kz7!mQ2#vLp9xRt4';
const ok = { firstName: 'Ali', lastName: 'Valiyev', login: 'ali.valiyev', email: '', password: PW, consent: true };

describe('validateEmployee', () => {
  it('accepts a complete new employee with one photo', () => {
    expect(validateEmployee(ok, 1, 'create')).toEqual({});
  });
  it('names every wrong field', () => {
    const e = validateEmployee({ firstName: ' ', lastName: '', login: 'Ali Valiyev', email: 'x@', password: 'short', consent: false }, 0, 'create');
    expect(e).toEqual({ firstName: 'empRequired', lastName: 'empRequired', login: 'empLoginRule', email: 'empEmailBad', password: 'empPasswordShort', photos: 'empPhotoRequired' });
  });
  it('follows the realm policy for the password', () => {
    expect(validateEmployee({ ...ok, password: 'ali.valiyev.x', login: 'ali.valiyev.x' }, 1, 'create').password).toBe('empPasswordSame');
    expect(validateEmployee({ ...ok, password: 'aaaaaaaaaaaaaa' }, 1, 'create').password).toBe('empPasswordWeak');
    expect(validateEmployee({ ...ok, password: 'x'.repeat(129) }, 1, 'create').password).toBe('empPasswordLong');
  });
  it('needs consent with photos, and at most five photos', () => {
    expect(validateEmployee({ ...ok, consent: false }, 1, 'create').consent).toBe('empConsentNeeded');
    expect(validateEmployee(ok, 6, 'create').photos).toBe('empPhotoTooMany');
  });
  it('in edit mode an empty password keeps the old one and photos are optional', () => {
    expect(validateEmployee({ ...ok, password: '', consent: false }, 0, 'edit')).toEqual({});
  });
});

describe('generatePassword', () => {
  it('makes a 16-character password that passes the simple-password rule and has every class', () => {
    for (let i = 0; i < 20; i++) {
      const pw = generatePassword();
      expect(pw).toHaveLength(16);
      expect(weakPassword(pw)).toBeNull();
      expect(pw).toMatch(/[A-Z]/);
      expect(pw).toMatch(/[a-z]/);
      expect(pw).toMatch(/[2-9]/);
      expect(pw).toMatch(/[-_.!#%]/);
    }
  });
});

describe('employeeError', () => {
  it('maps the API codes and the photo number', () => {
    expect(employeeError(new ApiError(409, 'this login is already taken', 'login_taken'))).toEqual({ key: 'empErrLoginTaken', field: 'login' });
    expect(employeeError(new ApiError(422, 'photo #2 refused: no_face', 'photo_no_face'))).toEqual({ key: 'empErrPhotoNoFace', n: 2, field: 'photos' });
    expect(employeeError(new ApiError(500, 'x'))).toBeNull();
  });
});

const created: AdminUser = { id: 'u1', email: '', login: 'ali.valiyev', displayName: 'Ali Valiyev', role: 'member', department: null, disabled: false, createdAt: '2026-12-22T00:00:00Z' };

function setup(createEmployee: (f: FormData) => Promise<unknown>) {
  const client = { createEmployee: vi.fn(createEmployee) } as unknown as AdminClient & { createEmployee: ReturnType<typeof vi.fn> };
  const onCreated = vi.fn();
  render(
    <AdminCtx.Provider value={{ client, lang: 'uz', report: () => 'errGeneric', me: undefined } as never}>
      <EmployeeDialog depts={[{ id: 'd1', name: 'Sklad', userCount: 0 }]} onClose={() => undefined} onCreated={onCreated} />
    </AdminCtx.Provider>,
  );
  return { client, onCreated };
}

function fill() {
  fireEvent.change(screen.getByTestId('emp-first'), { target: { value: ' Ali ' } });
  fireEvent.change(screen.getByTestId('emp-last'), { target: { value: 'Valiyev' } });
  fireEvent.change(screen.getByTestId('emp-login'), { target: { value: 'Ali.Valiyev' } });
  fireEvent.change(screen.getByTestId('emp-password'), { target: { value: PW } });
  const photo = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], 'ali.jpg', { type: 'image/jpeg' });
  fireEvent.change(screen.getByTestId('emp-file'), { target: { files: [photo] } });
  fireEvent.click(screen.getByTestId('emp-consent'));
}
const save = () => fireEvent.submit(screen.getByTestId('emp-form'));

describe('EmployeeDialog (create)', () => {
  it('shows what is missing and sends nothing', async () => {
    const { client } = setup(async () => ({}));
    save();
    expect(await screen.findByText('Kamida bitta yuz rasmini qo‘shing')).toBeTruthy();
    expect(screen.getAllByText('Bu maydonni to‘ldiring')).toHaveLength(2);
    expect(screen.getByText(/Login 3–32 belgidan/)).toBeTruthy();
    expect(client.createEmployee).not.toHaveBeenCalled();
  });

  it('sends one multipart request with the fields, the photo and the consent', async () => {
    const { client, onCreated } = setup(async () => ({ user: created, employeeId: 'e1', photos: 1 }));
    fill();
    fireEvent.click(screen.getByTestId('emp-must-change'));
    expect(screen.getAllByTestId('emp-thumb')).toHaveLength(1);
    save();
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(created));
    const f = client.createEmployee.mock.calls[0]![0] as FormData;
    expect(Object.fromEntries([...f.entries()].filter(([k]) => k !== 'photos'))).toEqual({
      firstName: 'Ali',
      lastName: 'Valiyev',
      login: 'ali.valiyev',
      password: PW,
      role: 'member',
      hiredOn: attendanceToday(), // the start date defaults to today
      mustChangePassword: 'true',
      consent: 'true',
      consentVersion: 'v1',
    });
    expect(f.getAll('photos')).toHaveLength(1);
  });

  it('a refused photo says which one and that nothing was saved', async () => {
    const { onCreated } = setup(async () => {
      throw new ApiError(422, 'photo #1 refused: no_face', 'photo_no_face');
    });
    fill();
    save();
    const box = await screen.findByText(/1-rasmda yuz topilmadi.*Hech narsa saqlanmadi/);
    expect(box).toBeTruthy();
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('emp-thumb')).toHaveLength(1); // the form keeps everything for another try
  });

  it('a taken login is shown at the login field', async () => {
    setup(async () => {
      throw new ApiError(409, 'this login is already taken', 'login_taken');
    });
    fill();
    save();
    expect((await screen.findAllByText(/Bu login band/)).length).toBeGreaterThan(0);
  });

  it('the generate button fills a password that passes the rules', () => {
    setup(async () => ({}));
    fireEvent.click(screen.getByTestId('emp-generate'));
    const pw = (screen.getByTestId('emp-password') as HTMLInputElement).value;
    expect(pw).toHaveLength(16);
    expect(weakPassword(pw)).toBeNull();
  });
});

describe('start date (owner decision 2026-12-22)', () => {
  it('today on the office clock (Asia/Tashkent), not the device clock', () => {
    expect(attendanceToday(new Date('2026-12-21T19:30:00Z'))).toBe('2026-12-22'); // 00:30 in Tashkent
    expect(attendanceToday(new Date('2026-12-21T18:30:00Z'))).toBe('2026-12-21');
  });

  it('a new employee: a chosen start date is sent', async () => {
    const { client, onCreated } = setup(async () => ({ user: created, employeeId: 'e1', photos: 1 }));
    expect(screen.getByTestId('emp-hired-on').getAttribute('data-value')).toBe(attendanceToday());
    fill();
    setPicker('emp-hired-on', '2026-12-01');
    save();
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect((client.createEmployee.mock.calls[0]![0] as FormData).getAll('hiredOn')).toEqual(['2026-12-01']);
  });

  it('edit: shows the stored start date and sends it only when it changed', async () => {
    const details = { userId: 'u1', login: 'ali.valiyev', email: null, firstName: 'Ali', lastName: 'Valiyev', role: 'member', departmentId: null, hiredOn: '2026-11-03', employeeId: 'e1', photos: [] };
    const client = { getEmployee: vi.fn(async () => details), updateEmployee: vi.fn(async (_id: string, _f: FormData) => details) };
    const onSaved = vi.fn();
    render(
      <AdminCtx.Provider value={{ client, lang: 'en', report: () => 'errGeneric', me: undefined } as never}>
        <EmployeeDialog depts={[]} user={created} onClose={() => undefined} onSaved={onSaved} />
      </AdminCtx.Provider>,
    );
    await waitFor(() => expect(screen.getByTestId('emp-hired-on').getAttribute('data-value')).toBe('2026-11-03'));
    setPicker('emp-hired-on', '2026-11-10');
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const f = client.updateEmployee.mock.calls[0]![1];
    expect([...f.keys()]).toEqual(['hiredOn']);
    expect(f.getAll('hiredOn')).toEqual(['2026-11-10']);
  });
});
