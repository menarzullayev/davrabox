import { json, type HttpOptions } from '../http';
import type { ScheduleStatus } from '../attendance/api';

export interface KioskInfo {
  id: string;
  name: string;
  zone: { id: string; name: string };
}
export interface Candidate {
  id: string;
  name: string;
}
export type KioskResult =
  | { status: 'ok'; id: string; at: string; scheduleStatus: ScheduleStatus; employee: { name: string } }
  | { status: 'confirm'; confirmationId: string; expiresAt: string; candidates: Candidate[] };

// A stalled network must not leave the kiosk waiting with nobody able to press anything. Frames take longer to send and to compare.
const SHORT = 20_000;
const LONG = 45_000;

/** The kiosk's own calls. The kiosk token is not a user session: a 401 is handed back to the page (back to pairing), never to the sign-in flow. */
export function createKioskClient(fetchFn?: HttpOptions['fetchFn']) {
  const o = (token: string): HttpOptions => ({ token, unauthorized: 'throw', fetchFn, timeoutMs: SHORT });
  return {
    pair: (code: string) => json<{ token: string; kiosk: KioskInfo }>('/v1/kiosk/pair', { method: 'POST', body: { code }, fetchFn, timeoutMs: SHORT }),
    me: (token: string) => json<{ kiosk: KioskInfo }>('/v1/kiosk/me', o(token)),
    challenge: (token: string) => json<{ id: string; items: string[]; expiresAt: string }>('/v1/kiosk/challenge', { ...o(token), method: 'POST' }),
    // JSON sent as a raw body: the frames are larger than the API's default JSON limit.
    checkin: (token: string, p: { challengeId: string; frames: string[] }) => json<KioskResult>('/v1/kiosk/checkins', { ...o(token), timeoutMs: LONG, method: 'POST', raw: JSON.stringify(p) }),
    confirm: (token: string, p: { confirmationId: string; employeeId: string; frames: string[] }) => json<KioskResult>('/v1/kiosk/confirm', { ...o(token), timeoutMs: LONG, method: 'POST', raw: JSON.stringify(p) }),
  };
}
export type KioskClient = ReturnType<typeof createKioskClient>;

const KEY = 'davra.kiosk.token';
/** The token lives in this device's localStorage only; revoking the kiosk on the server is what ends it. */
export const kioskToken = {
  get(): string | null {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  },
  set(v: string): void {
    try {
      localStorage.setItem(KEY, v);
    } catch {
      /* storage unavailable: the kiosk will ask for a code again after a reload */
    }
  },
  clear(): void {
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* nothing to clear */
    }
  },
};
