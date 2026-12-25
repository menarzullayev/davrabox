import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { openWith, sealWith } from '../files/crypto.js';
import { KeyResolver, KeyUnavailableError } from '../byok/key-resolver.js';
import { FaceRefusedError, type FaceEnroller } from './face-client.js';
import { hashSecret, newPairingCode, PAIRING_TTL_MS, showCode } from './kiosk-auth.js';
import { DEFAULT_PHOTO_RETENTION_DAYS } from './schemas.js';
import type { AttendanceStore } from './store.js';
import { syncBalances } from './balances.store.js';
import { localTime } from './schedule.js';

export class AttendanceError extends Error {
  constructor(public readonly status: number, message: string, public readonly extra?: Record<string, unknown>) {
    super(message);
  }
}

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
export const MAX_PHOTOS_PER_EMPLOYEE = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A photo the face service accepted (not stored yet). */
export interface EnrolledPhoto {
  image: Buffer;
  embedding: number[];
  quality: number;
}

/** A sealed photo in object storage whose row is not written yet. */
export interface StoredPhoto {
  id: string;
  objectKey: string;
  wrappedKey: string;
  kekId: string | null;
  embEnc: Buffer;
  embWrappedKey: string;
  quality: number;
}

export interface AttendanceDeps {
  faces: FaceEnroller;
  /** null = object storage or the master key is not configured (photo endpoints answer 503). */
  storage: { store: AttendanceStore; keys: KeyResolver } | null;
}

/** The image type by its first bytes (the client's Content-Type is not trusted); null when it is neither JPEG nor PNG. */
export function imageMime(b: Buffer): 'image/jpeg' | 'image/png' | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

const embeddingBytes = (v: number[]): Buffer => Buffer.from(new Float32Array(v).buffer);

const EMPLOYEE_SELECT = `
  SELECT e.id, e.user_id, COALESCE(NULLIF(u.display_name, ''), e.display_name) AS display_name, u.email, e.department_id, d.name AS department_name,
         e.schedule_id, e.remote_allowed, e.active, e.ended_on::text AS ended_on, e.created_at,
         (SELECT count(*)::int FROM attendance_photos p WHERE p.employee_id = e.id) AS photo_count
  FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id LEFT JOIN departments d ON d.id = e.department_id`;

type Row = Record<string, any>;
const toEmployee = (r: Row) => ({
  id: r.id as string,
  userId: r.user_id as string | null,
  displayName: r.display_name as string,
  email: (r.email ?? null) as string | null,
  departmentId: r.department_id as string | null,
  departmentName: (r.department_name ?? null) as string | null,
  scheduleId: r.schedule_id as string | null,
  remoteAllowed: r.remote_allowed as boolean,
  active: r.active as boolean,
  /** The last working day of somebody who left; null = still working. */
  endedOn: (r.ended_on ?? null) as string | null,
  photoCount: r.photo_count as number,
  createdAt: (r.created_at as Date).toISOString(),
});
const toZone = (r: Row) => ({ id: r.id as string, name: r.name as string, lat: r.lat as number, lng: r.lng as number, radiusM: r.radius_m as number });
const toSchedule = (r: Row) => ({
  id: r.id as string,
  name: r.name as string,
  weekly: r.weekly as Record<string, { start: string; end: string }>,
  lunchStart: r.lunch_start as string | null,
  lunchEnd: r.lunch_end as string | null,
  graceMinutes: r.grace_minutes as number,
});
const toPhoto = (r: Row) => ({
  id: r.id as string,
  quality: r.quality as number,
  consentAt: (r.consent_at as Date).toISOString(),
  consentBy: r.consent_by as string,
  consentVersion: r.consent_version as string,
  createdAt: (r.created_at as Date).toISOString(),
});

