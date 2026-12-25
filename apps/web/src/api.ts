import { TERMS_VERSION } from './privacy/version';
import type { TodayView } from './attendance/hrApi';
import { json, request, send, ApiError, onSessionLost } from './http';

export type GuestMode = 'off' | 'waiting_room' | 'open';

export interface Meeting {
  id: string;
  code: string;
  title: string;
  waiting_room: boolean;
  locked: boolean;
  scheduled_at: string | null;
  /** When the meeting was created (ISO); absent on an API that predates the field. */
  created_at?: string;
  /** Set when the host ended the meeting (decision 62); the home list shows it under Ended. */
  ended_at?: string | null;
  has_passcode: boolean;
  /** The passcode itself: sent only to the meeting's host and co-hosts, and only when the server keeps it recoverably
   *  (null for meetings created before that, absent on an older API). */
  passcode?: string | null;
  is_host?: boolean;
  /** End-to-end encrypted meeting (absent on an API that predates the feature: treated as false). */
  e2ee?: boolean;
  /** Encrypted without a key in the link: the link and the code both work, and nothing has to be kept. */
  e2ee_auto?: boolean;
  guest_mode?: GuestMode;
  /** People are in it now (absent on an older API). */
  live?: boolean;
}

/** "Edit meeting": only the fields that change; `scheduledAt: null` makes it an instant meeting. */
export interface MeetingEdit {
  title?: string;
  scheduledAt?: string | null;
  waitingRoom?: boolean;
  passcode?: string | null;
}

export interface JoinedResult {
  status: 'joined';
  token: string;
  url: string;
  meetingId: string;
  title: string;
  isHost: boolean;
  /** The media is end-to-end encrypted. */
  e2ee?: boolean;
  /** The browsers exchange the keys themselves; without it the key comes from the link fragment (never sent to the server). */
  e2eeAuto?: boolean;
  /** When the room opened (ISO): the meeting timer counts from here. */
  startedAt?: string;
  /** Trial organizations: when the room is closed; the call screen warns before it. */
  endsAt?: string;
  /** The meeting's guest setting; sent to the host side only (the call screen can change it). */
  guestMode?: GuestMode;
  /** Whether the meeting is locked; sent to the host side only. */
  locked?: boolean;
  /** Set when the person joined as a guest (no account). */
  guest?: boolean;
  guestToken?: string;
  /** Guests: the guest session id, kept with the token so a reload can return to the call. */
  requestId?: string;
}
/** One organisation of the signed-in account (multi-organisation accounts): `active` is the one this request worked in. */
/** "max": meetings without a time limit, given by the platform administrator. */
export type Plan = 'standard' | 'max';
/** An organisation as the platform console lists it (owner decision 2026-12-22: only the super admin creates them). */
export interface PlatformOrg {
  id: string;
  slug: string;
  name: string;
  createdAt: string;
  suspended: boolean;
  suspendedAt: string | null;
  members: number;
  admins: number;
  plan: Plan;
}
/** A personal account in the platform console. */
export interface PlatformAccount {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  plan: Plan;
}
/** A request of the public "Contact us" form for organisations. */
export interface PlatformOrgRequest {
  id: string;
  orgName: string;
  name: string;
  contact: string;
  employees: number;
  plan: 'business' | 'enterprise' | null;
  createdAt: string;
  handled: boolean;
}
/** Today's attendance of every active organisation. */
export interface PlatformToday {
  date: string;
  items: Array<{ slug: string; name: string } & Pick<TodayView, 'totals' | 'departments' | 'lists'>>;
}
export interface PlatformOrgDetail extends PlatformOrg {
  adminList: Array<{ name: string; email: string; owner: boolean; disabled: boolean }>;
}
export interface NewPlatformOrg {
  name: string;
  adminName: string;
  adminEmail: string;
  adminPassword: string;
  lang?: 'uz' | 'ru' | 'en';
}

export interface UsableOrg {
  slug: string;
  name: string;
  kind: 'personal' | 'organization';
}

