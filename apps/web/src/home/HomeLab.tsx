import '../app-styles';
// Development-only "home lab": renders the home, sign-in, waiting and loading screens with FAKE data so every state can
// be looked at and screenshotted without a backend or a sign-in. main.tsx only loads this module when
// import.meta.env.DEV or VITE_HOME_LAB=1 is set, so a normal production build contains neither this file nor its data.
//   /lab/home                      index of the states
//   /lab/home?screen=home&state=few|many|long|empty|loading|error|passcode|onboard|trial|expired|unlimited&lang=uz|ru|en&theme=dark|light
//   /lab/home?screen=signin|waiting|loading|prejoin   (signin&code=30812345678 opens the guest join form)
import { useMemo, useState } from 'react';
import type { Meeting } from '../api';
import type { Key, Lang } from '../i18n';
import { isLang, isTheme, setPref, usePrefs, type ThemeChoice } from '../prefs';
import { AccountBlockedScreen } from './AccountBlocked';
import { LoadingScreen, SignInScreen, WaitingView } from './AuthScreens';
import { HomeScreen } from './HomeScreen';
import type { HomeApi } from './homeApi';
import { SECTIONS, type AppSection } from '../shell/nav';
import { PreJoin } from './PreJoin';

/** Fixed clock: Monday 23 November 2026, 14:20 local time. */
export const LAB_NOW = new Date(2026, 10, 23, 14, 20);

const at = (dayOffset: number, h: number, m: number) => new Date(2026, 10, 23 + dayOffset, h, m).toISOString();
let seq = 0;
function meeting(title: string, p: Partial<Meeting> = {}): Meeting {
  seq += 1;
  return {
    id: `lab-${seq}`,
    code: String(30000000000 + seq * 7919 * 1013).slice(0, 11),
    title,
    waiting_room: true,
    locked: false,
    scheduled_at: null,
    has_passcode: false,
    is_host: false,
    ...p,
  };
}

export function labMeetings(state: string): Meeting[] | null {
  seq = 0;
  switch (state) {
    case 'empty':
      return [];
    case 'loading':
      return null;
    case 'many':
      return [
        meeting('Ertalabki sinxron', { scheduled_at: at(0, 9, 30), is_host: true }),
        meeting('Dizayn tahlili', { scheduled_at: at(0, 11, 0) }),
        meeting('Haftalik yig‘ilish', { scheduled_at: at(0, 14, 0), is_host: true }),
        meeting('Mijozlar bilan uchrashuv', { scheduled_at: at(0, 15, 30), locked: true }),
        meeting('Loyiha taqdimoti', { scheduled_at: at(0, 16, 30), has_passcode: true }),
        meeting('Xavfsizlik auditi', { scheduled_at: at(0, 17, 15), has_passcode: true, passcode: '482915', is_host: true }),
        meeting('Retrospektiva', { scheduled_at: at(0, 18, 0) }),
        meeting('Oylik hisobot', { scheduled_at: at(1, 10, 0), is_host: true }),
        meeting('Yangi xodimlar bilan tanishuv', { scheduled_at: at(2, 12, 0) }),
        meeting('Qisqa rejalashtirish', { is_host: true }),
        meeting('Jamoa qahvasi'),
        meeting('Texnik suhbat', { has_passcode: true }),
        meeting('Kechagi yig‘ilish', { scheduled_at: at(-1, 10, 0) }),
        meeting('Byudjet muhokamasi', { scheduled_at: at(-2, 15, 0), has_passcode: true }),
      ];
    case 'long':
      return [
        meeting('Moliyaviy hisobotlar, byudjetni qayta ko‘rib chiqish va uchinchi chorak natijalari bo‘yicha rahbariyat bilan keng qamrovli muhokama', { scheduled_at: at(0, 14, 0), is_host: true, has_passcode: true }),
        meeting('Ежеквартальный обзор результатов отдела разработки, планирование релизов и распределение ресурсов между командами', { scheduled_at: at(0, 16, 0), locked: true }),
        meeting('Supercalifragilisticexpialidocious_integration_planning_session_with_the_infrastructure_team_2026', { scheduled_at: at(0, 18, 0) }),
        meeting('Quarterly business review with every regional office, including the long agenda that nobody can fit on one line', { has_passcode: true }),
      ];
    default:
      return [
        meeting('Haftalik yig‘ilish', { scheduled_at: at(0, 14, 0), is_host: true }),
        meeting('Loyiha taqdimoti', { scheduled_at: at(0, 16, 30), has_passcode: true }),
        meeting('Mijozlar bilan uchrashuv', { scheduled_at: at(0, 18, 0), locked: true }),
        meeting('Qisqa rejalashtirish', { is_host: true }),
        meeting('Ertalabki sinxron', { scheduled_at: at(0, 9, 30) }),
      ];
  }
}

