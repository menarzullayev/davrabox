import { OUTBOUND } from '../common/timeouts.js';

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
export class FaceClient implements FaceEnroller, FaceVerifier {
  constructor(private readonly url: string | undefined, private readonly token: string | undefined, private readonly fetchFn: typeof fetch = fetch) {}

  verify(i: VerifyInput): Promise<VerifyResult> {
    return verifyWith(this.url, this.token, this.fetchFn, i);
  }

  get configured(): boolean {
    return Boolean(this.url && this.token);
  }

  async enroll(image: Buffer): Promise<Enrolled> {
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
  decision: 'accept' | 'reject';
  match: boolean;
  /** Best similarity of the first front frame. */
  score: number;
  liveness: { active: boolean; reasons: string[] };
  /** Machine reasons such as "frame1:no_match"; they carry no image or embedding data. */
  reasons: string[];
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
  return { decision: j.decision, match: j.match, score: j.score, liveness: { active: j.liveness.active, reasons: strings(j.liveness.reasons) ? j.liveness.reasons : [] }, reasons: j.reasons };
}
