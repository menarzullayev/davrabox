import { OUTBOUND } from '../common/timeouts.js';
import { recordFace, type FaceOp } from '../monitoring/signals.js';

/** Times one face-service call and records its outcome and reasons (docs/monitoring.md); the result or error passes through unchanged. */
async function timed<T>(op: FaceOp, p: () => Promise<T>, outcomeOf: (r: T) => { outcome: 'accept' | 'reject' | 'confirm'; reasons: string[] }): Promise<T> {
  const t = performance.now();
  try {
    const r = await p();
    const o = outcomeOf(r);
    recordFace(op, o.outcome, (performance.now() - t) / 1000, o.reasons);
    return r;
  } catch (e) {
    if (e instanceof FaceRefusedError) recordFace(op, 'refused', (performance.now() - t) / 1000, [e.reason]);
    else recordFace(op, 'error', (performance.now() - t) / 1000);
    throw e;
  }
}

export type FaceRefusal = 'no_face' | 'many_faces' | 'low_quality';

/** The face service refused the picture (HTTP 422 there); carries the reason it gave. */
export class FaceRefusedError extends Error {
  constructor(public readonly reason: FaceRefusal) {
    super(reason);
  }
}

export interface Enrolled {
  embedding: number[];
  quality: number;
  bbox: [number, number, number, number];
}

/** What the attendance service needs from the face service; faked in tests. */
export interface FaceEnroller {
  readonly configured: boolean;
  enroll(image: Buffer): Promise<Enrolled>;
}

const REASONS = new Set<string>(['no_face', 'many_faces', 'low_quality']);

/** POST {url}/v1/enroll with a bearer token. A missing URL or token means "not configured" (the API answers 503). */
export class FaceClient implements FaceEnroller, FaceVerifier, FaceIdentifier {
  constructor(private readonly url: string | undefined, private readonly token: string | undefined, private readonly fetchFn: typeof fetch = fetch) {}

  verify(i: VerifyInput): Promise<VerifyResult> {
    return timed('verify', () => verifyWith(this.url, this.token, this.fetchFn, i), (r) => ({ outcome: r.decision, reasons: [...r.reasons, ...r.liveness.reasons] }));
  }

  identify(i: IdentifyInput): Promise<IdentifyResult> {
    return timed('identify', () => identifyWith(this.url, this.token, this.fetchFn, i), (r) => ({ outcome: r.decision, reasons: [...r.reasons, ...r.liveness.reasons] }));
  }

  get configured(): boolean {
    return Boolean(this.url && this.token);
  }

  enroll(image: Buffer): Promise<Enrolled> {
    return timed('enroll', () => this.enrollRaw(image), () => ({ outcome: 'accept', reasons: [] }));
  }

  private async enrollRaw(image: Buffer): Promise<Enrolled> {
    if (!this.url || !this.token) throw new Error('face service not configured');
    const res = await this.fetchFn(`${this.url.replace(/\/+$/, '')}/v1/enroll`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: image.toString('base64') }),
      redirect: 'error',
      signal: AbortSignal.timeout(OUTBOUND.faceServiceMs),
    });
    if (res.status === 422) {
      const j = (await res.json().catch(() => null)) as { reason?: string } | null;
      throw new FaceRefusedError(j?.reason && REASONS.has(j.reason) ? (j.reason as FaceRefusal) : 'low_quality');
    }
    if (!res.ok) throw new Error(`face service answered ${res.status}`);
    const j = (await res.json()) as Partial<Enrolled>;
    const ok =
      Array.isArray(j.embedding) && j.embedding.length === 512 && j.embedding.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
      typeof j.quality === 'number' && Number.isFinite(j.quality) && Array.isArray(j.bbox) && j.bbox.length === 4;
    if (!ok) throw new Error('face service answered with an invalid body');
    return j as Enrolled;
  }
}

export interface VerifyInput {
  /** Base64 JPEG/PNG frames, one per challenge item. */
  frames: string[];
  challenge: string[];
  /** The employee's reference embeddings (512 values each). */
  references: number[][];
}

export interface VerifyResult {
  /** The front frame made small by the face service (base64 JPEG): what is kept with the check-in. Absent from an older service. */
  photo?: string;
  decision: 'accept' | 'reject';
  match: boolean;
  /** Best similarity of the first front frame. */
  score: number;
  liveness: { active: boolean; reasons: string[] };
  /** Passive anti-spoof of the face service; absent when an older service does not send it. */
  antiSpoof?: AntiSpoof;
  /** Machine reasons such as "frame1:no_match"; they carry no image or embedding data. */
  reasons: string[];
}

export interface AntiSpoof {
  live: boolean;
  score: number;
}

export interface IdentifyInput {
  frames: string[];
  challenge: string[];
  /** Every active employee with a reference photo; the service caps it at 2000 ids. */
  gallery: Array<{ id: string; embeddings: number[][] }>;
}

export interface Candidate {
  id: string;
  score: number;
}

export interface IdentifyResult {
  /** As in VerifyResult. */
  photo?: string;
  /** 'confirm': the service is not sure; the person picks themselves from the best two. */
  decision: 'accept' | 'reject' | 'confirm';
  match: Candidate | null;
  second: Candidate | null;
  liveness: { active: boolean; reasons: string[] };
  antiSpoof: AntiSpoof | null;
  reasons: string[];
}

