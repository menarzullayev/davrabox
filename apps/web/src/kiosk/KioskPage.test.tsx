// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../http';
import { createKioskClient, kioskToken, type KioskClient, type KioskInfo, type KioskResult } from './api';
import KioskPage, { type KioskDeps } from './KioskPage';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const info: KioskInfo = { id: 'k1', name: 'Lobby', zone: { id: 'z1', name: 'HQ' } };
const ok: KioskResult = { status: 'ok', id: 'c1', at: '2026-12-21T04:05:00Z', scheduleStatus: 'late', employee: { name: 'Aziza Karimova' } };
const confirm: KioskResult = { status: 'confirm', confirmationId: 'cf1', expiresAt: '2099-01-01T00:00:00Z', candidates: [{ id: 'e1', name: 'Anvar Aliyev' }, { id: 'e2', name: 'Bahrom Bekov' }] };

function setup(o: { token?: string | null; problemMs?: number; me?: () => Promise<{ kiosk: KioskInfo }>; checkin?: () => Promise<KioskResult>; confirm?: () => Promise<KioskResult>; pair?: (c: string) => Promise<{ token: string; kiosk: KioskInfo }>; resultMs?: number; confirmMs?: number; bootRetryMs?: number[] } = {}) {
  if (o.token !== null) kioskToken.set(o.token ?? 'kt-test');
  const client = {
    pair: vi.fn(o.pair ?? (async () => ({ token: 'kt-new', kiosk: info }))),
    me: vi.fn(o.me ?? (async () => ({ kiosk: info }))),
    challenge: vi.fn(async () => ({ id: 'ch1', items: ['front', 'left', 'front'], expiresAt: '2099-01-01T00:00:00Z' })),
    checkin: vi.fn<(token: string, p: { challengeId: string; frames: string[] }) => Promise<KioskResult>>(o.checkin ?? (async () => ok)),
    confirm: vi.fn(o.confirm ?? (async () => ({ ...ok, employee: { name: 'Bahrom Bekov' } }))),
  };
  const cam = { assess: vi.fn(async () => null), grab: vi.fn(async () => 'QUJD'), stop: vi.fn() };
  const deps: KioskDeps = { openCamera: vi.fn(async () => cam), sleep: async () => undefined, resultMs: o.resultMs ?? 30, confirmMs: o.confirmMs, problemMs: o.problemMs, bootRetryMs: o.bootRetryMs };
  render(<KioskPage client={client as unknown as KioskClient} deps={deps} />);
  return { client, deps, cam };
}
const press = async (name: RegExp | string) => fireEvent.click(await screen.findByRole('button', { name }));

