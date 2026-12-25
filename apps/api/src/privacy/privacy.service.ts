import type { Pool, PoolClient } from 'pg';
import type { AuthedUser } from '../auth/auth.guard.js';
import type { RateLimiter } from '../rate-limit/limiter.js';
import { RateLimitService } from '../rate-limit/service.js';
import { IdentityAdminError } from '../admin/identity-admin.js';
import { isSharedAccount } from '../admin/shared-account.js';
import { withTenant } from '../db/tenant.js';
import { KeyUnavailableError, type KeyResolver } from '../byok/key-resolver.js';
import { Opener } from '../attendance/people-files.service.js';
import type { CalendarRevoker, ObjectEraser, PrivacyIdentity } from './ports.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a tombstone holds. Constants: nothing in them derives from the person. */
export const ERASED_EMAIL = 'erased@erased.invalid';
export const ERASED_DISPLAY_NAME = 'Erased user';

/** Rows of the audit trail in an export (as actor). The export says when it was cut. */
export const EXPORT_AUDIT_CAP = 10_000;
const EXPORT_FORMAT = 'davrabox.personal-data-export.v1';

export class PrivacyError extends Error {
  constructor(public readonly status: number, message: string, public readonly headers: Record<string, string> = {}) {
    super(message);
  }
}

export interface PrivacyDeps {
  /** Null = identity provider admin access is not configured: erasure answers 503 (a half erasure would leave the account). */
  idp: PrivacyIdentity | null;
  /** Null = no object storage configured: erasure/retention refuse to drop rows whose objects might exist. */
  objects: ObjectEraser | null;
  calendar?: CalendarRevoker | null;
  /** Opens the sealed personal details and document names for an export. Null = no master key configured. */
  keys?: KeyResolver | null;
  now?: () => number;
  /** Shared limiter store (Redis-backed when configured); defaults to an in-process one. */
  rate?: RateLimitService;
  exportsPerHour?: number;
  erasuresPerHour?: number;
}

export interface Removed {
  files: number;
  recordings: number;
  calendarConnections: number;
  apiKeysRevoked: number;
  webhookEndpoints: number;
}

export interface ErasureResult {
  status: 'erased';
  userId: string;
  alreadyErased: boolean;
  removed: Removed;
}

interface TargetRow {
  id: string;
  email: string;
  /** The plain login of a person an admin created with one (migration 048); null when the username is the e-mail address. */
  login: string | null;
  role: 'org_admin' | 'member';
  disabled: boolean;
  external_sub: string;
  erasure_requested_at: Date | null;
  erased_at: Date | null;
}

const NO_REMOVED: Removed = { files: 0, recordings: 0, calendarConnections: 0, apiKeysRevoked: 0, webhookEndpoints: 0 };

function audit(c: PoolClient, orgId: string, actorId: string | null, action: string, target: string) {
  return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [orgId, actorId, action, target.slice(0, 500)]);
}

function mapIdp(e: unknown): unknown {
  if (e instanceof IdentityAdminError) return new PrivacyError(e.status, e.message);
  return e;
}

/**
 * Data-subject rights: export of a person's data and erasure by anonymisation.
 *
 * Erasure order is chosen so that every failure is retryable by the same call (and, for a request nobody retries, by the
 * hourly job): 1. the request is recorded (users.erasure_requested_at, audited once); 2. object storage and calendar grants,
 * the data that is easiest to leave behind; 3. the identity-provider account (after this the person cannot sign in); 4. one
 * transaction writes the tombstone and revokes keys. A failure in 2 or 3 leaves the account usable so the person can retry.
 * audit_log is never modified: the tombstone keeps the user id, so actor references stay valid and the hash chain keeps verifying.
 */
export class PrivacyService {
  /** Set by the application module: takes the person out of every live meeting (their media token outlives the account). */
  onErased: ((userId: string) => Promise<unknown>) | null = null;
  private readonly exportLimiter: RateLimiter;
  private readonly eraseLimiter: RateLimiter;

  constructor(private readonly pool: Pool, private readonly deps: PrivacyDeps) {
    const rate = deps.rate ?? RateLimitService.memory({ now: deps.now });
    this.exportLimiter = rate.limiter({ name: 'privacy-export', max: deps.exportsPerHour ?? 5, windowMs: 3_600_000 });
    this.eraseLimiter = rate.limiter({ name: 'privacy-erase', max: deps.erasuresPerHour ?? 20, windowMs: 3_600_000 });
  }

