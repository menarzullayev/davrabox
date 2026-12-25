import { ApiError, json, type HttpOptions } from '../http';

export type ScheduleStatus = 'on_time' | 'late' | 'unscheduled';

export interface CheckinEvent {
  id: string;
  at: string;
  scheduleStatus: ScheduleStatus | null;
  outsideZone: boolean;
}
export type CheckinMe =
  | { isEmployee: false }
  | {
      isEmployee: true;
      employee: { id: string; displayName: string; remoteAllowed: boolean };
      settings: { faceRequired: boolean };
      today: { date: string; events: CheckinEvent[]; workday: { startMin: number; endMin: number } | null; plan?: { start: string | null; end: string | null; off: boolean } };
      /** When the person came today; null = not yet. Only arrivals are recorded (owner decision 2026-12-23). */
      arrivedAt: string | null;
      /** What the check-in-first screen after sign-in asks for now; null or absent = nothing (older API: absent). */
      prompt?: 'in' | null;
      /** "Later" is offered on that screen. */
      canSkip?: boolean;
    };
export interface Challenge {
  id: string;
  items: string[];
  expiresAt: string;
}
export interface CheckinPayload {
  challengeId: string;
  frames: string[];
  location: { lat: number; lng: number; accuracy_m: number; mock: boolean; source: 'android' };
  device: string;
}
export interface CheckinResult {
  id: string;
  at: string;
  scheduleStatus: ScheduleStatus;
  outsideZone: boolean;
  zone: { id: string; name: string } | null;
  distanceM: number | null;
}

/** No connection, or no answer in time: the code 'offline', so the person is told about the internet and not "could not record". */
const online = <T>(p: Promise<T>): Promise<T> =>
  p.catch((e: unknown) => {
    throw e instanceof TypeError || (e as { name?: unknown } | null)?.name === 'AbortError' ? new ApiError(0, '', 'offline') : e;
  });

/** The employee's own attendance calls (GET me, POST challenge, POST checkins). */
export function createCheckinClient(getToken: () => Promise<string>, fetchFn?: HttpOptions['fetchFn']) {
  const o = { token: getToken, fetchFn };
  return {
    me: () => online(json<CheckinMe>('/v1/attendance/me', { ...o, timeoutMs: 20_000 })),
    challenge: () => online(json<Challenge>('/v1/attendance/challenge', { ...o, method: 'POST', timeoutMs: 20_000 })),
    // JSON sent as a raw body: the frames are larger than the API's default JSON limit.
    // Sent again after a lost answer it is safe: the server says 'already_checked_in' with the time.
    checkin: (p: CheckinPayload) => online(json<CheckinResult>('/v1/attendance/checkins', { ...o, method: 'POST', raw: JSON.stringify(p), timeoutMs: 45_000 })),
  };
}
export type CheckinClient = ReturnType<typeof createCheckinClient>;
