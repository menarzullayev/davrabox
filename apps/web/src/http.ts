import { assertNoMeetingKey } from './e2ee/guard';
import { isManagedCall, managedOrg, setManagedOrg } from './platform/manage';
import { activeOrg, needsOrgHeader, setActiveOrg } from './platform/org';

// The one place that talks to /api: bearer token, X-Org, one 401 policy and one error type for every client.

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly detail: string = '',
    /** The API's stable machine-readable code, when it sent one (e.g. "email_taken"). */
    public readonly code?: string,
    /** Further details the API sent with the refusal (e.g. the organization's join notice). */
    public readonly extra?: Record<string, unknown>,
    /** Seconds the server asked us to wait (Retry-After), when it sent that. */
    public readonly retryAfter?: number,
  ) {
    super(`api ${status} ${detail}`);
  }
}

let sessionLost: ((token: string) => void) | null = null;
/** The app registers what to do when the API refuses the signed-in person's token (401) and it cannot be renewed. Guest tokens never reach it. */
export function onSessionLost(fn: ((token: string) => void) | null): void {
  sessionLost = fn;
}

let renewToken: ((sent: string) => Promise<string | null>) | null = null;
/** auth.ts registers how to renew after a 401: resolves the new access token, null when the session is really over, or throws when that could not be found out. */
export function setRenewer(fn: ((sent: string) => Promise<string | null>) | null): void {
  renewToken = fn;
}

/** A token, or a source of one (null: send no Authorization header). */
export type TokenArg = string | null | undefined | (() => Promise<string | null>);

export interface HttpOptions {
  method?: string;
  /** JSON body. */
  body?: unknown;
  /** Raw body (file, image) sent as application/octet-stream. */
  raw?: BodyInit;
  /** multipart/form-data (fields plus files); the browser sets the Content-Type with its boundary. */
  form?: FormData;
  token?: TokenArg;
  /** 'throw' (default for calls without a signed-in token) leaves a 401 to the caller; 'session' renews once, then ends the session. */
  unauthorized?: 'session' | 'throw';
  signal?: AbortSignal;
  timeoutMs?: number;
  headers?: Record<string, string>;
  credentials?: RequestCredentials;
  fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
}

async function resolve(t: TokenArg): Promise<string | null> {
  return typeof t === 'function' ? t() : (t ?? null);
}

function parseRetryAfter(res: Response): number | undefined {
  const v = res.headers.get('Retry-After');
  if (!v) return undefined;
  const n = Number(v);
  if (Number.isFinite(n)) return Math.max(0, n);
  const at = Date.parse(v);
  return Number.isNaN(at) ? undefined : Math.max(0, (at - Date.now()) / 1000);
}

async function once(path: string, o: HttpOptions, token: string | null): Promise<Response> {
  const url = `/api${path}`;
  const headers: Record<string, string> = { ...o.headers };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (o.raw !== undefined) headers['Content-Type'] = 'application/octet-stream';
  else if (o.form === undefined && o.body !== undefined) headers['Content-Type'] = 'application/json';
  const managed = token && isManagedCall(url) ? managedOrg() : null;
  if (managed) headers['X-Manage-Org'] = managed.slug;
  const org = activeOrg();
  if (!managed && org && needsOrgHeader(url, Boolean(token)) && !headers['X-Org']) headers['X-Org'] = org;
  const body = o.raw !== undefined ? o.raw : o.form !== undefined ? o.form : o.body !== undefined ? JSON.stringify(o.body) : undefined;
  assertNoMeetingKey({ url, headers, body: typeof body === 'string' ? body : undefined }); // an E2EE meeting key never leaves the browser
  let signal = o.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (o.timeoutMs) {
    const ctl = new AbortController();
    timer = setTimeout(() => ctl.abort(), o.timeoutMs);
    o.signal?.addEventListener('abort', () => ctl.abort(), { once: true });
    signal = ctl.signal;
  }
  try {
    const f = o.fetchFn ?? ((i, init) => fetch(i, init));
    return await f(url, { method: o.method ?? 'GET', headers, body, signal, ...(o.credentials ? { credentials: o.credentials } : {}) });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Sends the request and returns the response whatever its status (callers that map statuses themselves). Network failures throw. */
export async function send(path: string, o: HttpOptions = {}): Promise<Response> {
  let token = await resolve(o.token);
  let res = await once(path, o, token);
  const policy = o.unauthorized ?? (o.token ? 'session' : 'throw');
  const sent = token;
  if (res.status === 401 && token && policy === 'session') {
    // The token may only have expired a moment ago: renew once (all tabs and callers share one renewal) and retry once.
    let unsure = false;
    const renewed = renewToken
      ? await renewToken(token).catch(() => {
          unsure = true; // a network break or a restarting identity provider says nothing about the session
          return null;
        })
      : null;
    if (renewed && renewed !== token) {
      token = typeof o.token === 'function' ? await resolve(o.token).catch(() => renewed) : renewed;
      res = await once(path, o, token);
    }
    if (res.status === 401 && !unsure) sessionLost?.(sent ?? ''); // the token the app knows, not the retried one
  }
  return res;
}

/** Pulls `message` out of a `{statusCode,message}` error body (Nest validation errors use an array). */
export function errorDetail(body: unknown): string {
  if (body === null || typeof body !== 'object') return '';
  const m = (body as { message?: unknown }).message;
  if (Array.isArray(m)) return m.map(String).join('; ');
  return typeof m === 'string' ? m : '';
}

const MANAGE_LOST = ['platform administrator only', 'no such organization'];
/** Refusals that mean "this account cannot work in the chosen organisation". */
const ORG_LOST = ['not a member of this organization', 'account is disabled'];

export async function toError(res: Response, o: HttpOptions = {}): Promise<ApiError> {
  let detail = '';
  let code: string | undefined;
  let extra: Record<string, unknown> | undefined;
  try {
    const b = (await res.json()) as { message?: unknown; code?: unknown };
    detail = errorDetail(b);
    code = typeof b.code === 'string' ? b.code : undefined;
    extra = b as Record<string, unknown>;
  } catch {
    /* body was not JSON */
  }
  // The remembered organisation is closed to this account (removed, blocked there, suspended, or left over from another account):
  // forget it and start again from the home organisation. A call that named its organisation itself only gets the refusal.
  if (res.status === 403 && ORG_LOST.includes(detail) && activeOrg() && !o.headers?.['X-Org']) {
    setActiveOrg(null);
    location.reload();
  }
  // The opened organisation is gone, or somebody else is signed in now in this tab: back to the person's own.
  if (res.status === 403 && MANAGE_LOST.includes(detail) && managedOrg()) {
    setManagedOrg(null);
    location.reload();
  }
  return new ApiError(res.status, detail, code, extra, parseRetryAfter(res));
}

/** Like send(), but a refusal throws ApiError. */
export async function request(path: string, o: HttpOptions = {}): Promise<Response> {
  const res = await send(path, o);
  if (!res.ok) throw await toError(res, o);
  return res;
}

/** JSON in, JSON out (an empty body, e.g. 204, gives undefined). */
export async function json<T>(path: string, o: HttpOptions = {}): Promise<T> {
  const text = await (await request(path, o)).text();
  return (text ? JSON.parse(text) : undefined) as T;
}