  private authorize(actor: AuthedUser, targetId: string): void {
    if (!UUID_RE.test(targetId)) throw new PrivacyError(404, 'user not found');
    if (targetId !== actor.userId && actor.role !== 'org_admin') throw new PrivacyError(403, 'organization admin role required');
  }

  private async limit(l: RateLimiter, actor: AuthedUser, what: string): Promise<void> {
    const d = await l.hit(actor.userId);
    if (!d.allowed) throw new PrivacyError(429, `too many ${what} requests, try again later`, { 'Retry-After': String(d.retryAfterSec) });
  }

  // --- export ------------------------------------------------------------------------------------------------------

  /** The person's own data as one JSON document. Secrets (tokens, key hashes, wrapped keys, object keys) are never included. */
  async exportUser(actor: AuthedUser, targetId: string): Promise<Record<string, unknown>> {
    this.authorize(actor, targetId);
    await this.limit(this.exportLimiter, actor, 'export');
    const now = this.deps.now?.() ?? Date.now();
    const { doc, sealed } = await withTenant(this.pool, actor.orgId, async (c) => {
      const u = await c.query(
        `SELECT u.id, u.email, u.display_name, u.role, u.disabled, u.created_at, u.external_sub, u.erased_at, u.terms_version, u.terms_accepted_at, d.name AS department, u.login, u.hired_on::text AS hired_on
           FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.id = $1`,
        [targetId],
      );
      const p = u.rows[0];
      if (!p) throw new PrivacyError(404, 'user not found'); // RLS hides other organizations
      if (p.erased_at) throw new PrivacyError(410, 'this account has been erased');
      const q = async (sql: string) => (await c.query(sql, [targetId])).rows;
      const hosted = await q(`SELECT code, title, scheduled_at, created_at, waiting_room, locked, e2ee FROM meetings WHERE host_user_id = $1 ORDER BY created_at`);
      const joined = await q(
        `SELECT m.code, m.title, a.first_at FROM meeting_access a JOIN meetings m ON m.id = a.meeting_id WHERE a.user_id = $1 ORDER BY a.first_at`,
      );
      const requests = await q(
        `SELECT m.code, j.status, j.created_at, j.decided_at FROM join_requests j JOIN meetings m ON m.id = j.meeting_id WHERE j.user_id = $1 ORDER BY j.created_at`,
      );
      const attended = await q(
        `SELECT m.code, s.started_at, s.ended_at, p.first_seen_at FROM meeting_session_participants p JOIN meeting_sessions s ON s.id = p.session_id JOIN meetings m ON m.id = s.meeting_id WHERE p.user_id = $1 ORDER BY s.started_at`,
      );
      const prof = await q(`SELECT job_title, phone, time_zone, date_format, time_format, (avatar_id IS NOT NULL) AS has_avatar, updated_at FROM user_profiles WHERE user_id = $1`);
      const devices = await q(`SELECT user_agent, ip_prefix, country, city, first_seen, last_seen FROM user_session_devices WHERE user_id = $1 ORDER BY last_seen DESC`);
      const mySettings = await q(`SELECT key, value, updated_at FROM user_settings WHERE user_id = $1 ORDER BY key`);
      const personal = await q(`SELECT code, waiting_room, (passcode_hash IS NOT NULL) AS has_passcode, guest_mode FROM meetings WHERE personal_owner = $1`);
      const cohost = await q(`SELECT m.code, ch.created_at FROM meeting_cohosts ch JOIN meetings m ON m.id = ch.meeting_id WHERE ch.user_id = $1 ORDER BY ch.created_at`);
      const files = await q(
        `SELECT f.id, m.code AS meeting_code, f.name, f.size_bytes, f.sha256, f.created_at FROM meeting_files f JOIN meetings m ON m.id = f.meeting_id WHERE f.uploader_id = $1 ORDER BY f.created_at`,
      );
      const recordings = await q(
        `SELECT r.id, m.code AS meeting_code, r.status, r.started_at, r.ended_at, r.size_bytes FROM recordings r JOIN meetings m ON m.id = r.meeting_id WHERE r.started_by = $1 ORDER BY r.started_at`,
      );
      const calendar = await q(`SELECT provider, scope, created_at, updated_at FROM calendar_connections WHERE user_id = $1 ORDER BY provider`);
      const keys = await q(`SELECT name, prefix, scopes, created_at, last_used_at, revoked_at FROM api_keys WHERE created_by = $1 ORDER BY created_at`);
      const hooks = await q(`SELECT id, url, events, created_at FROM webhook_endpoints WHERE created_by = $1 ORDER BY created_at`);
      const checkins = await q(
        `SELECT k.kind, k.at, k.lat, k.lng, k.outside_zone, k.device, k.crop_object_key IS NOT NULL AS has_photo, z.name AS zone
           FROM attendance_checkins k JOIN attendance_employees e ON e.id = k.employee_id LEFT JOIN attendance_zones z ON z.id = k.zone_id WHERE e.user_id = $1 ORDER BY k.at`,
      );
      const facePhotos = await q(`SELECT p.created_at, p.consent_at, p.consent_version FROM attendance_photos p JOIN attendance_employees e ON e.id = p.employee_id WHERE e.user_id = $1 ORDER BY p.created_at`);
      const absences = await q(
        `SELECT r.type, r.from_at, r.to_at, r.reason, r.state, r.decision_note, r.created_at FROM attendance_requests r JOIN attendance_employees e ON e.id = r.employee_id WHERE e.user_id = $1 ORDER BY r.created_at`,
      );
      const orders = await q(
        `SELECT o.number, o.order_date::text AS order_date, o.kind, o.starts_on::text AS starts_on, o.ends_on::text AS ends_on, o.title, o.body, o.cancelled_at FROM hr_orders o WHERE o.employee_user_id = $1 ORDER BY o.order_date, o.created_at`,
      );
      const corrections = await q(`SELECT k.at, k.created_at FROM attendance_corrections k JOIN attendance_employees e ON e.id = k.employee_id WHERE e.user_id = $1 ORDER BY k.at`);
      const leave = await q(
        `SELECT t.name AS type, l.kind, l.days, l.year, l.note, l.created_at FROM attendance_balance_entries l JOIN attendance_employees e ON e.id = l.employee_id JOIN attendance_absence_types t ON t.id = l.absence_type_id WHERE e.user_id = $1 ORDER BY l.created_at, l.id`,
      );
      const swaps = await q(
        `SELECT CASE WHEN w.requester_id = e.id THEN w.requester_day ELSE w.partner_day END::text AS day, w.requester_id = e.id AS asked, CASE WHEN w.requester_id = e.id THEN w.reason END AS reason, w.state, w.created_at
           FROM attendance_shift_swaps w JOIN attendance_employees e ON e.id IN (w.requester_id, w.partner_id) WHERE e.user_id = $1 ORDER BY w.created_at`,
      );
      const details = await q(`SELECT p.id, p.data_enc, p.wrapped_key, p.kek_id, p.updated_at FROM hr_person_details p JOIN attendance_employees e ON e.id = p.employee_id WHERE e.user_id = $1`);
      const documents = await q(
        `SELECT f.id, f.kind, f.mime, f.size_bytes, f.issued_on::text AS issued_on, f.expires_on::text AS expires_on, f.created_at, f.meta_enc, f.meta_wrapped_key, f.kek_id
           FROM hr_documents f JOIN attendance_employees e ON e.id = f.employee_id WHERE e.user_id = $1 ORDER BY f.created_at, f.id`,
      );
      const trail = await c.query(
        `SELECT created_at, action, target FROM audit_log WHERE actor_id = $1 ORDER BY id LIMIT ${EXPORT_AUDIT_CAP + 1}`,
        [targetId],
      );
      await audit(c, actor.orgId, actor.userId, 'privacy.export', targetId);
      const doc = {
        format: EXPORT_FORMAT,
        exportedAt: new Date(now).toISOString(),
        scope: 'Data held about this person only. Other people are not included, except relatives named in the personal details; secrets (tokens, key hashes, wrapped keys, storage keys) are never exported.',
        profile: {
          id: p.id,
          email: p.email,
          login: p.login,
          startDate: p.hired_on,
          displayName: p.display_name,
          role: p.role,
          department: p.department,
          disabled: p.disabled,
          createdAt: iso(p.created_at),
          identityProviderSubject: p.external_sub,
          termsAccepted: p.terms_accepted_at ? { version: p.terms_version, at: iso(p.terms_accepted_at) } : null,
        },
        meetingsHosted: hosted.map((m) => ({ code: m.code, title: m.title, scheduledAt: iso(m.scheduled_at), createdAt: iso(m.created_at), waitingRoom: m.waiting_room, locked: m.locked, e2ee: m.e2ee })),
        meetingsJoined: joined.map((m) => ({ code: m.code, title: m.title, firstJoinedAt: iso(m.first_at) })),
        profileDetails: prof[0] ? { jobTitle: prof[0].job_title, phone: prof[0].phone, timeZone: prof[0].time_zone, dateFormat: prof[0].date_format, timeFormat: prof[0].time_format, hasPicture: prof[0].has_avatar, updatedAt: iso(prof[0].updated_at) } : null,
        signInDevices: devices.map((d) => ({ userAgent: d.user_agent, network: d.ip_prefix, country: d.country, city: d.city, firstSeen: iso(d.first_seen), lastSeen: iso(d.last_seen) })),
        settings: Object.fromEntries(mySettings.map((r) => [r.key, r.value])),
        meetingRuns: attended.map((r) => ({ meetingCode: r.code, startedAt: iso(r.started_at), endedAt: iso(r.ended_at), firstSeenAt: iso(r.first_seen_at) })),
        personalRoom: personal[0] ? { code: personal[0].code, waitingRoom: personal[0].waiting_room, hasPasscode: personal[0].has_passcode, guests: personal[0].guest_mode } : null,
        joinRequests: requests.map((r) => ({ meetingCode: r.code, status: r.status, requestedAt: iso(r.created_at), decidedAt: iso(r.decided_at) })),
        coHostOf: cohost.map((r) => ({ meetingCode: r.code, since: iso(r.created_at) })),
        files: files.map((f) => ({ id: f.id, meetingCode: f.meeting_code, name: f.name, sizeBytes: Number(f.size_bytes), sha256: f.sha256, uploadedAt: iso(f.created_at) })),
        recordings: recordings.map((r) => ({ id: r.id, meetingCode: r.meeting_code, status: r.status, startedAt: iso(r.started_at), endedAt: iso(r.ended_at), sizeBytes: r.size_bytes === null ? null : Number(r.size_bytes) })),
        calendarConnections: calendar.map((r) => ({ provider: r.provider, connected: true, scope: r.scope, connectedAt: iso(r.created_at), updatedAt: iso(r.updated_at) })),
        apiKeys: keys.map((k) => ({ name: k.name, prefix: k.prefix, scopes: k.scopes, createdAt: iso(k.created_at), lastUsedAt: iso(k.last_used_at), revokedAt: iso(k.revoked_at) })),
        // Only the host name of a webhook URL: the path of an endpoint often carries a secret token.
        webhookEndpoints: hooks.map((h) => ({ id: h.id, host: safeHost(h.url), events: h.events, createdAt: iso(h.created_at) })),
        attendance: {
          checkIns: checkins.map((k) => ({ kind: k.kind, at: iso(k.at), zone: k.zone, latitude: k.lat, longitude: k.lng, outsideZone: k.outside_zone, device: k.device, hasPhoto: k.has_photo })),
          facePhotos: facePhotos.map((f) => ({ addedAt: iso(f.created_at), consentAt: iso(f.consent_at), consentVersion: f.consent_version })),
          requests: absences.map((r) => ({ type: r.type, from: iso(r.from_at), to: iso(r.to_at), reason: r.reason, state: r.state, note: r.decision_note, createdAt: iso(r.created_at) })),
          orders: orders.map((o) => ({ number: o.number, date: o.order_date, kind: o.kind, from: o.starts_on, to: o.ends_on, title: o.title, text: o.body, cancelledAt: iso(o.cancelled_at) })),
          corrections: corrections.map((k) => ({ at: iso(k.at), approvedAt: iso(k.created_at) })),
          leaveBalance: leave.map((l) => ({ type: l.type, kind: l.kind, days: Number(l.days), year: l.year, note: l.note, at: iso(l.created_at) })),
          shiftSwaps: swaps.map((w) => ({ day: w.day, askedByMe: w.asked, reason: w.reason, state: w.state, createdAt: iso(w.created_at) })),
        },
        auditAsActor: trail.rows.slice(0, EXPORT_AUDIT_CAP).map((a) => ({ at: iso(a.created_at), action: a.action, target: a.target })),
        auditAsActorTruncated: trail.rows.length > EXPORT_AUDIT_CAP,
      };
      return { doc, sealed: { details: details[0], documents } };
    });
    return { ...doc, employment: await this.openEmployment(actor.orgId, sealed.details, sealed.documents) };
  }