export interface MyInvitation {
  id: string;
  orgName: string;
  expiresAt: string;
  /** Asked by this account's address, which has to be verified first. */
  needsEmail: boolean;
}
export interface OrgMembership {
  orgId: string;
  slug: string;
  name: string;
  role: 'org_admin' | 'member';
  disabled: boolean;
  active: boolean;
  /** 'personal': the account's own workspace (no organisation screens there); absent from an older API = organisation. */
  kind?: 'personal' | 'organization';
}

/** A poll as the API holds it: `def` is the opaque definition (JSON, or ciphertext in an encrypted meeting); the API counts the ballots. */
export interface E2eeKeyItem {
  to: string;
  payload: string;
}
export interface E2eeRelayState {
  /** The server's time of this read, for the next incremental one. */
  at?: string;
  hellos: Array<{ identity: string; payload: string }>;
  keys: Array<{ from: string; payload: string }>;
}
export interface PollView {
  id: string;
  def: string;
  open: boolean;
  multi: boolean;
  anon: boolean;
  optionCount: number;
  by: string | null;
  at: string;
  counts: number[];
  voters: number;
  mine: number[] | null;
  ballots?: Array<{ voter: string; choices: number[] }>;
}
export interface PollCreate {
  id: string;
  def: string;
  optionCount: number;
  multi: boolean;
  anon: boolean;
}

/** Call history (chat, polls, Q&A, whiteboard) kept 24 hours on the server so a reload can bring it back. */
export type HistoryKind = 'chat' | 'private' | 'activity' | 'board';
export interface HistoryInput {
  kind: HistoryKind;
  to?: string;
  enc?: boolean;
  payload: string;
}
export interface HistoryItem {
  id: string;
  seq: number;
  kind: HistoryKind;
  sender: string;
  to: string | null;
  enc: boolean;
  payload: string;
  at: string;
  /** The sender's name from the server's records (absent on an older API). */
  name?: string | null;
}
// `title`: the meeting's name for the waiting screen (absent on an older API).
export type JoinResult = JoinedResult | { status: 'waiting'; requestId: string; title?: string };
export type GuestJoinResult = JoinedResult | { status: 'waiting'; requestId: string; guestToken: string; title?: string };

export interface JoinRequest {
  id: string;
  user_id: string | null;
  display_name: string;
  email: string | null;
  guest?: boolean;
}

export interface RecordingSummary {
  id: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
  sizeBytes: number | null;
  startedBy: string;
}

/** The person's personal room (owner decision 3, 2026-11-27). */
export interface PersonalRoom {
  code: string;
  title: string;
  waitingRoom: boolean;
  hasPasscode: boolean;
  /** The passcode for the owner, when the server keeps it recoverably (null for one set before that; absent on an older API). */
  passcode?: string | null;
  guests: GuestMode;
}
export interface PersonalRoomView {
  room: PersonalRoom | null;
  policy: { requirePasscode: boolean; guestPolicy: GuestMode };
}
/** One ended run of a meeting ("Recent activity"): only what the server really recorded. */
export interface ActivityItem {
  id: string;
  meetingCode: string;
  title: string;
  personal: boolean;
  isHost: boolean;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  participants: number;
  guests: number;
  peak: number;
  files: number;
  recordings: number;
}
export interface MyRecording {
  id: string;
  meetingCode: string;
  title: string;
  startedAt: string;
  endedAt: string | null;
  sizeBytes: number | null;
}

/** The signed-in person's profile (owner decision 2 of the profile package). */
export interface Profile {
  name: string;
  email: string;
  jobTitle: string | null;
  department: string | null;
  phone: string | null;
  timeZone: string | null;
  dateFormat: 'dmy' | 'mdy' | 'ymd' | null;
  timeFormat: '24h' | '12h' | null;
  avatarUrl: string | null;
}
export type ProfilePatch = Partial<Pick<Profile, 'jobTitle' | 'phone' | 'timeZone' | 'dateFormat' | 'timeFormat'>>;
export interface SecurityView {
  password: boolean;
  totp: Array<{ id: string; label: string | null; createdAt: string | null }>;
  passkeys: Array<{ id: string; label: string | null; createdAt: string | null }>;
  sessions: Array<{ id: string; current: boolean; start: string | null; lastAccess: string | null; device: string | null; browser: string | null; city: string | null; country: string | null; ip: string | null }>;
  links: Array<{ provider: string; userName: string | null }>;
  providers: string[];
}

