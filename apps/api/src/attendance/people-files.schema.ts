import { z } from 'zod';
import { noControl } from '../common/text.js';
import { DOC_KINDS } from './hr-settings.service.js';

/** Line breaks are allowed (lists of awards, addresses), other control characters are not. */
const text = (max: number) => z.string().trim().max(max).refine((s) => noControl(s.replace(/[\r\n\t]/g, ' ')));
const s = text(300);
const isDate = (d: string) => /^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);
const date = z.string().refine((d) => d === '' || isDate(d), 'not a date');

/** The personal details of an employee. Every key is required, so that an old page cannot blank what it does not know; '' = empty. */
export const detailsSchema = z
  .object({
    lastName: s, firstName: s, middleName: s, birthDate: date, birthPlace: s, gender: z.enum(['', 'm', 'f']), nationality: s, citizenship: s,
    partyMembership: s, position: s, education: s, graduated: s, speciality: s, degree: s, academicTitle: s, languages: s, awards: s, elected: s, militaryService: s,
    passportNumber: s, passportIssuedBy: s, passportIssuedOn: date, passportExpiresOn: date, pinfl: s, tin: s, address: s, livingAddress: s, phone: s, phone2: s, personalEmail: s, maritalStatus: s,
    bankAccount: s, note: text(4000),
    work: z.array(z.object({ from: s, to: s, place: s }).strict()).max(60),
    relatives: z.array(z.object({ relation: s, fullName: s, birth: s, job: s, address: s }).strict()).max(40),
  })
  .strict();
export type Details = z.output<typeof detailsSchema>;

export const saveDetailsSchema = z.object({ version: z.number().int().min(0), details: detailsSchema }).strict();

const optionalDate = date.nullable().transform((d) => d || null);
export const documentPatchSchema = z
  .object({ title: s, number: s, issuedOn: optionalDate, expiresOn: optionalDate, orderId: z.string().uuid().nullable(), kind: z.enum(DOC_KINDS) })
  .partial()
  .strict();
export type DocumentPatch = z.output<typeof documentPatchSchema>;
