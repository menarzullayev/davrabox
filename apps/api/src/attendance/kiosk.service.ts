import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db/tenant.js';
import { KeyUnavailableError, type KeyResolver } from '../byok/key-resolver.js';
import { sealWith } from '../files/crypto.js';
import type { RateLimiter } from '../rate-limit/limiter.js';
import { AttendanceError } from './attendance.service.js';
import { checkFrames, openEmbeddings, randomChallengeItems, refuse, CHALLENGE_TTL_MS } from './checkin.service.js';
import type { FaceIdentifier, FaceVerifier, IdentifyResult } from './face-client.js';
import { hashSecret, normalizeCode, type KioskPrincipal } from './kiosk-auth.js';
import { statusForPlan } from './shifts.js';
import { arrivalOutsideWindow, lockArrival, planAround, recordedArrival } from './shifts.store.js';
import { keptPhoto } from './face-client.js';
import type { AttendanceStore } from './store.js';
import { recordCheckin, refusalCodeOf } from '../monitoring/signals.js';

export const CONFIRM_TTL_MS = 60_000;
/** The face service takes at most this many people per request. */
export const MAX_GALLERY = 2000;

export interface KioskDeps {
  faces: FaceIdentifier & FaceVerifier;
  storage: { store: AttendanceStore; keys: KeyResolver } | null;
  /** Per kiosk. */
  limiter: RateLimiter;
  challengeLimiter: RateLimiter;
  /** Per client address: pairing guesses. */
  pairLimiter: RateLimiter;
  now?: () => Date;
}

type Row = Record<string, any>;
const sha256 = (frames: string[]) => createHash('sha256').update(frames.join('|')).digest('hex');

/**
 * The office kiosk: pairs once with a code, then identifies people one-to-many. The server decides everything; the kiosk only
 * captures frames and shows the answer. Reference embeddings are decrypted per request and never kept: a deleted photo or a
 * deactivated employee cannot match a moment later, and no biometric data sits in memory between requests (cost: one gallery read
 * and decrypt per check-in, bounded by the per-kiosk rate limit and the 2000-person cap).
 */
export class KioskService {
  private readonly now: () => Date;
  constructor(private readonly pool: Pool, private readonly deps: KioskDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  private audit(c: PoolClient, orgId: string, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, NULL, $2, $3)', [orgId, action, target.slice(0, 500)]);
  }

  async pair(code: string, ip: string) {
    if (!(await this.deps.pairLimiter.hit(ip)).allowed) throw refuse(429, 'rate_limited');
    const token = randomBytes(32).toString('base64url');
    const r = (await this.pool.query('SELECT id, org_id, zone_id, name FROM kiosk_pair($1, $2)', [hashSecret(normalizeCode(code)), hashSecret(token)])).rows[0];
    if (!r) throw refuse(400, 'pairing_code_invalid'); // the same answer for unknown, used, expired and revoked
    const zone = await withTenant(this.pool, r.org_id, async (c) => {
      await this.audit(c, r.org_id, 'attendance.kiosk.pair', r.id);
      return (await c.query('SELECT name FROM attendance_zones WHERE id = $1', [r.zone_id])).rows[0]?.name as string | undefined;
    });
    return { token, kiosk: { id: r.id as string, name: r.name as string, zone: { id: r.zone_id as string, name: zone ?? '' } } };
  }

  async me(k: KioskPrincipal) {
    return withTenant(this.pool, k.orgId, async (c) => {
      const z = (await c.query('SELECT name FROM attendance_zones WHERE id = $1', [k.zoneId])).rows[0];
      return { kiosk: { id: k.id, name: k.name, zone: { id: k.zoneId, name: (z?.name ?? '') as string } } };
    });
  }

  async challenge(k: KioskPrincipal) {
    if (!(await this.deps.challengeLimiter.hit(k.id)).allowed) throw refuse(429, 'rate_limited');
    const items = randomChallengeItems();
    const expiresAt = new Date(this.now().getTime() + CHALLENGE_TTL_MS);
    return withTenant(this.pool, k.orgId, async (c) => {
      await c.query("DELETE FROM attendance_challenges WHERE kiosk_id = $1 AND expires_at < now() - interval '1 day'", [k.id]);
      await c.query("DELETE FROM attendance_kiosk_confirmations WHERE kiosk_id = $1 AND expires_at < now() - interval '1 day'", [k.id]);
      const r = await c.query('INSERT INTO attendance_challenges (org_id, kiosk_id, items, expires_at) VALUES ($1, $2, $3, $4) RETURNING id', [k.orgId, k.id, items, expiresAt]);
      return { id: r.rows[0].id as string, items, expiresAt: expiresAt.toISOString() };
    });
  }

