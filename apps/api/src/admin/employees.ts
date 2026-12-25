import { randomUUID } from 'node:crypto';
import { isSharedAccount } from './shared-account.js';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import type { AuthedUser } from '../auth/auth.guard.js';
import { noControl } from '../common/text.js';
import { withTenant } from '../db/tenant.js';
import { AttendanceError, type AttendanceService, type EnrolledPhoto, type StoredPhoto } from '../attendance/attendance.service.js';
import { weakPassword } from '../signup/password-rules.js';
import { AdminError, assertSeatFree, mapIdp, type UserItem } from './admin.service.js';
import { loadPolicies } from './policies.js';
import type { EmployeeIdentity, EmployeeProfile, OrgRole } from './identity-admin.js';

// "Xodim qo'shish" (owner decision 2026-12-22): an organization admin adds a person with a plain login, a password they choose
// and one or more photos; the person then signs in in the app and checks in with a face scan compared against those photos.
// One request creates everything (identity-provider account, membership, attendance employee, enrolled photos) or nothing:
//   1. every photo goes through the face service first (nothing is stored yet, so a refused photo leaves no trace);
//   2. the identity-provider account is created;
//   3. the photos are sealed and stored, and one database transaction writes the member, the employee and the photo rows;
//   4. if 3 fails, the stored objects and the provider account are removed again. Only if that removal itself fails does the
//      answer say exactly what is left (code partial_identity), never a silent half-created state.
// Passwords are forwarded to the identity provider only: never logged, stored, audited or returned.

export const LOGIN_RE = /^[a-z0-9._-]{3,32}$/;
export const MAX_EMPLOYEE_PHOTOS = 5;
export const PASSWORD_MIN = 12; // the realm policy: length(12) and maxLength(128) and notUsername and notEmail
export const PASSWORD_MAX = 128;

const uuid = z.string().uuid();
const personName = z.string().trim().min(1).max(80).refine(noControl);
const login = z.string().trim().toLowerCase().regex(LOGIN_RE);
// Multipart fields arrive as text: an empty e-mail field means "none".
const optionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .transform((v) => (v === '' ? null : v))
  .pipe(z.email().nullable());
const flag = z.enum(['true', 'false']).transform((v) => v === 'true');
const password = z.string().min(1).max(PASSWORD_MAX);
const consentVersion = z.string().trim().min(1).max(40).refine(noControl);

/** A real calendar date "YYYY-MM-DD" between 1950 and 2100 (the hire date). */
export function isCalendarDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= '1950-01-01' && v <= '2100-12-31';
}
// The hire date: an empty field means "not known" (no cut-off in attendance).
const hiredOn = z
  .string()
  .trim()
  .transform((v) => (v === '' ? null : v))
  .refine((v) => v === null || isCalendarDate(v), 'hiredOn must be a date YYYY-MM-DD');

export const employeeCreateFields = z
  .object({
    firstName: personName,
    lastName: personName,
    login,
    password,
    email: optionalEmail.optional(),
    role: z.enum(['org_admin', 'member']).default('member'),
    departmentId: z.union([z.literal(''), uuid]).optional(),
    hiredOn: hiredOn.optional(),
    mustChangePassword: flag.optional(),
    consent: z.literal('true'),
    consentVersion,
  })
  .strict();

export const employeeUpdateFields = z
  .object({
    firstName: personName.optional(),
    lastName: personName.optional(),
    login: login.optional(),
    email: optionalEmail.optional(),
    password: password.optional(),
    hiredOn: hiredOn.optional(),
    mustChangePassword: flag.optional(),
    consent: z.literal('true').optional(),
    consentVersion: consentVersion.optional(),
  })
  .strict();

export type EmployeeCreateInput = z.output<typeof employeeCreateFields>;
export type EmployeeUpdateInput = z.output<typeof employeeUpdateFields>;

