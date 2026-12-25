// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../http';
import type { CheckinClient, CheckinMe, CheckinResult } from './api';
import { CheckInPanel, fixFor, refusalText, type CheckinDeps } from './CheckInPanel';
import { LocationError } from './location';
import { REPO_URL } from '../landing/menu';

afterEach(cleanup);

const emp = (over: Partial<Extract<CheckinMe, { isEmployee: true }>> = {}): CheckinMe => ({
  isEmployee: true,
  employee: { id: 'e1', displayName: 'A', remoteAllowed: false },
  settings: { faceRequired: true },
  today: { date: '2026-12-21', events: [], workday: null },
  arrivedAt: null,
  ...over,
});
const result: CheckinResult = { id: 'c1', at: '2026-12-21T04:05:00Z', scheduleStatus: 'late', outsideZone: false, zone: null, distanceM: 3 };

function setup(o: { me?: CheckinMe | Error; checkin?: () => Promise<CheckinResult>; deps?: Partial<CheckinDeps> } = {}) {
  const client = {
    me: vi.fn(async () => {
      if (o.me instanceof Error) throw o.me;
      return o.me ?? emp();
    }),
    challenge: vi.fn(async () => ({ id: 'ch1', items: ['front', 'left', 'front'], expiresAt: '2099-01-01T00:00:00Z' })),
    checkin: vi.fn(o.checkin ?? (async () => result)),
  };
  const cam = { assess: vi.fn(async () => null), grab: vi.fn(async () => 'QUJD'), stop: vi.fn() };
  const deps: CheckinDeps = {
    device: () => 'ready',
    locate: vi.fn(async () => ({ lat: 41.3, lng: 69.2, accuracy_m: 10, mock: false, source: 'android' as const })),
    openCamera: vi.fn(async () => cam),
    sleep: async () => undefined,
    ...o.deps,
  };
  render(<CheckInPanel client={client as unknown as CheckinClient} lang="en" deps={deps} />);
  return { client, deps, cam };
}
const press = async (label: RegExp) => fireEvent.click(await screen.findByRole('button', { name: label }));