  private storage() {
    if (!this.deps.storage) throw refuse(503, 'storage_unavailable');
    return this.deps.storage;
  }

  async checkin(k: KioskPrincipal, i: { challengeId: string; frames: string[] }, meta: { ip: string }) {
    try {
      const r = await this.identifyRun(k, i, meta);
      if ((r as { status?: string }).status !== 'confirm') recordCheckin('kiosk', null); // "confirm" is decided by the next request
      return r;
    } catch (e) {
      recordCheckin('kiosk', refusalCodeOf(e));
      await this.traceRefusal(k, e);
      throw e;
    }
  }

  private async traceRefusal(k: KioskPrincipal, e: unknown, step = 'in') {
    const code = e instanceof AttendanceError ? (e.extra?.['code'] as string | undefined) : undefined;
    // Never an image or an embedding; its own transaction because the attempt's one rolled back.
    if (code && code !== 'rate_limited') await withTenant(this.pool, k.orgId, (c) => this.audit(c, k.orgId, 'attendance.kiosk.refused', `${k.id}:${step}:${code}`)).catch(() => undefined);
  }

  private async identifyRun(k: KioskPrincipal, i: { challengeId: string; frames: string[] }, meta: { ip: string }) {
    if (!(await this.deps.limiter.hit(k.id)).allowed) throw refuse(429, 'rate_limited');
    const { store, keys } = this.storage();
    const now = this.now();

    const gate = await withTenant(this.pool, k.orgId, async (c) => {
      const used = await c.query('UPDATE attendance_challenges SET used_at = now() WHERE id = $1 AND kiosk_id = $2 AND used_at IS NULL AND expires_at > now() RETURNING items', [i.challengeId, k.id]);
      if (!used.rows[0]) {
        const why = (await c.query('SELECT used_at, expires_at <= now() AS expired FROM attendance_challenges WHERE id = $1 AND kiosk_id = $2', [i.challengeId, k.id])).rows[0];
        throw why ? (why.used_at ? refuse(409, 'challenge_used') : refuse(410, 'challenge_expired')) : refuse(400, 'challenge_invalid');
      }
      // Only people who can sign in today: active employees whose account is not disabled.
      const photos = (
        await c.query(
          `SELECT p.id, p.employee_id, p.kek_id, p.embedding_enc, p.embedding_wrapped_key
           FROM attendance_photos p JOIN attendance_employees e ON e.id = p.employee_id JOIN users u ON u.id = e.user_id
           WHERE e.active AND NOT u.disabled ORDER BY p.created_at, p.id`,
        )
      ).rows as Row[];
      return { items: used.rows[0].items as string[], photos };
    });

    const bytes = checkFrames(i.frames, gate.items);
    const people = new Set(gate.photos.map((p) => p.employee_id as string));
    if (!people.size) throw refuse(409, 'no_reference_photo');
    if (people.size > MAX_GALLERY) throw refuse(503, 'gallery_too_large', { max: MAX_GALLERY });

    const embeddings = await openEmbeddings(keys, k.orgId, gate.photos);
    const byPerson = new Map<string, number[][]>();
    gate.photos.forEach((p, n) => byPerson.set(p.employee_id, [...(byPerson.get(p.employee_id) ?? []), embeddings[n]!]));
    let res: IdentifyResult;
    try {
      res = await this.deps.faces.identify({ frames: i.frames, challenge: gate.items, gallery: [...byPerson].map(([id, e]) => ({ id, embeddings: e })) });
    } catch {
      throw refuse(503, 'face_unavailable'); // never accept without the decision
    }
    const spoof = res.antiSpoof?.live === false || !res.liveness.active;

    if (res.decision === 'accept' && res.match && people.has(res.match.id) && !spoof) {
      return this.record(k, res.match.id, keptPhoto(res.photo, bytes[Math.max(0, gate.items.indexOf('front'))]!), res.match.score, true, meta.ip, now, store, keys);
    }
    if (res.decision === 'confirm' && !spoof) {
      const ids = [res.match?.id, res.second?.id].filter((x): x is string => Boolean(x) && people.has(x!)).slice(0, 2);
      if (ids.length) return this.offer(k, ids, gate.items, i.frames);
    }
    const code = res.reasons.some((r) => /:(no_face|many_faces|low_quality)$/.test(r)) || res.reasons.includes('invalid_input') ? 'face_quality' : spoof ? 'liveness_failed' : 'face_mismatch';
    throw refuse(422, code);
  }