const ABSENCE_COLS = 'id, name, paid, tracks_balance, quota_days, unit, accrual, carry_over_cap';
interface AbsenceTypeInput {
  name: string;
  paid: boolean;
  tracksBalance?: boolean;
  quotaDays?: number;
  unit?: 'calendar' | 'working';
  accrual?: 'monthly' | 'upfront';
  carryOverCap?: number | null;
}
const toAbsenceType = (r: Record<string, any>) => ({
  id: r.id as string,
  name: r.name as string,
  paid: r.paid as boolean,
  tracksBalance: r.tracks_balance as boolean,
  quotaDays: Number(r.quota_days),
  unit: r.unit as 'calendar' | 'working',
  accrual: r.accrual as 'monthly' | 'upfront',
  carryOverCap: r.carry_over_cap === null ? null : Number(r.carry_over_cap),
});
const ruleSummary = (r: Record<string, any>) => `tracks=${r.tracks_balance},quota=${Number(r.quota_days)},unit=${r.unit},accrual=${r.accrual},cap=${r.carry_over_cap === null ? 'unlimited' : Number(r.carry_over_cap)}`;

export class AttendanceService {
  constructor(private readonly pool: Pool, private readonly deps: AttendanceDeps) {}

  get faceConfigured(): boolean {
    return this.deps.faces.configured;
  }

