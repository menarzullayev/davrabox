import { timingSafeEqual, createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import type { Pool } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { FaceVerifier } from '../attendance/face-client.js';

/**
 * Synthetic check-in health probe (docs/monitoring.md). Exercises what a real check-in needs, without writing anything:
 *  - the database: a READ ONLY transaction through the same tenant path (row-level security) on the attendance tables;
 *  - the face service: a real /v1/verify call with two generated plain-grey pictures (no person in them, nothing biometric)
 *    and a dummy reference. A healthy service decodes them, runs face detection and answers "reject" with "no_face";
 *    "antispoof_unavailable" (model missing: every real check-in would be refused) or any error counts as down;
 *  - object storage and the master key: configured.
 * It never inserts a check-in, an audit row, a challenge or an object. Answers only booleans and the face latency.
 */

export const CHECKIN_PROBE = Symbol('CHECKIN_PROBE');

export interface ProbeResult {
  status: 'ok' | 'fail';
  db: boolean;
  face: boolean;
  /** Present when the face service answered: "detects" (healthy), "antispoof_missing", "unexpected". */
  faceState?: 'detects' | 'antispoof_missing' | 'unexpected' | 'error';
  storage: boolean;
  faceMs: number;
}

/** Org id that cannot exist (the nil UUID): RLS confines the probe's reads to nothing. */
const PROBE_ORG = '00000000-0000-0000-0000-000000000000';

function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

/** A plain grey PNG of `size` x `size` pixels (8-bit greyscale), built in memory. */
export function greyPng(size: number, shade: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const row = Buffer.alloc(size + 1, shade);
  row[0] = 0; // filter: none
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const FRAMES = [greyPng(128, 96).toString('base64'), greyPng(128, 160).toString('base64')];
const DUMMY_REF = Array.from({ length: 512 }, (_, i) => (i === 0 ? 1 : 0));

export class CheckinProbe {
  private cached: { at: number; value: Promise<ProbeResult> } | null = null;
  private readonly tokenHash: Buffer | null;

  constructor(
    private readonly pool: Pool,
    private readonly faces: FaceVerifier,
    private readonly storageConfigured: boolean,
    token: string | undefined,
    private readonly cacheMs = 30_000,
    private readonly now: () => number = Date.now,
  ) {
    this.tokenHash = token && token.length >= 24 ? createHash('sha256').update(token).digest() : null;
  }

  get enabled(): boolean {
    return this.tokenHash !== null;
  }

  /** Constant-time comparison of the bearer token (hashes, so the lengths never differ). */
  authorized(header: string | undefined): boolean {
    if (!this.tokenHash || !header?.startsWith('Bearer ')) return false;
    return timingSafeEqual(createHash('sha256').update(header.slice(7)).digest(), this.tokenHash);
  }

  /** At most one probe every `cacheMs`: a leaked token cannot turn the probe into load on the face service. */
  run(): Promise<ProbeResult> {
    const t = this.now();
    if (this.cached && t - this.cached.at < this.cacheMs) return this.cached.value;
    const value = this.probe();
    this.cached = { at: t, value };
    return value;
  }

  private async db(): Promise<boolean> {
    try {
      await withTenant(this.pool, PROBE_ORG, async (c) => {
        await c.query('SET TRANSACTION READ ONLY');
        await c.query('SELECT count(*) FROM attendance_zones');
        await c.query('SELECT id FROM attendance_checkins ORDER BY at DESC LIMIT 1');
      });
      return true;
    } catch {
      return false;
    }
  }

  private async face(): Promise<{ ok: boolean; state: ProbeResult['faceState']; ms: number }> {
    const t = performance.now();
    try {
      if (!this.faces.configured) return { ok: false, state: 'error', ms: 0 };
      const r = await this.faces.verify({ frames: FRAMES, challenge: ['front', 'left'], references: [DUMMY_REF] });
      const ms = Math.round(performance.now() - t);
      if (r.reasons.includes('antispoof_unavailable')) return { ok: false, state: 'antispoof_missing', ms };
      const detects = r.decision === 'reject' && r.reasons.some((x) => x.endsWith(':no_face'));
      return { ok: detects, state: detects ? 'detects' : 'unexpected', ms };
    } catch {
      return { ok: false, state: 'error', ms: Math.round(performance.now() - t) };
    }
  }

  private async probe(): Promise<ProbeResult> {
    const [db, face] = await Promise.all([this.db(), this.face()]);
    const ok = db && face.ok && this.storageConfigured;
    return { status: ok ? 'ok' : 'fail', db, face: face.ok, faceState: face.state, storage: this.storageConfigured, faceMs: face.ms };
  }
}