const STATES = ['few', 'many', 'long', 'empty', 'loading', 'error', 'passcode', 'trial', 'expired', 'unlimited'] as const;

function Index() {
  return (
    <main className="hm-center">
      <h1>Home lab (fake data)</h1>
      <ul>
        {['signin', 'waiting', 'loading', 'prejoin'].map((s) => (
          <li key={s}>
            <a href={`?screen=${s}`}>{s}</a>
          </li>
        ))}
        {STATES.map((s) => (
          <li key={s}>
            <a href={`?screen=home&state=${s}`}>home {s}</a>
          </li>
        ))}
      </ul>
    </main>
  );
}

/** Fake server answers of the home package (lab only: never in a production build). */
const LAB_API: HomeApi = {
  personalRoom: async () => ({ room: { code: '41234567890', title: 'Alisher — shaxsiy xona', waitingRoom: true, hasPasscode: true, guests: 'waiting_room' }, policy: { requirePasscode: false, guestPolicy: 'waiting_room' } }),
  ensurePersonalRoom: async () => ({ code: '41234567890', title: 'Alisher', waitingRoom: true, hasPasscode: false, guests: 'off' }),
  updatePersonalRoom: async (p) => ({ code: '41234567890', title: 'Alisher', waitingRoom: p.waitingRoom ?? true, hasPasscode: true, guests: p.guests ?? 'waiting_room' }),
  regeneratePersonalRoom: async () => ({ code: '49876543210', title: 'Alisher', waitingRoom: true, hasPasscode: true, guests: 'waiting_room' }),
  recentActivity: async () => ({
    items: [
      { id: 'a1', meetingCode: '30812345678', title: 'Haftalik yig‘ilish', personal: false, isHost: true, startedAt: '2026-11-23T08:00:00Z', endedAt: '2026-11-23T08:47:00Z', durationSeconds: 47 * 60, participants: 6, guests: 1, peak: 5, files: 2, recordings: 0 },
      { id: 'a2', meetingCode: '41234567890', title: 'Alisher — shaxsiy xona', personal: true, isHost: true, startedAt: '2026-11-22T12:00:00Z', endedAt: '2026-11-22T12:18:00Z', durationSeconds: 18 * 60, participants: 2, guests: 0, peak: 2, files: 0, recordings: 0 },
    ],
  }),
  // ?rec=on shows sample recordings, ?rec=empty an empty but enabled list; otherwise recording is off (the server default).
  myRecordings: async () => {
    const rec = new URLSearchParams(location.search).get('rec');
    if (rec !== 'on') return { enabled: rec === 'empty', items: [] };
    const at = (d: number, h: number, mins: number) => {
      const start = new Date(Date.UTC(2026, 10, 20 + d, h, 0));
      return { startedAt: start.toISOString(), endedAt: new Date(start.getTime() + mins * 60_000).toISOString() };
    };
    return {
      enabled: true,
      items: [
        { id: 'r1', meetingCode: '30008021947', title: 'Haftalik yig‘ilish', ...at(3, 9, 47), sizeBytes: 182_000_000 },
        { id: 'r2', meetingCode: '41234567890', title: 'Mijoz bilan taqdimot', ...at(2, 14, 32), sizeBytes: 96_000_000 },
        { id: 'r3', meetingCode: '30032087788', title: 'Dizayn ko‘rib chiqish — yangi bosh sahifa', ...at(1, 11, 18), sizeBytes: 54_000_000 },
      ],
    };
  },
  downloadRecording: async () => new Blob(),
  deleteRecording: async () => ({ deleted: true }),
  connectionTest: async () => Promise.reject(new Error('lab')),
};

