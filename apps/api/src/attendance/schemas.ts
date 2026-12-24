import { z } from 'zod';
import { isCalendarDate } from '../admin/employees.js';
import { noControl } from '../common/text.js';

const uuid = z.string().uuid();
const name = z.string().trim().min(1).max(80).refine(noControl);
const hhmm = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/);

// Every employee is a member with an account (decision 166): a body with a name and no userId is refused by .strict() and the required userId.
export const employeeCreateSchema = z
  .object({
    userId: uuid,
    departmentId: uuid.nullable().optional(),
    scheduleId: uuid.nullable().optional(),
    remoteAllowed: z.boolean().optional(),
  })
  .strict();

export const employeeUpdateSchema = z
  .object({
    departmentId: uuid.nullable().optional(),
    scheduleId: uuid.nullable().optional(),
    remoteAllowed: z.boolean().optional(),
    active: z.boolean().optional(),
    /** The last working day of somebody who left (inactive, or their account is blocked). */
    endedOn: z.string().refine(isCalendarDate, 'endedOn must be a date YYYY-MM-DD').optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'empty update');

export const consentSchema = z.object({ consentVersion: z.string().trim().min(1).max(40).refine(noControl) }).strict();

export const zoneSchema = z
  .object({
    name,
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    radiusM: z.number().int().min(20).max(5000),
  })
  .strict();

export const scheduleSchema = z
  .object({
    name,
    weekly: z.record(z.string().regex(/^[1-7]$/), z.object({ start: hhmm, end: hhmm }).strict().refine((d) => d.start < d.end, 'start must be before end')),
    lunchStart: hhmm.nullable().optional(),
    lunchEnd: hhmm.nullable().optional(),
    graceMinutes: z.number().int().min(0).max(240).default(0),
  })
  .strict()
  .refine((v) => Object.keys(v.weekly).length > 0, 'at least one working day')
  .refine((v) => Boolean(v.lunchStart) === Boolean(v.lunchEnd) && (!v.lunchStart || v.lunchStart < v.lunchEnd!), 'lunch needs a start before its end');

export const departmentScheduleSchema = z.object({ scheduleId: uuid.nullable() }).strict();
const dayCount = z.number().min(0).max(366).refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'at most two decimals');
// The balance rule is optional: an update that leaves a field out keeps it (carryOverCap null = unlimited, 0 = none).
export const absenceTypeSchema = z
  .object({
    name,
    paid: z.boolean().default(true),
    tracksBalance: z.boolean().optional(),
    quotaDays: dayCount.optional(),
    unit: z.enum(['calendar', 'working']).optional(),
    accrual: z.enum(['monthly', 'upfront']).optional(),
    carryOverCap: dayCount.nullable().optional(),
  })
  .strict();
/** Check-in photos are always temporary: this long when the organization has not chosen a period (they would fill the server). */
export const DEFAULT_PHOTO_RETENTION_DAYS = 365;

export const settingsSchema = z
  .object({
    faceRequired: z.boolean(),
    /** null (older clients: "keep for ever") means the default, DEFAULT_PHOTO_RETENTION_DAYS. */
    photoRetentionDays: z.number().int().min(1).max(3650).nullable(),
    // Computer check-in was removed on 2026-12-23; a page opened before the update still sends these. Ignored.
    computerCheckin: z.unknown().optional(),
    officeCidrs: z.unknown().optional(),
  })
  .strict();


// 'up' is left out of the issued challenges (2026-12-22): the head-up pose has not been measured on real faces (the public test set
// has no such views and a synthetic one fools neither detector), while front/left/right were checked on 102 real people on both
// the server (apps/face bench) and the on-device guidance. The face service and the web still understand 'up'.
export const CHALLENGE_ITEMS = ['front', 'left', 'right'] as const;
export const MAX_CHECKIN_BODY_BYTES = 6 * 1024 * 1024;
export const MAX_FRAME_BYTES = 1_500_000;

// Base64 only; the decoded bytes are checked again (size, image type) by the service.
const frameList = z.array(z.string().min(100).max(Math.ceil((MAX_FRAME_BYTES * 4) / 3) + 4).regex(/^[A-Za-z0-9+/]+={0,2}$/)).min(2).max(4);

