// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HomeScreen } from '../home/HomeScreen';
import { labMeetings, LAB_NOW } from '../home/HomeLab';
import { ApiError } from '../http';
import { handleBack } from '../platform/back';
import { ToastProvider } from '../ui';
import type { CheckinClient, CheckinMe, CheckinResult } from './api';
import type { CheckinDeps } from './CheckInPanel';
import { CheckinFirst, type GatePerms } from './CheckinGate';
import type { PermStatus } from './device-permissions';
import type { CheckinDevice } from './location';
import type { HrAccess, HrClient } from './hrApi';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  document.body.style.overflow = '';
});

const emp = (over: Partial<Extract<CheckinMe, { isEmployee: true }>> = {}): CheckinMe => ({
  isEmployee: true,
  employee: { id: 'e1', displayName: 'A', remoteAllowed: false },
  settings: { faceRequired: true },
  today: { date: '2026-12-22', events: [], workday: { startMin: 540, endMin: 1080 }, plan: { start: '2026-12-22T04:00:00Z', end: '2026-12-22T13:00:00Z', off: false } },
  arrivedAt: null,
  prompt: 'in',
  canSkip: true,
  ...over,
});
const result: CheckinResult = { id: 'c1', at: '2026-12-22T04:05:00Z', scheduleStatus: 'late', outsideZone: false, zone: null, distanceM: 3 };
const granted: PermStatus = { camera: 'granted', location: 'granted' };

function setup(o: { me?: CheckinMe; checkin?: () => Promise<CheckinResult>; perms?: Partial<GatePerms>; layout?: 'screen' | 'card'; device?: CheckinDevice } = {}) {
  const client = {
    me: vi.fn(async () => o.me ?? emp()),
    challenge: vi.fn(async () => ({ id: 'ch1', items: ['front', 'left', 'front'], expiresAt: '2099-01-01T00:00:00Z' })),
    checkin: vi.fn(o.checkin ?? (async () => result)),
  };
  const cam = { assess: vi.fn(async () => null), grab: vi.fn(async () => 'QUJD'), stop: vi.fn() };
  const deps: CheckinDeps = {
    device: () => o.device ?? 'ready',
    locate: vi.fn(async () => ({ lat: 41.3, lng: 69.2, accuracy_m: 10, mock: false, source: 'android' as const })),
    openCamera: vi.fn(async () => cam),
    sleep: async () => undefined,
  };
  const perms: GatePerms = { check: vi.fn(async () => granted), request: vi.fn(async () => granted), explained: () => true, markExplained: vi.fn(), native: true, ...o.perms };
  const view = render(<CheckinFirst client={client as unknown as CheckinClient} lang="en" deps={deps} perms={perms} layout={o.layout ?? 'screen'} />);
  return { client, deps, perms, view };
}
const press = async (label: RegExp) => fireEvent.click(await screen.findByRole('button', { name: label }));

