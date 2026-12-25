// Pure helpers of the "Add to calendar" feature (no DOM, no network).
import { fromWall } from '../profile/display';

export type CalProvider = 'google' | 'microsoft';
export const CAL_PROVIDERS: readonly CalProvider[] = ['google', 'microsoft'];

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
export const MAX_ATTENDEES = 50;
export const MIN_MINUTES = 5;
export const MAX_MINUTES = 12 * 60;

/** Splits free text into addresses (commas, semicolons, whitespace), removing duplicates ignoring case. */
export function parseAttendees(text: string): { emails: string[]; invalid: string[] } {
  const seen = new Set<string>();
  const emails: string[] = [];
  const invalid: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const v = raw.trim();
    if (!v) continue;
    if (!EMAIL_RE.test(v)) {
      invalid.push(v);
      continue;
    }
    const k = v.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    emails.push(v);
  }
  return { emails, invalid };
}

/** The meeting's scheduled time when it is still ahead, otherwise the next half hour. */
export function defaultStart(scheduledAt: string | null | undefined, now: Date): Date {
  if (scheduledAt) {
    const s = new Date(scheduledAt);
    if (!Number.isNaN(s.getTime()) && s.getTime() > now.getTime()) return s;
  }
  const d = new Date(now);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60);
  return d;
}

export interface EventBody {
  provider: CalProvider;
  start: string;
  end: string;
  attendees?: string[];
}

/** How far in the past a start may lie (a form left open a few minutes is still fine). */
export const PAST_GRACE_MS = 5 * 60_000;

/** `now`, when given, refuses a start more than PAST_GRACE_MS before it. */
export function buildEventBody(
  provider: CalProvider,
  startLocal: string,
  minutes: number,
  attendeesText: string,
  now?: Date,
): { ok: true; body: EventBody } | { ok: false; error: 'calBadTime' | 'calBadAttendees' } {
  const start = fromWall(startLocal);
  if (!start || !Number.isFinite(minutes) || minutes < MIN_MINUTES || minutes > MAX_MINUTES) return { ok: false, error: 'calBadTime' };
  if (now && start.getTime() < now.getTime() - PAST_GRACE_MS) return { ok: false, error: 'calBadTime' };
  const { emails, invalid } = parseAttendees(attendeesText);
  if (invalid.length > 0 || emails.length > MAX_ATTENDEES) return { ok: false, error: 'calBadAttendees' };
  const end = new Date(start.getTime() + minutes * 60_000);
  const body: EventBody = { provider, start: start.toISOString(), end: end.toISOString() };
  if (emails.length) body.attendees = emails;
  return { ok: true, body };
}

export type CalErrorKey = 'calNotConfigured' | 'calHostOnly' | 'calReconnect' | 'calBadInput' | 'calTooMany' | 'calFailed';

export function calendarErrorKey(status: number): CalErrorKey {
  switch (status) {
    case 503:
      return 'calNotConfigured';
    case 403:
      return 'calHostOnly';
    case 409:
      return 'calReconnect';
    case 400:
      return 'calBadInput';
    case 429:
      return 'calTooMany';
    default:
      return 'calFailed';
  }
}

export interface ReturnNotice {
  kind: 'connected' | 'denied' | 'error';
  provider: CalProvider;
}

/** What the API's OAuth callback redirected back with (`?calendar=connected&provider=google`). Unknown values are ignored. */
export function returnNotice(search: string): ReturnNotice | null {
  const p = new URLSearchParams(search);
  const kind = p.get('calendar');
  const provider = p.get('provider');
  if (kind !== 'connected' && kind !== 'denied' && kind !== 'error') return null;
  if (provider !== 'google' && provider !== 'microsoft') return null;
  return { kind, provider };
}

export function stripReturnParams(search: string): string {
  const p = new URLSearchParams(search);
  p.delete('calendar');
  p.delete('provider');
  const s = p.toString();
  return s ? `?${s}` : '';
}