export const checkinSchema = z
  .object({
    /** Only arrivals are recorded; a page opened before 2026-12-23 may still send the kind. */
    kind: z.literal('in').optional(),
    challengeId: uuid,
    frames: frameList,
    location: z
      .object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        accuracy_m: z.number().min(0).max(1_000_000),
        mock: z.boolean().nullable(),
        source: z.enum(['android', 'browser', 'desktop']),
      })
      .strict(),
    device: z.string().trim().max(300).refine(noControl).optional(),
  })
  .strict();

export const kioskCreateSchema = z.object({ name, zoneId: uuid }).strict();
export const kioskPairSchema = z.object({ code: z.string().trim().min(6).max(20) }).strict();
export const kioskCheckinSchema = z.object({ kind: z.literal('in').optional(), challengeId: uuid, frames: frameList }).strict();
export const kioskConfirmSchema = z.object({ confirmationId: uuid, employeeId: uuid, frames: frameList }).strict();

// --- shifts (phase 3) ------------------------------------------------------------------------------------------

const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'not a date');
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const hmMin = (s: string): number => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));

export const shiftTypeSchema = z
  .object({ name, start: hhmm, end: hhmm, breakMinutes: z.number().int().min(0).max(600).default(0), graceMinutes: z.number().int().min(0).max(240).default(0) })
  .strict()
  .refine((v) => {
    const a = hmMin(v.start);
    const b = hmMin(v.end);
    return v.breakMinutes < (a === b ? 1440 : b > a ? b - a : 1440 - a + b);
  }, 'the break must be shorter than the shift');

export const shiftPatternSchema = z.object({ name, days: z.array(uuid.nullable()).min(1).max(62) }).strict();
export const shiftAssignmentSchema = z
  .object({ employeeId: uuid, patternId: uuid, startDate: ymd, endDate: ymd.nullable().default(null) })
  .strict()
  .refine((v) => v.endDate === null || v.endDate >= v.startDate, 'the end date is before the start date');
export const shiftAssignmentUpdateSchema = z
  .object({ patternId: uuid, startDate: ymd, endDate: ymd.nullable().default(null) })
  .strict()
  .refine((v) => v.endDate === null || v.endDate >= v.startDate, 'the end date is before the start date');
export const shiftOverrideSchema = z.object({ employeeId: uuid, day: ymd, shiftTypeId: uuid.nullable() }).strict();
export const holidaySchema = z.object({ day: ymd, name: z.string().trim().min(1).max(120).refine(noControl), kind: z.enum(['holiday', 'transferred_day_off', 'working_day']) }).strict();
export const shiftSettingsSchema = z
  .object({ nightStart: hhmm, nightEnd: hhmm, checkinBeforeMin: z.number().int().min(0).max(720), checkinAfterMin: z.number().int().min(0).max(720) })
  .strict();
export const shiftQuerySchemas = {
  month: z.object({ month: monthSchema, departmentId: uuid.optional() }).strict(),
  pub: z.object({ departmentId: z.union([uuid, z.literal('all')]).optional() }).strict(),
  optMonth: z.object({ month: monthSchema.optional(), employeeId: uuid.optional() }).strict(),
  year: z.object({ year: z.coerce.number().int().min(2000).max(2100) }).strict(),
  range: z.object({ from: ymd, to: ymd }).strict().refine((v) => v.to >= v.from && (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 92, 'range of at most 93 days'),
};

// --- roster Excel import and shift swaps (phase 3, wave 2) --------------------------------------------------------

export const rosterImportQuery = z.object({ month: monthSchema, departmentId: uuid }).strict();
export const swapCreateSchema = z
  .object({ partnerId: uuid, requesterDay: ymd, partnerDay: ymd, reason: z.string().trim().max(500).refine(noControl).default('') })
  .strict();
export const swapPartnerSchema = z.object({ decision: z.enum(['accept', 'decline']) }).strict();
export const swapDecisionSchema = z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(500).refine(noControl).default('') }).strict();