describe('check-in first screen', () => {
  it('shows nothing for a member who is not an attendance employee', async () => {
    const { client } = setup({ me: { isEmployee: false } });
    await waitFor(() => expect(client.me).toHaveBeenCalled());
    expect(screen.queryByTestId('checkin-gate')).toBeNull();
  });

  it('shows nothing when the server asks for nothing (day off, already checked in, older API)', async () => {
    const { client } = setup({ me: emp({ prompt: null }) });
    await waitFor(() => expect(client.me).toHaveBeenCalled());
    expect(screen.queryByTestId('checkin-gate')).toBeNull();
    cleanup();
    const older = emp();
    delete (older as { prompt?: unknown }).prompt;
    setup({ me: older });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId('checkin-gate')).toBeNull();
  });

  it('full screen: big status with the working hours, then face and location, then the success and Continue', async () => {
    const { client, deps } = setup();
    const gate = await screen.findByTestId('checkin-gate');
    expect(gate.className).toContain('chk-gate--screen');
    expect(gate.parentElement).toBe(document.body); // a portal over the whole app
    expect(document.body.style.overflow).toBe('hidden');
    expect(screen.getByRole('heading', { name: 'Check in for today' })).toBeTruthy();
    expect(screen.getByText(/Working hours: 09:00–18:00/)).toBeTruthy();
    await press(/^Check in$/);
    expect(await screen.findByText(/Welcome! Your arrival was recorded at 09:05/)).toBeTruthy();
    expect(deps.locate).toHaveBeenCalled();
    expect(client.checkin).toHaveBeenCalledWith(expect.objectContaining({ challengeId: 'ch1' }));
    await press(/Go to meetings/);
    expect(screen.queryByTestId('checkin-gate')).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('a device that cannot check in gets a card with the reason, never a screen over the meetings', async () => {
    setup({ device: 'computer', layout: 'screen' });
    const gate = await screen.findByTestId('checkin-gate');
    expect(gate.className).toContain('chk-gate--card');
    expect(document.body.style.overflow).toBe('');
    expect(screen.queryByTestId('chk-gate-go')).toBeNull();
    expect(screen.getByTestId('chk-app-only').textContent).toMatch(/Android phone/);
    await press(/Later/);
    expect(screen.queryByTestId('checkin-gate')).toBeNull();
  });

  it('first time on the device: explains camera and location, asks the system, then starts', async () => {
    const { client, perms } = setup({ perms: { explained: () => false, check: vi.fn(async () => ({ camera: 'prompt', location: 'prompt' }) as PermStatus) } });
    await press(/^Check in$/);
    expect(await screen.findByTestId('chk-gate-explain')).toBeTruthy();
    expect(screen.getByText(/your face is compared with your reference photo/i)).toBeTruthy();
    expect(screen.getByText(/Only your position at this moment/)).toBeTruthy();
    expect(screen.getByText(/choose “Allow”/)).toBeTruthy();
    expect(client.challenge).not.toHaveBeenCalled();
    await press(/Allow and start/);
    await waitFor(() => expect(client.checkin).toHaveBeenCalled());
    expect(perms.request).toHaveBeenCalled();
    expect(perms.markExplained).toHaveBeenCalled();
  });

  it('a refused permission says where to turn it on and starts nothing', async () => {
    const { client } = setup({ perms: { check: vi.fn(async () => ({ camera: 'denied', location: 'granted' }) as PermStatus) } });
    await press(/^Check in$/);
    expect((await screen.findByRole('alert')).textContent).toMatch(/Turn them on under Permissions in the app settings/);
    expect(client.challenge).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Try again/ })).toBeTruthy();
  });

  it('a refusal from the server is explained with the fix: outside the zone with the distance', async () => {
    setup({ checkin: async () => Promise.reject(new ApiError(403, 'outside_zone', undefined, { code: 'outside_zone', distanceM: 420 })) });
    await press(/^Check in$/);
    expect((await screen.findByRole('alert')).textContent).toMatch(/about 420 m away/);
    expect(screen.getByRole('button', { name: /Try again/ })).toBeTruthy();
  });

  it('low accuracy names the measured and the needed accuracy', async () => {
    setup({ checkin: async () => Promise.reject(new ApiError(422, 'low_accuracy', undefined, { code: 'low_accuracy', accuracyM: 180, maxM: 100 })) });
    await press(/^Check in$/);
    expect((await screen.findByRole('alert')).textContent).toMatch(/±180 m, needed: up to 100 m/);
  });

  it('Later closes it for this session', async () => {
    setup();
    await press(/Later/);
    expect(screen.queryByTestId('checkin-gate')).toBeNull();
    cleanup();
    setup();
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId('checkin-gate')).toBeNull();
  });

  it("Android's Back is Later; during an attempt it stops the attempt and the screen stays", async () => {
    const { client, deps } = setup();
    let found: (f: Awaited<ReturnType<CheckinDeps['locate']>>) => void = () => undefined;
    vi.mocked(deps.locate).mockImplementationOnce(() => new Promise((r) => (found = r)));
    await press(/^Check in$/);
    await waitFor(() => expect(deps.locate).toHaveBeenCalled());
    act(() => expect(handleBack()).toBe(true));
    expect(screen.getByTestId('checkin-gate')).toBeTruthy();
    await act(async () => found({ lat: 41.3, lng: 69.2, accuracy_m: 10, mock: false, source: 'android' }));
    expect(client.challenge).not.toHaveBeenCalled(); // the cancelled attempt goes no further
    expect((screen.getByTestId('chk-gate-go') as HTMLButtonElement).disabled).toBe(false);
    act(() => expect(handleBack()).toBe(true));
    expect(screen.queryByTestId('checkin-gate')).toBeNull();
  });

  it('the app left open overnight asks again on the new date', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T05:00:00Z') });
    try {
      const { client } = setup();
      await press(/^Check in$/);
      await press(/Go to meetings/);
      expect(screen.queryByTestId('checkin-gate')).toBeNull();
      const asked = client.me.mock.calls.length;
      document.dispatchEvent(new Event('visibilitychange')); // back after a moment: nothing to read again
      expect(client.me).toHaveBeenCalledTimes(asked);
      vi.setSystemTime(new Date('2026-12-21T19:30:00Z')); // 00:30 on the 22nd in Tashkent, still the 21st in UTC
      await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
      expect(await screen.findByRole('heading', { name: 'Check in for today' })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('no Later when the server does not allow it', async () => {
    setup({ me: emp({ canSkip: false }) });
    await screen.findByTestId('checkin-gate');
    expect(screen.queryByRole('button', { name: /Later/ })).toBeNull();
  });

  it('keeps the confirmation on screen after the arrival, when the server has nothing more to ask', async () => {
    const { client } = setup({ checkin: async () => ({ ...result, scheduleStatus: 'on_time' }) });
    await screen.findByTestId('checkin-gate');
    client.me.mockImplementation(async () => emp({ prompt: null, arrivedAt: result.at }));
    await press(/^Check in$/);
    expect(await screen.findByText(/Welcome! Your arrival was recorded at 09:05/)).toBeTruthy();
    await waitFor(() => expect(client.me).toHaveBeenCalledTimes(2));
    fireEvent.click(screen.getByTestId('chk-gate-continue'));
    expect(screen.queryByTestId('checkin-gate')).toBeNull();
  });

  it('someone who came earlier (the kiosk) is told when, not shown an error', async () => {
    setup({ checkin: async () => Promise.reject(new ApiError(409, 'already_checked_in', 'already_checked_in', { code: 'already_checked_in', at: '2026-12-22T03:52:00Z' })) });
    await press(/^Check in$/);
    expect(await screen.findByRole('heading', { name: 'You have already checked in today, at 08:52.' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Try again/ })).toBeNull();
    expect(screen.getByTestId('chk-gate-continue')).toBeTruthy();
  });

  it('wide screen: a card in place, no portal, no scroll lock', async () => {
    const { view } = setup({ layout: 'card' });
    const gate = await screen.findByTestId('checkin-gate');
    expect(gate.className).toContain('chk-gate--card');
    expect(view.container.contains(gate)).toBe(true);
    expect(document.body.style.overflow).toBe('');
  });
});

describe('on the meetings home', () => {
  const none: HrAccess = { isEmployee: false, isManager: false, isAdmin: false, managedDepartments: [] };
  const props = { lang: 'en' as const, onLang: vi.fn(), theme: 'dark' as const, onTheme: vi.fn(), relayMode: false, onRelayMode: vi.fn(), profile: { name: 'A' }, isAdmin: false, meetings: labMeetings('few'), error: null, onDismissError: vi.fn(), onJoin: vi.fn(async () => undefined), onCreate: vi.fn(), onSignOut: vi.fn(), now: LAB_NOW };
  const client = () => ({ me: vi.fn(async () => emp()), challenge: vi.fn(), checkin: vi.fn() }) as unknown as CheckinClient;
  const home = (access: HrAccess, checkin: CheckinClient, initialCode = '') =>
    render(
      <ToastProvider dismissLabel="Dismiss" regionLabel="Notifications">
        <HomeScreen {...props} initialCode={initialCode} section="home" hr={{ access, client: {} as HrClient, checkin }} />
      </ToastProvider>,
    );

  it('an attendance employee gets the check-in first', async () => {
    home({ ...none, isEmployee: true }, client());
    expect(await screen.findByTestId('checkin-gate')).toBeTruthy();
  });

  it('a manager or admin who is not an employee never sees it, and the API is not even asked', async () => {
    const c = client();
    home({ ...none, isAdmin: true, isManager: true }, c);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId('checkin-gate')).toBeNull();
    expect(c.me).not.toHaveBeenCalled();
  });

  it('never covers a join link being opened', async () => {
    const c = client();
    home({ ...none, isEmployee: true }, c, 'abc-defg-hij');
    await new Promise((r) => setTimeout(r, 0));
    expect(c.me).not.toHaveBeenCalled();
  });
});
