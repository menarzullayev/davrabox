import { createHash, randomInt, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { openWith, sealWith, type KeyWrapper } from '../files/crypto.js';
import { KeyResolver, KeyUnavailableError } from '../byok/key-resolver.js';
import type { RateLimiter } from '../rate-limit/limiter.js';
import type { FaceVerifier } from './face-client.js';
import { AttendanceError, imageMime } from './attendance.service.js';
import { employedOn, localDayRange, localTime, type EventStatus } from './schedule.js';
import { statusForPlan, type DayPlan } from './shifts.js';
import { arrivalOutsideWindow, loadPlans, lockArrival, planAround, recordedArrival, type PlanAround } from './shifts.store.js';
import { CHALLENGE_ITEMS, MAX_FRAME_BYTES } from './schemas.js';
import type { AttendanceStore } from './store.js';
import { keptPhoto } from './face-client.js';
import { recordCheckin, refusalCodeOf } from '../monitoring/signals.js';

export const CHALLENGE_TTL_MS = 90_000;
export const MAX_ACCURACY_M = 100;

export interface CheckinDeps {
  faces: FaceVerifier;
  /** null = object storage or the master key is not configured: a check-in always keeps a face crop, so it answers 503. */
  storage: { store: AttendanceStore; keys: KeyResolver } | null;
  /** Per employee, for check-ins; challenges have their own counter. */
  limiter: RateLimiter;
  challengeLimiter: RateLimiter;
  now?: () => Date;
}

export interface CheckinInput {
  challengeId: string;
  frames: string[];
  location: { lat: number; lng: number; accuracy_m: number; mock: boolean | null; source: 'android' | 'browser' | 'desktop' };
  device?: string;
}

type Row = Record<string, any>;
export const refuse = (status: number, code: string, extra?: Record<string, unknown>) => new AttendanceError(status, code, { code, ...extra });

/** Great-circle distance in metres. */
export function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}


/** A random head-pose sequence: always starts with the front view, then two more that differ from their predecessor. */
export function randomChallengeItems(): string[] {
  const items: string[] = ['front'];
  const sides = CHALLENGE_ITEMS.filter((x) => x !== 'front');
  items.push(sides[randomInt(sides.length)]!);
  const rest = CHALLENGE_ITEMS.filter((x) => x !== items[1]);
  items.push(rest[randomInt(rest.length)]!);
  return items;
}

/** Every frame is checked (count, size, image type) before anything is sent anywhere. */
export function checkFrames(frames: string[], items: string[]): Buffer[] {
  if (frames.length !== items.length) throw refuse(400, 'frame_count');
  const bytes = frames.map((f) => Buffer.from(f, 'base64'));
  if (bytes.some((b) => b.length > MAX_FRAME_BYTES || !imageMime(b))) throw refuse(400, 'bad_frame');
  return bytes;
}

/** Remembers the pictures of this attempt; false when one of them was already sent with an earlier one (a recording played back). */
export async function framesAreNew(pool: Pool, orgId: string, frames: Buffer[]): Promise<boolean> {
  const hashes = [...new Set(frames.map((f) => createHash('sha256').update(f).digest('hex')))];
  const r = await withTenant(pool, orgId, (c) => c.query("INSERT INTO attendance_frame_hashes (org_id, sha256) SELECT $1, decode(h, 'hex') FROM unnest($2::text[]) h ON CONFLICT DO NOTHING", [orgId, hashes]));
  return r.rowCount === hashes.length;
}

/** Opens the sealed reference embeddings of the given photo rows (the organization's key, or its BYOK key). */
export async function openEmbeddings(keys: KeyResolver, orgId: string, photos: Row[]): Promise<number[][]> {
  try {
    const wrappers = new Map<string, KeyWrapper>();
    const out: number[][] = [];
    for (const p of photos) {
      const k = (p.kek_id ?? '') as string;
      if (!wrappers.has(k)) wrappers.set(k, await keys.wrapperForRead(orgId, p.kek_id));
      const raw = await openWith(wrappers.get(k)!, `${p.id}:emb`, p.embedding_enc, p.embedding_wrapped_key);
      out.push(Array.from(new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length))));
    }
    return out;
  } catch (e) {
    if (e instanceof KeyUnavailableError) throw new AttendanceError(e.status, e.message, { code: 'key_unavailable' });
    throw refuse(500, 'reference_unreadable');
  }
}