/** "My settings" with the server's catalog defaults, so the settings page shows its real layout in the lab. */
const LAB_SETTINGS = (() => {
  type I = import('../api').SettingItem;
  const b = (key: string, group: I['group'], value: boolean): I => ({ key, group, type: 'bool', value, orgValue: value, locked: false });
  const c = (key: string, group: I['group'], options: string[], value: string): I => ({ key, group, type: 'choice', options, value, orgValue: value, locked: false });
  const items: I[] = [
    b('waitingRoom', 'security', true), b('requirePasscode', 'security', false), c('guestMode', 'security', ['off', 'waiting_room'], 'off'),
    b('embedPasscode', 'security', true), b('rejoinAfterRemoval', 'security', false),
    b('hostVideo', 'scheduling', true), b('participantVideo', 'scheduling', true), b('muteOnJoin', 'scheduling', false), b('joinBeforeHost', 'scheduling', true), b('personalRoomInstant', 'scheduling', false),
    c('chat', 'meeting', ['off', 'host', 'everyone'], 'everyone'), b('privateChat', 'meeting', true), b('fileSending', 'meeting', true), c('screenShare', 'meeting', ['host', 'all'], 'host'),
    b('noShareWithGuests', 'meeting', false), b('reactions', 'meeting', true), b('activities', 'meeting', true), b('rename', 'meeting', false), b('joinLeaveSound', 'meeting', false),
    b('emailLobby', 'notifications', true), b('emailCancelled', 'notifications', true), b('emailNewDevice', 'notifications', true),
    c('theme', 'appearance', ['system', 'light', 'dark'], 'system'),
  ];
  const view = { items, recordingEnabled: false, mailEnabled: true };
  return { load: async () => view, save: async () => view };
})();

/** The profile page with a sample person, for the same reason. */
const LAB_PROFILE: import('../profile/profileApi').ProfileApi = (() => {
  const profile = {
    name: 'Alisher Narzullayev', email: 'alisher@example.test', jobTitle: null, departmentId: null, department: null, phone: null,
    timeZone: 'Asia/Tashkent', dateFormat: null, timeFormat: '24h' as const, avatarUrl: null, departments: [{ id: 'd1', name: 'Moliya' }],
  };
  const security = {
    password: true, totp: [], passkeys: [], links: [], providers: [],
    sessions: [{ id: 's1', current: true, start: null, lastAccess: null, device: 'Windows', browser: 'Chrome', city: 'Toshkent', country: 'UZ', ip: null }],
  };
  return {
    profile: async () => profile, save: async () => profile, uploadAvatar: async () => ({ avatarUrl: '' }), removeAvatar: async () => undefined,
    security: async () => security, endSession: async () => undefined, endAllSessions: async () => undefined, unlink: async () => undefined,
    calendars: async () => [], connectCalendar: async () => ({ url: '' }), disconnectCalendar: async () => undefined,
    exportMe: async () => new Blob(['{}']), eraseMe: async () => undefined,
  };
})();

/** ?checkin=in|out shows the check-in-first screen of an attendance employee (fake answers; the check-in itself is refused). */
function labCheckin(kind: string | null) {
  if (kind !== 'in' && kind !== 'out') return undefined;
  const me = {
    isEmployee: true as const,
    employee: { id: 'e1', displayName: 'Alisher', remoteAllowed: false },
    settings: { faceRequired: true },
    today: { date: '2026-11-24', events: kind === 'out' ? [{ id: 'c1', kind: 'in' as const, at: '2026-11-24T03:58:00Z', scheduleStatus: 'on_time' as const, outsideZone: false }] : [], workday: { startMin: 540, endMin: 1080 }, plan: { start: '2026-11-24T04:00:00Z', end: '2026-11-24T13:00:00Z', off: false } },
    next: kind,
    prompt: kind,
    canSkip: true,
  };
  const checkin = {
    me: async () => me,
    challenge: async () => Promise.reject(new Error('lab')),
    checkin: async () => Promise.reject(new Error('lab')),
  } as unknown as import('../attendance/api').CheckinClient;
  return { access: { isEmployee: true, isManager: false, isAdmin: false, managedDepartments: [] }, client: {} as import('../attendance/hrApi').HrClient, checkin };
}

