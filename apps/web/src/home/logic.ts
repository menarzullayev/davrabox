import { clock, deviceTimeZone, getDisplay, toWall, zoned } from '../profile/display';
// Pure logic of the home screens (no React, no DOM): join-code parsing and validation, grouping meetings on a day
// timeline with an injected clock, greeting and name extraction, time/date formatting driven by the dictionaries.
import type { Meeting } from '../api';

/** A meeting code is 11 or 12 digits (the same rule the sign-in redirect uses for ?join=). */
export const CODE_RE = /^[0-9]{11,12}$/;
export const CODE_MIN = 11;
export const CODE_MAX = 12;

export type JoinInvalidReason = 'notCode' | 'tooLong' | 'noCodeInLink';
export type JoinParse =
  | { status: 'empty' }
  | { status: 'incomplete'; digits: number; missing: number }
  | { status: 'valid'; code: string; fromLink: boolean }
  | { status: 'invalid'; reason: JoinInvalidReason };

/** "12345678901" -> "123 4567 8901" (progressive: also formats partial input). */
export function formatCode(code: string): string {
  const d = code.replace(/\D/g, '');
  // 11 digits (what the server makes) read 3-4-4; a 12-digit code reads in even groups of four.
  if (d.length === 12) return [d.slice(0, 4), d.slice(4, 8), d.slice(8)].join(' ');
  return [d.slice(0, 3), d.slice(3, 7), d.slice(7)].filter(Boolean).join(' ');
}