describe('KioskPage: pairing', () => {
  it('a new device asks for the code, refuses a wrong one, and keeps the token of the right one on this device only', async () => {
    const pair = vi.fn(async (code: string) => {
      if (code !== 'ABCD-2345') throw new ApiError(400, '', 'pairing_code_invalid', { code: 'pairing_code_invalid' });
      return { token: 'kt-new', kiosk: info };
    });
    const { client } = setup({ token: null, pair });
    const input = await screen.findByTestId('kiosk-code');
    expect((screen.getByTestId('kiosk-pair') as HTMLButtonElement).disabled).toBe(true); // too short
    fireEvent.change(input, { target: { value: 'WRONG-000' } });
    fireEvent.click(screen.getByTestId('kiosk-pair'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/wrong, already used or expired|noto‘g‘ri/);
    expect(kioskToken.get()).toBeNull();
    fireEvent.change(input, { target: { value: ' ABCD-2345 ' } });
    fireEvent.click(screen.getByTestId('kiosk-pair'));
    expect(await screen.findByTestId('kiosk-in')).toBeTruthy();
    expect(pair).toHaveBeenLastCalledWith('ABCD-2345');
    expect(kioskToken.get()).toBe('kt-new');
    expect(client.me).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Lobby');
  });
  it('too many guesses are told apart from a wrong code', async () => {
    setup({ token: null, pair: async () => { throw new ApiError(429, ''); } });
    fireEvent.change(await screen.findByTestId('kiosk-code'), { target: { value: 'ABCD-2345' } });
    fireEvent.click(screen.getByTestId('kiosk-pair'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Too many attempts|Juda ko‘p/);
  });
  it('a stored token is checked on start; a revoked kiosk goes back to pairing and forgets the token', async () => {
    const { client } = setup({ token: 'kt-old', me: async () => { throw new ApiError(401, ''); } });
    expect(await screen.findByTestId('kiosk-code')).toBeTruthy();
    expect(client.me).toHaveBeenCalledWith('kt-old');
    expect((await screen.findByRole('alert')).textContent).toMatch(/revoked|bekor qilingan/);
    expect(kioskToken.get()).toBeNull();
  });
  it('a network failure at start keeps the token and offers to retry', async () => {
    let up = false;
    const { client } = setup({ token: 'kt-keep', me: async () => { if (!up) throw new TypeError('offline'); return { kiosk: info }; } });
    expect((await screen.findByRole('alert')).textContent).toMatch(/No connection|aloqa yo‘q/);
    expect(kioskToken.get()).toBe('kt-keep');
    up = true;
    await press(/Try again|Qayta urinish/);
    expect(await screen.findByTestId('kiosk-in')).toBeTruthy();
    expect(client.me).toHaveBeenCalledTimes(2);
  });
  it('a failed start retries by itself with growing waits, without anyone pressing Retry', async () => {
    let fails = 2;
    const { client } = setup({ token: 'kt-keep', bootRetryMs: [10, 20], me: async () => { if (fails-- > 0) throw new TypeError('offline'); return { kiosk: info }; } });
    expect(await screen.findByTestId('kiosk-in', {}, { timeout: 2000 })).toBeTruthy();
    expect(client.me).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('retries at once when the browser reports the network is back', async () => {
    let up = false;
    const { client } = setup({ token: 'kt-keep', bootRetryMs: [600_000], me: async () => { if (!up) throw new TypeError('offline'); return { kiosk: info }; } });
    await screen.findByRole('alert');
    up = true;
    window.dispatchEvent(new Event('online'));
    expect(await screen.findByTestId('kiosk-in')).toBeTruthy();
    expect(client.me).toHaveBeenCalledTimes(2);
  });
});

describe('KioskPage: check-in', () => {
  it('In: challenge, one frame per item, the check-in with the kiosk token; the name shows, then the kiosk is ready again', async () => {
    const { client, deps, cam } = setup();
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    const r = await screen.findByTestId('kiosk-result');
    expect(r.textContent).toContain('Aziza Karimova');
    expect(r.textContent).toMatch(/late|kechikdi/);
    expect(r.getAttribute('role')).toBe('status');
    expect(client.challenge).toHaveBeenCalledWith('kt-test');
    expect(deps.openCamera).toHaveBeenCalledTimes(1);
    expect(cam.grab).toHaveBeenCalledTimes(3);
    expect(cam.stop).toHaveBeenCalled();
    expect(client.checkin).toHaveBeenCalledWith('kt-test', { challengeId: 'ch1', frames: ['QUJD', 'QUJD', 'QUJD'] });
    await waitFor(() => expect(screen.queryByTestId('kiosk-result')).toBeNull()); // 3 s in production, 30 ms here
    expect(await screen.findByTestId('kiosk-in')).toBeTruthy();
  });
  it('someone who came earlier today is told when; nothing looks like an error', async () => {
    setup({ checkin: async () => { throw new ApiError(409, '', 'already_checked_in', { code: 'already_checked_in', at: '2026-12-21T03:52:00Z', name: 'Aziza Karimova' }); } });
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    const r = await screen.findByTestId('kiosk-result');
    expect(r.textContent).toMatch(/Aziza Karimova/);
    expect(r.textContent).toContain('08:52');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('kiosk-out')).toBeNull(); // only arrivals are recorded
  });
  it('a refusal is explained and the kiosk stays ready for the next try', async () => {
    const { cam } = setup({ checkin: async () => { throw new ApiError(422, '', 'face_mismatch', { code: 'face_mismatch' }); } });
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/did not match|mos kelmadi/);
    expect(await screen.findByTestId('kiosk-in')).toBeTruthy();
    expect(kioskToken.get()).toBe('kt-test'); // a refusal is not a revoked kiosk
    expect(cam.stop).toHaveBeenCalled();
    expect(screen.queryByTestId('kiosk-result')).toBeNull();
  });
  it('a check-in lost on the network says there is no connection (not a generic failure) and the kiosk stays ready', async () => {
    setup({ checkin: async () => { throw new TypeError('Failed to fetch'); } });
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/No connection|aloqa yo‘q/);
    expect(await screen.findByTestId('kiosk-in')).toBeTruthy();
    expect(kioskToken.get()).toBe('kt-test');
  });
  it('nobody enrolled has its own message', async () => {
    setup({ checkin: async () => { throw new ApiError(409, '', 'no_reference_photo', { code: 'no_reference_photo' }); } });
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/reference photo on this kiosk|surati yo‘q/);
  });
  it('a deleted zone and a closed check-in window have their own messages', async () => {
    setup({ checkin: async () => { throw new ApiError(409, '', 'zone_missing', { code: 'zone_missing' }); } });
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/zone was deleted|hududi o‘chirilgan/);
    cleanup();
    // 09:00–18:00 Tashkent with 30 minutes either side: open 08:30–18:30, whatever the device's time zone.
    setup({ checkin: async () => { throw new ApiError(403, '', 'outside_checkin_window', { code: 'outside_checkin_window', start: '2026-12-21T04:00:00Z', end: '2026-12-21T13:00:00Z', beforeMin: 30, afterMin: 30 }); } });
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    const text = (await screen.findByRole('alert')).textContent ?? '';
    expect(text).toContain('08:30');
    expect(text).toContain('18:30');
  });
  it('a kiosk revoked while it is in use goes back to pairing', async () => {
    setup({ checkin: async () => { throw new ApiError(401, ''); } });
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    expect(await screen.findByTestId('kiosk-code')).toBeTruthy();
    expect(kioskToken.get()).toBeNull();
  });
});

