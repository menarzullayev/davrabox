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
export class FaceClient implements FaceEnroller {
  constructor(private readonly url: string | undefined, private readonly token: string | undefined, private readonly fetchFn: typeof fetch = fetch) {}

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