describe('CheckInPanel', () => {
  it('says so when the person is not an employee, and offers no button', async () => {
    setup({ me: { isEmployee: false } });
    expect(await screen.findByText(/not part of attendance tracking/i)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('shows today\'s arrival with its verdict, when it was, and no button', async () => {
    setup({ me: emp({ today: { date: 'd', events: [{ id: '1', at: '2026-12-21T04:05:00Z', scheduleStatus: 'late', outsideZone: true }], workday: null }, arrivedAt: '2026-12-21T04:05:00Z' }) });
    expect(await screen.findByText(/Arrived.*late.*outside the office/)).toBeTruthy();
    expect(screen.getByText('You have already checked in today, at 09:05.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it.each([
    ['computer', /only in the SamMeet app on an Android phone/],
    ['iphone', /no iPhone app yet/],
    ['update', /out of date/],
  ] as const)('on %s there is no check-in button, only what to do instead; today is still shown', async (device, text) => {
    setup({ deps: { device: () => device } });
    expect((await screen.findByTestId('chk-app-only')).textContent).toMatch(text);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Today')).toBeTruthy();
  });
  it('an Android browser gets the app itself', async () => {
    const sha = 'a'.repeat(64);
    const item = { platform: 'android', url: '/downloads/app.apk', file: 'app.apk', size: 1000, sha256: sha, version: '0.1.0', commit: 'abcdef1', runUrl: `${REPO_URL}/actions/runs/1`, builtAt: '2026-12-23T00:00:00Z' };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ items: [item] }))));
    setup({ deps: { device: () => 'android' } });
    expect((await screen.findByTestId('chk-get-app')).getAttribute('href')).toBe('/downloads/app.apk');
    vi.unstubAllGlobals();
  });
  it('a failed load says why and can be tried again', async () => {
    const { client } = setup({ me: new ApiError(0, '', 'offline') });
    expect((await screen.findByRole('alert')).textContent).toMatch(/No internet connection/);
    client.me.mockImplementation(async () => emp());
    await press(/Try again/);
    expect(await screen.findByRole('button', { name: /Check in/ })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it("yesterday's arrival does not stand for today when the app was left open, and a check-in in progress is left alone", async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T05:00:00Z') });
    const back = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    try {
      let found: (e: Error) => void = () => undefined;
      const { client } = setup({ me: emp({ arrivedAt: '2026-12-21T04:05:00Z' }), deps: { locate: () => new Promise((_r, no) => (found = no)) } });
      await screen.findByText(/already checked in today/);
      await back();
      expect(client.me).toHaveBeenCalledTimes(1); // the same date, a moment later
      client.me.mockImplementation(async () => emp({ today: { date: '2026-12-22', events: [], workday: null } }));
      vi.setSystemTime(new Date('2026-12-22T04:00:00Z'));
      await back();
      expect(client.me).toHaveBeenCalledTimes(2);
      expect(screen.queryByText(/already checked in today/)).toBeNull();
      await press(/Check in/);
      vi.setSystemTime(new Date('2026-12-23T04:00:00Z'));
      await back();
      expect(client.me).toHaveBeenCalledTimes(2);
      await act(async () => found(new LocationError('timeout')));
      await back();
      expect(client.me).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
  it('success: location, challenge, one frame per item, then the check-in with the location source', async () => {
    const { client, deps, cam } = setup();
    await press(/Check in/);
    await screen.findByText('Welcome! Your arrival was recorded at 09:05.');
    expect(deps.locate).toHaveBeenCalledTimes(1);
    expect(client.challenge).toHaveBeenCalledTimes(1);
    expect(cam.grab).toHaveBeenCalledTimes(3);
    expect(cam.stop).toHaveBeenCalled();
    expect(client.checkin).toHaveBeenCalledWith(expect.objectContaining({ challengeId: 'ch1', frames: ['QUJD', 'QUJD', 'QUJD'], location: { lat: 41.3, lng: 69.2, accuracy_m: 10, mock: false, source: 'android' } }));
    await waitFor(() => expect(client.me).toHaveBeenCalledTimes(2)); // reloaded after the check-in
  });
  it('location failure stops before any challenge and says what to do', async () => {
    const { client } = setup({ deps: { locate: async () => Promise.reject(new LocationError('permission_denied')) } });
    await press(/Check in/);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Turn location on/);
    expect(client.challenge).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Try again/ })).toBeTruthy();
  });
  it('camera refusal is reported with the camera help text and the camera is not left open', async () => {
    const { client } = setup({ deps: { openCamera: async () => Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })) } });
    await press(/Check in/);
    expect((await screen.findByRole('alert')).textContent).toMatch(/camera|microphone|access/i);
    expect(client.checkin).not.toHaveBeenCalled();
  });
  it.each([
    ['low_accuracy', 422, /accuracy is too low/],
    ['mock_location', 403, /fake location/],
    ['face_mismatch', 422, /did not match/],
    ['face_unavailable', 503, /not available right now/],
    ['challenge_expired', 410, /expired/],
    ['android_app_only', 403, /only in the SamMeet Android app/],
  ])('server refusal %s is shown precisely', async (code, status, text) => {
    setup({ checkin: async () => Promise.reject(new ApiError(status, code, code, { code })) });
    await press(/Check in/);
    expect((await screen.findByRole('alert')).textContent).toMatch(text);
  });
  it('outside the zone tells how far', async () => {
    setup({ checkin: async () => Promise.reject(new ApiError(403, 'outside_zone', 'outside_zone', { code: 'outside_zone', distanceM: 420 })) });
    await press(/Check in/);
    expect((await screen.findByRole('alert')).textContent).toMatch(/about 420 m/);
  });
  it('outside the check-in window says when it opens, in office time', async () => {
    // Shift 09:00–18:00 Tashkent (04:00–13:00 UTC), 30 minutes allowed either side.
    setup({ checkin: async () => Promise.reject(new ApiError(403, '', 'outside_checkin_window', { code: 'outside_checkin_window', start: '2026-12-21T04:00:00Z', end: '2026-12-21T13:00:00Z', beforeMin: 30, afterMin: 30 })) });
    await press(/Check in/);
    expect((await screen.findByRole('alert')).textContent).toBe('Check-in is open from 08:30 to 18:30. Try again then.');
    expect(refusalText('uz', new ApiError(403, '', 'outside_checkin_window', { code: 'outside_checkin_window' }))).toMatch(/belgilash vaqti emas/);
  });
  it('event times are shown in the office time zone', async () => {
    setup({ me: emp({ today: { date: 'd', events: [{ id: '1', at: '2026-12-21T04:05:00Z', scheduleStatus: 'on_time', outsideZone: false }], workday: null }, arrivedAt: '2026-12-21T04:05:00Z' }) });
    expect(await screen.findByText(/Arrived 09:05/)).toBeTruthy();
  });
  it('an unknown refusal and a rate limit still say something useful', () => {
    expect(refusalText('en', new ApiError(500, 'boom'))).toMatch(/Try again/);
    expect(refusalText('en', new ApiError(429, 'x'))).toMatch(/Too many attempts/);
  });
});

describe('location refusals in the Android app', () => {
  it('sends "approximate only" (Android 12+) to the app settings with its own text', () => {
    const e = new LocationError('approximate');
    expect(fixFor(e)).toBe('app');
    expect(refusalText('uz', e)).toContain('Aniq joylashuv');
    expect(refusalText('en', e)).toContain('Precise location');
    expect(refusalText('ru', e)).toContain('Точное местоположение');
  });
});
