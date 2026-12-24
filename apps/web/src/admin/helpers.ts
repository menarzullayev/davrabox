import { ApiError } from '../api';
import type { Key } from '../i18n';
import type { AdminClient, AdminUser, AuditFilters, Page } from './client';
import { dateText } from '../ui/dates';
import { canonicalPath, parseAppRoute } from '../routes';

/** Replaces `{name}`-style placeholders; unknown placeholders stay untouched. */
export function fmt(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

/** What to call a person: their name, else the login or the address they sign in with (an employee may have no e-mail). */
export function personName(u: Pick<AdminUser, 'displayName' | 'email'> & { login?: string | null }): string {
  return u.displayName || u.login || u.email;
}

/** Everybody in the organisation, page after page (the API gives at most 100 at once): for the lists people are chosen from. */
export async function everyUser(client: Pick<AdminClient, 'listUsers'>): Promise<AdminUser[]> {
  const out: AdminUser[] = [];
  let cursor: string | null = null;
  do {
    const page: Page<AdminUser> = await client.listUsers({ limit: 100, cursor });
    out.push(...page.items);
    cursor = page.next;
  } while (cursor);
  return out.sort((a, b) => personName(a).localeCompare(personName(b)));
}

export interface ErrorContext {
  /** Message key used for HTTP 409 in this operation (e.g. "department has users"). */
  conflict?: Key;
  /** Message key used for HTTP 400 in this operation, when the API refuses it for a known reason. */
  badRequest?: Key;
}

/** Maps an API failure to a user-facing message key. Never exposes server internals except 400 validation text. */
export function adminErrorKey(e: unknown, ctx: ErrorContext = {}): Key {
  if (e instanceof ApiError) {
    switch (e.status) {
      case 400:
        return ctx.badRequest ?? 'admErrBadRequest';
      case 403:
        return 'admErrForbidden';
      case 404:
        return 'errNotFound';
      case 409:
        // The seat limit can refuse many unrelated operations (create, unblock, bulk enable): it has its own code and message.
        if (e.code === 'seat_limit') return 'admErrSeatLimit';
        return ctx.conflict ?? 'admErrConflict';
      case 429:
        return 'errTooMany';
      case 503:
        return 'admErrUnavailable';
      default:
        return 'errGeneric';
    }
  }
  return 'errGeneric';
}

export function isForbidden(e: unknown): boolean {
  return e instanceof ApiError && e.status === 403;
}

// ---- Policies -------------------------------------------------------------------------------------------------

export const MIN_PARTICIPANTS = 2;
export const MAX_PARTICIPANTS = 300;

/** Parses the max-participants field; returns null unless it is a whole number within 2..300. */
export function parseMaxParticipants(input: string): number | null {
  const s = input.trim();
  if (!/^\d{1,4}$/.test(s)) return null;
  const n = Number(s);
  return n >= MIN_PARTICIPANTS && n <= MAX_PARTICIPANTS ? n : null;
}

// ---- Audit filters --------------------------------------------------------------------------------------------

/** Converts a `datetime-local` value (local wall time) to an ISO-8601 UTC instant; empty or invalid -> undefined. */
export function localInputToIso(value: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

/** The reverse of localInputToIso for the date pickers: `YYYY-MM-DDTHH:MM` in local wall time. */
export function toLocalInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Quick ranges of the audit filter: the last N hours up to now. */
export const AUDIT_PRESETS = [
  { id: 'admPreset24h', hours: 24 },
  { id: 'admPreset7d', hours: 24 * 7 },
  { id: 'admPreset30d', hours: 24 * 30 },
] as const;

export function presetRange(hours: number, now: Date = new Date()): { from: string; to: string } {
  return { from: toLocalInput(new Date(now.getTime() - hours * 3600_000)), to: '' };
}

export interface AuditForm {
  from: string;
  to: string;
  action: string;
  actor: string;
  target: string;
}

export const EMPTY_AUDIT_FORM: AuditForm = { from: '', to: '', action: '', actor: '', target: '' };

/** Turns the form into API filters; returns an error key when the range is inverted. */
export function toAuditFilters(form: AuditForm): { filters: AuditFilters; error: Key | null } {
  const from = localInputToIso(form.from);
  const to = localInputToIso(form.to);
  if (from && to && from > to) return { filters: {}, error: 'admErrRange' };
  const filters: AuditFilters = {};
  if (from) filters.from = from;
  if (to) filters.to = to;
  for (const k of ['action', 'actor', 'target'] as const) {
    const v = form[k].trim();
    if (v) filters[k] = v;
  }
  return { filters, error: null };
}

/** Locale-aware timestamp; falls back to the raw text when the value is not a date. */
export function formatTimestamp(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return dateText(locale, d, { time: true });
  } catch {
    return d.toLocaleString();
  }
}

// ---- Cursor pagination ----------------------------------------------------------------------------------------

export interface PagedState<T> {
  items: T[];
  next: string | null;
}

/** Appends a page (load more) or replaces the list (first page), skipping ids already shown. */
export function mergePage<T extends { id: string }>(prev: PagedState<T>, page: Page<T>, append: boolean): PagedState<T> {
  if (!append) return { items: [...page.items], next: page.next };
  const seen = new Set(prev.items.map((i) => i.id));
  return { items: [...prev.items, ...page.items.filter((i) => !seen.has(i.id))], next: page.next };
}

// ---- Temporary password lifecycle -----------------------------------------------------------------------------

/**
 * The temporary password exists only in the `shown` phase. Every other phase holds no secret, so leaving the phase
 * (dismiss, or any new creation flow) drops it. Nothing here touches storage.
 */
export type CreateFlow =
  | { phase: 'closed' }
  | { phase: 'form' }
  | { phase: 'shown'; email: string; temporaryPassword: string };

export type CreateFlowAction =
  | { type: 'open' }
  | { type: 'created'; email: string; temporaryPassword: string }
  | { type: 'dismiss' };

export function createFlowReducer(state: CreateFlow, action: CreateFlowAction): CreateFlow {
  switch (action.type) {
    case 'open':
      return { phase: 'form' };
    case 'created':
      return state.phase === 'form' ? { phase: 'shown', email: action.email, temporaryPassword: action.temporaryPassword } : state;
    case 'dismiss':
      return { phase: 'closed' };
  }
}

// ---- Sign-in return path --------------------------------------------------------------------------------------

const RETURN_KEY = 'postLoginPath';

export function isAdminPath(pathname: string): boolean {
  return parseAppRoute(pathname).kind === 'admin';
}

/** The pages a sign-in may come back to (a fixed list, so the stored value can never send anyone elsewhere). */
const RETURN_PATHS = ['/admin', '/hr', '/platform', '/meetings', '/recordings', '/whiteboards', '/settings', '/devices', '/profile', '/appearance'];

/**
 * Remembers where the person was headed across the Keycloak redirect (which always returns to /app): the admin console or
 * one of the application's sections, so a shared link such as /settings opens that page after signing in.
 */
export function rememberReturnPath(pathname: string, store: Pick<Storage, 'setItem'> = sessionStorage): void {
  const kind = parseAppRoute(pathname).kind;
  const p = kind === 'admin' ? '/admin' : kind === 'hr' ? '/hr' : canonicalPath(pathname);
  if (!RETURN_PATHS.includes(p)) return;
  try {
    store.setItem(RETURN_KEY, p);
  } catch {
    /* storage unavailable */
  }
}

/** Returns and clears the remembered path (only one of RETURN_PATHS), else null. */
export function consumeReturnPath(store: Pick<Storage, 'getItem' | 'removeItem'> = sessionStorage): string | null {
  try {
    const v = store.getItem(RETURN_KEY);
    store.removeItem(RETURN_KEY);
    return v !== null && RETURN_PATHS.includes(v) ? v : null;
  } catch {
    return null;
  }
}

/** Set by the overview's "Invite a colleague" button: the users section opens its invite dialog once on arrival. */
export const OPEN_INVITE = 'davra.adm.openInvite';

/** The caller's role in the active organisation, as the API returned it (GET /v1/me/orgs). UI only; the API enforces. */
export function isActiveOrgAdmin(orgs: ReadonlyArray<{ role: string; active: boolean; disabled: boolean; kind?: string }> | undefined): boolean {
  return Boolean(orgs?.some((o) => o.active && !o.disabled && o.role === 'org_admin' && o.kind !== 'personal'));
}

/**
 * The active workspace is the account's personal one (migration 049): no organisation, attendance or admin screens there,
 * and its meetings are always "for everyone". UI only; the API enforces the same.
 */
export function isActivePersonal(orgs: ReadonlyArray<{ active: boolean; kind?: string }> | undefined): boolean {
  return Boolean(orgs?.some((o) => o.active && o.kind === 'personal'));
}