  /** The person's sealed details and the list of their documents (not the files). A key that cannot be used fails the export: a part left out silently would look complete. */
  private async openEmployment(orgId: string, details: Record<string, any> | undefined, documents: Array<Record<string, any>>) {
    if (!details && !documents.length) return { personalDetails: null, documents: [] };
    if (!this.deps.keys) throw new PrivacyError(503, 'file storage is not configured');
    const open = new Opener(this.deps.keys, orgId);
    try {
      const metas = await open.metas(documents);
      return {
        personalDetails: details ? { ...(await open.json<Record<string, unknown>>(details.id, details.data_enc, details.wrapped_key, details.kek_id)), updatedAt: iso(details.updated_at) } : null,
        documents: documents.map((d, i) => ({ kind: d.kind, title: metas[i]!.title, name: metas[i]!.name, number: metas[i]!.number, type: d.mime, sizeBytes: d.size_bytes, issuedOn: d.issued_on, expiresOn: d.expires_on, addedAt: iso(d.created_at) })),
      };
    } catch (e) {
      if (e instanceof KeyUnavailableError) throw new PrivacyError(e.status, e.message);
      throw new PrivacyError(500, 'stored data failed its integrity check');
    }
  }

  // --- erasure -----------------------------------------------------------------------------------------------------