  private audit(c: PoolClient, a: AuthedUser, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, action, target.slice(0, 500)]);
  }

  private uuid(id: string, what: string): void {
    if (!UUID_RE.test(id)) throw new AttendanceError(404, `${what} not found`);
  }

  private async exists(c: PoolClient, table: string, id: string | null | undefined, what: string): Promise<void> {
    if (!id) return;
    if (!(await c.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id])).rowCount) throw new AttendanceError(404, `${what} not found`); // RLS: own org only
  }

  private async employee(c: PoolClient, id: string) {
    this.uuid(id, 'employee');
    const r = await c.query(`${EMPLOYEE_SELECT} WHERE e.id = $1`, [id]);
    if (!r.rows[0]) throw new AttendanceError(404, 'employee not found');
    return toEmployee(r.rows[0]);
  }

  // --- employees ------------------------------------------------------------------------------------------

  listEmployees(a: AuthedUser) {
    return withTenant(this.pool, a.orgId, async (c) => ({
      items: (await c.query(`${EMPLOYEE_SELECT} ORDER BY lower(COALESCE(NULLIF(u.display_name, ''), e.display_name)), e.id`)).rows.map(toEmployee),
    }));
  }

  createEmployee(a: AuthedUser, i: { userId: string; departmentId?: string | null; scheduleId?: string | null; remoteAllowed?: boolean }) {
    return withTenant(this.pool, a.orgId, async (c) => {
      if (!(await c.query('SELECT 1 FROM users WHERE id = $1 AND NOT disabled', [i.userId])).rowCount) throw new AttendanceError(404, 'user not found');
      await this.exists(c, 'departments', i.departmentId, 'department');
      await this.exists(c, 'attendance_schedules', i.scheduleId, 'schedule');
      try {
        const r = await c.query(
          `INSERT INTO attendance_employees (org_id, user_id, department_id, schedule_id, remote_allowed)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [a.orgId, i.userId, i.departmentId ?? null, i.scheduleId ?? null, i.remoteAllowed ?? false],
        );
        const id = r.rows[0].id as string;
        await this.audit(c, a, 'attendance.employee.add', `${id}:member`);
        return this.employee(c, id);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new AttendanceError(409, 'this member is already an employee');
        throw e;
      }
    });
  }

  updateEmployee(a: AuthedUser, id: string, p: { departmentId?: string | null; scheduleId?: string | null; remoteAllowed?: boolean; active?: boolean; endedOn?: string }) {
    this.uuid(id, 'employee');
    return withTenant(this.pool, a.orgId, async (c) => {
      const cur = await c.query('SELECT user_id FROM attendance_employees WHERE id = $1 FOR UPDATE', [id]);
      if (!cur.rows[0]) throw new AttendanceError(404, 'employee not found');
      // A legacy employee without an account stays inactive for history (migration 042).
      if (p.active && !cur.rows[0].user_id) throw new AttendanceError(409, 'an employee needs an account', { code: 'account_required' });
      await this.exists(c, 'departments', p.departmentId, 'department');
      await this.exists(c, 'attendance_schedules', p.scheduleId, 'schedule');
      const cols: Array<[string, unknown]> = [
        ['department_id', p.departmentId],
        ['schedule_id', p.scheduleId],
        ['remote_allowed', p.remoteAllowed],
        ['active', p.active],
        ['ended_on', p.endedOn], // the database drops it for somebody who still works (migration 060)
      ];
      const set = cols.filter(([, v]) => v !== undefined);
      await c.query(`UPDATE attendance_employees SET ${set.map(([k], n) => `${k} = $${n + 2}`).join(', ')} WHERE id = $1`, [id, ...set.map(([, v]) => v)]);
      await this.audit(c, a, 'attendance.employee.update', `${id}:${set.map(([k]) => k).join(',')}`);
      return this.employee(c, id);
    });
  }

  /** Removes the employee, their photos, personal details and documents, and (best effort) the stored objects. */
  async deleteEmployee(a: AuthedUser, id: string): Promise<{ ok: true }> {
    this.uuid(id, 'employee');
    const keys = await withTenant(this.pool, a.orgId, async (c) => {
      await c.query('SELECT 1 FROM attendance_employees WHERE id = $1 FOR UPDATE', [id]); // an upload that is being written is waited for and found below
      // The check-in rows go with the employee (cascade), so their photos must go too: nothing else would ever find them.
      const ph = await c.query('SELECT object_key FROM attendance_photos WHERE employee_id = $1 UNION ALL SELECT crop_object_key FROM attendance_checkins WHERE employee_id = $1 AND crop_object_key IS NOT NULL', [id]);
      // Closed months keep the row; it now names the account, or erasing the person later would not find it.
      await c.query(
        `UPDATE attendance_closed_months m
            SET sheet = jsonb_set(m.sheet, '{rows}', (SELECT jsonb_agg(CASE WHEN r->>'employeeId' = $1::text THEN r || jsonb_build_object('userId', e.user_id) ELSE r END ORDER BY n) FROM jsonb_array_elements(m.sheet->'rows') WITH ORDINALITY x(r, n)))
           FROM attendance_employees e
          WHERE e.id = $1::uuid AND e.user_id IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(m.sheet->'rows') r WHERE r->>'employeeId' = $1::text)`,
        [id],
      );
      const docs = await c.query('SELECT object_key FROM hr_documents WHERE employee_id = $1', [id]);
      const r = await c.query('DELETE FROM attendance_employees WHERE id = $1', [id]);
      if (!r.rowCount) throw new AttendanceError(404, 'employee not found');
      await this.audit(c, a, 'attendance.employee.delete', `${id}:photos=${ph.rowCount},documents=${docs.rowCount}`);
      return [...ph.rows, ...docs.rows].map((x) => x.object_key as string);
    });
    await Promise.all(keys.map((k) => this.deps.storage?.store.delete(k).catch(() => undefined)));
    return { ok: true };
  }

  // --- photos ---------------------------------------------------------------------------------------------

  listPhotos(a: AuthedUser, employeeId: string) {
    this.uuid(employeeId, 'employee');
    return withTenant(this.pool, a.orgId, async (c) => {
      await this.employee(c, employeeId);
      const r = await c.query('SELECT id, quality, consent_at, consent_by, consent_version, created_at FROM attendance_photos WHERE employee_id = $1 ORDER BY created_at, id', [employeeId]);
      return { items: r.rows.map(toPhoto) };
    });
  }

  /** Refuses what can be refused before anything is stored: no face service, no storage, an empty, oversized or non-image file. */
  assertPhotoReady(image?: Buffer): void {
    if (!this.deps.faces.configured) throw new AttendanceError(503, 'face service not configured');
    if (!this.deps.storage) throw new AttendanceError(503, 'attendance photo storage is not configured');
    if (!image) return;
    if (image.length === 0) throw new AttendanceError(400, 'empty file');
    if (image.length > MAX_PHOTO_BYTES) throw new AttendanceError(413, 'photo too large');
    if (!imageMime(image)) throw new AttendanceError(415, 'only JPEG and PNG photos are accepted');
  }

  /** Asks the face service for the photo's embedding. Stores nothing, so a refused photo leaves no trace. */
  async enrollImage(image: Buffer): Promise<EnrolledPhoto> {
    this.assertPhotoReady(image);
    try {
      const e = await this.deps.faces.enroll(image);
      return { image, embedding: e.embedding, quality: e.quality };
    } catch (e) {
      if (e instanceof FaceRefusedError) throw new AttendanceError(422, `photo refused: ${e.reason}`, { reason: e.reason });
      throw new AttendanceError(502, 'face service failed');
    }
  }

  /** Seals (organization key) and stores enrolled photos. The rows are written by insertPhotos; on failure call dropObjects. */
  async storePhotos(orgId: string, employeeId: string, items: EnrolledPhoto[]): Promise<StoredPhoto[]> {
    this.assertPhotoReady();
    const { store, keys } = this.deps.storage!;
    let wrapper;
    try {
      wrapper = await keys.wrapperForWrite(orgId);
    } catch (e) {
      if (e instanceof KeyUnavailableError) throw new AttendanceError(e.status, e.message);
      throw e;
    }
    const out: StoredPhoto[] = [];
    try {
      for (const it of items) {
        const id = randomUUID();
        const img = await sealWith(wrapper, id, it.image);
        const emb = await sealWith(wrapper, `${id}:emb`, embeddingBytes(it.embedding));
        const objectKey = `attendance/${orgId}/${employeeId}/${id}`;
        await store.put(objectKey, img.blob);
        out.push({ id, objectKey, wrappedKey: img.wrappedKey, kekId: wrapper.kekId, embEnc: emb.blob, embWrappedKey: emb.wrappedKey, quality: it.quality });
      }
    } catch (e) {
      await this.dropObjects(out.map((x) => x.objectKey));
      throw e;
    }
    return out;
  }

  /** Writes the rows of stored photos inside the caller's transaction, with the consent of who added them. */
  async insertPhotos(c: PoolClient, a: AuthedUser, employeeId: string, stored: StoredPhoto[], consentVersion: string) {
    const rows = [];
    for (const p of stored) {
      const r = await c.query(
        `INSERT INTO attendance_photos (id, org_id, employee_id, object_key, wrapped_key, kek_id, embedding_enc, embedding_wrapped_key, quality, consent_at, consent_by, consent_version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now(), $10, $11)
         RETURNING id, quality, consent_at, consent_by, consent_version, created_at`,
        [p.id, a.orgId, employeeId, p.objectKey, p.wrappedKey, p.kekId, p.embEnc, p.embWrappedKey, p.quality, a.userId, consentVersion],
      );
      await this.audit(c, a, 'attendance.photo.add', `${employeeId}:${p.id}`);
      rows.push(toPhoto(r.rows[0]));
    }
    return rows;
  }

  /** Best-effort removal of stored photo objects (after a failed write, or of photos that were replaced). */
  async dropObjects(keys: string[]): Promise<void> {
    await Promise.all(keys.map((k) => this.deps.storage?.store.delete(k).catch(() => undefined)));
  }

  async addPhoto(a: AuthedUser, employeeId: string, image: Buffer, consentVersion: string) {
    this.uuid(employeeId, 'employee');
    this.assertPhotoReady(image);
    await withTenant(this.pool, a.orgId, async (c) => {
      await this.employee(c, employeeId);
      const n = await c.query('SELECT count(*)::int AS n FROM attendance_photos WHERE employee_id = $1', [employeeId]);
      if (n.rows[0].n >= MAX_PHOTOS_PER_EMPLOYEE) throw new AttendanceError(409, `at most ${MAX_PHOTOS_PER_EMPLOYEE} photos per employee`);
    });
    const enrolled = await this.enrollImage(image);
    const stored = await this.storePhotos(a.orgId, employeeId, [enrolled]);
    try {
      return await withTenant(this.pool, a.orgId, async (c) => (await this.insertPhotos(c, a, employeeId, stored, consentVersion))[0]!);
    } catch (e) {
      await this.dropObjects(stored.map((x) => x.objectKey)); // no orphan object without its row
      throw e;
    }
  }

  async viewPhoto(a: AuthedUser, employeeId: string, photoId: string): Promise<{ data: Buffer; mime: string }> {
    this.uuid(employeeId, 'photo');
    this.uuid(photoId, 'photo');
    if (!this.deps.storage) throw new AttendanceError(503, 'attendance photo storage is not configured');
    const { store, keys } = this.deps.storage;
    const row = await withTenant(this.pool, a.orgId, async (c) => {
      const r = await c.query('SELECT object_key, wrapped_key, kek_id FROM attendance_photos WHERE id = $1 AND employee_id = $2', [photoId, employeeId]);
      if (!r.rows[0]) throw new AttendanceError(404, 'photo not found');
      await this.audit(c, a, 'attendance.photo.view', `${employeeId}:${photoId}`);
      return r.rows[0] as { object_key: string; wrapped_key: string; kek_id: string | null };
    });
    try {
      const data = await openWith(await keys.wrapperForRead(a.orgId, row.kek_id), photoId, await store.get(row.object_key), row.wrapped_key);
      return { data, mime: imageMime(data) ?? 'application/octet-stream' };
    } catch (e) {
      if (e instanceof KeyUnavailableError) throw new AttendanceError(e.status, e.message);
      throw new AttendanceError(500, 'stored photo failed its integrity check');
    }
  }

  async deletePhoto(a: AuthedUser, employeeId: string, photoId: string): Promise<{ ok: true }> {
    this.uuid(employeeId, 'photo');
    this.uuid(photoId, 'photo');
    const key = await withTenant(this.pool, a.orgId, async (c) => {
      const r = await c.query('DELETE FROM attendance_photos WHERE id = $1 AND employee_id = $2 RETURNING object_key', [photoId, employeeId]);
      if (!r.rows[0]) throw new AttendanceError(404, 'photo not found');
      await this.audit(c, a, 'attendance.photo.delete', `${employeeId}:${photoId}`);
      return r.rows[0].object_key as string;
    });
    await this.deps.storage?.store.delete(key).catch(() => undefined);
    return { ok: true };
  }

  /** Records (again) the employee's consent for all their photos: who, when, and which consent text version. */
  recordConsent(a: AuthedUser, employeeId: string, version: string) {
    this.uuid(employeeId, 'employee');
    return withTenant(this.pool, a.orgId, async (c) => {
      await this.employee(c, employeeId);
      const r = await c.query('UPDATE attendance_photos SET consent_at = now(), consent_by = $2, consent_version = $3 WHERE employee_id = $1', [employeeId, a.userId, version]);
      await this.audit(c, a, 'attendance.consent.record', `${employeeId}:${version}:photos=${r.rowCount}`);
      return { updated: r.rowCount ?? 0 };
    });
  }

  // --- zones, schedules, absence types, settings -----------------------------------------------------------

  async listZones(a: AuthedUser) {
    return withTenant(this.pool, a.orgId, async (c) => ({ items: (await c.query('SELECT * FROM attendance_zones ORDER BY lower(name)')).rows.map(toZone) }));
  }
  createZone(a: AuthedUser, z: { name: string; lat: number; lng: number; radiusM: number }) {
    return this.write(a, 'attendance.zone.create', async (c) => {
      const r = await c.query('INSERT INTO attendance_zones (org_id, name, lat, lng, radius_m) VALUES ($1, $2, $3, $4, $5) RETURNING *', [a.orgId, z.name, z.lat, z.lng, z.radiusM]);
      return [toZone(r.rows[0]), r.rows[0].id];
    });
  }
  updateZone(a: AuthedUser, id: string, z: { name: string; lat: number; lng: number; radiusM: number }) {
    this.uuid(id, 'zone');
    return this.write(a, 'attendance.zone.update', async (c) => {
      const r = await c.query('UPDATE attendance_zones SET name = $2, lat = $3, lng = $4, radius_m = $5 WHERE id = $1 RETURNING *', [id, z.name, z.lat, z.lng, z.radiusM]);
      if (!r.rows[0]) throw new AttendanceError(404, 'zone not found');
      return [toZone(r.rows[0]), id];
    });
  }
  deleteZone(a: AuthedUser, id: string) {
    this.uuid(id, 'zone');
    return this.write(a, 'attendance.zone.delete', async (c) => {
      // The kiosks of a zone go with it: one that is in use must be revoked first.
      if ((await c.query('SELECT 1 FROM attendance_kiosks WHERE zone_id = $1 AND revoked_at IS NULL AND (paired_at IS NOT NULL OR pairing_expires_at > now())', [id])).rowCount) throw new AttendanceError(409, 'the zone has a working kiosk', { code: 'zone_has_kiosk' });
      if (!(await c.query('DELETE FROM attendance_zones WHERE id = $1', [id])).rowCount) throw new AttendanceError(404, 'zone not found');
      return [{ ok: true as const }, id];
    });
  }

  async listSchedules(a: AuthedUser) {
    return withTenant(this.pool, a.orgId, async (c) => ({
      items: (await c.query('SELECT * FROM attendance_schedules ORDER BY lower(name)')).rows.map(toSchedule),
      departments: (await c.query('SELECT department_id, schedule_id FROM attendance_department_schedules')).rows.map((r) => ({ departmentId: r.department_id as string, scheduleId: r.schedule_id as string })),
      /** The organisation's working hours: for everyone with no schedule of their own or their department's. */
      defaultScheduleId: ((await c.query('SELECT default_schedule_id FROM attendance_settings')).rows[0]?.default_schedule_id ?? null) as string | null,
    }));
  }
  createSchedule(a: AuthedUser, s: { name: string; weekly: object; lunchStart?: string | null; lunchEnd?: string | null; graceMinutes: number }) {
    return this.write(a, 'attendance.schedule.create', async (c) => {
      const r = await c.query('INSERT INTO attendance_schedules (org_id, name, weekly, lunch_start, lunch_end, grace_minutes) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *', [a.orgId, s.name, JSON.stringify(s.weekly), s.lunchStart ?? null, s.lunchEnd ?? null, s.graceMinutes]);
      return [toSchedule(r.rows[0]), r.rows[0].id];
    });
  }
  updateSchedule(a: AuthedUser, id: string, s: { name: string; weekly: object; lunchStart?: string | null; lunchEnd?: string | null; graceMinutes: number }) {
    this.uuid(id, 'schedule');
    return this.write(a, 'attendance.schedule.update', async (c) => {
      const r = await c.query('UPDATE attendance_schedules SET name = $2, weekly = $3, lunch_start = $4, lunch_end = $5, grace_minutes = $6 WHERE id = $1 RETURNING *', [id, s.name, JSON.stringify(s.weekly), s.lunchStart ?? null, s.lunchEnd ?? null, s.graceMinutes]);
      if (!r.rows[0]) throw new AttendanceError(404, 'schedule not found');
      return [toSchedule(r.rows[0]), id];
    });
  }
  deleteSchedule(a: AuthedUser, id: string) {
    return this.remove(a, 'attendance_schedules', 'schedule', 'attendance.schedule.delete', id);
  }
  /** The organisation's working hours (null = none): used where neither the employee nor the department has a schedule. */
  setDefaultSchedule(a: AuthedUser, scheduleId: string | null) {
    return this.write(a, 'attendance.schedule.default', async (c) => {
      await this.exists(c, 'attendance_schedules', scheduleId, 'schedule');
      await c.query('INSERT INTO attendance_settings (org_id, default_schedule_id, photo_retention_days) VALUES ($1, $2, $3) ON CONFLICT (org_id) DO UPDATE SET default_schedule_id = $2, updated_at = now()', [a.orgId, scheduleId, DEFAULT_PHOTO_RETENTION_DAYS]);
      return [{ defaultScheduleId: scheduleId }, scheduleId ?? 'none'];
    });
  }
  /** Assigns a schedule to a department (null clears it). An employee's own schedule overrides this one. */
  assignDepartmentSchedule(a: AuthedUser, departmentId: string, scheduleId: string | null) {
    this.uuid(departmentId, 'department');
    return this.write(a, 'attendance.schedule.assign', async (c) => {
      await this.exists(c, 'departments', departmentId, 'department');
      await this.exists(c, 'attendance_schedules', scheduleId, 'schedule');
      if (scheduleId) {
        await c.query(
          'INSERT INTO attendance_department_schedules (org_id, department_id, schedule_id) VALUES ($1, $2, $3) ON CONFLICT (org_id, department_id) DO UPDATE SET schedule_id = EXCLUDED.schedule_id',
          [a.orgId, departmentId, scheduleId],
        );
      } else {
        await c.query('DELETE FROM attendance_department_schedules WHERE department_id = $1', [departmentId]);
      }
      return [{ departmentId, scheduleId }, `${departmentId}:${scheduleId ?? 'none'}`];
    });
  }

  async listAbsenceTypes(a: AuthedUser) {
    return withTenant(this.pool, a.orgId, async (c) => ({ items: (await c.query(`SELECT ${ABSENCE_COLS} FROM attendance_absence_types WHERE NOT archived ORDER BY lower(name)`)).rows.map(toAbsenceType) }));
  }
  createAbsenceType(a: AuthedUser, t: AbsenceTypeInput) {
    return this.write(a, 'attendance.absence_type.create', async (c) => {
      const tracks = t.tracksBalance ?? false;
      const r = await c.query(
        `INSERT INTO attendance_absence_types (org_id, name, paid, tracks_balance, quota_days, unit, accrual, carry_over_cap, balance_from_year)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING ${ABSENCE_COLS}`,
        [a.orgId, t.name, t.paid, tracks, t.quotaDays ?? 21, t.unit ?? 'calendar', t.accrual ?? 'monthly', t.carryOverCap === undefined ? 0 : t.carryOverCap, tracks ? Number(localTime(new Date()).date.slice(0, 4)) : null],
      );
      return [toAbsenceType(r.rows[0]), `${r.rows[0].id}:${ruleSummary(r.rows[0])}`];
    });
  }
  updateAbsenceType(a: AuthedUser, id: string, t: AbsenceTypeInput) {
    this.uuid(id, 'absence type');
    return this.write(a, 'attendance.absence_type.update', async (c) => {
      // What is owed until today is credited under the rule as it was; the new rule counts from now on.
      const emps = await c.query('SELECT id FROM attendance_employees WHERE active');
      await syncBalances(c, emps.rows.map((x: { id: string }) => x.id), localTime(new Date()).date);
      // Switching tracking on starts accrual in the current year (earlier years are never back-filled); a field left out keeps its value.
      const r = await c.query(
        `UPDATE attendance_absence_types SET name = $2, paid = $3,
                balance_from_year = CASE WHEN $4::boolean IS TRUE AND NOT tracks_balance THEN $9::int ELSE balance_from_year END,
                tracks_balance = COALESCE($4, tracks_balance), quota_days = COALESCE($5, quota_days), unit = COALESCE($6, unit), accrual = COALESCE($7, accrual),
                carry_over_cap = CASE WHEN $8::boolean THEN $10 ELSE carry_over_cap END
          WHERE id = $1 AND NOT archived RETURNING ${ABSENCE_COLS}`,
        [id, t.name, t.paid, t.tracksBalance ?? null, t.quotaDays ?? null, t.unit ?? null, t.accrual ?? null, t.carryOverCap !== undefined, Number(localTime(new Date()).date.slice(0, 4)), t.carryOverCap ?? null],
      );
      if (!r.rows[0]) throw new AttendanceError(404, 'absence type not found');
      return [toAbsenceType(r.rows[0]), `${id}:${ruleSummary(r.rows[0])}`];
    });
  }
  deleteAbsenceType(a: AuthedUser, id: string) {
    this.uuid(id, 'absence type');
    return this.write(a, 'attendance.absence_type.delete', async (c) => {
      // One that was used keeps its requests and balance history: it is only taken out of every list.
      const r = await c.query(
        `UPDATE attendance_absence_types t SET archived = true WHERE id = $1 AND NOT archived
            AND (EXISTS (SELECT 1 FROM attendance_requests r WHERE r.absence_type_id = t.id) OR EXISTS (SELECT 1 FROM attendance_balance_entries b WHERE b.absence_type_id = t.id))`,
        [id],
      );
      if (!r.rowCount && !(await c.query('DELETE FROM attendance_absence_types WHERE id = $1 AND NOT archived', [id])).rowCount) throw new AttendanceError(404, 'absence type not found');
      return [{ ok: true as const }, id];
    });
  }

  getSettings(a: AuthedUser) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const x = (await c.query('SELECT face_required, photo_retention_days FROM attendance_settings')).rows[0];
      return { faceRequired: (x?.face_required ?? true) as boolean, photoRetentionDays: (x?.photo_retention_days ?? DEFAULT_PHOTO_RETENTION_DAYS) as number };
    });
  }
  putSettings(a: AuthedUser, s: { faceRequired: boolean; photoRetentionDays: number | null }) {
    const days = s.photoRetentionDays ?? DEFAULT_PHOTO_RETENTION_DAYS;
    return withTenant(this.pool, a.orgId, async (c) => {
      await c.query(
        `INSERT INTO attendance_settings (org_id, face_required, photo_retention_days) VALUES ($1, $2, $3)
         ON CONFLICT (org_id) DO UPDATE SET face_required = $2, photo_retention_days = $3, updated_at = now()`,
        [a.orgId, s.faceRequired, days],
      );
      await this.audit(c, a, 'attendance.settings.update', `face=${s.faceRequired},days=${days}`);
      return { faceRequired: s.faceRequired, photoRetentionDays: days };
    });
  }

  // --- kiosks ---------------------------------------------------------------------------------------------

  listKiosks(a: AuthedUser) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const r = await c.query(
        `SELECT k.id, k.name, k.zone_id, z.name AS zone_name, k.paired_at, k.last_seen_at, k.revoked_at, k.created_at,
                CASE WHEN k.revoked_at IS NOT NULL THEN 'revoked' WHEN k.paired_at IS NOT NULL THEN 'paired' WHEN k.pairing_expires_at <= now() THEN 'expired' ELSE 'waiting' END AS state
         FROM attendance_kiosks k JOIN attendance_zones z ON z.id = k.zone_id ORDER BY k.created_at DESC, k.id`,
      );
      const iso = (d: Date | null) => (d ? d.toISOString() : null);
      return {
        items: r.rows.map((x) => ({ id: x.id as string, name: x.name as string, zoneId: x.zone_id as string, zoneName: x.zone_name as string, state: x.state as 'waiting' | 'paired' | 'expired' | 'revoked', pairedAt: iso(x.paired_at), lastSeenAt: iso(x.last_seen_at), revokedAt: iso(x.revoked_at), createdAt: iso(x.created_at)! })),
      };
    });
  }

  /** The pairing code is returned once and never stored (only its hash); a new kiosk needs a new code. */
  createKiosk(a: AuthedUser, i: { name: string; zoneId: string }) {
    return this.write(a, 'attendance.kiosk.create', async (c) => {
      const code = newPairingCode();
      const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
      const r = await c.query(
        'INSERT INTO attendance_kiosks (org_id, name, zone_id, pairing_code_hash, pairing_expires_at, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
        [a.orgId, i.name, i.zoneId, hashSecret(code), expiresAt, a.userId],
      );
      const id = r.rows[0].id as string;
      return [{ id, name: i.name, zoneId: i.zoneId, pairingCode: showCode(code), pairingExpiresAt: expiresAt.toISOString() }, `${id}:${i.zoneId}`];
    });
  }

  revokeKiosk(a: AuthedUser, id: string) {
    this.uuid(id, 'kiosk');
    return this.write(a, 'attendance.kiosk.revoke', async (c) => {
      if (!(await c.query('UPDATE attendance_kiosks SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [id])).rowCount) throw new AttendanceError(404, 'kiosk not found or already revoked');
      return [{ ok: true as const }, id];
    });
  }

  deleteKiosk(a: AuthedUser, id: string) {
    return this.remove(a, 'attendance_kiosks', 'kiosk', 'attendance.kiosk.delete', id);
  }

  /** One tenant transaction: run fn, audit with the id it returns, map a duplicate name to 409. */
  private async write<T>(a: AuthedUser, action: string, fn: (c: PoolClient) => Promise<[T, string]>): Promise<T> {
    try {
      return await withTenant(this.pool, a.orgId, async (c) => {
        const [out, target] = await fn(c);
        await this.audit(c, a, action, target);
        return out;
      });
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new AttendanceError(409, 'this name is already used');
      if ((e as { code?: string }).code === '23503') throw new AttendanceError(404, 'referenced item not found');
      throw e;
    }
  }

  private remove(a: AuthedUser, table: string, what: string, action: string, id: string) {
    this.uuid(id, what);
    return this.write(a, action, async (c) => {
      if (!(await c.query(`DELETE FROM ${table} WHERE id = $1`, [id])).rowCount) throw new AttendanceError(404, `${what} not found`);
      return [{ ok: true as const }, id];
    });
  }
}
