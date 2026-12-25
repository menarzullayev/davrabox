import '../app-styles';
import { useMemo, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '../data/freshness';
import { ApiError } from '../http';
import { api, type PlatformOrg, type PlatformOrgDetail } from '../api';
import { t } from '../i18n';
import { isLang, isTheme, setPref, usePrefs } from '../prefs';
import { ToastProvider } from '../ui';
import { AppShell } from '../shell/AppShell';
import { PlatformOwner } from '../shell/platform-owner';
import { PlatformConsole } from '../superadmin/PlatformConsole';
import KioskPage from '../kiosk/KioskPage';
import type { KioskClient } from '../kiosk/api';
import type { CheckinClient, CheckinMe } from './api';
import { CheckinFirst } from './CheckinGate';
import { realDeps } from './CheckInPanel';
import type { CheckinDevice } from './location';
import { fakeClient } from '../admin/AdminLab';
import { fakeFiles } from './filesLab';
import { HrPage } from './HrPage';
import { samplesFor } from './order-samples';
import type { HrAccess, HrClient, HistoryDay, Letterhead, NewTemplate, OrderPerson, OrderTemplate, PlanDay, RosterGrid, TimesheetGrid, TodayView } from './hrApi';

// /lab/hr: the attendance (HR) tabs, the check-in-first screen, the platform console and the kiosk with fake data (no backend,
// no sign-in), for checking their layout at every width. Development builds (or VITE_HOME_LAB=1) only: main.tsx drops it from a
// normal build. ?view=hr|gate|platform|kiosk, ?role=employee|manager|admin|all, ?section=people&tab=..., ?empty=1 (empty lists), ?fail=1 (every call fails).

const NAMES = [
  'Alisher Narzullayev',
  'Dilnoza Karimova-Abdurahmonova',
  'Константин Владимирович Белоусов-Кравченко',
  'Bekzod Toshmatov',
  'Malika Yusupova',
  'Sardor Rahimov',
  'Nodira Aliyeva',
  'Jasur Ergashev',
  'Gulnora Saidova',
  'Oʻtkirbek Xudoyberdiyev',
];
const DEPTS = [
  { id: 'd1', name: 'Moliya va buxgalteriya hisobi boʻlimi' },
  { id: 'd2', name: 'Kadrlar' },
  { id: 'd3', name: 'IT' },
];
const MONTH = '2026-12';
const daysIn = 31;
const iso = (d: number, h: number, m = 0) => new Date(Date.UTC(2026, 11, d, h - 5, m)).toISOString();
const pad = (n: number) => String(n).padStart(2, '0');

const STATES: HistoryDay['state'][] = ['present', 'late', 'present', 'absent', 'present', 'day_off', 'day_off', 'present', 'late', 'present'];
const history = (month: string): { month: string; days: HistoryDay[] } => ({
  month,
  days: Array.from({ length: 22 }, (_, i) => {
    const state = STATES[i % STATES.length]!;
    return {
      date: `${month}-${pad(i + 1)}`,
      state,
      firstIn: ['present', 'late'].includes(state) ? iso(i + 1, state === 'late' ? 9 : 8, state === 'late' ? 35 : 55) : null,
      lateMinutes: state === 'late' ? 35 : 0,
      corrected: i === 1,
      absence: state === 'absent' && i === 3 ? { typeName: 'Mehnat taʼtili', paid: true } : null,
      requests: i === 7 ? [{ id: 'r9', type: 'correction', state: 'pending' }] : [],
    };
  }),
});
const SOURCES = [{ kind: 'kiosk' as const, name: 'Qabulxona kioski' }, { kind: 'zone' as const, name: 'Bosh ofis' }, { kind: 'remote' as const, name: null }];
const person = (i: number, late = 0) => ({
  employeeId: `e${i}`,
  name: NAMES[i % NAMES.length]!,
  departmentId: DEPTS[i % 3]!.id,
  department: DEPTS[i % 3]!.name,
  firstIn: late >= 0 ? iso(22, 9, late) : null,
  lateMinutes: Math.max(0, late),
  expectedAt: iso(22, 9),
  source: late >= 0 ? SOURCES[i % 3]! : null,
});
const counts = { expected: 42, present: 31, late: 5, absent: 3, onAbsence: 2, remote: 1 };
const today: TodayView = {
  date: '2026-12-22',
  totals: counts,
  departments: DEPTS.map((d, i) => ({ ...counts, expected: 14, present: 10 + i, departmentId: d.id, name: d.name })),
  lists: {
    present: [0, 1, 2, 3, 4, 5, 9, 10, 11, 12, 13].map((i) => person(i, i === 1 || i === 2 ? 25 + i * 10 : 0)),
    late: [1, 2].map((i) => person(i, 25 + i * 10)),
    absent: [6, 7, 8].map((i) => person(i, -1)),
    remote: [person(9)],
    notArrived: [6, 7, 8].map((i) => person(i, -1)),
    onAbsence: [person(14, -1)],
  },
};
const CODES = ['P', 'P', 'L', 'P', 'P', '-', '-', 'P', 'P', 'A', 'P', 'P', '-', '-', 'MEH', 'MEH', 'P', 'L', 'P', '-', '-'];
const timesheet = (month: string): TimesheetGrid => ({
  organization: 'Namuna MChJ',
  departmentName: null,
  month,
  generatedAt: new Date().toISOString(),
  days: Array.from({ length: daysIn }, (_, i) => i + 1),
  departments: DEPTS,
  rows: NAMES.map((n, r) => ({
    employee: n,
    department: DEPTS[r % 3]!.name,
    cells: Array.from({ length: daysIn }, (_, i) => CODES[(i + r) % CODES.length]!),
    leaves: Object.fromEntries(Array.from({ length: daysIn }, (_, i) => [i + 1, CODES[(i + r) % CODES.length]] as const).filter(([, c]) => c === 'MEH').map(([d]) => [d, 'Mehnat ta’tili'])),
    workedDays: 19 + (r % 3),
    workedHours: 152 + (r % 3) * 8,
    lateMinutes: r * 7,
    absentDays: r % 3,
    plannedHours: 168,
    nightHours: 0,
    holidayHours: 0,
    leaveDays: r % 2 ? 2 : 0,
  })),
});
const plan = (date: string, i: number): PlanDay => {
  const off = i % 7 === 5 || i % 7 === 6;
  return { date, source: 'pattern', off, shiftTypeId: off ? null : 's1', shiftName: off ? null : i % 3 ? 'Kunduzgi' : 'Tungi', start: off ? null : `${date}T04:00:00Z`, end: off ? null : `${date}T13:00:00Z`, plannedMinutes: off ? 0 : 480, isNight: !off && i % 3 === 0, holidayKind: i === 30 ? 'holiday' : null, holidayWork: false };
};
const dates = Array.from({ length: daysIn }, (_, i) => `${MONTH}-${pad(i + 1)}`);
const roster = (month: string): RosterGrid => ({
  month,
  departments: DEPTS,
  published: false,
  publications: [],
  holidays: [{ day: `${MONTH}-31`, name: 'Yangi yil arafasi', kind: 'holiday' }],
  employees: NAMES.slice(0, 6).map((n, r) => ({ id: `e${r}`, name: n, departmentId: 'd1', published: false, days: dates.map((d, i) => plan(d, i + r)) })),
});
const req = (i: number, o: object = {}) => ({ id: `r${i}`, type: 'absence' as const, absenceName: 'Mehnat taʼtili', from: iso(23 + i, 0), to: iso(26 + i, 0), reason: 'Oilaviy sabablarga koʻra boshqa shaharga borishim kerak', state: 'pending' as const, note: null, employee: { id: `e${i}`, name: NAMES[i]! }, mine: false, canDecide: true, balance: { typeId: 'a2', unit: 'calendar' as const, days: 4, balance: 2, over: 2 }, ...o });
const annual = { typeId: 'a2', name: 'Mehnat taʼtili', unit: 'calendar' as const, accrual: 'monthly' as const, quotaDays: 21, carryOverCap: 5 };
const sick = { typeId: 'a1', name: 'Kasallik', unit: 'working' as const, accrual: 'upfront' as const, quotaDays: 10, carryOverCap: 0 };
const line = (typeId: string, balance: number) => ({ typeId, balance, carriedIn: 2, accrued: 17.5, adjusted: 0, used: 17.5 - balance + 2, pending: 1 });

let labHead: Letterhead = { fullName: '«Namuna» masʼuliyati cheklangan jamiyati', city: 'Namuna shahri', address: 'Namuna shahri, Mustaqillik koʻchasi, 1-uy', tin: '000000000', headName: 'A. Narzullayev', headPosition: 'Bosh direktor' };
let labTemplates: OrderTemplate[] = samplesFor('uz').slice(0, 6).map((x, i) => ({ ...x, id: `t${i}`, updatedAt: iso(20 - i, 10) }));

function fakeHr(empty: boolean, fail: boolean): HrClient {
  const refuse = new URLSearchParams(location.search).get('refuse');
  const refused = () => Promise.reject(new ApiError(409, '', refuse ?? undefined, { month: '2026-11' }));
  const list = <T,>(items: T[]) => ({ items: empty ? [] : items });
  const known: Record<string, (...a: never[]) => Promise<unknown>> = {
    history: async (m: string) => (empty ? { month: m, days: [] } : history(m)),
    absenceTypes: async () => ({ items: [{ id: 'a1', name: 'Kasallik', paid: true }, { id: 'a2', name: 'Mehnat taʼtili', paid: true, tracksBalance: true, unit: 'calendar' }] }),
    requests: async (state?: string) => state === 'approved' ? list([req(3, { state: 'approved', canDecide: false, canWithdraw: true, balance: null }), req(4, { state: 'approved', canDecide: false, canWithdraw: true, balance: null })]) : list([req(1), req(2, { type: 'correction', absenceName: null, balance: null }), req(0, { mine: true, canDecide: false, state: 'approved', note: 'Tasdiqlandi' }), req(5, { mine: true, canDecide: false, canWithdraw: true, balance: null }), req(6, { mine: true, canDecide: false, state: 'withdrawn', balance: null })]),
    assignments: async () => list([{ id: 'as1', employeeId: 'e1', patternId: 'p1', startDate: '2026-12-01', endDate: null }]),
    // ?refuse=month_closed (or has_order, ...): how a refused decision or withdrawal reads.
    ...(refuse ? { decide: async () => refused(), withdrawRequest: async () => refused() } : {}),
    today: async () => (empty ? { ...today, totals: { ...counts, expected: 0, present: 0, late: 0, absent: 0, onAbsence: 0, remote: 0 }, departments: [], lists: { present: [], late: [], absent: [], remote: [], notArrived: [] } } : today),
    balances: async () => ({ year: 2026, types: [annual, sick], balances: [line('a2', 10.5), line('a1', 10)] }),
    previewBalance: async () => ({ tracked: true, unit: 'calendar', days: 4, balance: 10.5, pending: 0, over: 0 }),
    teamBalances: async () => ({ year: 2026, types: [annual, sick], items: empty ? [] : NAMES.map((n, i) => ({ employeeId: `e${i}`, name: n, departmentId: DEPTS[i % 3]!.id, hiredOn: null, balances: [line('a2', 12 - i * 1.5), line('a1', 10 - i)] })) }),
    ledger: async () => list([{ id: 'l1', kind: 'deduction', days: -4, year: 2026, period: null, requestId: 'r1', note: null, by: NAMES[0], createdAt: iso(10, 10) }]),
    notices: async () => list([{ id: 'n1', kind: 'roster_change', day: '2026-12-25' }]),
    roster: async (m: string) => (empty ? { ...roster(m), employees: [] } : roster(m)),
    myPlan: async () => ({ from: dates[0], to: dates[30], days: empty ? [] : dates.slice(21).map((d, i) => plan(d, i + 21)) }),
    shiftTypes: async () => list([{ id: 's1', name: 'Kunduzgi', start: '09:00', end: '18:00', breakMinutes: 60, graceMinutes: 10 }, { id: 's2', name: 'Tungi smena (qoʻriqlash)', start: '20:00', end: '08:00', breakMinutes: 30, graceMinutes: 5 }]),
    patterns: async () => list([{ id: 'p1', name: '5/2 ofis', days: ['s1', 's1', 's1', 's1', 's1', null, null] }]),
    holidays: async () => list([{ id: 'h1', day: '2026-12-31', name: 'Yangi yil arafasi', kind: 'holiday' }]),
    shiftSettings: async () => ({ nightStart: '22:00', nightEnd: '06:00', checkinBeforeMin: 60, checkinAfterMin: 120 }),
    timesheet: async (m: string) => (empty ? { ...timesheet(m), rows: [] } : timesheet(m)),
    orders: async (y: number) => ({
      organization: 'Namuna MChJ',
      letterhead: labHead,
      nextNumber: '5',
      employees: NAMES.map((name, i) => ({ id: `e${i}`, name })),
      absenceTypes: [{ id: 'a1', name: 'Kasallik' }, { id: 'a2', name: 'Mehnat taʼtili' }],
      items: empty || y !== 2026 ? [] : ([['4', '2026-12-22', 'leave', 1, '2026-12-28', '2027-01-10', true], ['3', '2026-12-15', 'trip', 2, '2026-12-16', '2026-12-18', true], ['2-K', '2026-12-03', 'hire', 5, '2026-12-04', null, false], ['1', '2026-11-20', 'other', null, null, null, false]] as const).map(([number, date, kind, who, from, to, inTimesheet], i) => ({ id: `o${i}`, number, date, kind, employeeId: who === null ? null : `e${who}`, employee: who === null ? null : NAMES[who]!, department: who === null ? null : DEPTS[who % 3]!.name, from, to, inTimesheet, absence: inTimesheet ? 'Mehnat taʼtili' : null, body: 'Asos: xodimning arizasi.\nXodimga yillik asosiy mehnat taʼtili berilsin.', by: NAMES[0]!, title: i === 0 ? 'Yillik mehnat ta’tili berish to‘g‘risida' : '', templateId: null, signedDocumentId: i === 2 ? 'doc1' : null, cancelledAt: i === 1 ? iso(17, 10) : null })),
    }),
    // The first two employees have their details; the third answers late, the fourth not at all.
    orderTemplates: async () => ({ items: empty ? [] : labTemplates.slice() }),
    createTemplate: async (b: NewTemplate) => { const id = `t${Date.now()}${Math.random()}`; labTemplates.push({ ...b, id, updatedAt: iso(25, 10) }); return { id }; },
    updateTemplate: async (id: string, b: NewTemplate) => { labTemplates = labTemplates.map((x) => (x.id === id ? { ...x, ...b } : x)); return { id }; },
    deleteTemplate: async (id: string) => { labTemplates = labTemplates.filter((x) => x.id !== id); return { id }; },
    hrSettings: async () => ({ ...labHead, requiredDocs: ['passport', 'workbook'] }),
    putHrSettings: async (b: Letterhead) => { labHead = b; return b; },
    orderPerson: async (id: string): Promise<OrderPerson> => {
      const i = Number(id.slice(1));
      if (i === 2) await new Promise((r) => setTimeout(r, 3000));
      if (i === 3) throw new ApiError(500, '');
      const [firstName = '', lastName = ''] = NAMES[i]!.split(' ');
      return { employee: { id, name: NAMES[i]!, department: DEPTS[i % 3]!.name, hiredOn: '2024-03-01' }, details: i < 3 ? { lastName, firstName, middleName: '', birthDate: '1992-05-14', position: 'Yetakchi mutaxassis', passportNumber: 'AA 0000000', pinfl: '00000000000000', address: 'Namuna shahri, Namuna koʻchasi, 1-uy' } : null };
    },
    addSignedOrder: async () => 'doc2',
    signedOrder: async () => ({ blob: new Blob(['lab'], { type: 'text/plain' }), filename: 'buyruq.txt' }),
    swaps: async () => list([{ id: 'w1', requester: { id: 'e1', name: NAMES[1] }, partner: { id: 'e2', name: NAMES[2] }, requesterDay: '2026-12-24', partnerDay: '2026-12-27', reason: 'Toʻy', state: 'pending_manager', note: null, createdAt: iso(20, 10), mine: false, incoming: false, canDecide: true }]),
    records: async () => ({
      summary: empty ? { total: 0, onTime: 0, late: 0, outside: 0 } : { total: 412, onTime: 351, late: 61, outside: 18 },
      more: !empty,
      employees: NAMES.map((name, i) => ({ id: `e${i}`, name })),
      items: empty ? [] : Array.from({ length: 24 }, (_, i) => ({ id: `k${i}`, employeeId: `e${i % 10}`, name: NAMES[i % 10]!, at: iso(22 - Math.floor(i / 6), 8, 30 + i * 2), scheduleStatus: ['on_time', 'late', 'on_time', 'unscheduled'][i % 4]!, outsideZone: i % 7 === 3, zone: 'Bosh ofis', kiosk: i % 5 === 4 ? 'Qabulxona kioski' : null, distanceM: 12, hasPhoto: i % 6 !== 5 })),
    }),
    recordPhoto: async () => new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="320" height="240"><rect width="320" height="240" fill="#8aa"/><circle cx="160" cy="100" r="50" fill="#fdd"/><rect x="90" y="160" width="140" height="80" rx="40" fill="#456"/></svg>'], { type: 'image/svg+xml' }),
    swapColleagues: async () => list(NAMES.slice(1, 5).map((n, i) => ({ id: `e${i + 1}`, name: n }))),
  };
  return new Proxy({} as HrClient, {
    get: (_t, prop: string) => (fail ? async () => Promise.reject(new Error('lab: offline')) : (known[prop] ?? (async () => (prop.startsWith('list') ? { items: [] } : { ok: true })))),
  });
}

/** `came`: the person has checked in already. */
function fakeCheckin(came: boolean): CheckinClient {
  const me: CheckinMe = {
    isEmployee: true,
    employee: { id: 'e0', displayName: NAMES[1]!, remoteAllowed: false },
    settings: { faceRequired: true },
    today: { date: '2026-12-22', events: came ? [{ id: 'c1', at: iso(22, 8, 52), scheduleStatus: 'on_time', outsideZone: false }] : [], workday: { startMin: 540, endMin: 1080 }, plan: { start: iso(22, 9), end: iso(22, 18), off: false } },
    arrivedAt: came ? iso(22, 8, 52) : null,
    prompt: came ? null : 'in',
    canSkip: true,
  };
  return { me: async () => me, challenge: async () => Promise.reject(new Error('lab')), checkin: async () => Promise.reject(new Error('lab')) } as unknown as CheckinClient;
}

const ORGS: PlatformOrg[] = ['Namuna MChJ', 'Toshkent shahar Chilonzor tumani 145-sonli umumtaʼlim maktabi', 'ООО «Самаркандская текстильная компания»', 'IT Park'].map((name, i) => ({
  id: `o${i}`,
  slug: name.toLowerCase().replace(/[^a-z]+/g, '-').slice(0, 24) || `org-${i}`,
  name,
  createdAt: iso(1 + i * 3, 10),
  suspended: i === 3,
  suspendedAt: i === 3 ? iso(20, 10) : null,
  members: 12 + i * 40,
  plan: i === 0 ? 'max' : 'standard', admins: 1 + (i % 2),
}));
function patchPlatformApi(empty: boolean, fail: boolean) {
  const a = api as unknown as Record<string, unknown>;
  const no = async () => Promise.reject(new Error('lab: offline'));
  a.platformOrgs = fail ? no : async () => ({ items: empty ? [] : ORGS });
  a.platformToday = fail ? no : async () => ({ date: today.date, items: empty ? [] : ORGS.filter((o) => !o.suspended).map((o, i) => ({ slug: o.slug, name: o.name, totals: { ...counts, present: 31 - i * 9 }, departments: today.departments, lists: { ...today.lists, present: today.lists.present.slice(i * 3, i * 3 + 4), late: [], remote: [], absent: [], notArrived: [], onAbsence: [] } })) });
  a.platformOrg = fail ? no : async (_t: string, id: string): Promise<PlatformOrgDetail> => ({ ...ORGS.find((o) => o.id === id)!, adminList: [{ name: NAMES[0]!, email: 'alisher@namuna.uz', owner: true, disabled: false }, { name: NAMES[2]!, email: 'konstantin.belousov-kravchenko@example.test', owner: false, disabled: true }] });
  a.platformAccounts = fail ? no : async (_t: string, q: string) => {
    const items = (empty ? [] : NAMES).map((name, i) => ({ id: `p${i}`, name, email: `account${i + 1}@example.test`, createdAt: new Date(Date.UTC(2026, 11, 22 - i)).toISOString(), plan: i === 1 ? 'max' as const : 'standard' as const })).filter((x) => x.name.toLowerCase().includes(q.toLowerCase()));
    return { items, total: items.length };
  };
  a.platformOrgRequests = fail ? no : async () => ({
    waiting: empty ? 0 : 1,
    items: empty ? [] : [
      { id: 'q1', orgName: 'Namuna Savdo MChJ', name: NAMES[0]!, contact: '+998 90 123 45 67', employees: 45, plan: 'business' as const, createdAt: new Date(Date.UTC(2026, 11, 24)).toISOString(), handled: false },
      { id: 'q2', orgName: 'Konsalting guruhi', name: NAMES[1]!, contact: '@namuna_konsalting', employees: 320, plan: 'enterprise' as const, createdAt: new Date(Date.UTC(2026, 11, 20)).toISOString(), handled: true },
    ],
  });
  a.platformSetRequestHandled = async (_t: string, id: string, handled: boolean) => ({ id, handled });
  a.platformSetPlan = async (_t: string, id: string, plan: 'standard' | 'max') => ({ id, plan });
  a.platformCreateOrg = async () => ORGS[0];
  a.platformUpdateOrg = async (_t: string, id: string) => ORGS.find((o) => o.id === id);
}

function fakeKiosk(mode: string): KioskClient {
  const kiosk = { id: 'k1', name: 'Kirish eshigi (1-qavat)', zone: { id: 'z1', name: 'Bosh ofis' } };
  if (mode === 'pair') localStorage.removeItem('davra.kiosk.token');
  else localStorage.setItem('davra.kiosk.token', 'lab');
  return {
    pair: async () => ({ token: 'lab', kiosk }),
    me: async () => (mode === 'offline' ? Promise.reject(new TypeError('Failed to fetch')) : { kiosk }),
    challenge: async () => ({ id: 'c', items: ['front'], expiresAt: new Date(Date.now() + 60_000).toISOString() }),
    checkin: async () => ({ status: 'confirm', confirmationId: 'x', expiresAt: new Date(Date.now() + 60_000).toISOString(), candidates: [{ id: 'e1', name: NAMES[1]! }, { id: 'e2', name: NAMES[2]! }] }),
    confirm: async () => ({ status: 'ok', id: 'c1', at: new Date().toISOString(), scheduleStatus: 'on_time', employee: { name: NAMES[1]! } }),
  } as unknown as KioskClient;
}

const ROLES: Record<string, HrAccess> = {
  employee: { isEmployee: true, isManager: false, isAdmin: false, managedDepartments: [] },
  manager: { isEmployee: true, isManager: true, isAdmin: false, managedDepartments: [DEPTS[0]!] },
  admin: { isEmployee: false, isManager: false, isAdmin: true, managedDepartments: [] },
  all: { isEmployee: true, isManager: true, isAdmin: true, managedDepartments: DEPTS },
};

export default function AttendanceLab() {
  const q = useMemo(() => new URLSearchParams(location.search), []);
  useMemo(() => {
    const l = q.get('lang');
    const th = q.get('theme');
    if (isLang(l)) setPref('lang', l, { persist: false });
    if (isTheme(th)) setPref('theme', th, { persist: false });
  }, [q]);
  const { lang, theme: th } = usePrefs();
  const view = q.get('view') ?? 'hr';
  const empty = q.get('empty') === '1';
  const fail = q.get('fail') === '1';
  const hr = useMemo(() => fakeHr(empty, fail), [empty, fail]);
  // ?section=files&tab=e1 (complete), e2 (missing and expired), e3 (empty); a tab of the file: &tab=e1%23details, &tab=e1%23sheet.
  const files = useMemo(() => fakeFiles(NAMES, DEPTS.map((d) => d.name), empty, fail), [empty, fail]);
  const checkin = useMemo(() => fakeCheckin(q.get('came') === '1'), [q]);
  const admin = useMemo(() => {
    const c = fakeClient();
    if (!empty) return c;
    // A brand-new organisation: only its working hours are set.
    const none = async () => ({ items: [] });
    const over = <T extends object>(base: T, o: Record<string, unknown>) => new Proxy(base, { get: (x, k: string) => o[k] ?? (x as Record<string, unknown>)[k] });
    return over(c, { listDepartments: async () => [], attendance: over(c.attendance, { listZones: none, listEmployees: none, listKiosks: none, listAbsenceTypes: none }) });
  }, [empty]);
  const kiosk = useMemo(() => (view === 'kiosk' ? fakeKiosk(q.get('mode') ?? 'ready') : null), [view, q]);
  // ?owner=1: as the platform administrator sees it.
  const owner = q.get('owner') === '1';
  useMemo(() => (view === 'platform' || owner) && patchPlatformApi(empty, fail), [view, owner, empty, fail]);
  const [queries] = useState(() => {
    const c = createQueryClient();
    // There is no session here to load these with.
    c.setQueryData(['orgs'], [{ orgId: 'o0', slug: ORGS[0]!.slug, name: ORGS[0]!.name, role: 'org_admin', disabled: false, active: true }]);
    if (owner) c.setQueryData(['platform', 'orgs'], ORGS);
    return c;
  });
  // ?device=computer|android|iphone|update: what a device that cannot check in is told; the default is the Android app.
  const deps = useMemo(() => ({ ...realDeps, device: () => (q.get('device') ?? 'ready') as CheckinDevice }), [q]);
  const gateLayout = q.get('layout') === 'card' ? 'card' : q.get('layout') === 'screen' ? 'screen' : undefined;
  const role = ROLES[q.get('role') ?? 'all'] ?? ROLES.all!;
  return (
    <PlatformOwner.Provider value={owner}>
    <QueryClientProvider client={queries}>
      <ToastProvider dismissLabel={t(lang, 'uiDismiss')} regionLabel={t(lang, 'hToasts')}>
        {view === 'kiosk' && kiosk ? (
          <KioskPage client={kiosk} />
        ) : (
          // The signed-in screens inside the shell, as the app shows them.
          <AppShell lang={lang} onLang={(l) => setPref('lang', l, { persist: false })} theme={th} onTheme={(v) => setPref('theme', v, { persist: false })} relay={{ value: false, onChange: () => undefined }} current={view === 'platform' ? 'platform' : view === 'gate' ? 'home' : 'attendance'} isAdmin={role.isAdmin} access={role} pending={3} who={NAMES[0]!} whoId="u0" whoEmail="alisher@example.test" onSignOut={() => undefined} onNew={() => undefined}>
            {view === 'platform' ? (
              <PlatformConsole lang={lang} getToken={async () => 'lab'} />
            ) : view === 'gate' ? (
              <main className="home hm-main">
                <CheckinFirst client={checkin} lang={lang} layout={gateLayout} deps={deps} />
              </main>
            ) : (
              <HrPage lang={lang} access={role} hr={hr} checkin={checkin} adminClient={admin} filesClient={files} start={{ section: q.get('section') ?? '', tab: q.get('tab') ?? '' }} />
            )}
          </AppShell>
        )}
      </ToastProvider>
    </QueryClientProvider>
    </PlatformOwner.Provider>
  );
}