/** One setting of "My settings" as the API lists it (src/settings/catalog.ts on the server). */
export interface SettingItem {
  key: string;
  group: 'security' | 'scheduling' | 'meeting' | 'notifications' | 'appearance' | 'recording' | 'organization';
  type: 'bool' | 'choice' | 'text' | 'countries' | 'int';
  options?: string[];
  max?: number;
  min?: number;
  value: boolean | string | string[] | number;
  orgValue: boolean | string | string[] | number;
  locked: boolean;
  orgOnly?: boolean;
  fromPolicy?: boolean;
}
export interface SettingsView {
  items: SettingItem[];
  recordingEnabled: boolean;
  mailEnabled: boolean;
}

export { ApiError, onSessionLost };

const call = <T>(token: string, path: string, init?: { method?: string; body?: unknown; headers?: Record<string, string> }) => json<T>(path, { ...init, token });

/** The "Get started" checklist (GET/PUT /v1/me/onboarding). */
export type OnboardingStepId = 'devices' | 'invite' | 'meeting' | 'guests' | 'email';
export interface OnboardingView {
  steps: Array<{ id: OnboardingStepId; done: boolean }>;
  dismissed: boolean;
  emailVerified: boolean;
  canSendVerification: boolean;
}

/**
 * The personal workspace of an account that has none yet (first sign-in through Google or Microsoft): idempotent. The token
 * has no organisation yet, so a 401 here must not end the session (unlike call()): the caller shows the message instead.
 */
async function ensurePersonal(token: string, lang?: 'uz' | 'ru' | 'en'): Promise<{ slug: string; created: boolean }> {
  const res = await send('/v1/onboarding/personal', { method: 'POST', token, unauthorized: 'throw', body: { terms: TERMS_VERSION, ...(lang ? { lang } : {}) } });
  const b = (await res.json().catch(() => ({}))) as { slug?: string; created?: boolean; code?: unknown; message?: unknown };
  if (res.status !== 201 && res.status !== 200) throw new ApiError(res.status, String(b.message ?? ''), typeof b.code === 'string' ? b.code : undefined);
  return { slug: String(b.slug), created: b.created === true };
}

const enc = encodeURIComponent;

/** Calls for people without an account: no sign-in, so no Authorization header (a guest session token only for polling). */
const guestCall = <T>(path: string, init: { method?: string; body?: unknown; bearer?: string }) =>
  json<T>(path, { method: init.method, body: init.body, token: init.bearer, unauthorized: 'throw' });

/** Uploads a file to the meeting (raw body, authorised by the bearer token). */
async function uploadFile(token: string, code: string, file: File): Promise<{ id: string; name: string; size: number }> {
  return (await request(`/v1/meetings/${enc(code)}/files?name=${enc(file.name)}`, { method: 'PUT', token, raw: file })).json();
}

async function downloadFile(token: string, code: string, id: string): Promise<Blob> {
  return (await request(`/v1/meetings/${enc(code)}/files/${enc(id)}`, { token })).blob();
}

export interface TrialStatus {
  trial: boolean;
  expired: boolean;
  endsAt: string | null;
  maxParticipants: number | null;
  maxMinutes: number | null;
}

async function downloadRecording(token: string, id: string): Promise<Blob> {
  return (await request(`/v1/recordings/${enc(id)}/download`, { token })).blob();
}