  /** The service is not sure: keep only who may be picked and a hash of the frames; the kiosk re-sends the frames with the pick. */
  private async offer(k: KioskPrincipal, ids: string[], items: string[], frames: string[]) {
    const expiresAt = new Date(this.now().getTime() + CONFIRM_TTL_MS);
    return withTenant(this.pool, k.orgId, async (c) => {
      const r = await c.query('INSERT INTO attendance_kiosk_confirmations (org_id, kiosk_id, kind, candidate_ids, challenge_items, frames_sha256, expires_at) VALUES ($1,$2,$7,$3,$4,$5,$6) RETURNING id', [k.orgId, k.id, ids, items, sha256(frames), expiresAt, 'in']);
      const names = await c.query("SELECT e.id, COALESCE(NULLIF(u.display_name, ''), u.email) AS name FROM attendance_employees e JOIN users u ON u.id = e.user_id WHERE e.id = ANY($1::uuid[])", [ids]);
      const nameOf = new Map(names.rows.map((x) => [x.id as string, x.name as string]));
      await this.audit(c, k.orgId, 'attendance.kiosk.confirm_offered', `${k.id}:in:${ids.length}`);
      return { status: 'confirm' as const, confirmationId: r.rows[0].id as string, expiresAt: expiresAt.toISOString(), candidates: ids.map((id) => ({ id, name: nameOf.get(id) ?? '' })) };
    });
  }

  async confirm(k: KioskPrincipal, i: { confirmationId: string; employeeId: string; frames: string[] }, meta: { ip: string }) {
    try {
      const r = await this.confirmRun(k, i, meta);
      recordCheckin('kiosk', null);
      return r;
    } catch (e) {
      recordCheckin('kiosk', refusalCodeOf(e));
      await this.traceRefusal(k, e, 'confirm');
      throw e;
    }
  }

  /**
   * The pick is only a claim: the same frames (proved by their hash) are verified one-to-one against the picked person's
   * references, with the same liveness challenge. Re-sent frames rather than frames kept server-side: nothing biometric is held
   * between the two requests, it works across API instances, and a changed frame is refused by the hash.
   */
  private async confirmRun(k: KioskPrincipal, i: { confirmationId: string; employeeId: string; frames: string[] }, meta: { ip: string }) {
    if (!(await this.deps.limiter.hit(k.id)).allowed) throw refuse(429, 'rate_limited');
    const { store, keys } = this.storage();
    const now = this.now();

    const gate = await withTenant(this.pool, k.orgId, async (c) => {
      const cur = (await c.query('SELECT candidate_ids, challenge_items, frames_sha256, used_at, expires_at <= now() AS expired FROM attendance_kiosk_confirmations WHERE id = $1 AND kiosk_id = $2 FOR UPDATE', [i.confirmationId, k.id])).rows[0];
      if (!cur) throw refuse(400, 'confirmation_invalid');
      if (cur.used_at) throw refuse(409, 'confirmation_used');
      if (cur.expired) throw refuse(410, 'confirmation_expired');
      // Refusals before the update roll back, so a wrong pick leaves the confirmation usable; nobody gains from retrying it.
      if (!(cur.candidate_ids as string[]).includes(i.employeeId)) throw refuse(403, 'not_offered');
      if (cur.frames_sha256 !== sha256(i.frames)) throw refuse(400, 'frames_changed');
      await c.query('UPDATE attendance_kiosk_confirmations SET used_at = now() WHERE id = $1', [i.confirmationId]);
      const photos = (
        await c.query(
          `SELECT p.id, p.kek_id, p.embedding_enc, p.embedding_wrapped_key FROM attendance_photos p JOIN attendance_employees e ON e.id = p.employee_id JOIN users u ON u.id = e.user_id
           WHERE e.id = $1 AND e.active AND NOT u.disabled ORDER BY p.created_at, p.id`,
          [i.employeeId],
        )
      ).rows as Row[];
      return { items: cur.challenge_items as string[], photos };
    });

    const bytes = checkFrames(i.frames, gate.items);
    if (!gate.photos.length) throw refuse(409, 'no_reference_photo');
    const references = await openEmbeddings(keys, k.orgId, gate.photos);
    let res;
    try {
      res = await this.deps.faces.verify({ frames: i.frames, challenge: gate.items, references });
    } catch {
      throw refuse(503, 'face_unavailable');
    }
    // The same rule as identify: an inactive liveness answer is a spoof even when the face matches.
    if (res.decision !== 'accept' || res.antiSpoof?.live === false || !res.liveness.active) {
      throw refuse(422, res.reasons.some((r) => /:(no_face|many_faces|low_quality)$/.test(r)) || res.reasons.includes('invalid_input') ? 'face_quality' : !res.match ? 'face_mismatch' : 'liveness_failed');
    }
    return this.record(k, i.employeeId, keptPhoto(res.photo, bytes[Math.max(0, gate.items.indexOf('front'))]!), res.score, res.liveness.active, meta.ip, now, store, keys);
  }