/** Employee-side attendance: today's state, single-use challenges and the check-in itself. The server decides everything. */
export class CheckinService {
  private readonly now: () => Date;
  constructor(private readonly pool: Pool, private readonly deps: CheckinDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  private async employee(c: PoolClient, a: AuthedUser): Promise<{ id: string; displayName: string; remoteAllowed: boolean; scheduleId: string | null; departmentId: string | null; hiredOn: string | null }> {
    const r = await c.query(
      `SELECT e.id, COALESCE(NULLIF(u.display_name, ''), e.display_name) AS display_name, e.remote_allowed, e.schedule_id, e.department_id, to_char(u.hired_on, 'YYYY-MM-DD') AS hired_on
       FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id WHERE e.user_id = $1 AND e.active`,
      [a.userId],
    );
    if (!r.rows[0]) throw refuse(403, 'not_an_employee');
    const x = r.rows[0];
    return { id: x.id, displayName: x.display_name, remoteAllowed: x.remote_allowed, scheduleId: x.schedule_id, departmentId: x.department_id, hiredOn: x.hired_on ?? null };
  }

  private async settings(c: PoolClient) {
    const x = (await c.query('SELECT face_required FROM attendance_settings')).rows[0];
    return { faceRequired: (x?.face_required ?? true) as boolean };
  }

  private audit(c: PoolClient, a: AuthedUser, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, action, target.slice(0, 500)]);
  }

  async me(a: AuthedUser) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const emp = await c.query('SELECT 1 FROM attendance_employees WHERE user_id = $1 AND active', [a.userId]);
      if (!emp.rowCount) return { isEmployee: false as const };
      const e = await this.employee(c, a);
      const s = await this.settings(c);
      const now = this.now();
      const date = localTime(now).date;
      const range = localDayRange(date);
      const ev = await c.query("SELECT id, at, schedule_status, outside_zone FROM attendance_checkins WHERE employee_id = $1 AND kind = 'in' AND status <> 'rejected' AND at >= $2 AND at < $3 ORDER BY at, id", [e.id, range.from, range.to]);
      const events = ev.rows.map((r) => ({ id: r.id as string, at: (r.at as Date).toISOString(), scheduleStatus: (r.schedule_status ?? null) as EventStatus | null, outsideZone: r.outside_zone as boolean }));
      const plan = (await loadPlans(c, [e], date, date)).plan(e.id, date);
      const around = await planAround(c, e, now);
      const arrivedAt = await recordedArrival(c, e.id, now, around);
      // Before the hire date there is no working day to ask about (a check-in is still possible from the HR tab).
      const prompt = !arrivedAt && employedOn(e.hiredOn, date) ? this.promptFor(around, plan, now) : null;
      return {
        isEmployee: true as const,
        employee: { id: e.id, displayName: e.displayName, remoteAllowed: e.remoteAllowed },
        settings: { faceRequired: s.faceRequired },
        today: { date, events, workday: plan.start && plan.end ? { startMin: localTime(plan.start).minutes, endMin: localTime(plan.end).minutes } : null, plan: { source: plan.source, off: plan.off, start: plan.start?.toISOString() ?? null, end: plan.end?.toISOString() ?? null, isNight: plan.isNight, holidayKind: plan.holidayKind } },
        /** When the person came to work today (a night shift's arrival yesterday evening counts); null = not yet. */
        arrivedAt: arrivedAt?.toISOString() ?? null,
        // The check-in-first screen after sign-in: what to ask for now (null = nothing), and whether "Later" is offered.
        prompt,
        canSkip: true,
      };
    });
  }

  /**
   * Whether the check-in-first screen asks for the arrival now: a working day (or someone with no schedule at all) with no arrival
   * yet, inside the check-in window and before the day has ended.
   */
  private promptFor(around: PlanAround, plan: DayPlan, now: Date): 'in' | null {
    if (plan.off && plan.source !== 'none' && !around.plan) return null; // a day off or a holiday, and no night shift is running
    if (arrivalOutsideWindow(now, around)) return null;
    // A working day that has already ended (weekly schedule, which has no window of its own): too late to ask for an arrival.
    if (around.plan?.end && now.getTime() > around.plan.end.getTime()) return null;
    return 'in';
  }

  async challenge(a: AuthedUser) {
    if (!(await this.deps.challengeLimiter.hit(a.userId)).allowed) throw refuse(429, 'rate_limited');
    const items = randomChallengeItems();
    const expiresAt = new Date(this.now().getTime() + CHALLENGE_TTL_MS);
    return withTenant(this.pool, a.orgId, async (c) => {
      const e = await this.employee(c, a);
      await c.query("DELETE FROM attendance_challenges WHERE employee_id = $1 AND expires_at < now() - interval '1 day'", [e.id]);
      const r = await c.query('INSERT INTO attendance_challenges (org_id, employee_id, items, expires_at) VALUES ($1, $2, $3, $4) RETURNING id', [a.orgId, e.id, items, expiresAt]);
      return { id: r.rows[0].id as string, items, expiresAt: expiresAt.toISOString() };
    });
  }

  async checkin(a: AuthedUser, i: CheckinInput, meta: { ip: string }) {
    let employeeId: string | undefined;
    try {
      const r = await this.run(a, i, meta, (id) => (employeeId = id));
      recordCheckin('app', null);
      return r;
    } catch (e) {
      recordCheckin('app', refusalCodeOf(e));
      const code = e instanceof AttendanceError ? (e.extra?.code as string | undefined) : undefined;
      // Refusals are traced (who and why, never an image or an embedding); the trace is its own transaction because the attempt's one rolled back.
      if (code && employeeId && code !== 'rate_limited') await withTenant(this.pool, a.orgId, (c) => this.audit(c, a, 'attendance.checkin.refused', `${employeeId}:in:${code}`)).catch(() => undefined);
      throw e;
    }
  }

  private async run(a: AuthedUser, i: CheckinInput, meta: { ip: string }, seen: (employeeId: string) => void) {
    if (!(await this.deps.limiter.hit(a.userId)).allowed) throw refuse(429, 'rate_limited');
    if (!this.deps.storage) throw refuse(503, 'storage_unavailable');
    const { store, keys } = this.deps.storage;
    const now = this.now();

    // One transaction for everything that can refuse without side effects; the challenge is consumed last, so a location
    // refusal does not burn it, while any later failure (face, storage) does.
    const gate = await withTenant(this.pool, a.orgId, async (c) => {
      const emp = await this.employee(c, a);
      seen(emp.id);
      const s = await this.settings(c);
      // Owner decision 2026-12-23: only the SamMeet Android app (and the office kiosk, which has its own route). A browser, on a
      // computer or a phone, cannot tell a faked position from a real one; the app always says whether it was mocked.
      if (i.location.source !== 'android' || i.location.mock === null) throw refuse(403, 'android_app_only');
      const around = await planAround(c, emp, now);
      if (arrivalOutsideWindow(now, around)) throw refuse(403, 'outside_checkin_window', { start: around.plan!.start!.toISOString(), end: around.plan!.end!.toISOString(), beforeMin: around.settings.checkinBeforeMin, afterMin: around.settings.checkinAfterMin });
      const already = await recordedArrival(c, emp.id, now, around);
      if (already) throw refuse(409, 'already_checked_in', { at: already.toISOString() });
      if (i.location.mock === true) throw refuse(403, 'mock_location');
      if (i.location.accuracy_m > MAX_ACCURACY_M) throw refuse(422, 'low_accuracy', { accuracyM: Math.round(i.location.accuracy_m), maxM: MAX_ACCURACY_M });

      const zones = (await c.query('SELECT id, name, lat, lng, radius_m FROM attendance_zones')).rows as Row[];
      let nearest: { id: string; name: string; radiusM: number; distanceM: number } | null = null;
      for (const z of zones) {
        const d = haversineM(i.location, z as { lat: number; lng: number });
        if (!nearest || d < nearest.distanceM) nearest = { id: z.id, name: z.name, radiusM: z.radius_m, distanceM: d };
      }
      const outside = !nearest || nearest.distanceM > nearest.radiusM;
      if (outside && !emp.remoteAllowed) throw refuse(403, 'outside_zone', nearest ? { distanceM: Math.round(nearest.distanceM), radiusM: nearest.radiusM, zone: nearest.name } : {});

      const used = await c.query(
        'UPDATE attendance_challenges SET used_at = now() WHERE id = $1 AND employee_id = $2 AND used_at IS NULL AND expires_at > now() RETURNING items',
        [i.challengeId, emp.id],
      );
      if (!used.rows[0]) {
        const why = (await c.query('SELECT used_at, expires_at <= now() AS expired FROM attendance_challenges WHERE id = $1 AND employee_id = $2', [i.challengeId, emp.id])).rows[0];
        throw why ? (why.used_at ? refuse(409, 'challenge_used') : refuse(410, 'challenge_expired')) : refuse(400, 'challenge_invalid');
      }
      const photos = s.faceRequired ? (await c.query('SELECT id, kek_id, embedding_enc, embedding_wrapped_key FROM attendance_photos WHERE employee_id = $1 ORDER BY created_at, id', [emp.id])).rows : [];
      return { emp, faceRequired: s.faceRequired, nearest, outside, items: used.rows[0].items as string[], photos, around };
    });

    // The challenge is spent from here on. Every frame is checked before anything is sent anywhere.
    const bytes = checkFrames(i.frames, gate.items);
    if (!(await framesAreNew(this.pool, a.orgId, bytes))) throw refuse(422, 'liveness_failed');

    let faceScore: number | null = null;
    let liveness: boolean | null = null;
    let small: string | undefined;
    if (gate.faceRequired) {
      if (!gate.photos.length) throw refuse(409, 'no_reference_photo');
      const references = await openEmbeddings(keys, a.orgId, gate.photos);
      let res;
      try {
        res = await this.deps.faces.verify({ frames: i.frames, challenge: gate.items, references });
      } catch {
        throw refuse(503, 'face_unavailable'); // never accept without the decision
      }
      faceScore = res.score;
      liveness = res.liveness.active;
      small = res.photo;
      if (res.decision === 'accept' && res.antiSpoof?.live === false) throw refuse(422, 'liveness_failed');
      if (res.decision !== 'accept') {
        const code = res.reasons.some((r) => /:(no_face|many_faces|low_quality)$/.test(r)) || res.reasons.includes('invalid_input') ? 'face_quality' : !res.match ? 'face_mismatch' : 'liveness_failed';
        throw refuse(422, code);
      }
    }

    // Decision 157: every check-in keeps its front frame, encrypted like a reference photo.
    const id = randomUUID();
    let wrapper;
    try {
      wrapper = await keys.wrapperForWrite(a.orgId);
    } catch (e) {
      if (e instanceof KeyUnavailableError) throw new AttendanceError(e.status, e.message, { code: 'key_unavailable' });
      throw e;
    }
    const sealed = await sealWith(wrapper, id, keptPhoto(small, bytes[Math.max(0, gate.items.indexOf('front'))]!));
    const objectKey = `attendance/${a.orgId}/${gate.emp.id}/checkins/${id}`;
    await store.put(objectKey, sealed.blob);
    const scheduleStatus = statusForPlan(now, gate.around.plan);
    try {
      await withTenant(this.pool, a.orgId, async (c) => {
        await lockArrival(c, gate.emp.id);
        const already = await recordedArrival(c, gate.emp.id, now, gate.around);
        if (already) throw refuse(409, 'already_checked_in', { at: already.toISOString() });
        await c.query(
          `INSERT INTO attendance_checkins (id, org_id, employee_id, kind, at, lat, lng, accuracy_m, zone_id, distance_m, outside_zone, face_score, liveness_ok,
             crop_object_key, crop_wrapped_key, crop_kek_id, device, client_ip, status, schedule_status)
           VALUES ($1,$2,$3,'in',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'accepted',$18)`,
          [id, a.orgId, gate.emp.id, now, i.location.lat, i.location.lng, i.location.accuracy_m, gate.nearest?.id ?? null, gate.nearest?.distanceM ?? null, gate.outside, faceScore, liveness,
            objectKey, sealed.wrappedKey, wrapper.kekId, (i.device ?? i.location.source).slice(0, 300), meta.ip.slice(0, 64), scheduleStatus],
        );
        await this.audit(c, a, 'attendance.checkin', `${gate.emp.id}:in:${id}`);
      });
    } catch (e) {
      await store.delete(objectKey).catch(() => undefined); // no orphan object without its row
      throw e;
    }
    return {
      id,
      at: now.toISOString(),
      scheduleStatus,
      outsideZone: gate.outside,
      zone: gate.nearest ? { id: gate.nearest.id, name: gate.nearest.name } : null,
      distanceM: gate.nearest ? Math.round(gate.nearest.distanceM) : null,
    };
  }
}