  /**
   * Erases (anonymises) one person. `confirm` must be the person's e-mail address: a typed confirmation is checked on the
   * server, so a stray click or a script that does not know the address cannot destroy an account. Idempotent.
   */
  async eraseUser(actor: AuthedUser, targetId: string, confirm: string): Promise<ErasureResult> {
    this.authorize(actor, targetId);
    await this.limit(this.eraseLimiter, actor, 'erasure');

    const target = await withTenant(this.pool, actor.orgId, async (c) => {
      const r = await c.query<TargetRow>(
        'SELECT id, email, login, role, disabled, external_sub, erasure_requested_at, erased_at FROM users WHERE id = $1 FOR UPDATE',
        [targetId],
      );
      const t = r.rows[0];
      if (!t) throw new PrivacyError(404, 'user not found'); // RLS hides other organizations
      if (t.erased_at) return t;
      if (!this.deps.idp) throw new PrivacyError(503, 'identity provider admin access is not configured');
      // The typed confirmation is the account's e-mail address, or its login for a person without one (migration 048).
      const expected = (t.email.trim() || t.login || '').toLowerCase();
      if (!expected || confirm.trim().toLowerCase() !== expected) {
        throw new PrivacyError(400, 'the confirmation does not match the e-mail address of the account');
      }
      const running = await c.query("SELECT 1 FROM recordings WHERE started_by = $1 AND status NOT IN ('ready', 'failed') LIMIT 1", [targetId]);
      if (running.rowCount) throw new PrivacyError(409, 'a recording started by this person is still running: stop it first');
      if (t.erasure_requested_at === null) {
        const own = await c.query('SELECT 1 FROM organizations WHERE owner_user_id = $1', [targetId]);
        if (own.rowCount) {
          throw new PrivacyError(409, 'the organization owner cannot be erased: the owner must hand the organization over to another admin first');
        }
        if (t.role === 'org_admin' && targetId !== actor.userId && !actor.platform && !(await c.query('SELECT 1 FROM organizations WHERE owner_user_id = $1', [actor.userId])).rowCount) {
          throw new PrivacyError(403, 'only the organization owner can erase another administrator');
        }
        if (t.role === 'org_admin' && !t.disabled) {
          const others = await c.query(
            `SELECT id FROM users WHERE role = 'org_admin' AND NOT disabled AND erased_at IS NULL AND erasure_requested_at IS NULL AND id <> $1 FOR UPDATE`,
            [targetId],
          );
          if (!others.rowCount) {
            throw new PrivacyError(409, 'the last organization admin cannot be erased: make another member an admin first, or close the organization');
          }
        }
        await c.query('UPDATE users SET erasure_requested_at = now() WHERE id = $1', [targetId]);
        await audit(c, actor.orgId, actor.userId, 'privacy.erasure.requested', `${targetId}:${targetId === actor.userId ? 'self' : 'admin'}`);
      }
      return t;
    });

    if (target.erased_at) return { status: 'erased', userId: targetId, alreadyErased: true, removed: { ...NO_REMOVED } };
    const removed = await this.perform(actor.orgId, actor.orgSlug, target.id, target.external_sub, actor.userId);
    await this.onErased?.(target.id).catch(() => undefined);
    return { status: 'erased', userId: targetId, alreadyErased: false, removed };
  }

