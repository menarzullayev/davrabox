import { json, request, type HttpOptions } from '../http';
import { filenameFromDisposition } from '../admin/client';

function buildQuery(params: Record<string, string | undefined>): string {
  const parts = Object.entries(params).filter(([, v]) => v).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v!)}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

export type DayState = 'day_off' | 'unscheduled' | 'waiting' | 'absent' | 'late' | 'present';
export type RequestState = 'pending' | 'approved' | 'rejected' | 'withdrawn';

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
  lateMinutes: number;
  corrected: boolean;
  absence: { typeName: string | null; paid: boolean | null } | null;
  requests: Array<{ id: string; type: 'correction' | 'absence'; state: RequestState }>;
}
/** One arrival in the check-in log (GET /v1/attendance/records). */
export interface CheckinRecord {
  id: string;
  employeeId: string;
  name: string;
  at: string;
  scheduleStatus: string | null;
  outsideZone: boolean;
  zone: string | null;
  kiosk: string | null;
  distanceM: number | null;
  hasPhoto: boolean;
}
export interface RecordsPage {
  /** The month's numbers for the chosen filter; with the first page only. */
  summary?: { total: number; onTime: number; late: number; outside: number } | null;
  items: CheckinRecord[];
  more: boolean;
  /** On the first page only. */
  employees: Array<{ id: string; name: string }>;
}
export interface HrRequest {
  id: string;
  type: 'correction' | 'absence';
  absenceName: string | null;
  from: string;
  to: string;
  reason: string;
  state: RequestState;
  note: string | null;
  employee: { id: string; name: string };
  mine: boolean;
  canDecide: boolean;
  /** Their own unanswered request, or (administrators) an approved absence that no order holds. */
  canWithdraw?: boolean;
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
export type NewRequest = { type: 'correction'; at: string; reason: string } | { type: 'absence'; absenceTypeId: string; from: string; to: string; reason: string };
/** Where today's first check-in came from: a kiosk, a zone (phone or computer), outside every zone, or an approved correction. */
export interface CheckinSource {
  kind: 'kiosk' | 'zone' | 'remote' | 'correction';
  name: string | null;
}
export interface Person {
  employeeId: string;
  name: string;
  departmentId: string | null;
  /** The department's name (null without a department). */
  department?: string | null;
  firstIn: string | null;
  lateMinutes: number;
  /** Today's planned start (null without a working plan). */
  expectedAt?: string | null;
  source?: CheckinSource | null;
}
export type TodayListKey = 'present' | 'notArrived' | 'late' | 'absent' | 'remote';
export interface Counts {
  expected: number;
  present: number;
  late: number;
  absent: number;
  onAbsence: number;
  remote: number;
}
export interface TodayView {
  date: string;
  totals: Counts;
  departments: Array<Counts & { departmentId: string | null; name: string | null }>;
  lists: Record<TodayListKey, Person[]> & { onAbsence?: Person[] };
}
export interface Notice {
  id: string;
  kind: 'roster_change' | 'swap' | 'swap_request' | 'swap_refused';
  day: string;
}

// --- roster, shifts and swaps (phase 3) -------------------------------------------------------------------------
export type HolidayKind = 'holiday' | 'transferred_day_off' | 'working_day';
export interface PlanDay {
  date: string;
  source: 'override' | 'pattern' | 'weekly' | 'none';
  off: boolean;
  shiftTypeId: string | null;
  shiftName: string | null;
  start: string | null;
  end: string | null;
  plannedMinutes: number;
  isNight: boolean;
  holidayKind: HolidayKind | null;
  holidayWork: boolean;
}
export interface RosterEmployee {
  id: string;
  name: string;
  departmentId: string | null;
  published: boolean;
  days: PlanDay[];
}
export interface RosterGrid {
  month: string;
  departments: Array<{ id: string; name: string }>;
  published: boolean;
  publications: Array<{ departmentId: string | null; publishedAt: string }>;
  holidays: Array<{ day: string; name: string; kind: HolidayKind }>;
  employees: RosterEmployee[];
}
export interface ShiftType {
  id: string;
  name: string;
  start: string;
  end: string;
  breakMinutes: number;
  graceMinutes: number;
}
export type ShiftTypeInput = Omit<ShiftType, 'id'>;
export interface ShiftPattern {
  id: string;
  name: string;
  days: Array<string | null>;
}
export interface ShiftAssignment {
  id: string;
  employeeId: string;
  patternId: string;
  startDate: string;
  endDate: string | null;
}
export interface ShiftOverride {
  id: string;
  employeeId: string;
  day: string;
  shiftTypeId: string | null;
}
export interface Holiday {
  id: string;
  day: string;
  name: string;
  kind: HolidayKind;
}
export interface ShiftSettings {
  nightStart: string;
  nightEnd: string;
  checkinBeforeMin: number;
  checkinAfterMin: number;
}
export interface RosterFileError {
  row: number;
  col: number;
  code: string;
}
export type ImportResult = { applied: true; published?: boolean; changed: number; unchanged: number } | { applied: false; errors: RosterFileError[] };
export type SwapState = 'pending_partner' | 'pending_manager' | 'approved' | 'declined' | 'rejected' | 'cancelled' | 'expired';
export interface SwapShift {
  name: string;
  start: string;
  end: string;
}
export interface Swap {
  id: string;
  requester: { id: string; name: string };
  partner: { id: string; name: string };
  requesterDay: string;
  partnerDay: string;
  /** The shifts as they were when the swap was asked for; null for an old request. */
  requesterShift?: SwapShift | null;
  partnerShift?: SwapShift | null;
  reason: string;
  state: SwapState;
  note: string | null;
  createdAt: string;
  mine: boolean;
  incoming: boolean;
  canDecide: boolean;
}

/** The monthly timesheet as the on-screen grid (GET /v1/admin/attendance/timesheet?format=json); the files have the same data. */
export interface TimesheetRow {
  employee: string;
  department: string;
  /** One code per day: P, L, A, a 3-letter absence type, or "-" (day off or not scheduled). */
  cells: string[];
  /** The full name of the absence type by day of the month, for the days of an approved absence. */
  leaves?: Record<number, string>;
  workedDays: number;
  /** Scheduled hours of the days the person came. */
  workedHours: number;
  lateMinutes: number;
  absentDays: number;
  plannedHours: number;
  nightHours: number;
  holidayHours: number;
  leaveDays: number;
}
export interface TimesheetGrid {
  organization: string;
  departmentName: string | null;
  month: string;
  generatedAt: string;
  days: number[];
  rows: TimesheetRow[];
  departments: Array<{ id: string; name: string }>;
  /** When the month was closed: its numbers no longer change. */
  closedAt?: string | null;
}
export type TimesheetFile = 'xlsx' | 'pdf';

export type OrderKind = 'hire' | 'dismiss' | 'transfer' | 'leave' | 'trip' | 'reward' | 'reprimand' | 'other';
/** One HR order of the register (GET /v1/admin/attendance/orders). Dates are "YYYY-MM-DD". */
export interface HrOrder {
  id: string;
  number: string;
  date: string;
  kind: OrderKind;
  employeeId: string | null;
  employee: string | null;
  department: string | null;
  from: string | null;
  to: string | null;
  /** '' in orders written before titles, or without a template: the kind is the title then. */
  title: string;
  templateId: string | null;
  /** The newest signed scan kept for this order. */
  signedDocumentId: string | null;
  body: string;
  /** Its days are in the timesheet as this absence. */
  inTimesheet: boolean;
  absence: string | null;
  by: string | null;
  cancelledAt: string | null;
}
/** A text with places in braces that an order is composed from (order-places.ts). */
export interface OrderTemplate {
  id: string;
  kind: OrderKind;
  name: string;
  body: string;
  updatedAt: string;
}
export type NewTemplate = Pick<OrderTemplate, 'kind' | 'name' | 'body'>;
/** What stands at the head and the foot of an order; '' = not set. */
export interface Letterhead {
  fullName: string;
  city: string;
  address: string;
  tin: string;
  headName: string;
  headPosition: string;
}
export type HrSettings = Letterhead & { requiredDocs: string[] };
/** The part of an employee's file that fills an order (GET X/people-files/:id); the whole of it is in filesApi.ts. */
export interface OrderPerson {
  employee: { id: string; name: string; department: string | null; hiredOn: string | null };
  details: { lastName: string; firstName: string; middleName: string; birthDate: string; position: string; passportNumber: string; pinfl: string; address: string } | null;
}
export interface OrdersPage {
  organization: string;
  letterhead: Letterhead;
  nextNumber: string;
  employees: Array<{ id: string; name: string }>;
  absenceTypes: Array<{ id: string; name: string }>;
  items: HrOrder[];
}
export interface NewOrder {
  number: string;
  date: string;
  kind: OrderKind;
  employeeId: string | null;
  from: string | null;
  to: string | null;
  title: string;
  templateId: string | null;
  body: string;
  absenceTypeId: string | null;
}

/** The HR tab's calls (everything under /v1/attendance except check-in). */
export function createHrClient(getToken: () => Promise<string>, fetchFn?: HttpOptions['fetchFn']) {
  const o = { token: getToken, fetchFn };
  const P = '/v1/attendance';
  const X = '/v1/admin/attendance'; // administrators only
  return {
    access: () => json<HrAccess>(`${P}/access`, o),
    history: (month: string, employeeId?: string) => json<{ month: string; days: HistoryDay[] }>(`${P}/history${buildQuery({ month, employeeId })}`, o),
    records: (f: { month: string; employeeId?: string; before?: string }) => json<RecordsPage>(`${P}/records${buildQuery(f)}`, o),
    recordPhoto: async (id: string): Promise<Blob> => (await request(`${P}/records/${encodeURIComponent(id)}/photo`, o)).blob(),
    absenceTypes: () => json<{ items: Array<{ id: string; name: string; paid: boolean; tracksBalance?: boolean; unit?: LeaveUnit }> }>(`${P}/absence-types`, o),
    createRequest: (body: NewRequest) => json<{ id: string }>(`${P}/requests`, { ...o, method: 'POST', body }),
    requests: (state?: RequestState) => json<{ items: HrRequest[] }>(`${P}/requests${buildQuery({ state })}`, o),
    decide: (id: string, decision: 'approve' | 'reject', note: string) => json<{ id: string; state: RequestState }>(`${P}/requests/${encodeURIComponent(id)}/decision`, { ...o, method: 'POST', body: { decision, note } }),
    withdrawRequest: (id: string) => json<{ id: string; state: RequestState }>(`${P}/requests/${encodeURIComponent(id)}/withdraw`, { ...o, method: 'POST' }),
    today: (f: { departmentId?: string } = {}) => json<TodayView>(`${P}/today${buildQuery(f)}`, o),
    balances: () => json<MyBalances>(`${P}/balances`, o),
    previewBalance: (absenceTypeId: string, from: string, to: string) => json<BalancePreview>(`${P}/balances/preview${buildQuery({ absenceTypeId, from, to })}`, o),
    teamBalances: (departmentId?: string) => json<TeamBalances>(`${P}/balances/team${buildQuery({ departmentId })}`, o),
    ledger: (absenceTypeId: string, employeeId?: string) => json<{ items: LedgerEntry[] }>(`${P}/balances/ledger${buildQuery({ absenceTypeId, employeeId })}`, o),
    notices: () => json<{ items: Notice[] }>(`${P}/notices`, o),
    readNotice: (id: string) => json<{ ok: true }>(`${P}/notices/${encodeURIComponent(id)}/read`, { ...o, method: 'POST' }),
    // roster, shifts and swaps
    roster: (month: string, departmentId?: string) => json<RosterGrid>(`${P}/shifts/roster${buildQuery({ month, departmentId })}`, o),
    publish: (month: string, departmentId: string) => json<{ published: true }>(`${P}/shifts/roster/${encodeURIComponent(month)}/publish${buildQuery({ departmentId })}`, { ...o, method: 'POST' }),
    unpublish: (month: string, departmentId: string) => json<{ published: false }>(`${P}/shifts/roster/${encodeURIComponent(month)}/unpublish${buildQuery({ departmentId })}`, { ...o, method: 'POST' }),
    myPlan: (from: string, to: string) => json<{ from: string; to: string; days: PlanDay[] }>(`${P}/shifts/my-plan${buildQuery({ from, to })}`, o),
    shiftTypes: () => json<{ items: ShiftType[] }>(`${P}/shifts/types`, o),
    createShiftType: (b: ShiftTypeInput) => json<ShiftType>(`${P}/shifts/types`, { ...o, method: 'POST', body: b }),
    updateShiftType: (id: string, b: ShiftTypeInput) => json<ShiftType>(`${P}/shifts/types/${encodeURIComponent(id)}`, { ...o, method: 'PUT', body: b }),
    deleteShiftType: (id: string) => json<{ ok: true }>(`${P}/shifts/types/${encodeURIComponent(id)}`, { ...o, method: 'DELETE' }),
    patterns: () => json<{ items: ShiftPattern[] }>(`${P}/shifts/patterns`, o),
    createPattern: (b: Omit<ShiftPattern, 'id'>) => json<ShiftPattern>(`${P}/shifts/patterns`, { ...o, method: 'POST', body: b }),
    updatePattern: (id: string, b: Omit<ShiftPattern, 'id'>) => json<ShiftPattern>(`${P}/shifts/patterns/${encodeURIComponent(id)}`, { ...o, method: 'PUT', body: b }),
    deletePattern: (id: string) => json<{ ok: true }>(`${P}/shifts/patterns/${encodeURIComponent(id)}`, { ...o, method: 'DELETE' }),
    assignments: (employeeId: string) => json<{ items: ShiftAssignment[] }>(`${P}/shifts/assignments${buildQuery({ employeeId })}`, o),
    createAssignment: (b: { employeeId: string; patternId: string; startDate: string; endDate: string | null }) => json<ShiftAssignment>(`${P}/shifts/assignments`, { ...o, method: 'POST', body: b }),
    updateAssignment: (id: string, b: { patternId: string; startDate: string; endDate: string | null }) => json<ShiftAssignment>(`${P}/shifts/assignments/${encodeURIComponent(id)}`, { ...o, method: 'PUT', body: b }),
    deleteAssignment: (id: string) => json<{ ok: true }>(`${P}/shifts/assignments/${encodeURIComponent(id)}`, { ...o, method: 'DELETE' }),
    overrides: (month: string, employeeId: string) => json<{ items: ShiftOverride[] }>(`${P}/shifts/overrides${buildQuery({ month, employeeId })}`, o),
    setOverride: (b: { employeeId: string; day: string; shiftTypeId: string | null }) => json<ShiftOverride>(`${P}/shifts/overrides`, { ...o, method: 'PUT', body: b }),
    deleteOverride: (id: string) => json<{ ok: true }>(`${P}/shifts/overrides/${encodeURIComponent(id)}`, { ...o, method: 'DELETE' }),
    holidays: (year: number) => json<{ items: Holiday[] }>(`${P}/shifts/holidays${buildQuery({ year: String(year) })}`, o),
    createHoliday: (b: Omit<Holiday, 'id'>) => json<Holiday>(`${P}/shifts/holidays`, { ...o, method: 'POST', body: b }),
    updateHoliday: (id: string, b: Omit<Holiday, 'id'>) => json<Holiday>(`${P}/shifts/holidays/${encodeURIComponent(id)}`, { ...o, method: 'PUT', body: b }),
    deleteHoliday: (id: string) => json<{ ok: true }>(`${P}/shifts/holidays/${encodeURIComponent(id)}`, { ...o, method: 'DELETE' }),
    shiftSettings: () => json<ShiftSettings>(`${P}/shifts/settings`, o),
    putShiftSettings: (b: ShiftSettings) => json<ShiftSettings>(`${P}/shifts/settings`, { ...o, method: 'PUT', body: b }),
    /** The month grid as an .xlsx template; fetched with the token so the Authorization header is sent. */
    async exportRoster(month: string, departmentId: string): Promise<{ blob: Blob; filename: string }> {
      const res = await request(`${P}/shifts/roster-export${buildQuery({ month, departmentId })}`, o);
      return { blob: await res.blob(), filename: filenameFromDisposition(res.headers.get('Content-Disposition'), `roster-${month}.xlsx`) };
    },
    importRoster: (month: string, departmentId: string, file: Blob) => json<ImportResult>(`${P}/shifts/roster-import${buildQuery({ month, departmentId })}`, { ...o, method: 'POST', raw: file }),
    // the monthly timesheet (org admins): the grid on screen and the files, headers in the requester's language
    timesheet: (month: string, departmentId?: string) => json<TimesheetGrid>(`/v1/admin/attendance/timesheet${buildQuery({ month, format: 'json', departmentId })}`, o),
    closeMonth: (month: string) => json<{ closedAt: string }>(`/v1/admin/attendance/timesheet/${month}/close`, { ...o, method: 'POST' }),
    reopenMonth: (month: string) => json<{ closedAt: null }>(`/v1/admin/attendance/timesheet/${month}/close`, { ...o, method: 'DELETE' }),
    async exportTimesheet(month: string, format: TimesheetFile, lang: string, departmentId?: string): Promise<{ blob: Blob; filename: string }> {
      const res = await request(`/v1/admin/attendance/timesheet${buildQuery({ month, format, lang, departmentId })}`, o);
      return { blob: await res.blob(), filename: filenameFromDisposition(res.headers.get('Content-Disposition'), `timesheet-${month}.${format}`) };
    },
    orders: (year: number) => json<OrdersPage>(`/v1/admin/attendance/orders${buildQuery({ year: String(year) })}`, o),
    createOrder: (body: NewOrder) => json<{ id: string }>('/v1/admin/attendance/orders', { ...o, method: 'POST', body }),
    cancelOrder: (id: string) => json<{ id: string }>(`/v1/admin/attendance/orders/${encodeURIComponent(id)}/cancel`, { ...o, method: 'POST' }),
    orderTemplates: () => json<{ items: OrderTemplate[] }>(`${X}/order-templates`, o),
    createTemplate: (body: NewTemplate) => json<{ id: string }>(`${X}/order-templates`, { ...o, method: 'POST', body }),
    updateTemplate: (id: string, body: NewTemplate) => json<{ id: string }>(`${X}/order-templates/${encodeURIComponent(id)}`, { ...o, method: 'PUT', body }),
    deleteTemplate: (id: string) => json<{ id: string }>(`${X}/order-templates/${encodeURIComponent(id)}`, { ...o, method: 'DELETE' }),
    hrSettings: () => json<HrSettings>(`${X}/hr-settings`, o),
    putHrSettings: (body: HrSettings) => json<unknown>(`${X}/hr-settings`, { ...o, method: 'PUT', body }),
    /** An order can be written without these details, so a slow answer is given up. */
    orderPerson: (employeeId: string) => json<OrderPerson>(`${X}/people-files/${encodeURIComponent(employeeId)}`, { ...o, timeoutMs: 10_000 }),
    /** Keeps a scan of the signed order with the employee's documents. One that could not be tied to the order is taken away again. */
    async addSignedOrder(employeeId: string, orderId: string, file: File): Promise<string> {
      const docs = `${X}/people-files/${encodeURIComponent(employeeId)}/documents`;
      const { id } = await json<{ id: string }>(`${docs}?kind=signedOrder`, { ...o, method: 'PUT', raw: file, headers: { 'X-File-Name': encodeURIComponent(file.name) } });
      const one = `${docs}/${encodeURIComponent(id)}`;
      try {
        await json<unknown>(one, { ...o, method: 'PATCH', body: { orderId } });
      } catch (e) {
        await json<unknown>(one, { ...o, method: 'DELETE' }).catch(() => undefined);
        throw e;
      }
      return id;
    },
    async signedOrder(employeeId: string, documentId: string, fallback: string): Promise<{ blob: Blob; filename: string }> {
      const res = await request(`${X}/people-files/${encodeURIComponent(employeeId)}/documents/${encodeURIComponent(documentId)}`, o);
      return { blob: await res.blob(), filename: filenameFromDisposition(res.headers.get('Content-Disposition'), fallback) };
    },
    swaps: () => json<{ items: Swap[] }>(`${P}/swaps`, o),
    swapColleagues: () => json<{ items: Array<{ id: string; name: string }> }>(`${P}/swaps/colleagues`, o),
    createSwap: (b: { partnerId: string; requesterDay: string; partnerDay: string; reason: string }) => json<{ id: string }>(`${P}/swaps`, { ...o, method: 'POST', body: b }),
    answerSwap: (id: string, decision: 'accept' | 'decline') => json<{ state: SwapState }>(`${P}/swaps/${encodeURIComponent(id)}/partner`, { ...o, method: 'POST', body: { decision } }),
    cancelSwap: (id: string) => json<{ state: SwapState }>(`${P}/swaps/${encodeURIComponent(id)}/cancel`, { ...o, method: 'POST' }),
    decideSwap: (id: string, decision: 'approve' | 'reject', note: string) => json<{ state: SwapState }>(`${P}/swaps/${encodeURIComponent(id)}/decision`, { ...o, method: 'POST', body: { decision, note } }),
  };
}
export type HrClient = ReturnType<typeof createHrClient>;
