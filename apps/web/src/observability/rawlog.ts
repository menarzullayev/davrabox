// RAW step log for owner-run device tests (docs/rawlog.md). Inert unless the page was opened once with ?rawlog=<token>[&dev=<label>]
// (the token is kept in localStorage and removed from the address bar; ?rawlog=off turns it off). Then every tap, route change,
// fetch result (with an x-request-id the API logs too), console warning/error and crash is posted to /api/v1/rawlog.
// Never logged: input values, query strings, URL fragments (the E2EE meeting key lives there), headers, request or response bodies.

const KEY = 'davra.rawlog';
const ENDPOINT = '/api/v1/rawlog';
const MAX_QUEUE = 1000;

export interface RawLogCfg {
  token: string;
  dev: string;
}

/** Path only: the query string can hold meeting codes and the fragment holds the E2EE key. */
export function sanitizeUrl(u: string): string {
  try {
    return new URL(u, 'http://x').pathname;
  } catch {
    return '[bad-url]';
  }
}

const SECRET_RE = /\b(password|passwd|passcode|secret|token|api[_-]?key|authorization)(["']?[ \t]*[:=][ \t]*["']?)[^\s"',;&]+/gi;
const BEARER_RE = /Bearer[ \t]+[A-Za-z0-9._~+/=-]+/gi;
const JWT_RE = /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
export function redact(s: string, max = 500): string {
  const cut = s.length > max ? `${s.slice(0, max)}...[truncated]` : s;
  return cut.replace(BEARER_RE, 'Bearer [redacted]').replace(JWT_RE, '[redacted-jwt]').replace(SECRET_RE, '$1$2[redacted]');
}

/** What was tapped: tag, id, role, aria-label, test id and a short own text. Form fields never contribute text or value. */
export function describeTarget(start: Element | null): Record<string, string> {
  const el = start?.closest('button,a,[role],input,select,textarea,label,summary,[data-testid]') ?? start;
  if (!el) return {};
  const tag = el.tagName.toLowerCase();
  const out: Record<string, string> = { tag };
  for (const [k, a] of [['id', 'id'], ['role', 'role'], ['aria', 'aria-label'], ['testid', 'data-testid'], ['type', 'type'], ['name', 'name']] as const) {
    const v = el.getAttribute(a);
    if (v) out[k] = redact(v, 60);
  }
  if (!/^(input|textarea|select)$/.test(tag)) {
    const t = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (t) out.text = redact(t, 40);
  }
  return out;
}

/** Reads ?rawlog=... once, stores it and cleans the address bar. Returns the active config or null (feature off). */
export function readConfig(loc: Location, store: Storage, hist: History): RawLogCfg | null {
  const q = new URLSearchParams(loc.search);
  const p = q.get('rawlog');
  if (p !== null) {
    if (p === 'off') store.removeItem(KEY);
    else if (p.length >= 24 && p.length <= 200) store.setItem(KEY, JSON.stringify({ token: p, dev: (q.get('dev') ?? 'device').replace(/[^\w.-]/g, '').slice(0, 24) || 'device' }));
    q.delete('rawlog');
    q.delete('dev');
    const qs = q.toString();
    hist.replaceState(hist.state, '', `${loc.pathname}${qs ? `?${qs}` : ''}${loc.hash}`);
  }
  try {
    const c = JSON.parse(store.getItem(KEY) ?? 'null') as Partial<RawLogCfg> | null;
    return c && typeof c.token === 'string' && typeof c.dev === 'string' ? { token: c.token, dev: c.dev } : null;
  } catch {
    return null;
  }
}

function rand(n: number): string {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('');
}

type Ev = Record<string, unknown>;

/** Installs the hooks on `win`; returns a function that sends what is queued and removes the hooks. */
export function startRawLog(cfg: RawLogCfg, win: Window & typeof globalThis = window): () => void {
  const sid = rand(4);
  const t0 = performance.now();
  const origFetch = win.fetch.bind(win);
  const origPush = win.history.pushState.bind(win.history);
  const origReplace = win.history.replaceState.bind(win.history);
  const origErr = win.console.error;
  const origWarn = win.console.warn;
  let seq = 0;
  let reqN = 0;
  let queue: Ev[] = [];
  let dropped = 0;
  let sending = false;

  const log = (k: string, d: Ev = {}): void => {
    queue.push({ ts: new Date().toISOString(), t: Math.round(performance.now() - t0), seq: seq++, k, ...d });
    if (queue.length > MAX_QUEUE) {
      queue = queue.slice(queue.length - MAX_QUEUE);
      dropped++;
    }
    if (queue.length >= 20) void flush();
  };
  const body = (events: Ev[]) => JSON.stringify({ token: cfg.token, dev: cfg.dev, sid, events });

  async function flush(): Promise<void> {
    if (sending || queue.length === 0) return;
    sending = true;
    const batch = queue.slice(0, 100);
    try {
      const r = await origFetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body(batch), keepalive: true });
      if (r.ok || r.status === 403 || r.status === 404) queue = queue.slice(batch.length); // 403/404: nobody is listening, do not pile up
    } catch {
      /* offline: keep the queue and retry on the next tick */
    }
    sending = false;
  }
  const beacon = (): void => {
    if (queue.length === 0) return;
    if (win.navigator.sendBeacon?.(ENDPOINT, new Blob([body(queue.slice(0, 100))], { type: 'application/json' }))) queue = queue.slice(100);
  };

  win.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = sanitizeUrl(url);
    if (path === ENDPOINT) return origFetch(input, init);
    const rid = `${sid}-${++reqN}`;
    const mine = path.startsWith('/api/') && (url.startsWith('/') || url.startsWith(win.location.origin));
    let next = init;
    if (mine) {
      const h = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      h.set('x-request-id', rid);
      next = { ...init, headers: h };
    }
    const m = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const s = performance.now();
    try {
      const res = await origFetch(input, next);
      log('net', { m, path, rid: mine ? rid : undefined, status: res.status, ms: Math.round(performance.now() - s) });
      return res;
    } catch (e) {
      log('net', { m, path, rid: mine ? rid : undefined, err: redact(String(e), 200), ms: Math.round(performance.now() - s) });
      throw e;
    }
  };
  const nav = (how: string) => log('nav', { how, path: win.location.pathname });
  win.history.pushState = (...a) => (origPush(...a), nav('push'));
  win.history.replaceState = (...a) => (origReplace(...a), nav('replace'));
  const onPop = () => nav('pop');
  const onClick = (e: Event) => log('tap', describeTarget(e.target instanceof Element ? e.target : null));
  const onErr = (e: ErrorEvent) => log('error', { msg: redact(e.message ?? ''), at: `${sanitizeUrl(e.filename || '')}:${e.lineno}:${e.colno}` });
  const onRej = (e: PromiseRejectionEvent) => log('rejection', { msg: redact(String((e.reason as Error | undefined)?.stack ?? e.reason), 800) });
  const onVis = () => {
    log('vis', { state: win.document.visibilityState });
    if (win.document.visibilityState === 'hidden') beacon();
  };
  const onNet = (up: boolean) => () => log('net-state', { online: up });
  const wrap = (lvl: 'error' | 'warn', orig: (...a: unknown[]) => void) => (...a: unknown[]) => {
    log('console', { lvl, msg: redact(a.map((x) => (typeof x === 'string' ? x : x instanceof Error ? x.stack ?? x.message : safeJson(x))).join(' ')) });
    orig.apply(win.console, a);
  };
  win.console.error = wrap('error', origErr);
  win.console.warn = wrap('warn', origWarn);
  win.addEventListener('popstate', onPop);
  win.addEventListener('error', onErr);
  win.addEventListener('unhandledrejection', onRej);
  win.addEventListener('pagehide', beacon);
  win.addEventListener('online', onNet(true));
  win.addEventListener('offline', onNet(false));
  win.document.addEventListener('click', onClick, true);
  win.document.addEventListener('visibilitychange', onVis);
  const timer = win.setInterval(() => void flush(), 1500);

  const nvg = win.navigator as Navigator & { userAgentData?: { platform?: string }; connection?: { effectiveType?: string } };
  log('start', {
    path: win.location.pathname,
    ua: nvg.userAgent,
    platform: nvg.userAgentData?.platform ?? nvg.platform,
    vw: win.innerWidth,
    vh: win.innerHeight,
    dpr: win.devicePixelRatio,
    lang: nvg.language,
    online: nvg.onLine,
    net: nvg.connection?.effectiveType,
    native: Boolean((win as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()),
    dropped,
  });

  return () => {
    win.clearInterval(timer);
    win.fetch = origFetch;
    win.history.pushState = origPush;
    win.history.replaceState = origReplace;
    win.console.error = origErr;
    win.console.warn = origWarn;
    win.removeEventListener('popstate', onPop);
    win.removeEventListener('error', onErr);
    win.removeEventListener('unhandledrejection', onRej);
    win.removeEventListener('pagehide', beacon);
    win.document.removeEventListener('click', onClick, true);
    win.document.removeEventListener('visibilitychange', onVis);
    void flush();
  };
}

function safeJson(x: unknown): string {
  try {
    return JSON.stringify(x) ?? String(x);
  } catch {
    return String(x);
  }
}

/** Called once at start-up from main.tsx; does nothing unless the device was opted in with ?rawlog=<token>. */
export function initRawLog(): boolean {
  try {
    const cfg = readConfig(location, localStorage, history);
    if (!cfg) return false;
    startRawLog(cfg);
    return true;
  } catch {
    return false;
  }
}