/** One-to-many identification for the office kiosk; faked in tests. */
export interface FaceIdentifier {
  readonly configured: boolean;
  identify(i: IdentifyInput): Promise<IdentifyResult>;
}

/** What the check-in needs from the face service; faked in tests. */
export interface FaceVerifier {
  readonly configured: boolean;
  verify(i: VerifyInput): Promise<VerifyResult>;
}

/** The face service could not decide (not configured, unreachable, 5xx, invalid answer): the check-in must fail, never pass. */
export class FaceUnavailableError extends Error {}

export async function verifyWith(url: string | undefined, token: string | undefined, fetchFn: typeof fetch, i: VerifyInput): Promise<VerifyResult> {
  if (!url || !token) throw new FaceUnavailableError('face service not configured');
  let res: Response;
  try {
    res = await fetchFn(`${url.replace(/\/+$/, '')}/v1/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(i),
      redirect: 'error',
      signal: AbortSignal.timeout(OUTBOUND.faceServiceMs),
    });
  } catch {
    throw new FaceUnavailableError('face service unreachable');
  }
  // 422: the frames could not be read at all; that is a rejection of this attempt, not an outage.
  if (res.status === 422) return { decision: 'reject', match: false, score: 0, liveness: { active: false, reasons: [] }, reasons: ['invalid_input'] };
  if (!res.ok) throw new FaceUnavailableError(`face service answered ${res.status}`);
  const j = (await res.json().catch(() => null)) as Partial<VerifyResult> | null;
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
  if (!j || (j.decision !== 'accept' && j.decision !== 'reject') || typeof j.match !== 'boolean' || typeof j.score !== 'number' || !Number.isFinite(j.score) || typeof j.liveness?.active !== 'boolean' || !strings(j.reasons)) {
    throw new FaceUnavailableError('face service answered with an invalid body');
  }
  const spoof = antiSpoofOf(j.antiSpoof);
  return { decision: j.decision, match: j.match, score: j.score, liveness: { active: j.liveness.active, reasons: strings(j.liveness.reasons) ? j.liveness.reasons : [] }, ...(spoof ? { antiSpoof: spoof } : {}), ...photoOf(j.photo), reasons: j.reasons };
}

const MAX_KEPT_BYTES = 64 * 1024;
const photoOf = (v: unknown): { photo?: string } => (typeof v === 'string' && v.length > 0 ? { photo: v } : {});

/** The picture stored with a check-in: the small copy (about 15 kB) when it is a sound JPEG, else the frame as it was sent. */
export function keptPhoto(small: string | undefined, frame: Buffer): Buffer {
  if (!small || small.length > (MAX_KEPT_BYTES * 4) / 3 + 4) return frame;
  const b = Buffer.from(small, 'base64');
  return b.length > 100 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff && b.length < frame.length ? b : frame;
}

function antiSpoofOf(v: unknown): AntiSpoof | null {
  const x = v as Partial<AntiSpoof> | null | undefined;
  return x && typeof x.live === 'boolean' && typeof x.score === 'number' && Number.isFinite(x.score) ? { live: x.live, score: x.score } : null;
}

const candidateOf = (v: unknown): Candidate | null => {
  const x = v as Partial<Candidate> | null | undefined;
  return x && typeof x.id === 'string' && typeof x.score === 'number' && Number.isFinite(x.score) ? { id: x.id, score: x.score } : null;
};

export async function identifyWith(url: string | undefined, token: string | undefined, fetchFn: typeof fetch, i: IdentifyInput): Promise<IdentifyResult> {
  if (!url || !token) throw new FaceUnavailableError('face service not configured');
  let res: Response;
  try {
    res = await fetchFn(`${url.replace(/\/+$/, '')}/v1/identify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(i),
      redirect: 'error',
      signal: AbortSignal.timeout(OUTBOUND.faceServiceMs),
    });
  } catch {
    throw new FaceUnavailableError('face service unreachable');
  }
  if (res.status === 422) return { decision: 'reject', match: null, second: null, liveness: { active: false, reasons: [] }, antiSpoof: null, reasons: ['invalid_input'] };
  if (!res.ok) throw new FaceUnavailableError(`face service answered ${res.status}`);
  const j = (await res.json().catch(() => null)) as Record<string, any> | null;
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
  const decisionOk = j?.['decision'] === 'accept' || j?.['decision'] === 'reject' || j?.['decision'] === 'confirm';
  // A match the service names must be an id we sent; anything else is an invalid answer, never an identity.
  const ids = new Set(i.gallery.map((g) => g.id));
  const match = candidateOf(j?.['match']);
  const second = candidateOf(j?.['second']);
  if (!j || !decisionOk || typeof j['liveness']?.active !== 'boolean' || !strings(j['reasons']) || (j['match'] != null && !match) || (match && !ids.has(match.id)) || (second && !ids.has(second.id))) {
    throw new FaceUnavailableError('face service answered with an invalid body');
  }
  return {
    decision: j['decision'],
    match,
    second,
    liveness: { active: j['liveness'].active, reasons: strings(j['liveness'].reasons) ? j['liveness'].reasons : [] },
    antiSpoof: antiSpoofOf(j['antiSpoof']),
    ...photoOf(j['photo']),
    reasons: j['reasons'],
  };
}
