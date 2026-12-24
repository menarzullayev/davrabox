// The "active call" marker (decisions 70-78, 2026-12-02): where a tab returns to after a reload (F5) or when Chrome restores
// the tab. It lives in sessionStorage (one tab, gone when the tab closes) and only says WHERE to return: coming back is an
// ordinary join/status call, so the server still checks ban, lock, ended, passcode and guest policy. Never put it in a URL
// or a log: for a guest it holds the guest session token.

const KEY = 'davra.active';
/** A marker older than this is ignored (a tab left alone overnight must not jump into a meeting). */
export const ACTIVE_CALL_TTL_MS = 6 * 60 * 60 * 1000;
/** How often a running call says it is still there, so that a call longer than the limit above can still be returned to. */
export const ACTIVE_CALL_BEAT_MS = 5 * 60 * 1000;

export type CallStage = 'prejoin' | 'waiting' | 'call';
export type PanelName = 'chat' | 'people' | 'polls' | 'qa' | 'board';
const PANELS: readonly string[] = ['chat', 'people', 'polls', 'qa', 'board'];

export interface ActiveCall {
  v: 1;
  /** Epoch ms of the last write. */
  at: number;
  role: 'member' | 'guest';
  stage: CallStage;
  /** Meeting code, digits only. */
  code: string;
  /** Meeting passcode, when the person typed one (sessionStorage of this tab only, like the E2EE key). */
  pass?: string;
  /** Waiting-room request (member) or guest session id. */
  requestId?: string;
  guestToken?: string;
  /** Member: the organisation the meeting is in (null: the home one); another tab may have switched since. */
  org?: string | null;
  /** Microphone and camera as they were switched at the last write. */
  mic?: boolean;
  cam?: boolean;
  panel?: PanelName | null;
  pin?: string | null;
}

const bool = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
const str = (v: unknown, max = 4096): string | undefined => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined);

/** The stored marker, or null when there is none, it is too old, or it is not in the format of this version (dropped silently). */
export function loadActiveCall(now: () => number = Date.now, store: Pick<Storage, 'getItem' | 'removeItem'> = sessionStorage): ActiveCall | null {
  try {
    const raw = store.getItem(KEY);
    if (!raw) return null;
    const m = JSON.parse(raw) as Record<string, unknown> | null;
    const at = typeof m?.['at'] === 'number' ? m['at'] : 0;
    const code = str(m?.['code'], 12);
    const role = m?.['role'];
    const stage = m?.['stage'];
    const ok =
      m !== null && m['v'] === 1 && code !== undefined && /^\d{11,12}$/.test(code) && (role === 'member' || role === 'guest') && (stage === 'prejoin' || stage === 'waiting' || stage === 'call') && now() - at < ACTIVE_CALL_TTL_MS && at <= now() + 60_000;
    if (!ok) {
      store.removeItem(KEY);
      return null;
    }
    const guestToken = str(m['guestToken']);
    if (role === 'guest' && !guestToken) {
      store.removeItem(KEY);
      return null;
    }
    const panel = typeof m['panel'] === 'string' && PANELS.includes(m['panel']) ? (m['panel'] as PanelName) : null;
    return {
      v: 1,
      at,
      role,
      stage,
      code,
      ...(str(m['pass'], 128) ? { pass: str(m['pass'], 128) } : {}),
      ...(str(m['requestId'], 64) ? { requestId: str(m['requestId'], 64) } : {}),
      ...(guestToken ? { guestToken } : {}),
      ...(m['org'] === null ? { org: null } : str(m['org'], 64) ? { org: str(m['org'], 64)! } : {}),
      ...(bool(m['mic']) !== undefined ? { mic: bool(m['mic']) } : {}),
      ...(bool(m['cam']) !== undefined ? { cam: bool(m['cam']) } : {}),
      panel,
      pin: str(m['pin'], 200) ?? null,
    };
  } catch {
    return null;
  }
}

/**
 * Writes the marker. When the same call is already stored, the call-screen fields it holds (microphone, camera, open panel,
 * pinned tile) are kept unless the caller gives them. Storage that is full or blocked just means no restore.
 */
export function saveActiveCall(c: Omit<ActiveCall, 'v' | 'at'>, now: () => number = Date.now, store: Pick<Storage, 'getItem' | 'setItem'> = sessionStorage): void {
  try {
    let keep: Record<string, unknown> = {};
    const raw = store.getItem(KEY);
    if (raw) {
      const prev = JSON.parse(raw) as Record<string, unknown>;
      if (prev['code'] === c.code && prev['role'] === c.role) keep = { mic: prev['mic'], cam: prev['cam'], panel: prev['panel'], pin: prev['pin'] };
    }
    store.setItem(KEY, JSON.stringify({ ...keep, ...c, v: 1, at: now() }));
  } catch {
    /* no restore without storage */
  }
}

/** Updates the call-screen fields of an existing marker (stage "call") without touching how to get back in. */
export function patchActiveCall(p: Partial<Pick<ActiveCall, 'mic' | 'cam' | 'panel' | 'pin'>>, store: Pick<Storage, 'getItem' | 'setItem'> = sessionStorage, now: () => number = Date.now): void {
  try {
    const raw = store.getItem(KEY);
    if (!raw) return;
    const m = JSON.parse(raw) as Record<string, unknown>;
    store.setItem(KEY, JSON.stringify({ ...m, ...p, at: now() }));
  } catch {
    /* no restore without storage */
  }
}

// While the page is being reloaded or closed the room disconnects by itself (LiveKit does it on page leave) and the call
// screen would "leave": that is not the person leaving, so the marker must survive it. Registered at import time, before
// the room exists, so it runs first. `pageshow` resets it when the browser brings the page back from its back/forward cache.
let unloading = false;
if (typeof window !== 'undefined') {
  for (const ev of ['beforeunload', 'pagehide']) window.addEventListener(ev, () => { unloading = true; }, { capture: true });
  window.addEventListener('pageshow', () => { unloading = false; });
}

export function clearActiveCall(store: Pick<Storage, 'removeItem'> = sessionStorage): void {
  if (unloading) return;
  try {
    store.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
