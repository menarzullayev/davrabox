import { json, type HttpOptions } from '../http';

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

/** The employee's own attendance calls (GET me, POST challenge, POST checkins). */
export function createCheckinClient(getToken: () => Promise<string>, fetchFn?: HttpOptions['fetchFn']) {
  const o = { token: getToken, fetchFn };
  return {
    me: () => json<CheckinMe>('/v1/attendance/me', o),
    challenge: () => json<Challenge>('/v1/attendance/challenge', { ...o, method: 'POST' }),
    // JSON sent as a raw body: the frames are larger than the API's default JSON limit.
    checkin: (p: CheckinPayload) => json<CheckinResult>('/v1/attendance/checkins', { ...o, method: 'POST', raw: JSON.stringify(p) }),
  };
}
export type CheckinClient = ReturnType<typeof createCheckinClient>;