export interface EmployeeDetails {
  userId: string;
  login: string | null;
  email: string | null;
  firstName: string;
  lastName: string;
  role: OrgRole;
  departmentId: string | null;
  /** "YYYY-MM-DD"; null = not known (attendance then has no cut-off). */
  hiredOn: string | null;
  employeeId: string | null;
  photos: Array<{ id: string; quality: number; createdAt: string }>;
  /** The sign-in account belongs to the person or to another organisation: only the name here, the start date and the photos are ours. */
  external: boolean;
}

/** Why a password is refused before the provider sees it (the realm policy plus the sign-up simple-password rule). */
export function passwordProblem(pw: string, loginName: string, email: string | null | undefined): string | null {
  if (pw.length < PASSWORD_MIN || pw.length > PASSWORD_MAX) return 'the password must be 12 to 128 characters';
  const low = pw.toLowerCase();
  if (low === loginName.toLowerCase() || (email && low === email.toLowerCase())) return 'the password must not be the login or the e-mail address';
  if (weakPassword(pw)) return 'the password is too simple';
  return null;
}

/** The name kept in this organisation, split the way the form asks for it. */
const nameOnly = (display: string): EmployeeProfile => {
  const [firstName = '', ...rest] = display.trim().split(/\s+/);
  return { login: '', email: null, firstName, lastName: rest.join(' ') };
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class EmployeesService {
  constructor(
    private readonly pool: Pool,
    private readonly idp: EmployeeIdentity | null,
    private readonly attendance: AttendanceService,
    /** The member as the people list shows it (AdminService.userItem). */
    private readonly userItem: (c: PoolClient, id: string) => Promise<UserItem>,
  ) {}

  private audit(c: PoolClient, a: AuthedUser, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, action, target.slice(0, 500)]);
  }

  private requireIdp(): EmployeeIdentity {
    if (!this.idp) throw new AdminError(503, 'identity provider admin access is not configured');
    return this.idp;
  }

  /**
   * Every photo through the face service. A refusal names the photo (1-based "#n" in the message) and its reason in the code
   * (photo_no_face, photo_many_faces, photo_low_quality, photo_invalid), so the form can point at it.
   */
  private async enrollAll(photos: Buffer[]): Promise<EnrolledPhoto[]> {
    this.photoServices();
    const out: EnrolledPhoto[] = [];
    for (const [i, p] of photos.entries()) {
      try {
        out.push(await this.attendance.enrollImage(p));
      } catch (e) {
        if (!(e instanceof AttendanceError)) throw e;
        const reason = typeof e.extra?.['reason'] === 'string' ? (e.extra['reason'] as string) : null;
        if (e.status === 422 && reason) throw new AdminError(422, `photo #${i + 1} refused: ${reason}`, `photo_${reason}`);
        if (e.status === 502 || e.status === 503) throw new AdminError(e.status, e.message, 'face_unavailable');
        throw new AdminError(e.status, `photo #${i + 1}: ${e.message}`, 'photo_invalid');
      }
    }
    return out;
  }

  /** The face service and the photo storage must both work before anything is created. */
  private photoServices(): void {
    try {
      this.attendance.assertPhotoReady();
    } catch (e) {
      if (e instanceof AttendanceError) throw new AdminError(e.status, e.message, 'face_unavailable');
      throw e;
    }
  }

  async create(a: AuthedUser, input: EmployeeCreateInput, photos: Buffer[]): Promise<{ user: UserItem; employeeId: string; photos: number }> {
    const idp = this.requireIdp();
    if (photos.length < 1) throw new AdminError(400, 'at least one photo is required', 'photo_required');
    if (photos.length > MAX_EMPLOYEE_PHOTOS) throw new AdminError(400, `at most ${MAX_EMPLOYEE_PHOTOS} photos`, 'too_many_photos');
    const email = input.email ?? null;
    const weak = passwordProblem(input.password, input.login, email);
    if (weak) throw new AdminError(400, weak, 'weak_password');
    this.photoServices();
    const departmentId = input.departmentId || null;

    // Cheap refusals before the face service and the provider are asked anything.
    const requireTotp = await withTenant(this.pool, a.orgId, async (c) => {
      if (departmentId && !(await c.query('SELECT 1 FROM departments WHERE id = $1', [departmentId])).rowCount) throw new AdminError(404, 'department not found');
      if ((await c.query('SELECT 1 FROM users WHERE login = $1', [input.login])).rowCount) throw new AdminError(409, 'this login is already taken', 'login_taken');
      await assertSeatFree(c, a.orgId);
      return (await loadPolicies(c)).requireTotp;
    });

    const enrolled = await this.enrollAll(photos);

    let sub: string;
    try {
      ({ id: sub } = await idp.createEmployee({
        login: input.login,
        email,
        firstName: input.firstName,
        lastName: input.lastName,
        orgSlug: a.orgSlug,
        role: input.role,
        requireTotp,
        password: input.password,
        mustChangePassword: input.mustChangePassword ?? false,
      }));
    } catch (e) {
      throw mapIdp(e);
    }

    const employeeId = randomUUID();
    let stored: StoredPhoto[] = [];
    try {
      stored = await this.attendance.storePhotos(a.orgId, employeeId, enrolled);
      return await withTenant(this.pool, a.orgId, async (c) => {
        await assertSeatFree(c, a.orgId); // again, under the organization's seat lock
        const ins = await c.query(
          `INSERT INTO users (org_id, external_sub, email, login, display_name, role, department_id, hired_on)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [a.orgId, sub, email ?? '', input.login, `${input.firstName} ${input.lastName}`.trim(), input.role, departmentId, input.hiredOn ?? null],
        );
        const userId = ins.rows[0].id as string;
        await c.query('INSERT INTO attendance_employees (id, org_id, user_id, department_id) VALUES ($1, $2, $3, $4)', [employeeId, a.orgId, userId, departmentId]);
        await this.attendance.insertPhotos(c, a, employeeId, stored, input.consentVersion);
        await this.audit(c, a, 'admin.employee.create', `${userId}:role=${input.role},employee=${employeeId},photos=${stored.length},mustChange=${input.mustChangePassword ?? false}${input.hiredOn ? `,hiredOn=${input.hiredOn}` : ''}`);
        return { user: await this.userItem(c, userId), employeeId, photos: stored.length };
      });
    } catch (e) {
      await this.attendance.dropObjects(stored.map((s) => s.objectKey));
      try {
        await idp.deleteUser(sub);
      } catch {
        // The one state that cannot be cleaned here: say exactly what is left instead of failing silently.
        throw new AdminError(502, `the employee was not saved, but the sign-in account "${input.login}" is left in the identity provider: delete it there or try again later`, 'partial_identity');
      }
      if ((e as { code?: string }).code === '23505') throw new AdminError(409, 'this login is already taken', 'login_taken');
      throw e;
    }
  }

  private async target(c: PoolClient, userId: string, lock: boolean) {
    if (!UUID_RE.test(userId)) throw new AdminError(404, 'user not found');
    const r = await c.query(`SELECT id, external_sub, email, login, display_name, role, department_id, to_char(hired_on, 'YYYY-MM-DD') AS hired_on, erased_at FROM users WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [userId]);
    const t = r.rows[0] as { id: string; external_sub: string; email: string; login: string | null; display_name: string; role: OrgRole; department_id: string | null; hired_on: string | null; erased_at: Date | null } | undefined;
    if (!t || t.erased_at) throw new AdminError(404, 'user not found'); // RLS hides other organizations' rows
    return t;
  }

  /**
   * Who may change whose sign-in: the owner's account only the owner; another administrator's login, e-mail or password only the
   * owner (otherwise one admin could sign in as another and act in their name in the audit trail). Members: any admin, unless
   * the account is also used in another organisation or belongs to the platform administrator. The platform administrator may
   * change everybody's, except an account that is also used elsewhere.
   */
  private async assertMayChange(c: PoolClient, a: AuthedUser, target: { id: string; role: OrgRole; external_sub: string }, signIn: boolean): Promise<void> {
    if (target.id === a.userId) return;
    const o = await c.query('SELECT owner_user_id FROM organizations');
    const ownerId = (o.rows[0]?.owner_user_id ?? null) as string | null;
    if (ownerId === target.id && !a.platform) throw new AdminError(403, 'only the organization owner can change the owner’s account', 'owner_protected');
    if (signIn && target.role === 'org_admin' && ownerId !== a.userId && !a.platform) {
      throw new AdminError(403, 'only the organization owner can change another administrator’s sign-in', 'admin_protected');
    }
    if (signIn && (await isSharedAccount(c, target.external_sub, a.orgId))) {
      throw new AdminError(403, 'this account is also used outside the organization: only the person can change its sign-in', 'shared_account');
    }
  }

  async get(a: AuthedUser, userId: string): Promise<EmployeeDetails> {
    const idp = this.requireIdp();
    const t = await withTenant(this.pool, a.orgId, (c) => this.target(c, userId, false));
    let profile: EmployeeProfile | null;
    try {
      profile = await idp.readEmployee(t.external_sub, a.orgSlug);
    } catch (e) {
      throw mapIdp(e);
    }
    const external = !profile;
    profile ??= nameOnly(t.display_name);
    const p = profile;
    return withTenant(this.pool, a.orgId, async (c) => {
      const e = await c.query('SELECT id FROM attendance_employees WHERE user_id = $1', [userId]);
      const employeeId = (e.rows[0]?.id ?? null) as string | null;
      const ph = employeeId ? await c.query('SELECT id, quality, created_at FROM attendance_photos WHERE employee_id = $1 ORDER BY created_at, id', [employeeId]) : { rows: [] };
      return {
        userId,
        login: t.login,
        email: external ? t.email || null : p.email,
        firstName: p.firstName,
        lastName: p.lastName,
        role: t.role,
        departmentId: t.department_id,
        hiredOn: t.hired_on,
        employeeId,
        photos: ph.rows.map((p: { id: string; quality: number; created_at: Date }) => ({ id: p.id, quality: p.quality, createdAt: p.created_at.toISOString() })),
        external,
      };
    });
  }

  /**
   * Changes names, login, e-mail, password and/or replaces all photos. Database writes run first inside the transaction, then
   * the provider profile, then the password (the only step that cannot be undone), so any failure before the commit leaves
   * everything as it was: the provider profile is put back, the transaction rolls back and new photo objects are removed.
   */
  async update(a: AuthedUser, userId: string, input: EmployeeUpdateInput, photos: Buffer[]): Promise<EmployeeDetails> {
    const idp = this.requireIdp();
    if (photos.length > MAX_EMPLOYEE_PHOTOS) throw new AdminError(400, `at most ${MAX_EMPLOYEE_PHOTOS} photos`, 'too_many_photos');
    if (photos.length && (input.consent !== 'true' || !input.consentVersion)) throw new AdminError(400, 'the employee consent is required', 'consent_required');
    const profileChange = input.firstName !== undefined || input.lastName !== undefined || input.login !== undefined || input.email !== undefined;
    const hireChange = input.hiredOn !== undefined;
    if (!profileChange && !hireChange && input.password === undefined && photos.length === 0) throw new AdminError(400, 'nothing to change', 'empty_update');

    // Read first (outside the transaction): the current provider profile and the password check against the final login/e-mail.
    const signIn = input.login !== undefined || input.email !== undefined || input.password !== undefined;
    const pre = await withTenant(this.pool, a.orgId, async (c) => {
      const t = await this.target(c, userId, false);
      await this.assertMayChange(c, a, t, signIn);
      return t;
    });
    let current: EmployeeProfile | null;
    try {
      current = await idp.readEmployee(pre.external_sub, a.orgSlug);
    } catch (e) {
      throw mapIdp(e);
    }
    // Somebody who joined with an account from elsewhere: their name here, the start date and the photos can change, the sign-in cannot.
    const external = !current;
    if (external && signIn) throw new AdminError(403, 'this account is also used outside the organization: only the person can change its sign-in', 'shared_account');
    current ??= nameOnly(pre.display_name);
    if (input.password !== undefined) {
      const weak = passwordProblem(input.password, input.login ?? current.login, input.email === undefined ? current.email : input.email);
      if (weak) throw new AdminError(400, weak, 'weak_password');
    }
    const enrolled = photos.length ? await this.enrollAll(photos) : [];

    let stored: StoredPhoto[] = [];
    let oldKeys: string[] = [];
    let before: EmployeeProfile | null = null;
    let passwordSet = false;
    try {
      const employeeId = await withTenant(this.pool, a.orgId, async (c) => (await c.query('SELECT id FROM attendance_employees WHERE user_id = $1', [userId])).rows[0]?.id as string | undefined);
      const empId = employeeId ?? randomUUID();
      if (enrolled.length) stored = await this.attendance.storePhotos(a.orgId, empId, enrolled);
      await withTenant(this.pool, a.orgId, async (c) => {
        const t = await this.target(c, userId, true);
        await this.assertMayChange(c, a, t, signIn);
        const first = input.firstName ?? current!.firstName;
        const last = input.lastName ?? current!.lastName;
        const changes: string[] = [];
        if (profileChange) {
          if (input.login !== undefined && input.login !== t.login && (await c.query('SELECT 1 FROM users WHERE login = $1 AND id <> $2', [input.login, userId])).rowCount) {
            throw new AdminError(409, 'this login is already taken', 'login_taken');
          }
          await c.query('UPDATE users SET display_name = $2, login = COALESCE($3, login), email = COALESCE($4, email) WHERE id = $1', [
            userId,
            `${first} ${last}`.trim(),
            input.login ?? null,
            input.email === undefined ? null : input.email ?? '',
          ]);
          for (const k of ['firstName', 'lastName', 'login', 'email'] as const) if (input[k] !== undefined) changes.push(k);
        }
        if (hireChange && input.hiredOn !== t.hired_on) {
          await c.query('UPDATE users SET hired_on = $2 WHERE id = $1', [userId, input.hiredOn]);
          changes.push(`hiredOn=${input.hiredOn ?? 'none'}`);
        }
        if (stored.length) {
          if (!employeeId) {
            await c.query('INSERT INTO attendance_employees (id, org_id, user_id, department_id) VALUES ($1, $2, $3, $4)', [empId, a.orgId, userId, t.department_id]);
          }
          const old = await c.query('DELETE FROM attendance_photos WHERE employee_id = $1 RETURNING id, object_key', [empId]);
          oldKeys = old.rows.map((r: { object_key: string }) => r.object_key);
          for (const r of old.rows as Array<{ id: string }>) await this.audit(c, a, 'attendance.photo.delete', `${empId}:${r.id}`);
          await this.attendance.insertPhotos(c, a, empId, stored, input.consentVersion!);
          changes.push(`photos=${stored.length}`);
        }
        if (input.password !== undefined) changes.push(`password${input.mustChangePassword ? ':temporary' : ''}`);
        await this.audit(c, a, 'admin.employee.update', `${userId}:${changes.join(',')}`);

        // The provider last, inside the transaction: a refusal rolls the database back.
        try {
          if (profileChange && !external) {
            const patch: Partial<EmployeeProfile> = {};
            if (input.firstName !== undefined) patch.firstName = input.firstName;
            if (input.lastName !== undefined) patch.lastName = input.lastName;
            if (input.login !== undefined) patch.login = input.login;
            if (input.email !== undefined) patch.email = input.email;
            before = await idp.updateEmployee(t.external_sub, a.orgSlug, patch);
          }
          if (input.password !== undefined) {
            await idp.setPassword(t.external_sub, a.orgSlug, input.password, input.mustChangePassword ?? false);
            passwordSet = true;
          }
        } catch (e) {
          throw mapIdp(e);
        }
      });
    } catch (e) {
      await this.attendance.dropObjects(stored.map((s) => s.objectKey));
      if (before) await idp.updateEmployee(pre.external_sub, a.orgSlug, before).catch(() => undefined);
      if (passwordSet) throw new AdminError(502, 'the new password is set, but the other changes were not saved: try them again', 'partial_password');
      if ((e as { code?: string }).code === '23505') throw new AdminError(409, 'this login is already taken', 'login_taken');
      throw e;
    }
    await this.attendance.dropObjects(oldKeys); // the replaced photos, after the commit
    return this.get(a, userId);
  }
}