describe('KioskPage: "who are you"', () => {
  it('shows the offered names, sends the pick with the same frames, then the name of the picked person', async () => {
    const { client } = setup({ checkin: async () => confirm });
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    const names = await screen.findAllByTestId('kiosk-candidate');
    expect(names.map((n) => n.textContent)).toEqual(['Anvar Aliyev', 'Bahrom Bekov']);
    expect(client.confirm).not.toHaveBeenCalled(); // nothing is recorded before the pick
    fireEvent.click(names[1]!);
    const r = await screen.findByTestId('kiosk-result');
    expect(r.textContent).toContain('Bahrom Bekov');
    expect(client.confirm).toHaveBeenCalledWith('kt-test', { confirmationId: 'cf1', employeeId: 'e2', frames: ['QUJD', 'QUJD', 'QUJD'] });
  });
  it('"that is not me" records nothing', async () => {
    const { client } = setup({ checkin: async () => confirm });
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    fireEvent.click(await screen.findByTestId('kiosk-none'));
    expect(await screen.findByTestId('kiosk-in')).toBeTruthy();
    expect(client.confirm).not.toHaveBeenCalled();
  });
  it('a refused pick (verification failed) is explained and the kiosk is ready again', async () => {
    setup({ checkin: async () => confirm, confirm: async () => { throw new ApiError(422, '', 'face_mismatch', { code: 'face_mismatch' }); } });
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    fireEvent.click((await screen.findAllByTestId('kiosk-candidate'))[0]!);
    expect((await screen.findByRole('alert')).textContent).toMatch(/did not match|mos kelmadi/);
    expect(await screen.findByTestId('kiosk-in')).toBeTruthy();
  });
  it('the screen closes after its own window from when the answer arrived, not from the server clock', async () => {
    // expiresAt is far in the future (a tablet clock behind the server's): the kiosk still closes the question after confirmMs.
    setup({ checkin: async () => confirm, confirmMs: 30 });
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    await screen.findAllByTestId('kiosk-candidate');
    expect((await screen.findByRole('alert')).textContent).toMatch(/Time ran out|Vaqt tugadi/);
    expect(await screen.findByTestId('kiosk-in')).toBeTruthy();
  });
  it('an expired confirmation says so', async () => {
    setup({ checkin: async () => confirm, confirm: async () => { throw new ApiError(410, '', 'confirmation_expired', { code: 'confirmation_expired' }); } });
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    fireEvent.click((await screen.findAllByTestId('kiosk-candidate'))[0]!);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Time ran out|Vaqt tugadi/);
  });
});

describe('KioskPage: nobody is left waiting', () => {
  it('a request the network never answers ends as "no connection"', async () => {
    vi.useFakeTimers();
    try {
      const never = vi.fn((_u: RequestInfo | URL, i?: RequestInit) => new Promise<Response>((_, rej) => i!.signal!.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))));
      const got = createKioskClient(never).challenge('kt').catch((e: Error) => e.name);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await got).toBe('AbortError');
    } finally {
      vi.useRealTimers();
    }
    setup({ checkin: async () => { throw new DOMException('aborted', 'AbortError'); } });
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/No connection|aloqa yo‘q/);
  });
  it('one person’s refusal leaves the start screen before the next one comes', async () => {
    setup({ problemMs: 20, checkin: async () => { throw new ApiError(422, '', 'face_mismatch', { code: 'face_mismatch' }); } });
    fireEvent.click(await screen.findByTestId('kiosk-in'));
    await screen.findByRole('alert');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getByTestId('kiosk-in')).toBeTruthy();
  });
});
