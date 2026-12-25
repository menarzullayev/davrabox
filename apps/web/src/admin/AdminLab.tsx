import '../app-styles';
import { useMemo, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '../data/freshness';
import type { User } from 'oidc-client-ts';
import { t } from '../i18n';
import { ToastProvider } from '../ui';
import { isLang, isTheme, setPref, usePrefs } from '../prefs';
import { AdminApp } from './AdminApp';
import type { Todo } from './todo';
import { AppShell } from '../shell/AppShell';
import type { AdminClient, AdminUser, AttEmployee, AttKiosk, AttSchedule, AuditEntry, Department, Page, Policies } from './client';
import type { SettingItem, SettingsView } from '../api';
import type { SettingsApi } from '../settings/MySettings';

// /lab/admin: the admin console with fake data (no backend, no sign-in), for the landing demo clip recorded by
// apps/e2e/demo.videos.mjs. Built only in development or with VITE_HOME_LAB=1: main.tsx drops it from a normal build.

const DEPTS: Department[] = [
  { id: 'd1', name: 'Moliya', userCount: 4 },
  { id: 'd2', name: 'Kadrlar', userCount: 3 },
  { id: 'd3', name: 'IT', userCount: 5 },
];
const NAMES = ['Alisher Narzullayev', 'Dilnoza Karimova', 'Bekzod Toshmatov', 'Malika Yusupova', 'Sardor Rahimov', 'Nodira Aliyeva', 'Jasur Ergashev', 'Gulnora Saidova'];
const USERS: AdminUser[] = NAMES.map((n, i) => ({
  id: `u${i}`,
  email: `${n.split(' ')[0]!.toLowerCase()}@example.test`,
  displayName: n,
  role: i < 2 ? 'org_admin' : 'member',
  department: DEPTS[i % DEPTS.length]!,
  disabled: i === 6,
  createdAt: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
}));
const POLICIES: Policies = {
  requirePasscode: false,
  waitingRoomDefault: true,
  maxParticipants: 100,
  requireTotp: true,
  guestPolicy: 'waiting_room',
  defaultStyle: 'liquid-glass',
  defaultDensity: 'comfortable',
  allowedStyles: null,
};
const ACTIONS = ['meeting.create', 'file.upload', 'policy.update', 'user.create', 'meeting.lock', 'file.download', 'audit.export', 'user.disable'];
const AUDIT: AuditEntry[] = ACTIONS.map((a, i) => ({
  id: String(1000 - i),
  at: new Date(Date.UTC(2026, 10, 26, 9, 40 - i * 7)).toISOString(),
  actorId: `u${i % 4}`,
  actorEmail: USERS[i % 4]!.email,
  action: a,
  target: a.startsWith('meeting') ? '308 1234 5678' : a.startsWith('file') ? 'hisobot.pdf' : null,
}));

// Attendance employees, kiosks and work schedules for the Attendance section (one long Russian name to check wrapping).
const ATT_EMPLOYEES: AttEmployee[] = [...NAMES.slice(0, 5), 'Константин Владимирович Белоусов-Кравченко'].map((n, i) => ({
  id: `e${i}`,
  userId: i === 5 ? null : `u${i}`,
  displayName: n,
  email: i === 5 ? null : USERS[i]!.email,
  departmentId: DEPTS[i % DEPTS.length]!.id,
  departmentName: DEPTS[i % DEPTS.length]!.name,
  scheduleId: i % 2 ? 's1' : null,
  remoteAllowed: i === 2,
  active: i !== 4,
  photoCount: i % 3,
  createdAt: new Date(Date.UTC(2026, 10, 3 + i)).toISOString(),
}));
const SCHEDULES: AttSchedule[] = [
  { id: 's1', name: 'Ofis 09:00–18:00', weekly: Object.fromEntries(['1', '2', '3', '4', '5'].map((d) => [d, { start: '09:00', end: '18:00' }])), lunchStart: '13:00', lunchEnd: '14:00', graceMinutes: 10 },
  { id: 's2', name: 'Qisqartirilgan ish kuni (shanba bilan)', weekly: Object.fromEntries(['1', '2', '3', '4', '5', '6'].map((d) => [d, { start: '09:00', end: '15:00' }])), lunchStart: null, lunchEnd: null, graceMinutes: 5 },
];
const KIOSKS: AttKiosk[] = [
  { id: 'k1', name: 'Kirish eshigi (1-qavat)', zoneId: 'z1', zoneName: 'Bosh ofis', state: 'paired', pairedAt: '2026-12-01T09:00:00Z', lastSeenAt: '2026-12-22T08:40:00Z', revokedAt: null, createdAt: '2026-12-01T08:55:00Z' },
  { id: 'k2', name: 'Chilonzor filiali', zoneId: 'z2', zoneName: 'Chilonzor filiali', state: 'waiting', pairedAt: null, lastSeenAt: null, revokedAt: null, createdAt: '2026-12-21T10:00:00Z' },
];

const page = <T,>(items: T[]): Page<T> => ({ items, next: null });

/** The organisation defaults the Settings tabs show (the catalog of apps/api/src/settings/catalog.ts, abridged). */
type Row = [key: string, group: SettingItem['group'], type: SettingItem['type'], value: SettingItem['value'], extra?: Partial<SettingItem>];
const ROWS: Row[] = [
  ['waitingRoom', 'security', 'bool', true], ['requirePasscode', 'security', 'bool', false], ['guestMode', 'security', 'choice', 'waiting_room', { options: ['off', 'waiting_room', 'open'] }],
  ['embedPasscode', 'security', 'bool', true], ['rejoinAfterRemoval', 'security', 'bool', false],
  ['hostVideo', 'scheduling', 'bool', true], ['participantVideo', 'scheduling', 'bool', true], ['muteOnJoin', 'scheduling', 'bool', false], ['joinBeforeHost', 'scheduling', 'bool', true],
  ['chat', 'meeting', 'choice', 'everyone', { options: ['off', 'host', 'everyone'] }], ['privateChat', 'meeting', 'bool', true], ['fileSending', 'meeting', 'bool', true],
  ['screenShare', 'meeting', 'choice', 'host', { options: ['host', 'all'] }], ['reactions', 'meeting', 'bool', true], ['rename', 'meeting', 'bool', false],
  ['emailLobby', 'notifications', 'bool', true], ['emailCancelled', 'notifications', 'bool', true], ['emailNewDevice', 'notifications', 'bool', true],
  ['whoMayRecord', 'recording', 'choice', 'cohost', { options: ['host', 'cohost', 'all'] }], ['recordingRetentionDays', 'recording', 'int', 90, { min: 1, max: 365 }],
  ['joinDisclaimer', 'organization', 'text', '', { orgOnly: true, max: 2000 }], ['countryRule', 'organization', 'choice', 'off', { orgOnly: true, options: ['off', 'allow', 'block'] }],
  ['countries', 'organization', 'countries', [], { orgOnly: true }],
];
const SETTINGS: SettingsView = {
  items: ROWS.map(([key, group, type, value, extra]) => ({ key, group, type, value, orgValue: value, locked: key === 'waitingRoom', ...extra })),
  recordingEnabled: true,
  mailEnabled: true,
};
const fakeSettings: SettingsApi = { load: async () => SETTINGS, save: async () => SETTINGS };

function fakeAttendance(): AdminClient['attendance'] {
  const zones = [
    { id: 'z1', name: 'Bosh ofis', lat: 41.311081, lng: 69.279737, radiusM: 150 },
    { id: 'z2', name: 'Chilonzor filiali', lat: 41.285583, lng: 69.203491, radiusM: 300 },
  ];
  const known: Record<string, (...a: never[]) => Promise<unknown>> = {
    listZones: async () => ({ items: zones }),
    createZone: async (z: object) => ({ id: `z${zones.length + 1}`, ...z }),
    updateZone: async (id: string, z: object) => ({ id, ...z }),
    listSchedules: async () => ({ items: SCHEDULES, departments: [{ departmentId: 'd1', scheduleId: 's2' }], defaultScheduleId: 's1' }),
    listEmployees: async () => ({ items: ATT_EMPLOYEES }),
    listKiosks: async () => ({ items: KIOSKS }),
    listAbsenceTypes: async () => ({ items: [{ id: 'a1', name: 'Kasallik', paid: true }, { id: 'a2', name: 'Mehnat taʼtili', paid: true, tracksBalance: true, quotaDays: 21, unit: 'calendar', accrual: 'monthly', carryOverCap: 5 }] }),
    listManagers: async () => ({ items: [{ departmentId: 'd1', userId: 'u1', name: NAMES[1]! }] }),
    getSettings: async () => ({ faceRequired: true, photoRetentionDays: 90 }),
    balancesTeam: async () => ({ year: 2026, types: [{ typeId: 'a2', name: 'Mehnat taʼtili', unit: 'calendar', accrual: 'monthly', quotaDays: 21, carryOverCap: 5 }], items: ATT_EMPLOYEES.map((e, i) => ({ employeeId: e.id, name: e.displayName, departmentId: e.departmentId, hiredOn: null, balances: [{ typeId: 'a2', balance: 12 - i * 2.5, carriedIn: 2, accrued: 17.5, adjusted: 0, used: 7.5 + i * 2.5, pending: i % 2 }] })) }),
  };
  return new Proxy({} as AdminClient['attendance'], {
    get: (_t, prop: string) => known[prop] ?? (async () => (prop.startsWith('list') ? { items: [] } : {})),
  });
}

const at = (employeeId: string, i: number, d: number, lateMinutes = 0) => ({ employeeId, name: NAMES[i % NAMES.length]!, departmentId: DEPTS[d]!.id, department: DEPTS[d]!.name, lateMinutes, firstIn: '2026-12-25T04:0' + (i % 10) + ':00Z' });
const LAB_TODAY = {
  date: '2026-12-25',
  totals: { expected: 6, present: 4, late: 1, absent: 1, onAbsence: 0, remote: 0 },
  departments: [
    { departmentId: DEPTS[0]!.id, name: DEPTS[0]!.name, expected: 3, present: 2, late: 1, absent: 1, onAbsence: 0, remote: 0 },
    { departmentId: DEPTS[1]!.id, name: DEPTS[1]!.name, expected: 3, present: 2, late: 0, absent: 0, onAbsence: 0, remote: 0 },
  ],
  lists: { present: [at('e1', 1, 0), at('e2', 2, 1), at('e3', 3, 1)], late: [at('e4', 4, 0, 14)], notArrived: [at('e5', 5, 1)], absent: [at('e6', 0, 0)], remote: [] },
};

const fakeTodo = async (): Promise<Todo> => (new URLSearchParams(location.search).get('todo') === 'none' ? { requests: 0, missing: 0, expiring: 0, letterhead: true } : { requests: 3, missing: 8, expiring: 1, letterhead: false });

/** Answers the calls the console makes while browsing; anything else resolves to an empty value. */
export function fakeClient(): AdminClient {
  const known: Partial<Record<keyof AdminClient, (...a: never[]) => Promise<unknown>>> = {
    overview: async () => ({ org: { name: 'Namuna MChJ', slug: 'namuna' }, users: USERS.length, seatsLimit: 25, meetingsLast30d: 42, liveMeetings: 2, pendingInvitations: 3, kmsStatus: null, failedWebhooks7d: 1 }),
    today: async () => LAB_TODAY,
    findAccount: async () => ({ name: 'Ali V.', member: false }),
    listUsers: async () => ({ ...page(USERS), ownerId: USERS[0]!.id }),
    transferOwnership: async (userId: string) => ({ ownerId: userId, youAreOwner: false }),
    listDepartments: async () => DEPTS,
    getPolicies: async () => POLICIES,
    listAudit: async () => page(AUDIT),
    verifyAudit: async () => ({ ok: true, checked: 1000, firstBrokenId: null }),
    assistantOwner: async () => ({ owner: false }),
    // These two answer with a bare array, not a page.
    listApiKeys: async () => [],
    listWebhooks: async () => [],
    // Attendance: two office zones for the Zones tab's maps; other attendance calls answer with empty lists.
    attendance: fakeAttendance() as never,
  };
  return new Proxy({} as AdminClient, {
    get: (_t, prop: string) => known[prop as keyof AdminClient] ?? (async () => (prop.startsWith('list') ? page([]) : {})),
  });
}

export default function AdminLab() {
  const q = useMemo(() => new URLSearchParams(location.search), []);
  useMemo(() => {
    const l = q.get('lang');
    const th = q.get('theme');
    if (isLang(l)) setPref('lang', l, { persist: false });
    if (isTheme(th)) setPref('theme', th, { persist: false });
  }, [q]);
  const { lang, theme: th } = usePrefs();
  const client = useMemo(fakeClient, []);
  const user = useMemo(() => ({ profile: { sub: 'u0', name: NAMES[0], email: USERS[0]!.email } }) as unknown as User, []);
  // The real app gets its data layer from AppWithData; sections such as the pending invitations need it here too.
  const [queries] = useState(createQueryClient);
  return (
    <QueryClientProvider client={queries}>
      <ToastProvider dismissLabel={t(lang, 'uiDismiss')} regionLabel={t(lang, 'hToasts')}>
        {q.get('shell') === '1' ? (
          // ?shell=1: the console as the signed-in app shows it, inside the shell's side panel.
          <AppShell lang={lang} onLang={(l) => setPref('lang', l, { persist: false })} theme={th} onTheme={(v) => setPref('theme', v, { persist: false })} relay={{ value: false, onChange: () => undefined }} current="admin" isAdmin access={{ isEmployee: false, isManager: false, isAdmin: true, managedDepartments: [] }} pending={3} who={NAMES[0]!} whoId="u0" whoEmail="alisher@example.test" onSignOut={() => undefined} onNew={() => undefined}>
            <AdminApp lang={lang} langPicker={null} user={user} onSignOut={() => undefined} client={client} settingsApi={fakeSettings} todo={fakeTodo} />
          </AppShell>
        ) : (
          <AdminApp lang={lang} langPicker={null} user={user} onSignOut={() => undefined} client={client} settingsApi={fakeSettings} todo={fakeTodo} />
        )}
      </ToastProvider>
    </QueryClientProvider>
  );
}
