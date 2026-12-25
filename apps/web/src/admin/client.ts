import { errorDetail, json, request } from '../http';
import type { Lang } from '../i18n';
import type { LedgerEntry, TeamBalances, TodayView } from '../attendance/hrApi';
import type { ApiKeyScope, DeliveryStatus, WebhookEvent } from './integrations-helpers';

export type Role = 'org_admin' | 'member';
export interface Invitation {
  id: string;
  email: string;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
  /** Asked inside the app (an existing account): there is no link (older servers leave it out). */
  account?: boolean;
}
export interface IssuedInvitation {
  invitation: Invitation;
  /** Shown once: the server keeps only a hash of the token. */
  link: string;
  email: { requested: boolean; sent: boolean; reason?: 'mail_disabled' | 'mail_failed' };
}

export interface AdminUser {
  id: string;
  /** '' for a person created with a login and no e-mail address. */
  email: string;
  /** The plain login an admin gave the person; null when they sign in with their e-mail (older servers leave it out). */
  login?: string | null;
  displayName: string;
  role: Role;
  department: { id: string; name: string } | null;
  disabled: boolean;
  createdAt: string;
  /** Latest audited action of the person; null when none (older servers leave it out). */
  lastActiveAt?: string | null;
}
/** The employee form's account view (GET /v1/admin/employees/:userId). Never carries a password. */
export interface EmployeeDetails {
  userId: string;
  login: string | null;
  email: string | null;
  firstName: string;
  lastName: string;
  role: Role;
  departmentId: string | null;
  /** "YYYY-MM-DD"; null = not known (attendance then has no cut-off). */
  hiredOn: string | null;
  employeeId: string | null;
  photos: Array<{ id: string; quality: number; createdAt: string }>;
  /** The person came with an account from elsewhere: their sign-in is not changed here. */
  external?: boolean;
}

export interface UserListFilters {
  search?: string;
  role?: Role;
  status?: 'active' | 'disabled';
  /** A department id, or 'none'. */
  department?: string;
}
export interface Overview {
  org: { name: string; slug: string };
  users: number;
  seatsLimit: number | null;
  meetingsLast30d: number;
  /** "Needs a look" figures; older servers leave them out. */
  liveMeetings?: number;
  pendingInvitations?: number;
  kmsStatus?: 'unknown' | 'ok' | 'denied' | 'unreachable' | null;
  failedWebhooks7d?: number;
  /** The organization owner (migration 037); older servers leave these out. */
  ownerId?: string | null;
  youAreOwner?: boolean;
}
export interface Department {
  id: string;
  name: string;
  userCount: number;
}
export interface Policies {
  requirePasscode: boolean;
  waitingRoomDefault: boolean;
  maxParticipants: number;
  requireTotp: boolean;
  guestPolicy: 'off' | 'waiting_room' | 'open';
  defaultStyle: string;
  defaultDensity: string;
  /** null = every style is allowed. */
  allowedStyles: string[] | null;
}
export interface AuditEntry {
  id: string;
  at: string;
  actorId: string | null;
  actorEmail: string | null;
  action: string;
  target: string | null;
}
export interface Page<T> {
  items: T[];
  next: string | null;
}
export interface AuditFilters {
  from?: string;
  to?: string;
  action?: string;
  actor?: string;
  target?: string;
}
export type ExportFormat = 'json' | 'cef';
export interface VerifyResult {
  ok: boolean;
  checked: number;
  firstBrokenId: string | null;
}
export interface NewUser {
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  departmentId?: string;
}
export interface UserPatch {
  role?: Role;
  departmentId?: string | null;
  disabled?: boolean;
}

