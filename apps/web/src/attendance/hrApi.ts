import { json, type HttpOptions } from '../http';

function buildQuery(params: Record<string, string | undefined>): string {
  const parts = Object.entries(params).filter(([, v]) => v).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v!)}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

export type DayState = 'day_off' | 'unscheduled' | 'absent' | 'unclosed' | 'late' | 'left_early' | 'present' | 'in_progress';
export type RequestState = 'pending' | 'approved' | 'rejected';

export interface HrAccess {
  isEmployee: boolean;
  isManager: boolean;
  isAdmin: boolean;
  managedDepartments: Array<{ id: string; name: string }>;
}
export interface HistoryDay {
  date: string;
  state: DayState;
  firstIn: string | null;
  lastOut: string | null;
  workedMinutes: number;
  lateMinutes: number;
  corrected: boolean;
  absence: { typeName: string | null; paid: boolean | null } | null;
  requests: Array<{ id: string; type: 'correction' | 'absence'; state: RequestState }>;
}
export interface HrRequest {
  id: string;
  type: 'correction' | 'absence';
  correctionKind: 'in' | 'out' | null;
  absenceName: string | null;
  from: string;
  to: string;
  reason: string;
  state: RequestState;
  note: string | null;
  employee: { id: string; name: string };
  mine: boolean;
  canDecide: boolean;
  /** Pending absence request of a type that keeps a balance: its days, the balance now and the days beyond it (0 = fits). */
  balance?: { typeId: string; unit: LeaveUnit; days: number; balance: number; over: number } | null;
}
export type LeaveUnit = 'calendar' | 'working';
export interface BalanceType {
  typeId: string;
  name: string;
  unit: LeaveUnit;
  accrual: 'monthly' | 'upfront';
  quotaDays: number;
  carryOverCap: number | null;
}
export interface BalanceLine {
  typeId: string;
  balance: number;
  carriedIn: number;
  accrued: number;
  adjusted: number;
  used: number;
  pending: number;
}
export interface MyBalances {
  year: number;
  types: BalanceType[];
  balances: BalanceLine[];
}
export interface TeamBalances {
  year: number;
  types: BalanceType[];
  items: Array<{ employeeId: string; name: string; departmentId: string | null; hiredOn: string | null; balances: BalanceLine[] }>;
}
export type BalancePreview = { tracked: false } | { tracked: true; unit: LeaveUnit; days: number; balance: number; pending: number; over: number };
export interface LedgerEntry {
  id: string;
  kind: 'accrual' | 'deduction' | 'adjustment' | 'expiry';
  days: number;
  year: number;
  period: string | null;
  requestId: string | null;
  note: string | null;
  by: string | null;
  createdAt: string;
}
export type NewRequest = { type: 'correction'; kind: 'in' | 'out'; at: string; reason: string } | { type: 'absence'; absenceTypeId: string; from: string; to: string; reason: string };
export interface Person {
  employeeId: string;
  name: string;
  departmentId: string | null;
  firstIn: string | null;
  lateMinutes: number;
}
export interface Counts {
  expected: number;
  present: number;
  late: number;
  absent: number;
  onAbsence: number;
  remote: number;
  unclosed: number;
}
export interface TodayView {
  date: string;
  totals: Counts;
  departments: Array<Counts & { departmentId: string | null; name: string | null }>;
  lists: Record<'present' | 'late' | 'absent' | 'remote' | 'unclosed', Person[]>;
}
export interface Notice {
  id: string;
  kind: 'unclosed';
  day: string;
}

/** The HR tab's calls (everything under /v1/attendance except check-in). */
export function createHrClient(getToken: () => Promise<string>, fetchFn?: HttpOptions['fetchFn']) {
  const o = { token: getToken, fetchFn };
  const P = '/v1/attendance';
  return {
    access: () => json<HrAccess>(`${P}/access`, o),
    history: (month: string, employeeId?: string) => json<{ month: string; days: HistoryDay[] }>(`${P}/history${buildQuery({ month, employeeId })}`, o),
    absenceTypes: () => json<{ items: Array<{ id: string; name: string; paid: boolean; tracksBalance?: boolean; unit?: LeaveUnit }> }>(`${P}/absence-types`, o),
    createRequest: (body: NewRequest) => json<{ id: string }>(`${P}/requests`, { ...o, method: 'POST', body }),
    requests: (state?: RequestState) => json<{ items: HrRequest[] }>(`${P}/requests${buildQuery({ state })}`, o),
    decide: (id: string, decision: 'approve' | 'reject', note: string) => json<{ id: string; state: RequestState }>(`${P}/requests/${encodeURIComponent(id)}/decision`, { ...o, method: 'POST', body: { decision, note } }),
    today: (f: { departmentId?: string } = {}) => json<TodayView>(`${P}/today${buildQuery(f)}`, o),
    balances: () => json<MyBalances>(`${P}/balances`, o),
    previewBalance: (absenceTypeId: string, from: string, to: string) => json<BalancePreview>(`${P}/balances/preview${buildQuery({ absenceTypeId, from, to })}`, o),
    teamBalances: (departmentId?: string) => json<TeamBalances>(`${P}/balances/team${buildQuery({ departmentId })}`, o),
    ledger: (absenceTypeId: string, employeeId?: string) => json<{ items: LedgerEntry[] }>(`${P}/balances/ledger${buildQuery({ absenceTypeId, employeeId })}`, o),
    notices: () => json<{ items: Notice[] }>(`${P}/notices`, o),
    readNotice: (id: string) => json<{ ok: true }>(`${P}/notices/${encodeURIComponent(id)}/read`, { ...o, method: 'POST' }),
  };
}
export type HrClient = ReturnType<typeof createHrClient>;