export const api = {
  uploadFile,
  downloadFile,
  downloadRecording,
  /** Local recording: only the consent flag (who records, paused or not) goes to the server; the file stays on this computer. */
  localRecording: (token: string, code: string, state: 'recording' | 'paused' | 'off') =>
    call<{ state: string }>(token, `/v1/meetings/${enc(code)}/recording/local`, { method: 'POST', body: { state } }),
  recordings: (token: string, code: string) => call<RecordingSummary[]>(token, `/v1/meetings/${enc(code)}/recordings`),
  /** Deletes a recording the server stored before recordings moved to the browser. */
  deleteRecording: (token: string, id: string) => call<{ deleted: true }>(token, `/v1/recordings/${enc(id)}`, { method: 'DELETE' }),
  list: (token: string) => call<Meeting[]>(token, '/v1/meetings'),
  personalRoom: (token: string) => call<PersonalRoomView>(token, '/v1/me/personal-room'),
  ensurePersonalRoom: (token: string, body: { title: string; passcode?: string }) => call<PersonalRoom>(token, '/v1/me/personal-room', { method: 'POST', body }),
  updatePersonalRoom: (token: string, patch: { passcode?: string | null; waitingRoom?: boolean; guests?: GuestMode }) =>
    call<PersonalRoom>(token, '/v1/me/personal-room', { method: 'PATCH', body: patch }),
  regeneratePersonalRoom: (token: string) => call<PersonalRoom>(token, '/v1/me/personal-room/regenerate', { method: 'POST', body: {} }),
  recentActivity: (token: string, limit = 10) => call<{ items: ActivityItem[] }>(token, `/v1/me/activity?limit=${limit}`),
  connectionTest: (token: string) => call<{ url: string; token: string; room: string }>(token, '/v1/me/connection-test', { method: 'POST', body: {} }),
  profile: (token: string) => call<Profile>(token, '/v1/me/profile'),
  saveProfile: (token: string, patch: ProfilePatch) => call<Profile>(token, '/v1/me/profile', { method: 'PUT', body: patch }),
  uploadAvatar: (token: string, image: Blob) => json<{ avatarUrl: string }>('/v1/me/avatar', { method: 'PUT', token, raw: image }),
  removeAvatar: async (token: string): Promise<void> => void (await request('/v1/me/avatar', { method: 'DELETE', token })),
  security: (token: string) => call<SecurityView>(token, '/v1/me/security'),
  endSession: async (token: string, sid: string): Promise<void> => void (await request(`/v1/me/security/sessions/${enc(sid)}/end`, { method: 'POST', token })),
  endAllSessions: async (token: string): Promise<void> => void (await request('/v1/me/security/sessions/end-all', { method: 'POST', token })),
  unlinkProvider: async (token: string, provider: string): Promise<void> => void (await request(`/v1/me/security/links/${enc(provider)}`, { method: 'DELETE', token })),
  myRecordings: (token: string) => call<{ enabled: boolean; items: MyRecording[] }>(token, '/v1/recordings'),
  trial: (token: string) => call<TrialStatus>(token, '/v1/trial'),
  onboarding: (token: string) => call<OnboardingView>(token, '/v1/me/onboarding'),
  setOnboarding: (token: string, patch: { devicesTested?: true; meetingJoined?: true; dismissed?: true }) => call<OnboardingView>(token, '/v1/me/onboarding', { method: 'PUT', body: patch }),
  sendVerification: (token: string) => call<{ sent: boolean }>(token, '/v1/me/verify-email', { method: 'POST', body: {} }),
  ensurePersonal,
  getPrefs: (token: string) =>
    call<{ prefs: { lang: string | null; theme: string | null; style: string | null; density: string | null }; org: { defaultStyle: string; defaultDensity: string; allowedStyles: string[] | null } }>(token, '/v1/me/prefs'),
  putPrefs: (token: string, patch: Partial<Record<'lang' | 'theme' | 'style' | 'density', string | null>>) => call<unknown>(token, '/v1/me/prefs', { method: 'PUT', body: patch }),
  settings: (token: string) => call<{ guestPolicy: GuestMode }>(token, '/v1/meetings/settings'),
  guestJoin: (code: string, name: string, passcode?: string, acceptDisclaimer?: boolean) =>
    guestCall<GuestJoinResult>(`/v1/guest/meetings/${enc(code)}/join`, { method: 'POST', body: { name, ...(passcode ? { passcode } : {}), ...(acceptDisclaimer ? { acceptDisclaimer: true } : {}) } }),
  /** A guest refused with host_absent asks this until the host side is there (it is not a join attempt). */
  guestHostWait: (code: string) => guestCall<{ waiting: boolean }>(`/v1/guest/meetings/${enc(code)}/host`, {}),
  orgs: (token: string) => call<{ items: OrgMembership[] }>(token, '/v1/me/orgs'),
  /** Organisations that ask this account to join, and the answer. */
  myInvitations: (token: string) => call<{ items: MyInvitation[] }>(token, '/v1/me/invitations'),
  answerInvitation: (token: string, id: string, what: 'accept' | 'decline') => call<{ orgSlug?: string }>(token, `/v1/me/invitations/${encodeURIComponent(id)}/${what}`, { method: 'POST' }),
  /** Where a person blocked in their home organisation can still work. */
  usableOrgs: (token: string) => call<{ items: UsableOrg[] }>(token, '/v1/me/usable-orgs'),
  // The platform console (super admin only; the API answers 403 to everybody else).
  platformMe: (token: string) => call<{ owner: boolean }>(token, '/v1/platform/me'),
  platformOrgs: (token: string) => call<{ items: PlatformOrg[] }>(token, '/v1/platform/orgs'),
  platformToday: (token: string) => call<PlatformToday>(token, '/v1/platform/attendance/today'),
  platformOrg: (token: string, id: string) => call<PlatformOrgDetail>(token, `/v1/platform/orgs/${enc(id)}`),
  platformAccounts: (token: string, q: string, offset: number) => call<{ items: PlatformAccount[]; total: number }>(token, `/v1/platform/accounts?q=${enc(q)}&offset=${offset}`),
  platformOrgRequests: (token: string) => call<{ items: PlatformOrgRequest[]; waiting: number }>(token, '/v1/platform/org-requests'),
  platformSetRequestHandled: (token: string, id: string, handled: boolean) => call<{ id: string; handled: boolean }>(token, `/v1/platform/org-requests/${enc(id)}`, { method: 'PUT', body: { handled } }),
  platformSetPlan: (token: string, id: string, plan: Plan) => call<{ id: string; plan: Plan }>(token, `/v1/platform/orgs/${enc(id)}/plan`, { method: 'PUT', body: { plan } }),
  platformCreateOrg: (token: string, body: NewPlatformOrg) => call<PlatformOrg>(token, '/v1/platform/orgs', { method: 'POST', body }),
  platformAddAdmin: (token: string, id: string, body: Omit<NewPlatformOrg, 'name'>) => call<PlatformOrgDetail>(token, `/v1/platform/orgs/${enc(id)}/admins`, { method: 'POST', body }),
  platformUpdateOrg: (token: string, id: string, patch: { name?: string; suspended?: boolean }) => call<PlatformOrg>(token, `/v1/platform/orgs/${enc(id)}`, { method: 'PATCH', body: patch }),
  historyAdd: (token: string, code: string, body: HistoryInput) => call<{ id: string }>(token, `/v1/meetings/${enc(code)}/history`, { method: 'POST', body }),
  historyList: (token: string, code: string) => call<{ items: HistoryItem[] }>(token, `/v1/meetings/${enc(code)}/history`),
  guestHistoryAdd: (guestToken: string, body: HistoryInput) => guestCall<{ id: string }>('/v1/guest/history', { method: 'POST', body, bearer: guestToken }),
  guestHistoryList: (guestToken: string) => guestCall<{ items: HistoryItem[] }>('/v1/guest/history', { bearer: guestToken }),
  pollCreate: (token: string, code: string, body: PollCreate) => call<{ ok: true }>(token, `/v1/meetings/${enc(code)}/polls`, { method: 'POST', body }),
  pollClose: (token: string, code: string, id: string) => call<{ ok: true }>(token, `/v1/meetings/${enc(code)}/polls/${enc(id)}/close`, { method: 'POST', body: {} }),
  pollVote: (token: string, code: string, id: string, choices: number[]) => call<{ ok: true }>(token, `/v1/meetings/${enc(code)}/polls/${enc(id)}/vote`, { method: 'PUT', body: { choices } }),
  pollList: (token: string, code: string) => call<{ polls: PollView[] }>(token, `/v1/meetings/${enc(code)}/polls`),
  guestPollVote: (guestToken: string, id: string, choices: number[]) => guestCall<{ ok: true }>(`/v1/guest/polls/${enc(id)}/vote`, { method: 'PUT', body: { choices }, bearer: guestToken }),
  guestPollList: (guestToken: string) => guestCall<{ polls: PollView[] }>('/v1/guest/polls', { bearer: guestToken }),
  // E2EE stage 2: the API only relays announcements and sealed sender keys (ciphertext) between the people in a meeting.
  e2eeHello: (token: string, code: string, payload: string) => call<{ ok: true }>(token, `/v1/meetings/${enc(code)}/e2ee/hello`, { method: 'PUT', body: { payload } }),
  e2eeKeys: (token: string, code: string, items: E2eeKeyItem[]) => call<{ ok: true }>(token, `/v1/meetings/${enc(code)}/e2ee/keys`, { method: 'PUT', body: { items } }),
  e2eeState: (token: string, code: string, since?: string) => call<E2eeRelayState>(token, `/v1/meetings/${enc(code)}/e2ee${since ? `?since=${enc(since)}` : ''}`),
  guestE2eeHello: (guestToken: string, payload: string) => guestCall<{ ok: true }>('/v1/guest/e2ee/hello', { method: 'PUT', body: { payload }, bearer: guestToken }),
  guestE2eeKeys: (guestToken: string, items: E2eeKeyItem[]) => guestCall<{ ok: true }>('/v1/guest/e2ee/keys', { method: 'PUT', body: { items }, bearer: guestToken }),
  guestE2eeState: (guestToken: string, since?: string) => guestCall<E2eeRelayState>(`/v1/guest/e2ee${since ? `?since=${enc(since)}` : ''}`, { bearer: guestToken }),
  guestStatus: (guestToken: string, id: string) => guestCall<JoinedResult | { status: 'waiting' }>(`/v1/guest/requests/${enc(id)}`, { bearer: guestToken }),
  create: (token: string, body: { title: string; passcode?: string; waitingRoom?: boolean; guests?: GuestMode; scheduledAt?: string }) =>
    call<Meeting>(token, '/v1/meetings', { method: 'POST', body }),
  /** `org`: ask in this organisation of the account instead of the chosen one (looking for a code that is not known here). */
  join: (token: string, code: string, passcode?: string, acceptDisclaimer?: boolean, org?: string) =>
    call<JoinResult>(token, `/v1/meetings/${enc(code)}/join`, {
      method: 'POST',
      body: { passcode, ...(acceptDisclaimer ? { acceptDisclaimer: true } : {}) },
      ...(org ? { headers: { 'X-Org': org } } : {}),
    }),
  /** The person's own data (GET) and erasing the account (DELETE, with its email or login typed). */
  exportMe: (token: string) => call<unknown>(token, '/v1/me/export'),
  eraseMe: (token: string, confirm: string) => call<unknown>(token, '/v1/me', { method: 'DELETE', body: { confirm } }),
  mySettings: (token: string) => call<SettingsView>(token, '/v1/me/settings'),
  saveMySettings: (token: string, patch: Record<string, unknown>) => call<SettingsView>(token, '/v1/me/settings', { method: 'PUT', body: patch }),
  orgSettings: (token: string) => call<SettingsView>(token, '/v1/admin/settings'),
  saveOrgSettings: (token: string, patch: Record<string, unknown>) => call<SettingsView>(token, '/v1/admin/settings', { method: 'PUT', body: patch }),
  editMeeting: (token: string, code: string, patch: MeetingEdit) =>
    call<{ code: string; title: string; scheduled_at: string | null; waiting_room: boolean; has_passcode: boolean; passcode: string | null }>(token, `/v1/meetings/${enc(code)}/details`, { method: 'PATCH', body: patch }),
  cancelMeeting: (token: string, code: string) => call<{ cancelled: true }>(token, `/v1/meetings/${enc(code)}`, { method: 'DELETE' }),
  rename: (token: string, code: string, name: string) => call<{ name: string }>(token, `/v1/meetings/${enc(code)}/rename`, { method: 'POST', body: { name } }),
  requestStatus: (token: string, code: string, id: string) =>
    call<JoinedResult | { status: 'waiting' }>(token, `/v1/meetings/${enc(code)}/requests/${enc(id)}`),
  /** The waiting person cancels their own request, so the host stops seeing them as waiting. */
  withdrawRequest: (token: string, code: string, id: string) => call<{ ok: true }>(token, `/v1/meetings/${enc(code)}/requests/${enc(id)}`, { method: 'DELETE' }),
  guestWithdraw: (guestToken: string, id: string) => guestCall<{ ok: true }>(`/v1/guest/requests/${enc(id)}`, { method: 'DELETE', bearer: guestToken }),
  listRequests: (token: string, code: string) => call<JoinRequest[]>(token, `/v1/meetings/${enc(code)}/requests`),
  /** Host side: who was removed from the meeting and may not come back. */
  bans: (token: string, code: string) => call<Array<{ id: string; name: string; guest: boolean }>>(token, `/v1/meetings/${enc(code)}/bans`),
  unban: (token: string, code: string, id: string) => call<{ ok: true }>(token, `/v1/meetings/${enc(code)}/bans/${enc(id)}`, { method: 'DELETE' }),
  decide: (token: string, code: string, id: string, admit: boolean) =>
    call<{ status: string }>(token, `/v1/meetings/${enc(code)}/requests/${enc(id)}/${admit ? 'admit' : 'deny'}`, { method: 'POST', body: {} }),
  /** Host side: closes the meeting's room for everyone. */
  endMeeting: (token: string, code: string) => call<{ ended: true }>(token, `/v1/meetings/${enc(code)}/end`, { method: 'POST', body: {} }),
  /** Host side: who may join without an account, within the organization's limit. */
  setGuests: (token: string, code: string, guests: GuestMode) =>
    call<{ guest_mode: GuestMode }>(token, `/v1/meetings/${enc(code)}`, { method: 'PATCH', body: { guests } }),
  lock: (token: string, code: string, locked: boolean) =>
    call<{ locked: boolean }>(token, `/v1/meetings/${enc(code)}/lock`, { method: 'POST', body: { locked } }),
  me: (token: string, code: string) => call<{ role: 'host' | 'cohost' | 'member'; hostId?: string; guestMode?: GuestMode }>(token, `/v1/meetings/${enc(code)}/me`),
  cohosts: (token: string, code: string) => call<string[]>(token, `/v1/meetings/${enc(code)}/cohosts`),
  setCohost: (token: string, code: string, identity: string, grant: boolean) =>
    call<{ cohost: boolean }>(token, `/v1/meetings/${enc(code)}/cohosts/${enc(identity)}/${grant ? 'grant' : 'revoke'}`, { method: 'POST', body: {} }),
  /** Mutes a participant's microphone (default), camera or screen share. */
  mute: (token: string, code: string, identity: string, kind: 'audio' | 'video' | 'screen' = 'audio') =>
    call<{ muted: number }>(token, `/v1/meetings/${enc(code)}/participants/${enc(identity)}/mute`, { method: 'POST', body: kind === 'audio' ? {} : { kind } }),
  /** Meeting-wide rules for participants: who may share the screen, whether they may unmute themselves. */
  setPermissions: (token: string, code: string, patch: { share?: 'host' | 'all'; unmute?: boolean }) =>
    call<{ share?: 'host' | 'all'; unmute?: boolean }>(token, `/v1/meetings/${enc(code)}/permissions`, { method: 'POST', body: patch }),
  /** One person's exception ("Allow to talk", "Allow to share"), or taking it back. */
  setParticipantPermissions: (token: string, code: string, identity: string, patch: { mic?: boolean; screen?: boolean; record?: boolean }) =>
    call<{ mic: boolean; screen: boolean; record?: boolean }>(token, `/v1/meetings/${enc(code)}/participants/${enc(identity)}/permissions`, { method: 'POST', body: patch }),
  remove: (token: string, code: string, identity: string) =>
    call<{ removed: boolean }>(token, `/v1/meetings/${enc(code)}/participants/${enc(identity)}/remove`, { method: 'POST', body: {} }),
  activity: (token: string, code: string, event: string) => call<{ recorded: true }>(token, `/v1/meetings/${enc(code)}/activity`, { method: 'POST', body: { event } }),
  muteAll: (token: string, code: string) => call<{ muted: number }>(token, `/v1/meetings/${enc(code)}/mute-all`, { method: 'POST', body: {} }),
  spotlight: (token: string, code: string, identity: string | null) =>
    call<{ spotlight: string | null }>(token, `/v1/meetings/${enc(code)}/spotlight`, { method: 'POST', body: { identity } }),
};