const DIGITS_ONLY = /^[\d\s.-]+$/;
const LINK_HINT = /[:/?#]|\.[A-Za-z]/;

/**
 * Understands what people paste into the join field: `12345678901`, `123 4567 8901`, `123-4567-8901`, a meeting
 * link (`https://host/?join=12345678901`, `https://host/join/12345678901`) or the desktop deep link
 * (`davrabox://join/12345678901`). Anything else is reported with a reason the UI can explain.
 */
export function parseJoinInput(raw: string): JoinParse {
  const s = raw.trim();
  if (!s) return { status: 'empty' };
  if (DIGITS_ONLY.test(s)) {
    const digits = s.replace(/\D/g, '');
    if (digits.length === 0) return { status: 'invalid', reason: 'notCode' };
    if (digits.length > CODE_MAX) return { status: 'invalid', reason: 'tooLong' };
    if (digits.length < CODE_MIN) return { status: 'incomplete', digits: digits.length, missing: CODE_MIN - digits.length };
    return { status: 'valid', code: digits, fromLink: false };
  }
  if (LINK_HINT.test(s)) {
    const m = /[?&#]join=(\d{11,12})(?!\d)/.exec(s) ?? /\/(\d{11,12})(?=$|[/?#])/.exec(s);
    if (m?.[1]) return { status: 'valid', code: m[1], fromLink: true };
    return { status: 'invalid', reason: 'noCodeInLink' };
  }
  return { status: 'invalid', reason: 'notCode' };
}

/** The short share link `https://host/j/<code>` (decision 60): it is redirected to the application with the join field pre-filled; `/app?join=` links keep working. */
export function joinLink(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, '')}/j/${encodeURIComponent(code)}`;
}

// ---- day timeline -------------------------------------------------------------------------------------------

export interface TimelineMeeting extends Meeting {
  /** Parsed scheduled_at, null when the meeting is not scheduled (or the value is not a date). */
  start: Date | null;
  /** Parsed created_at, null when the API did not send it (or the value is not a date). */
  created: Date | null;
}

export interface Timeline {
  now: TimelineMeeting[];
  later: TimelineMeeting[];
  upcoming: TimelineMeeting[];
  recent: TimelineMeeting[];
  earlier: TimelineMeeting[];
}

export type TimelineGroup = keyof Timeline;
export const GROUP_ORDER: readonly TimelineGroup[] = ['now', 'later', 'upcoming', 'recent', 'earlier'];

/** A meeting counts as "now" from its start until this long after it (the API has no end time). */
/** An unscheduled meeting created longer ago than this is no longer "ongoing": it moves to the past ones (still joinable). */
export const RECENT_UNSCHEDULED_H = 24;

export const NOW_WINDOW_MIN = 60;

/** Ended meetings and those without a time are "removed from the list"; one that is still ahead is "cancelled" (same server action, clearer words). */
export const listedOnly = (m: TimelineMeeting, group: TimelineGroup): boolean => Boolean(m.ended_at) || group === 'recent' || group === 'earlier';

/** The same calendar day in the zone the lists show times in. */
const sameDay = (a: Date, b: Date) => toWall(a).slice(0, 10) === toWall(b).slice(0, 10);

function parseStart(v: string | null): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Groups meetings for the home timeline. `now` is injected so the result is deterministic.
 *  - now: started within the last hour; later: starts later today; upcoming: starts on a later day;
 *  - earlier: started more than an hour ago (latest first); recent: not scheduled (newest created first; the order
 *    the API gave is kept for meetings without created_at); one created more than RECENT_UNSCHEDULED_H hours ago goes
 *    to earlier, so the Ongoing tab is not filled with old links.
 */
export function groupMeetings(meetings: readonly Meeting[], now: Date, windowMin = NOW_WINDOW_MIN): Timeline {
  const out: Timeline = { now: [], later: [], upcoming: [], recent: [], earlier: [] };
  const windowMs = windowMin * 60_000;
  for (const m of meetings) {
    const start = parseStart(m.scheduled_at);
    const row: TimelineMeeting = { ...m, start, created: parseStart(m.created_at ?? null) };
    if (m.live) out.now.push(row); // people are in it, however long ago it began
    else if (m.ended_at) out.earlier.push(row); // ended by the host (decision 62), whether or not it was scheduled
    else if (!start) (row.created && now.getTime() - row.created.getTime() > RECENT_UNSCHEDULED_H * 3_600_000 ? out.earlier : out.recent).push(row);
    else if (start.getTime() > now.getTime()) (sameDay(start, now) ? out.later : out.upcoming).push(row);
    else if (now.getTime() - start.getTime() < windowMs) out.now.push(row);
    else out.earlier.push(row);
  }
  const when = (r: TimelineMeeting) => (r.start ?? r.created)?.getTime() ?? 0;
  const byStart = (a: TimelineMeeting, b: TimelineMeeting) => a.start!.getTime() - b.start!.getTime();
  out.now.sort((a, b) => when(a) - when(b));
  out.later.sort(byStart);
  out.upcoming.sort(byStart);
  out.earlier.sort((a, b) => when(b) - when(a));
  out.recent.sort((a, b) => (b.created?.getTime() ?? 0) - (a.created?.getTime() ?? 0)); // stable: no created_at keeps API order
  return out;
}

/**
 * The home screen's short list: what still matters (live now, later today, upcoming, rooms without a time), at most
 * `perGroup` of each and never the ended ones; a room made a moment ago is the first of its group, so it always shows.
 * The Meetings page has the whole list; `total` says how many it holds.
 */
export function previewTimeline(t: Timeline, perGroup = 3): { timeline: Timeline; shown: number; total: number } {
  const timeline: Timeline = { now: t.now.slice(0, perGroup), later: t.later.slice(0, perGroup), upcoming: t.upcoming.slice(0, perGroup), recent: t.recent.slice(0, perGroup), earlier: [] };
  const shown = timeline.now.length + timeline.later.length + timeline.upcoming.length + timeline.recent.length;
  const total = t.now.length + t.later.length + t.upcoming.length + t.recent.length + t.earlier.length;
  return { timeline, shown, total };
}

export type CreatedLabel =
  | { key: 'hCreatedJustNow' }
  | { key: 'hCreatedAt'; vars: { time: string } }
  | { key: 'hCreatedOn'; vars: { day: number; month: string; time: string } };

/**
 * "Created just now / Created 15:24 / Created 21 November, 15:24" for a meeting without a schedule. Under a minute
 * (a small clock skew into the future counts too) is "just now"; the same calendar day shows the time only.
 */
export function createdLabel(created: Date | null, now: Date, monthNames: readonly string[]): CreatedLabel | null {
  if (!created) return null;
  const age = now.getTime() - created.getTime();
  if (age < 60_000 && age > -5 * 60_000) return { key: 'hCreatedJustNow' };
  const time = formatClock(created);
  if (sameDay(created, now)) return { key: 'hCreatedAt', vars: { time } };
  const day = zoned(created);
  return { key: 'hCreatedOn', vars: { day: day.getDate(), month: monthNames[day.getMonth()] ?? '', time } };
}

export type MeetingTab = 'ongoing' | 'upcoming' | 'ended';
export const TAB_ORDER: readonly MeetingTab[] = ['ongoing', 'upcoming', 'ended'];
/**
 * Which timeline groups each tab shows. Meetings without a schedule can be joined at any time, so they sit under
 * Ongoing with the ones that are running now.
 */
export const TAB_GROUPS: Record<MeetingTab, readonly TimelineGroup[]> = {
  ongoing: ['now', 'recent'],
  upcoming: ['later', 'upcoming'],
  ended: ['earlier'],
};

export const tabSize = (t: Timeline, tab: MeetingTab): number => TAB_GROUPS[tab].reduce((n, g) => n + t[g].length, 0);

/** The tab opened first: the first one that has meetings, Ongoing when there are none at all. */
export function defaultTab(t: Timeline): MeetingTab {
  return TAB_ORDER.find((tab) => tabSize(t, tab) > 0) ?? 'ongoing';
}

export const timelineSize = (t: Timeline): number => GROUP_ORDER.reduce((n, g) => n + t[g].length, 0);

// ---- greeting and names ------------------------------------------------------------------------------------

export type GreetingSlot = 'morning' | 'day' | 'evening' | 'night';

export function greetingSlot(now: Date): GreetingSlot {
  const h = zoned(now).getHours();
  if (h >= 5 && h < 11) return 'morning';
  if (h >= 11 && h < 17) return 'day';
  if (h >= 17 && h < 23) return 'evening';
  return 'night';
}

export interface ProfileLike {
  given_name?: unknown;
  name?: unknown;
  preferred_username?: unknown;
  email?: unknown;
  sub?: unknown;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const capitalize = (w: string) => (w ? w.charAt(0).toLocaleUpperCase() + w.slice(1) : w);

/** First name for the greeting: given_name, else the first word of the name, else the e-mail local part; "" if none. */
export function firstName(p: ProfileLike | undefined | null): string {
  if (!p) return '';
  const given = str(p.given_name).split(/\s+/)[0];
  if (given) return given;
  const full = str(p.name).split(/\s+/)[0];
  if (full) return full;
  for (const src of [str(p.preferred_username), str(p.email).split('@')[0] ?? '']) {
    const w = src.split(/[._\-+\s]+/)[0];
    if (w && /\p{L}/u.test(w)) return capitalize(w);
  }
  return '';
}

/** Full display name for the account chip. */
export function displayName(p: ProfileLike | undefined | null): string {
  if (!p) return '';
  return str(p.name) || str(p.preferred_username) || str(p.email);
}

// ---- time and date formatting ------------------------------------------------------------------------------

const pad2 = (n: number) => String(n).padStart(2, '0');

/** "09:05" by default (24 h, the same in every language); the profile's time zone and 12/24 h choice apply. */
export function formatClock(d: Date): string {
  const c = getDisplay();
  if (!c.timeZone && c.timeFormat !== '12h') return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  return clock(d, c);
}

/** "27.11" (or "11/27" for the month-first choice): the short date shown above the clock in day-spanning groups. */
export function shortDate(d: Date): string {
  const c = getDisplay();
  const f = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: '2-digit', ...(c.timeZone ? { timeZone: c.timeZone } : {}) });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(d)) p[x.type] = x.value;
  return c.dateFormat === 'mdy' ? `${p['month']}/${p['day']}` : `${p['day']}.${p['month']}`;
}

/** The zone the lists show times in: the profile's choice, else the device's own. */
export function displayZone(): string {
  return getDisplay().timeZone || deviceTimeZone();
}

export interface DayNames {
  /** Seven names starting with Sunday (Date#getDay order). */
  weekdays: readonly string[];
  /** Twelve names starting with January, already in the case the template needs. */
  months: readonly string[];
  /** Template with {weekday}, {day}, {month}. */
  template: string;
}

/** Splits a dictionary list entry ("a,b,c") into trimmed names. */
export const splitNames = (s: string): string[] => s.split(',').map((x) => x.trim());

export function formatDay(at: Date, names: DayNames): string {
  const d = zoned(at);
  return names.template
    .replace('{weekday}', names.weekdays[d.getDay()] ?? '')
    .replace('{day}', String(d.getDate()))
    .replace('{month}', names.months[d.getMonth()] ?? '');
}

export function fillTemplate(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

// ---- plan and limits ---------------------------------------------------------------------------------------

export interface PlanSummary {
  /** trial: a running free trial; expired: the trial is over; standard: no trial, but meetings have a time limit; unlimited: the "max" plan. */
  kind: 'trial' | 'expired' | 'standard' | 'unlimited';
  /** Whole days left, rounded up (a trial with 5 h left shows 1); 0 once it is over; null when there is no end date. */
  daysLeft: number | null;
  expired: boolean;
  /** null = no limit ("Unlimited"), never "0". */
  maxParticipants: number | null;
  maxMinutes: number | null;
}

/** A licence limit that means something: a positive whole number. NULL, 0 or garbage is "no limit". */
const limit = (n: number | null | undefined): number | null => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : null);

/**
 * What the "Plan & Limits" card shows. A trial organisation gets its days and limits; an organisation without a trial
 * gets "Standard" with its meeting length, or "Unlimited" on the max plan. null when there is nothing trustworthy to show: no
 * data, a broken date, or a personal workspace (its caps are not part of this answer).
 */
export function planSummary(
  s: { trial: boolean; endsAt: string | null; maxParticipants: number | null; maxMinutes: number | null } | null | undefined,
  now: Date,
  opts: { personal?: boolean } = {},
): PlanSummary | null {
  if (!s || opts.personal) return null;
  if (!s.trial || !s.endsAt) {
    if (s.trial) return null;
    return { kind: limit(s.maxMinutes) ? 'standard' : 'unlimited', daysLeft: null, expired: false, maxParticipants: limit(s.maxParticipants), maxMinutes: limit(s.maxMinutes) };
  }
  const end = Date.parse(s.endsAt);
  if (!Number.isFinite(end)) return null;
  const left = end - now.getTime();
  const expired = left <= 0;
  return { kind: expired ? 'expired' : 'trial', daysLeft: expired ? 0 : Math.ceil(left / 86_400_000), expired, maxParticipants: limit(s.maxParticipants), maxMinutes: limit(s.maxMinutes) };
}
