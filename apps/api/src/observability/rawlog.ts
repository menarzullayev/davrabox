import { appendFileSync, mkdirSync, statSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { redactText } from './redact.js';

// RAW step log for owner-run device tests (docs/rawlog.md). OFF unless RAWLOG_TOKEN (24+ chars) is set: then every route
// answers 404. Devices post batches of steps (taps, navigation, fetch results, errors); the API appends them, plus its own
// per-request lines with the same requestId, to one JSONL file per day, so a phone step and the API call it caused sit on one timeline.

export const MAX_EVENTS = 200;
export const MAX_STR = 1000;
const DAY_CAP_BYTES = 200 * 1024 * 1024;

export type RawLogResult = { status: 'disabled' | 'forbidden' | 'bad' | 'full' | 'ok'; written?: number };

function cap(v: unknown, depth = 0): unknown {
  if (typeof v === 'string') return redactText(v.length > MAX_STR ? `${v.slice(0, MAX_STR)}...[truncated]` : v);
  if (typeof v === 'number' || typeof v === 'boolean' || v === null) return v;
  if (depth >= 3) return '[deep]';
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => cap(x, depth + 1));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v).slice(0, 30)) out[k.slice(0, 40)] = cap(x, depth + 1);
    return out;
  }
  return undefined;
}

function sameToken(a: unknown, b: string): boolean {
  if (typeof a !== 'string') return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function createRawLog(env: NodeJS.ProcessEnv = process.env, now: () => Date = () => new Date()) {
  const token = env.RAWLOG_TOKEN ?? '';
  const enabled = token.length >= 24;
  const dir = env.RAWLOG_DIR || join(process.cwd(), 'rawlog');
  const sizes = new Map<string, number>();

  function write(obj: Record<string, unknown>): boolean {
    const ts = now();
    const file = join(dir, `rawlog-${ts.toISOString().slice(0, 10)}.jsonl`);
    let size = sizes.get(file);
    if (size === undefined) {
      mkdirSync(dir, { recursive: true });
      try {
        size = statSync(file).size;
      } catch {
        size = 0;
      }
    }
    if (size >= DAY_CAP_BYTES) return false;
    const line = `${JSON.stringify({ recvTs: ts.toISOString(), ...obj })}\n`;
    appendFileSync(file, line);
    sizes.set(file, size + Buffer.byteLength(line));
    return true;
  }

  return {
    enabled,
    dir,
    /** One server-side line (the API's own request log), written only while enabled. */
    api(line: string): void {
      if (!enabled) return;
      try {
        write({ src: 'api', ...(JSON.parse(line) as Record<string, unknown>) });
      } catch {
        /* a log line must never break a request */
      }
    },
    /** A batch from a device: { token, dev, sid, events: [{ ts, seq, k, ... }] }. */
    ingest(body: unknown): RawLogResult {
      if (!enabled) return { status: 'disabled' };
      const b = body as { token?: unknown; dev?: unknown; sid?: unknown; events?: unknown } | null;
      if (!b || typeof b !== 'object') return { status: 'bad' };
      if (!sameToken(b.token, token)) return { status: 'forbidden' };
      if (!Array.isArray(b.events) || b.events.length === 0 || b.events.length > MAX_EVENTS) return { status: 'bad' };
      const dev = typeof b.dev === 'string' ? b.dev.replace(/[^\w.-]/g, '').slice(0, 24) : 'unknown';
      const sid = typeof b.sid === 'string' ? b.sid.replace(/[^\w.-]/g, '').slice(0, 24) : 'unknown';
      let written = 0;
      for (const e of b.events) {
        if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
        if (!write({ src: 'device', dev, sid, ...(cap(e) as Record<string, unknown>) })) return { status: 'full', written };
        written++;
      }
      return { status: 'ok', written };
    },
  };
}

export const rawLog = createRawLog();
