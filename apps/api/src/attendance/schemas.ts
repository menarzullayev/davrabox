import { z } from 'zod';
import { noControl } from '../common/text.js';
import { isCidr } from './ip-allow.js';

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
export const absenceTypeSchema = z.object({ name, paid: z.boolean().default(true) }).strict();
export const settingsSchema = z
  .object({
    faceRequired: z.boolean(),
    photoRetentionDays: z.number().int().min(1).max(3650).nullable(),
    computerCheckin: z.boolean(),
    officeCidrs: z.array(z.string().trim().max(50).refine(isCidr, 'not a network like 203.0.113.0/24')).max(50),
  })
  .strict();


export const CHALLENGE_ITEMS = ['front', 'left', 'right', 'up'] as const;
export const MAX_CHECKIN_BODY_BYTES = 6 * 1024 * 1024;
export const MAX_FRAME_BYTES = 1_500_000;

// Base64 only; the decoded bytes are checked again (size, image type) by the service.
const frameList = z.array(z.string().min(100).max(Math.ceil((MAX_FRAME_BYTES * 4) / 3) + 4).regex(/^[A-Za-z0-9+/]+={0,2}$/)).min(2).max(4);

export const checkinSchema = z
  .object({
    kind: z.enum(['in', 'out']),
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
export const kioskCheckinSchema = z.object({ kind: z.enum(['in', 'out']), challengeId: uuid, frames: frameList }).strict();
export const kioskConfirmSchema = z.object({ confirmationId: uuid, employeeId: uuid, frames: frameList }).strict();