export default function HomeLab() {
  const q = useMemo(() => new URLSearchParams(location.search), []);
  const screen = q.get('screen');
  const state = q.get('state') ?? 'few';
  // A lab page takes language and theme from the URL for this visit only (nothing is saved).
  useMemo(() => {
    const l = q.get('lang');
    const th = q.get('theme');
    if (isLang(l)) setPref('lang', l, { persist: false });
    if (isTheme(th)) setPref('theme', th, { persist: false });
  }, [q]);
  const { lang, theme } = usePrefs();
  const [relay, setRelay] = useState(false);
  const [list, setList] = useState<Meeting[] | null>(() => labMeetings(state));
  const [error, setError] = useState<Key | null>(state === 'error' ? 'errWrongPasscode' : null);

  const changeLang = (l: Lang) => setPref('lang', l, { persist: false });
  const changeTheme = (v: ThemeChoice) => setPref('theme', v, { persist: false });

  if (screen === 'blocked') return <AccountBlockedScreen lang={lang} onLang={changeLang} theme={theme} onTheme={changeTheme} reason="acSuspended" busy={false} onRetry={() => undefined} onSignOut={() => undefined} />;
  if (screen === 'signin') return <SignInScreen lang={lang} onLang={changeLang} theme={theme} onTheme={changeTheme} onSignIn={() => undefined} onGuestJoin={async () => undefined} initialCode={q.get('code') ?? ''} />;
  if (screen === 'loading') return <LoadingScreen lang={lang} />;
  if (screen === 'prejoin') return <PreJoin lang={lang} title="Haftalik yig‘ilish" onJoin={() => undefined} onCancel={() => undefined} />;
  if (screen === 'waiting') return <WaitingView lang={lang} code="30812345678" onCancel={() => undefined} />;
  if (screen !== 'home') return <Index />;

  return (
    <HomeScreen
      lang={lang}
      settingsApi={LAB_SETTINGS}
      profileApi={LAB_PROFILE}
      onCancelMeeting={async () => undefined}
      onEditMeeting={async () => undefined}
      onLang={changeLang}
      theme={theme}
      onTheme={changeTheme}
      relayMode={relay}
      onRelayMode={setRelay}
      profile={{ name: 'Alisher Narzullayev', email: 'alisher@example.test' }}
      isAdmin={state !== 'empty'}
      meetings={list}
      error={error}
      onDismissError={() => setError(null)}
      initialCode={state === 'passcode' ? '30812345678' : ''}
      onJoin={() => new Promise((r) => setTimeout(r, 500))}
      onCreate={async (d) => {
        const m = meeting(d.title, { is_host: true, has_passcode: Boolean(d.passcode), waiting_room: d.waitingRoom });
        setList((l) => [m, ...(l ?? [])]);
        return m;
      }}
      onSignOut={() => undefined}
      now={LAB_NOW}
      homeApi={LAB_API}
      hr={labCheckin(q.get('checkin'))}
      section={(SECTIONS as readonly string[]).includes(q.get('section') ?? '') ? (q.get('section') as AppSection) : 'home'}
      onboarding={
        state === 'onboard'
          ? { steps: [{ id: 'devices', done: false }, { id: 'invite', done: false }, { id: 'meeting', done: true }, { id: 'guests', done: false }, { id: 'email', done: true }], dismissed: false, emailVerified: true, canSendVerification: true }
          : null
      }
      trial={
        state === 'trial'
          ? { trial: true, expired: false, endsAt: '2026-11-25T10:00:00Z', maxParticipants: 10, maxMinutes: 40 }
          : state === 'expired'
            ? { trial: true, expired: true, endsAt: '2026-11-20T10:00:00Z', maxParticipants: null, maxMinutes: null }
            : state === 'unlimited'
              ? { trial: false, expired: false, endsAt: null, maxParticipants: null, maxMinutes: null }
              : null
      }
      banner={state === 'trial' ? { key: 'lnTrialEnds', n: 2 } : null}
    />
  );
}