  /** The check-in itself: the zone's centre as the position, the front frame sealed like a reference photo (decision 157). */
  private async record(k: KioskPrincipal, employeeId: string, front: Buffer, score: number, liveness: boolean, ip: string, now: Date, store: AttendanceStore, keys: KeyResolver) {
    const id = randomUUID();
    let wrapper;
    try {
      wrapper = await keys.wrapperForWrite(k.orgId);
    } catch (e) {
      if (e instanceof KeyUnavailableError) throw new AttendanceError(e.status, e.message, { code: 'key_unavailable' });
      throw e;
    }
    const sealed = await sealWith(wrapper, id, front);
    const objectKey = `attendance/${k.orgId}/${employeeId}/checkins/${id}`;
    await store.put(objectKey, sealed.blob);
    try {
      return await withTenant(this.pool, k.orgId, async (c) => {
        const e = (await c.query("SELECT e.schedule_id, e.department_id, COALESCE(NULLIF(u.display_name, ''), u.email) AS name FROM attendance_employees e JOIN users u ON u.id = e.user_id WHERE e.id = $1 AND e.active AND NOT u.disabled", [employeeId])).rows[0];
        if (!e) throw refuse(403, 'not_an_employee');
        const zone = (await c.query('SELECT lat, lng FROM attendance_zones WHERE id = $1', [k.zoneId])).rows[0];
        if (!zone) throw refuse(409, 'zone_missing');
        const around = await planAround(c, { id: employeeId, scheduleId: e.schedule_id, departmentId: e.department_id }, now);
        if (arrivalOutsideWindow(now, around)) throw refuse(403, 'outside_checkin_window', { start: around.plan!.start!.toISOString(), end: around.plan!.end!.toISOString(), beforeMin: around.settings.checkinBeforeMin, afterMin: around.settings.checkinAfterMin });
        await lockArrival(c, employeeId);
        const already = await recordedArrival(c, employeeId, now, around);
        if (already) throw refuse(409, 'already_checked_in', { at: already.toISOString(), name: e.name as string });
        const scheduleStatus = statusForPlan(now, around.plan);
        await c.query(
          `INSERT INTO attendance_checkins (id, org_id, employee_id, kind, at, lat, lng, accuracy_m, zone_id, distance_m, outside_zone, face_score, liveness_ok,
             crop_object_key, crop_wrapped_key, crop_kek_id, device, client_ip, status, schedule_status)
           VALUES ($1,$2,$3,'in',$4,$5,$6,NULL,$7,0,false,$8,$9,$10,$11,$12,$13,$14,'accepted',$15)`,
          [id, k.orgId, employeeId, now, zone.lat, zone.lng, k.zoneId, score, liveness, objectKey, sealed.wrappedKey, wrapper.kekId, `kiosk:${k.id}`, ip.slice(0, 64), scheduleStatus],
        );
        await this.audit(c, k.orgId, 'attendance.kiosk.checkin', `${k.id}:${employeeId}:in:${id}`);
        return { status: 'ok' as const, id, at: now.toISOString(), scheduleStatus, employee: { name: e.name as string } };
      });
    } catch (err) {
      await store.delete(objectKey).catch(() => undefined); // no orphan object without its row
      throw err;
    }
  }
}
