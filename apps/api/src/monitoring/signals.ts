import { Counter, Histogram } from 'prom-client';

/**
 * Product signals (docs/monitoring.md): what breaks for people, not only whether a process answers.
 * Every recorder does two things: it increments a Prometheus metric (for the optional Prometheus stack) and it feeds the
 * in-memory window that the API's own threshold alerter reads (alerter.ts), so alerts work without any extra service.
 *
 * Labels are bounded sets of codes chosen here; no user input, identifier, image or embedding can reach a label or the window.
 */

// --- metrics ------------------------------------------------------------------------------------------------------------
export const checkinAttempts = new Counter({
  name: 'davra_checkin_attempts_total',
  help: 'Attendance check-in attempts by source (app, kiosk), outcome (accepted, refused) and refusal code',
  labelNames: ['source', 'outcome', 'reason'] as const,
});
export const faceRequestDuration = new Histogram({
  name: 'davra_face_request_duration_seconds',
  help: 'Calls to the face service by operation (enroll, verify, identify) and outcome (accept, reject, confirm, refused, error)',
  labelNames: ['op', 'outcome'] as const,
  buckets: [0.25, 0.5, 1, 2, 3, 5, 8, 12, 15],
});
export const faceRejectReasons = new Counter({
  name: 'davra_face_reject_reasons_total',
  help: 'Reasons the face service gave when it did not accept (pose_mismatch, no_match, no_face, ...), by operation',
  labelNames: ['op', 'reason'] as const,
});
export const livekitApiErrors = new Counter({
  name: 'davra_livekit_api_errors_total',
  help: 'Media server API calls that failed, by operation',
  labelNames: ['op'] as const,
});

// --- bounded code sets --------------------------------------------------------------------------------------------------
/** Refusal codes of the check-in and kiosk services (refuse(..., code)); anything else is counted as "other". */
export const CHECKIN_CODES = new Set([
  'rate_limited', 'storage_unavailable', 'not_an_employee', 'computer_not_allowed', 'ip_not_allowed', 'outside_checkin_window', 'mock_location',
  'already_checked_in', 'low_accuracy', 'outside_zone', 'challenge_used', 'challenge_expired', 'challenge_invalid', 'frame_count', 'bad_frame', 'no_reference_photo',
  'face_unavailable', 'liveness_failed', 'face_quality', 'face_mismatch', 'key_unavailable', 'reference_unreadable', 'gallery_too_large',
  'pairing_code_invalid', 'confirmation_invalid', 'confirmation_used', 'confirmation_expired', 'not_offered', 'frames_changed', 'zone_missing', 'error',
]);
/** Reasons of the face service (apps/face/app/logic.py), with the frame prefix and the pose name removed. */
export const FACE_REASONS = new Set(['pose_mismatch', 'no_match', 'no_face', 'many_faces', 'low_quality', 'duplicate', 'antispoof', 'antispoof_unavailable', 'invalid_input']);
export type CheckinSource = 'app' | 'kiosk';
export type FaceOp = 'enroll' | 'verify' | 'identify';

/** "frame2:pose_mismatch:left" -> "pose_mismatch"; "frame0_frame1:duplicate" -> "duplicate"; "front:antispoof" -> "antispoof". */
export function faceReasonCode(raw: string): string {
  const parts = raw.split(':');
  for (const p of parts) if (FACE_REASONS.has(p)) return p;
  return 'other';
}

// --- the alerter's window -----------------------------------------------------------------------------------------------
interface Bucket {
  minute: number;
  counts: Map<string, number>;
  samples: Map<string, number[]>;
}
const MAX_SAMPLES_PER_MINUTE = 500;

/** Counts and latency samples in one-minute buckets, kept for `keepMinutes`. Memory is bounded by the key set and the sample cap. */
export class SignalWindow {
  private buckets: Bucket[] = [];
  constructor(private readonly keepMinutes = 60, private readonly now: () => number = Date.now) {}

  private bucket(): Bucket {
    const minute = Math.floor(this.now() / 60_000);
    const last = this.buckets[this.buckets.length - 1];
    if (last && last.minute === minute) return last;
    const b: Bucket = { minute, counts: new Map(), samples: new Map() };
    this.buckets.push(b);
    this.buckets = this.buckets.filter((x) => x.minute > minute - this.keepMinutes);
    return b;
  }