  /** Finishes a request that was recorded but not completed (called by the hourly job; no confirmation, it was given before). */
  async completeErasure(orgId: string, userId: string): Promise<boolean> {
    const info = await withTenant(this.pool, orgId, async (c) => {
      const r = await c.query<{ id: string; external_sub: string; erased_at: Date | null; erasure_requested_at: Date | null; slug: string }>(
        `SELECT u.id, u.external_sub, u.erased_at, u.erasure_requested_at, o.slug FROM users u JOIN organizations o ON o.id = u.org_id WHERE u.id = $1`,
        [userId],
      );
      return r.rows[0];
    });
    if (!info || info.erased_at || !info.erasure_requested_at) return false;
    if (!this.deps.idp) throw new PrivacyError(503, 'identity provider admin access is not configured');
    await this.perform(orgId, info.slug, info.id, info.external_sub, null);
    await this.onErased?.(info.id).catch(() => undefined);
    return true;
  }

  private async perform(orgId: string, orgSlug: string, userId: string, sub: string, actorId: string | null): Promise<Removed> {
    const idp = this.deps.idp!;
    const stored = await this.removeStored(orgId, userId);
    try {
      await this.deps.calendar?.revokeAll(orgId, userId);
    } catch {
      /* best effort: the stored grants are deleted below either way */
    }
    try {
      // An account that is also used in another organisation stays: only its place in this one is erased.
      // A blocked place elsewhere counts too: that organisation deletes the account when it erases the person.
      const keep = await withTenant(this.pool, orgId, async (c) => (await isSharedAccount(c, sub, orgId)) || (await c.query('SELECT account_known_elsewhere($1, $2) AS known', [sub, orgId])).rows[0]?.known === true);
      if (!keep) await idp.eraseUser(sub, orgSlug, true);
    } catch (e) {
      await withTenant(this.pool, orgId, (c) => audit(c, orgId, actorId, 'privacy.erasure.failed', `${userId}:identity_provider`)).catch(() => undefined);
      throw mapIdp(e);
    }
    return withTenant(this.pool, orgId, async (c) => {
      const keys = await c.query('UPDATE api_keys SET revoked_at = now() WHERE created_by = $1 AND revoked_at IS NULL', [userId]);
      const hooks = await c.query('DELETE FROM webhook_endpoints WHERE created_by = $1', [userId]);
      await c.query('DELETE FROM user_prefs WHERE user_id = $1', [userId]); // display choices go with the person
      await c.query('DELETE FROM user_onboarding WHERE user_id = $1', [userId]); // and so does the "Get started" progress
      await c.query('DELETE FROM meeting_session_participants WHERE user_id = $1', [userId]); // attendance in "Recent activity"
      await c.query('DELETE FROM meeting_poll_ballots WHERE voter = $1', [userId]); // poll ballots
      await c.query('DELETE FROM meeting_e2ee_hellos WHERE identity = $1', [userId]); // E2EE announcements (public keys)
      await c.query('DELETE FROM meeting_e2ee_keys WHERE from_identity = $1 OR to_identity = $1', [userId]); // sealed sender keys
      await c.query('DELETE FROM user_profiles WHERE user_id = $1', [userId]); // title, phone, time zone (the picture went above)
      await c.query('DELETE FROM user_settings WHERE user_id = $1', [userId]); // "My settings"
      await c.query('DELETE FROM user_session_devices WHERE user_id = $1', [userId]); // "Where you're signed in"
      // Attendance: the hours worked stay for the organization's records, without a name, a face, a position or a device.
      await c.query('UPDATE attendance_employees SET active = false WHERE user_id = $1', [userId]);
      await c.query(
        `UPDATE attendance_checkins SET lat = NULL, lng = NULL, accuracy_m = NULL, distance_m = NULL, face_score = NULL, device = NULL, client_ip = NULL
          WHERE employee_id IN (SELECT id FROM attendance_employees WHERE user_id = $1)`,
        [userId],
      );
      await c.query("UPDATE attendance_requests SET reason = '', decision_note = NULL WHERE employee_id IN (SELECT id FROM attendance_employees WHERE user_id = $1)", [userId]);
      await c.query("UPDATE attendance_shift_swaps SET reason = '', decision_note = '' WHERE requester_id IN (SELECT id FROM attendance_employees WHERE user_id = $1)", [userId]);
      await c.query("UPDATE attendance_balance_entries SET note = '-' WHERE kind = 'adjustment' AND created_by IS NOT NULL AND employee_id IN (SELECT id FROM attendance_employees WHERE user_id = $1)", [userId]);
      await c.query("UPDATE hr_orders SET title = '', body = '', employee_name = NULL WHERE employee_user_id = $1", [userId]); // the number and the dates stay in the register
      await c.query('DELETE FROM hr_person_details WHERE employee_id IN (SELECT id FROM attendance_employees WHERE user_id = $1)', [userId]);
      await c.query('DELETE FROM org_invitations i USING users u WHERE u.id = $1 AND (i.account_sub = u.external_sub OR lower(i.email) IN (lower(u.email), u.login))', [userId]);
      await c.query('DELETE FROM attendance_notices WHERE user_id = $1', [userId]);
      // Closed months keep names: the person leaves them, as they leave the sheets worked out from the current data.
      await c.query(
        `UPDATE attendance_closed_months m
            SET sheet = jsonb_set(m.sheet, '{rows}', coalesce((SELECT jsonb_agg(r) FROM jsonb_array_elements(m.sheet->'rows') r WHERE r->>'employeeId' <> ALL (p.ids) AND r->>'userId' IS DISTINCT FROM $1::text), '[]'::jsonb))
           FROM (SELECT coalesce(array_agg(id::text), '{}') AS ids FROM attendance_employees WHERE user_id = $1::uuid) p
          WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(m.sheet->'rows') r WHERE r->>'employeeId' = ANY (p.ids) OR r->>'userId' = $1::text)`,
        [userId],
      );
      // The personal room stops being the person's: locked (nobody gets in through the old link) and left to retention.
      await c.query('UPDATE meetings SET personal_owner = NULL, locked = true WHERE personal_owner = $1', [userId]);
      await c.query('SELECT release_personal_mailbox()'); // a personal account: the same address may sign up again
      const cal = await c.query('DELETE FROM calendar_connections WHERE user_id = $1', [userId]);
      await c.query('SELECT privacy_purge_user_oauth_states($1, $2)', [orgId, userId]);
      await c.query(
        `UPDATE users SET email = $2, display_name = $3, role = 'member', disabled = true, department_id = NULL, login = NULL, erased_at = now() WHERE id = $1`,
        [userId, ERASED_EMAIL, ERASED_DISPLAY_NAME],
      );
      const removed: Removed = {
        files: stored.files,
        recordings: stored.recordings,
        calendarConnections: cal.rowCount ?? 0,
        apiKeysRevoked: keys.rowCount ?? 0,
        webhookEndpoints: hooks.rowCount ?? 0,
      };
      await audit(
        c,
        orgId,
        actorId,
        'privacy.erasure.completed',
        `${userId}:files=${removed.files},recordings=${removed.recordings},calendar=${removed.calendarConnections},keys=${removed.apiKeysRevoked},webhooks=${removed.webhookEndpoints}`,
      );
      return removed;
    });
  }