export interface ApiKeyItem {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiKeyScope[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}
export interface WebhookItem {
  id: string;
  url: string;
  events: WebhookEvent[];
  createdAt: string;
  /** Paused: no new events; queued ones wait. Older servers leave it out. */
  paused?: boolean;
}
export interface DeliveryItem {
  id: string;
  eventId: string;
  eventType: string;
  status: DeliveryStatus;
  attempts: number;
  lastStatus: number | null;
  lastError: string | null;
  nextAttemptAt: string;
  createdAt: string;
  deliveredAt: string | null;
}

export interface KmsView {
  configured: boolean;
  provider?: 'vault-transit';
  addr?: string;
  keyName?: string;
  mount?: string;
  namespace?: string;
  kekId?: string;
  status?: 'unknown' | 'ok' | 'denied' | 'unreachable';
  checkedAt?: string | null;
  createdAt?: string;
  rotatedAt?: string | null;
  wrapped?: { files: number; recordings: number; photos?: number };
}
export interface KmsInput {
  addr: string;
  token: string;
  keyName: string;
  mount?: string;
  namespace?: string;
}
export interface RewrapResult {
  processed: number;
  failed: number;
  remaining: number;
  next: string | null;
}

type Query = Record<string, string | number | null | undefined>;

/** Builds `?a=1&b=x%20y`, skipping undefined, null and empty values; keys keep insertion order. */
export function buildQuery(params: Query): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

export { errorDetail };

export function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(header);
  if (star?.[1]) {
    try {
      const n = decodeURIComponent(star[1].trim());
      if (n) return safeName(n, fallback);
    } catch {
      /* fall through */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(header);
  return plain?.[1] ? safeName(plain[1].trim(), fallback) : fallback;
}

/** Strips path parts so a server-supplied name can never point outside the downloads folder. */
function safeName(name: string, fallback: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  return base && base !== '.' && base !== '..' ? base : fallback;
}

const EXPORT_EXT: Record<ExportFormat, string> = { json: 'jsonl', cef: 'cef' };

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

const enc = encodeURIComponent;

export function createAdminClient(getToken: () => Promise<string>, fetchFn?: FetchFn) {
  const raw = (path: string, init?: { method?: string; body?: unknown }) => request(path, { ...init, token: getToken, fetchFn });
  const call = <T>(path: string, init?: { method?: string; body?: unknown }) => json<T>(path, { ...init, token: getToken, fetchFn });

  return {
    attendance: createAttendanceClient(getToken, fetchFn),
    overview: () => call<Overview>('/v1/admin/overview'),
    today: () => call<TodayView>('/v1/attendance/today'),
    renameOrganization: (name: string) => call<Overview['org']>('/v1/admin/organization', { method: 'PATCH', body: { name } }),
    listUsers: (p: UserListFilters & { limit?: number; cursor?: string | null }) =>
      call<Page<AdminUser> & { ownerId?: string | null; youAreOwner?: boolean }>(
        `/v1/admin/users${buildQuery({ search: p.search?.trim(), role: p.role, status: p.status, department: p.department, limit: p.limit, cursor: p.cursor })}`,
      ),
    /** One request: account, membership, attendance employee and enrolled photos (fields + `photos` files). */
    createEmployee: (form: FormData) => json<{ user: AdminUser; employeeId: string; photos: number }>('/v1/admin/employees', { method: 'POST', form, token: getToken, fetchFn }),
    getEmployee: (userId: string) => call<EmployeeDetails>(`/v1/admin/employees/${enc(userId)}`),
    updateEmployee: (userId: string, form: FormData) => json<EmployeeDetails>(`/v1/admin/employees/${enc(userId)}`, { method: 'PATCH', form, token: getToken, fetchFn }),
    createUser: (body: NewUser) => call<{ user: AdminUser; temporaryPassword: string }>('/v1/admin/users', { method: 'POST', body }),
    listInvitations: () => call<{ items: Invitation[] }>('/v1/admin/invitations'),
    createInvitation: (body: { email: string; sendEmail: boolean; lang: Lang }) => call<IssuedInvitation>('/v1/admin/invitations', { method: 'POST', body }),
    /** Whether an account signs in with exactly this email or login, under a short name. */
    findAccount: (key: string) => call<{ name: string; member: boolean }>('/v1/admin/invitations/find-account', { method: 'POST', body: { key } }),
    inviteAccount: (body: { key: string; departmentId: string | null }) => call<{ invitation: Invitation }>('/v1/admin/invitations/account', { method: 'POST', body }),
    renewInvitation: (id: string, body: { sendEmail: boolean; lang: Lang }) => call<IssuedInvitation>(`/v1/admin/invitations/${enc(id)}/renew`, { method: 'POST', body }),
    revokeInvitation: (id: string) => call<void>(`/v1/admin/invitations/${enc(id)}`, { method: 'DELETE' }),
    transferOwnership: (userId: string) => call<{ ownerId: string; youAreOwner: boolean }>('/v1/admin/owner', { method: 'POST', body: { userId } }),
    updateUser: (id: string, body: UserPatch) => call<AdminUser>(`/v1/admin/users/${enc(id)}`, { method: 'PATCH', body }),
    listDepartments: () => call<Department[]>('/v1/admin/departments'),
    createDepartment: (name: string) => call<Department>('/v1/admin/departments', { method: 'POST', body: { name } }),
    renameDepartment: (id: string, name: string) => call<Department>(`/v1/admin/departments/${enc(id)}`, { method: 'PATCH', body: { name } }),
    deleteDepartment: (id: string) => call<void>(`/v1/admin/departments/${enc(id)}`, { method: 'DELETE' }),
    getPolicies: () => call<Policies>('/v1/admin/policies'),
    putPolicies: (body: Policies) => call<Policies>('/v1/admin/policies', { method: 'PUT', body }),
    listAudit: (f: AuditFilters & { limit?: number; cursor?: string | null }) =>
      call<Page<AuditEntry>>(
        `/v1/admin/audit${buildQuery({ from: f.from, to: f.to, action: f.action?.trim(), actor: f.actor?.trim(), target: f.target?.trim(), limit: f.limit, cursor: f.cursor })}`,
      ),
    /** Downloads through fetch so the Authorization header is sent; the caller saves the blob. */
    // Every filter of the list goes to the export too: the file must hold exactly the rows the admin is looking at.
    async exportAudit(format: ExportFormat, f: AuditFilters): Promise<{ blob: Blob; filename: string }> {
      const res = await raw(
        `/v1/admin/audit/export${buildQuery({ format, from: f.from, to: f.to, action: f.action?.trim(), actor: f.actor?.trim(), target: f.target?.trim() })}`,
      );
      const blob = await res.blob();
      return { blob, filename: filenameFromDisposition(res.headers.get('Content-Disposition'), `audit.${EXPORT_EXT[format]}`) };
    },
    verifyAudit: () => call<VerifyResult>('/v1/admin/audit/verify'),
    // Privacy: export of one person's data (a file, like the audit export) and erasure by anonymisation.
    async exportUserData(id: string): Promise<{ blob: Blob; filename: string }> {
      const res = await raw(`/v1/admin/users/${enc(id)}/export`);
      return { blob: await res.blob(), filename: filenameFromDisposition(res.headers.get('Content-Disposition'), 'sammeet-export.json') };
    },
    eraseUser: (id: string, confirm: string) =>
      call<{ status: 'erased'; alreadyErased: boolean }>(`/v1/admin/users/${enc(id)}`, { method: 'DELETE', body: { confirm } }),
    // Integrations. The secrets returned by the two create calls are shown once and never kept by the client.
    listApiKeys: () => call<ApiKeyItem[]>('/v1/admin/api-keys'),
    createApiKey: (body: { name: string; scopes: ApiKeyScope[] }) => call<ApiKeyItem & { secret: string }>('/v1/admin/api-keys', { method: 'POST', body }),
    revokeApiKey: (id: string) => call<void>(`/v1/admin/api-keys/${enc(id)}`, { method: 'DELETE' }),
    listWebhooks: () => call<WebhookItem[]>('/v1/admin/webhooks'),
    createWebhook: (body: { url: string; events: WebhookEvent[] }) => call<WebhookItem & { secret: string }>('/v1/admin/webhooks', { method: 'POST', body }),
    deleteWebhook: (id: string) => call<void>(`/v1/admin/webhooks/${enc(id)}`, { method: 'DELETE' }),
    updateWebhook: (id: string, body: { url?: string; events?: WebhookEvent[]; paused?: boolean }) =>
      call<WebhookItem>(`/v1/admin/webhooks/${enc(id)}`, { method: 'PATCH', body }),
    testWebhook: (id: string) => call<{ eventId: string }>(`/v1/admin/webhooks/${enc(id)}/test`, { method: 'POST' }),
    redeliver: (id: string, deliveryId: string) => call<void>(`/v1/admin/webhooks/${enc(id)}/deliveries/${enc(deliveryId)}/redeliver`, { method: 'POST' }),
    listDeliveries: (id: string, p: { status?: DeliveryStatus; limit?: number; cursor?: string | null }) =>
      call<Page<DeliveryItem>>(`/v1/admin/webhooks/${enc(id)}/deliveries${buildQuery({ status: p.status, limit: p.limit, cursor: p.cursor })}`),
    // Encryption keys (BYOK). The token goes out in putKms only and is never returned by the server.
    getKms: () => call<KmsView>('/v1/admin/kms'),
    putKms: (body: KmsInput) => call<KmsView>('/v1/admin/kms', { method: 'PUT', body }),
    removeKms: () => call<{ removed: true }>('/v1/admin/kms', { method: 'DELETE' }),
    testKms: () => call<{ status: 'ok' | 'denied' | 'unreachable' }>('/v1/admin/kms/test', { method: 'POST' }),
    rewrapKms: (body: { target: 'customer' | 'platform'; limit?: number; after?: string }) => call<RewrapResult>('/v1/admin/kms/rewrap', { method: 'POST', body }),
    // Help assistant conversations: platform owner only (the server refuses everyone else with 403).
    assistantOwner: () => call<{ owner: boolean }>('/v1/platform/assistant/owner'),
    assistantUsage: () => call<AssistantUsage>('/v1/platform/assistant/usage'),
    assistantList: (p: { before?: string | null; limit?: number }) => call<Page<AssistantConversation>>(`/v1/platform/assistant/conversations${buildQuery({ before: p.before, limit: p.limit })}`),
    assistantMessages: (id: string) => call<{ items: AssistantMessage[] }>(`/v1/platform/assistant/conversations/${enc(id)}`),
    assistantDelete: (id: string) => call<void>(`/v1/platform/assistant/conversations/${enc(id)}`, { method: 'DELETE' }),
  };
}

export type AdminClient = ReturnType<typeof createAdminClient>;

export interface AssistantUsage {
  day: string;
  llm: 'none' | 'anthropic' | 'claude-cli';
  model: string | null;
  llmRequests: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  dailyUsdCap: number;
  dailyLlmRequests: number;
  retentionDays: number;
}
export interface AssistantConversation {
  id: string;
  createdAt: string;
  lastAt: string;
  lang: string;
  page: string;
  messages: number;
  firstQuestion: string;
}
export interface AssistantMessage {
  role: 'user' | 'assistant';
  source: 'faq' | 'llm' | 'fallback' | 'refusal' | null;
  faqId: string | null;
  text: string;
  at: string;
}

// ---- Attendance (HR) -------------------------------------------------------------------------------------------
export interface AttEmployee {
  id: string;
  userId: string | null;
  displayName: string;
  email: string | null;
  departmentId: string | null;
  departmentName: string | null;
  scheduleId: string | null;
  remoteAllowed: boolean;
  active: boolean;
  /** The last working day of somebody who left; null = still working. */
  endedOn?: string | null;
  photoCount: number;
  createdAt: string;
}
export interface AttPhoto {
  id: string;
  quality: number;
  consentAt: string;
  consentBy: string;
  consentVersion: string;
  createdAt: string;
}
export interface AttZone {
  id: string;
  name: string;
  lat: number;
  lng: number;
  radiusM: number;
}
export interface AttDay {
  start: string;
  end: string;
}
export interface AttSchedule {
  id: string;
  name: string;
  /** Keys "1" (Monday) .. "7"; a missing day is a day off. */
  weekly: Record<string, AttDay>;
  lunchStart: string | null;
  lunchEnd: string | null;
  graceMinutes: number;
}
export type AttScheduleInput = Omit<AttSchedule, 'id'>;
/** The leave-balance rule of an absence type (carryOverCap null = unlimited, 0 = none). */
export interface AttAbsenceRule {
  tracksBalance: boolean;
  quotaDays: number;
  unit: 'calendar' | 'working';
  accrual: 'monthly' | 'upfront';
  carryOverCap: number | null;
}
export interface AttAbsenceType extends Partial<AttAbsenceRule> {
  id: string;
  name: string;
  paid: boolean;
}
export interface AttSettings {
  faceRequired: boolean;
  /** Check-in photos older than this are deleted automatically; the attendance record itself stays. */
  photoRetentionDays: number;
}
export interface AttKiosk {
  id: string;
  name: string;
  zoneId: string;
  zoneName: string;
  state: 'waiting' | 'paired' | 'expired' | 'revoked';
  pairedAt: string | null;
  lastSeenAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}
export interface AttKioskCreated {
  id: string;
  name: string;
  zoneId: string;
  /** Shown once, here only: the server keeps a hash. */
  pairingCode: string;
  pairingExpiresAt: string;
}

/** The attendance admin calls; a separate factory so the main client stays readable. */
export function createAttendanceClient(getToken: () => Promise<string>, fetchFn?: FetchFn) {
  const P = '/v1/admin/attendance';
  const call = <T>(path: string, init?: { method?: string; body?: unknown }) => json<T>(`${P}${path}`, { ...init, token: getToken, fetchFn });
  return {
    listEmployees: () => call<{ items: AttEmployee[] }>('/employees'),
    addMember: (userId: string) => call<AttEmployee>('/employees', { method: 'POST', body: { userId } }),
    updateEmployee: (id: string, body: Partial<Pick<AttEmployee, 'departmentId' | 'scheduleId' | 'remoteAllowed' | 'active'> & { endedOn: string }>) =>
      call<AttEmployee>(`/employees/${enc(id)}`, { method: 'PUT', body }),
    deleteEmployee: (id: string) => call<{ ok: true }>(`/employees/${enc(id)}`, { method: 'DELETE' }),
    listPhotos: (id: string) => call<{ items: AttPhoto[] }>(`/employees/${enc(id)}/photos`),
    /** The consent checkbox is mandatory: the server refuses an upload without it. */
    uploadPhoto: (id: string, file: Blob, consentVersion: string) =>
      json<AttPhoto>(`${P}/employees/${enc(id)}/photos${buildQuery({ consent: 'true', consentVersion })}`, { method: 'PUT', raw: file, token: getToken, fetchFn }),
    /** The photo bytes through fetch (the Authorization header is needed, so an <img src> cannot load it). */
    async photoBlob(id: string, photoId: string): Promise<Blob> {
      return (await request(`${P}/employees/${enc(id)}/photos/${enc(photoId)}`, { token: getToken, fetchFn })).blob();
    },
    deletePhoto: (id: string, photoId: string) => call<{ ok: true }>(`/employees/${enc(id)}/photos/${enc(photoId)}`, { method: 'DELETE' }),
    recordConsent: (id: string, consentVersion: string) => call<{ updated: number }>(`/employees/${enc(id)}/consent`, { method: 'POST', body: { consentVersion } }),
    listZones: () => call<{ items: AttZone[] }>('/zones'),
    createZone: (z: Omit<AttZone, 'id'>) => call<AttZone>('/zones', { method: 'POST', body: z }),
    updateZone: (id: string, z: Omit<AttZone, 'id'>) => call<AttZone>(`/zones/${enc(id)}`, { method: 'PUT', body: z }),
    deleteZone: (id: string) => call<{ ok: true }>(`/zones/${enc(id)}`, { method: 'DELETE' }),
    listSchedules: () => call<{ items: AttSchedule[]; departments: Array<{ departmentId: string; scheduleId: string }>; defaultScheduleId: string | null }>('/schedules'),
    /** The organisation's own working hours: used for everyone without a schedule of their own or their department's. */
    setDefaultSchedule: (scheduleId: string | null) => call<{ defaultScheduleId: string | null }>('/default-schedule', { method: 'PUT', body: { scheduleId } }),
    createSchedule: (s: AttScheduleInput) => call<AttSchedule>('/schedules', { method: 'POST', body: s }),
    updateSchedule: (id: string, s: AttScheduleInput) => call<AttSchedule>(`/schedules/${enc(id)}`, { method: 'PUT', body: s }),
    deleteSchedule: (id: string) => call<{ ok: true }>(`/schedules/${enc(id)}`, { method: 'DELETE' }),
    assignDepartment: (departmentId: string, scheduleId: string | null) => call<{ departmentId: string; scheduleId: string | null }>(`/department-schedules/${enc(departmentId)}`, { method: 'PUT', body: { scheduleId } }),
    listAbsenceTypes: () => call<{ items: AttAbsenceType[] }>('/absence-types'),
    createAbsenceType: (name: string, paid: boolean, rule?: Partial<AttAbsenceRule>) => call<AttAbsenceType>('/absence-types', { method: 'POST', body: { name, paid, ...rule } }),
    updateAbsenceType: (id: string, name: string, paid: boolean, rule?: Partial<AttAbsenceRule>) => call<AttAbsenceType>(`/absence-types/${enc(id)}`, { method: 'PUT', body: { name, paid, ...rule } }),
    /** Everyone's leave balances (an administrator sees all) and one employee's ledger; these paths are shared with the HR tab. */
    balancesTeam: () => json<TeamBalances>('/v1/attendance/balances/team', { token: getToken, fetchFn }),
    balanceLedger: (employeeId: string, absenceTypeId: string) => json<{ items: LedgerEntry[] }>(`/v1/attendance/balances/ledger${buildQuery({ absenceTypeId, employeeId })}`, { token: getToken, fetchFn }),
    adjustBalance: (b: { employeeId: string; absenceTypeId: string; days: number; note: string }) => call<{ id: string; balance: number }>('/balances/adjustments', { method: 'POST', body: b }),
    setHiredOn: (employeeId: string, hiredOn: string | null) => call<{ employeeId: string; hiredOn: string | null }>(`/balances/employees/${enc(employeeId)}/hired-on`, { method: 'PUT', body: { hiredOn } }),
    deleteAbsenceType: (id: string) => call<{ ok: true }>(`/absence-types/${enc(id)}`, { method: 'DELETE' }),
    listManagers: () => call<{ items: Array<{ departmentId: string; userId: string; name: string }> }>('/department-managers'),
    addManager: (departmentId: string, userId: string) => call<{ departmentId: string; userId: string }>('/department-managers', { method: 'POST', body: { departmentId, userId } }),
    removeManager: (departmentId: string, userId: string) => call<{ ok: true }>(`/department-managers/${enc(departmentId)}/${enc(userId)}`, { method: 'DELETE' }),
    listKiosks: () => call<{ items: AttKiosk[] }>('/kiosks'),
    createKiosk: (name: string, zoneId: string) => call<AttKioskCreated>('/kiosks', { method: 'POST', body: { name, zoneId } }),
    revokeKiosk: (id: string) => call<{ ok: true }>(`/kiosks/${enc(id)}/revoke`, { method: 'POST' }),
    deleteKiosk: (id: string) => call<{ ok: true }>(`/kiosks/${enc(id)}`, { method: 'DELETE' }),
    getSettings: () => call<AttSettings>('/settings'),
    putSettings: (s: AttSettings) => call<AttSettings>('/settings', { method: 'PUT', body: s }),
  };
}
export type AttendanceClient = ReturnType<typeof createAttendanceClient>;