  inc(key: string, n = 1): void {
    const b = this.bucket();
    b.counts.set(key, (b.counts.get(key) ?? 0) + n);
  }

  sample(key: string, value: number): void {
    const b = this.bucket();
    const arr = b.samples.get(key) ?? [];
    if (arr.length < MAX_SAMPLES_PER_MINUTE) arr.push(value);
    b.samples.set(key, arr);
  }

  private recent(minutes: number): Bucket[] {
    const from = Math.floor(this.now() / 60_000) - minutes;
    return this.buckets.filter((b) => b.minute > from);
  }

  /** Sum over the last `minutes` (the current minute included). */
  count(key: string, minutes: number): number {
    return this.recent(minutes).reduce((n, b) => n + (b.counts.get(key) ?? 0), 0);
  }

  /** Sum of every key that starts with `prefix`, grouped by the rest of the key. */
  countsByPrefix(prefix: string, minutes: number): Map<string, number> {
    const out = new Map<string, number>();
    for (const b of this.recent(minutes)) {
      for (const [k, v] of b.counts) if (k.startsWith(prefix)) out.set(k.slice(prefix.length), (out.get(k.slice(prefix.length)) ?? 0) + v);
    }
    return out;
  }

  samples(key: string, minutes: number): number[] {
    return this.recent(minutes).flatMap((b) => b.samples.get(key) ?? []);
  }

  reset(): void {
    this.buckets = [];
  }
}

/** The process-wide window. Tests use their own SignalWindow or call signals.reset(). */
export const signals = new SignalWindow();

// --- recorders ----------------------------------------------------------------------------------------------------------
/** The refusal code of an error thrown by the check-in or kiosk services; anything that is not a refusal is "error". */
export function refusalCodeOf(e: unknown): string {
  const code = (e as { extra?: Record<string, unknown> } | null)?.extra?.['code'];
  return typeof code === 'string' ? code : 'error';
}

/** One finished check-in attempt. `code` null = accepted; otherwise the refusal code (unknown codes become "other"). */
export function recordCheckin(source: CheckinSource, code: string | null, w: SignalWindow = signals): void {
  const reason = code === null ? 'none' : CHECKIN_CODES.has(code) ? code : 'other';
  checkinAttempts.inc({ source, outcome: code === null ? 'accepted' : 'refused', reason });
  if (reason === 'rate_limited') return; // a retry storm of one person is not a product failure rate
  w.inc('checkin:attempt');
  w.inc(code === null ? 'checkin:ok' : `checkin:refused:${reason}`);
}

/**
 * One call to the face service. outcome "error" = no usable answer (unreachable, 5xx, invalid body, timeout).
 * `reasons` are the service's machine reasons when it did not accept; only their bounded codes are kept, once per call.
 */
export function recordFace(op: FaceOp, outcome: 'accept' | 'reject' | 'confirm' | 'refused' | 'error', seconds: number, reasons: string[] = [], w: SignalWindow = signals): void {
  faceRequestDuration.observe({ op, outcome }, seconds);
  w.inc(`face:call:${op}`);
  if (outcome === 'error') w.inc(`face:error:${op}`);
  else w.sample('face:latency', seconds);
  if (outcome === 'accept') return;
  const codes = new Set(reasons.map(faceReasonCode));
  for (const reason of codes) {
    faceRejectReasons.inc({ op, reason });
    if (op !== 'enroll') w.inc(`face:reason:${reason}`);
  }
}

/** Every finished HTTP request (called by the request logger). */
export function recordHttp(status: number, w: SignalWindow = signals): void {
  w.inc('http:total');
  if (status >= 500) w.inc('http:5xx');
}

/** Wraps a media-server API call: a failure is counted and re-thrown unchanged. */
export async function trackLivekit<T>(op: 'create_room' | 'list_rooms' | 'delete_room', p: Promise<T>, w: SignalWindow = signals): Promise<T> {
  w.inc('livekit:call');
  try {
    return await p;
  } catch (e) {
    livekitApiErrors.inc({ op });
    w.inc(`livekit:error:${op}`);
    throw e;
  }
}