  /** Objects first, rows after: a row is dropped only once its objects are gone, so a failure can always be retried. */
  private async removeStored(orgId: string, userId: string): Promise<{ files: number; recordings: number }> {
    const { files, recs, avatar, faces, crops, docs } = await withTenant(this.pool, orgId, async (c) => ({
      files: (await c.query<{ id: string; object_key: string }>('SELECT id, object_key FROM meeting_files WHERE uploader_id = $1', [userId])).rows,
      recs: (await c.query<{ id: string; object_key: string; staging_key: string }>('SELECT id, object_key, staging_key FROM recordings WHERE started_by = $1', [userId])).rows,
      avatar: (await c.query<{ avatar_object: string | null }>('SELECT avatar_object FROM user_profiles WHERE user_id = $1', [userId])).rows[0]?.avatar_object ?? null,
      faces: (await c.query<{ id: string; object_key: string }>('SELECT p.id, p.object_key FROM attendance_photos p JOIN attendance_employees e ON e.id = p.employee_id WHERE e.user_id = $1', [userId])).rows,
      crops: (
        await c.query<{ id: string; object_key: string }>(
          'SELECT k.id, k.crop_object_key AS object_key FROM attendance_checkins k JOIN attendance_employees e ON e.id = k.employee_id WHERE e.user_id = $1 AND k.crop_object_key IS NOT NULL',
          [userId],
        )
      ).rows,
      docs: (await c.query<{ id: string; object_key: string }>('SELECT f.id, f.object_key FROM hr_documents f JOIN attendance_employees e ON e.id = f.employee_id WHERE e.user_id = $1', [userId])).rows,
    }));
    if ((files.length || recs.length || avatar || faces.length || crops.length || docs.length) && !this.deps.objects) throw new PrivacyError(503, 'object storage is not configured');
    const objects = this.deps.objects;
    const goneFiles: string[] = [];
    const goneRecs: string[] = [];
    let failed = false;
    for (const f of files) {
      try {
        await objects!.deleteFileObject(f.object_key);
        goneFiles.push(f.id);
      } catch {
        failed = true;
      }
    }
    for (const r of recs) {
      try {
        await objects!.deleteRecordingObject(r.object_key);
        await objects!.deleteRecordingObject(r.staging_key); // the plaintext copy, if it is still there
        goneRecs.push(r.id);
      } catch {
        failed = true;
      }
    }
    // Reference photos, check-in photos and the documents of an employee live in the file bucket too.
    const goneOf = async (rows: Array<{ id: string; object_key: string }>): Promise<string[]> => {
      const gone: string[] = [];
      for (let i = 0; i < rows.length; i += 10) {
        await Promise.all(
          rows.slice(i, i + 10).map((r) =>
            objects!.deleteFileObject(r.object_key).then(
              () => void gone.push(r.id),
              () => void (failed = true),
            ),
          ),
        );
      }
      return gone;
    };
    const goneFaces = await goneOf(faces);
    const goneCrops = await goneOf(crops);
    const goneDocs = await goneOf(docs);
    let avatarGone = false;
    if (avatar) {
      try {
        await objects!.deleteFileObject(avatar); // the profile picture lives in the file bucket
        avatarGone = true;
      } catch {
        failed = true;
      }
    }
    await withTenant(this.pool, orgId, async (c) => {
      if (avatarGone) await c.query('UPDATE user_profiles SET avatar_id = NULL, avatar_object = NULL, avatar_wrapped_key = NULL, avatar_mime = NULL WHERE user_id = $1', [userId]);
      if (goneFiles.length) await c.query('DELETE FROM meeting_files WHERE id = ANY($1::uuid[])', [goneFiles]);
      if (goneFaces.length) await c.query('DELETE FROM attendance_photos WHERE id = ANY($1::uuid[])', [goneFaces]); // the face template goes with the row
      if (goneCrops.length) await c.query('UPDATE attendance_checkins SET crop_object_key = NULL, crop_wrapped_key = NULL, crop_kek_id = NULL WHERE id = ANY($1::uuid[])', [goneCrops]);
      if (goneDocs.length) await c.query('DELETE FROM hr_documents WHERE id = ANY($1::uuid[])', [goneDocs]);
      if (goneRecs.length) await c.query('DELETE FROM recordings WHERE id = ANY($1::uuid[])', [goneRecs]);
    });
    if (failed) throw new PrivacyError(502, 'object storage could not delete every file, try again');
    return { files: goneFiles.length, recordings: goneRecs.length };
  }
}

const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d);

function safeHost(url: unknown): string | null {
  try {
    return new URL(String(url)).hostname;
  } catch {
    return null;
  }
}
