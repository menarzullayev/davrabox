import { ApiError } from '../http';
import type { Key } from '../i18n';
import { weakPassword } from '../landing/passwordRules';

// Pure parts of the "Xodim qo'shish" form (EmployeeDialog.tsx): the same rules as the API (apps/api/src/admin/employees.ts),
// checked before anything is sent, a CSPRNG password generator and the mapping of the API's refusal codes to messages.

export const LOGIN_RE = /^[a-z0-9._-]{3,32}$/;
export const MAX_PHOTOS = 5;
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface EmployeeValues {
  firstName: string;
  lastName: string;
  login: string;
  email: string;
  password: string;
  consent: boolean;
}

export type EmployeeField = 'firstName' | 'lastName' | 'login' | 'email' | 'password' | 'photos' | 'consent';
export type FieldErrors = Partial<Record<EmployeeField, Key>>;

/**
 * Field errors of the form. `create`: everything is required (password, at least one photo, consent). `edit`: the password is
 * optional (empty = keep it), photos are optional (any = replace all), consent is needed only with new photos. `external`: like
 * `edit` for an account from elsewhere, whose sign-in is not part of the form and whose name may be one word.
 */
export function validateEmployee(v: EmployeeValues, photos: number, mode: 'create' | 'edit' | 'external'): FieldErrors {
  const e: FieldErrors = {};
  if (!v.firstName.trim()) e.firstName = 'empRequired';
  if (mode !== 'external' && !v.lastName.trim()) e.lastName = 'empRequired';
  if (mode !== 'external' && !LOGIN_RE.test(v.login.trim())) e.login = 'empLoginRule';
  const email = v.email.trim();
  if (email && (!EMAIL_RE.test(email) || email.length > 254)) e.email = 'empEmailBad';
  if (mode === 'create' || v.password !== '') {
    const pw = v.password;
    if (pw.length < 12) e.password = 'empPasswordShort';
    else if (pw.length > 128) e.password = 'empPasswordLong';
    else if (pw.toLowerCase() === v.login.trim().toLowerCase() || (email && pw.toLowerCase() === email.toLowerCase())) e.password = 'empPasswordSame';
    else if (weakPassword(pw)) e.password = 'empPasswordWeak';
  }
  if (mode === 'create' && photos < 1) e.photos = 'empPhotoRequired';
  if (photos > MAX_PHOTOS) e.photos = 'empPhotoTooMany';
  if (photos > 0 && !v.consent) e.consent = 'empConsentNeeded';
  return e;
}

/** A JPEG or PNG of at most 5 MB (the server checks the bytes again). */
/** Today's date "YYYY-MM-DD" on the office clock (Asia/Tashkent, the attendance zone): the default start date of a new employee. */
export function attendanceToday(now: Date = new Date()): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

export function acceptablePhoto(f: Blob): boolean {
  return (f.type === 'image/jpeg' || f.type === 'image/png') && f.size > 0 && f.size <= MAX_PHOTO_BYTES;
}

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const DIGIT = '23456789';
const SYMBOL = '-_.!#%';

/** 16 characters from the browser's CSPRNG, at least one of every class, no look-alike characters (I, l, O, 0, 1). */
export function generatePassword(rand: (n: number) => number = cryptoInt): string {
  const pick = (set: string) => set[rand(set.length)]!;
  const all = UPPER + LOWER + DIGIT + SYMBOL;
  for (;;) {
    const chars = [pick(UPPER), pick(LOWER), pick(DIGIT), pick(SYMBOL)];
    while (chars.length < 16) chars.push(pick(all));
    for (let i = chars.length - 1; i > 0; i--) {
      const j = rand(i + 1);
      [chars[i], chars[j]] = [chars[j]!, chars[i]!];
    }
    const pw = chars.join('');
    if (!weakPassword(pw)) return pw;
  }
}

/** Uniform integer in [0, n) by rejection sampling over crypto.getRandomValues. */
function cryptoInt(n: number): number {
  const max = Math.floor(0x1_0000_0000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0]! < max) return buf[0]! % n;
  }
}

/** The message for a refused save, with the photo number when the server named one ("photo #2 refused: no_face"). */
export function employeeError(e: unknown): { key: Key; n?: number; field?: EmployeeField } | null {
  if (!(e instanceof ApiError)) return null;
  const n = Number(/#(\d+)/.exec(e.detail)?.[1] ?? '') || undefined;
  switch (e.code) {
    case 'login_taken':
      return { key: 'empErrLoginTaken', field: 'login' };
    case 'email_taken':
      return { key: 'empErrEmailTaken', field: 'email' };
    case 'invalid_email':
      return { key: 'empEmailBad', field: 'email' };
    case 'weak_password':
      return { key: 'empErrWeak', field: 'password' };
    case 'invalid_input':
      return { key: 'empErrInvalid' };
    case 'photo_required':
      return { key: 'empPhotoRequired', field: 'photos' };
    case 'too_many_photos':
      return { key: 'empPhotoTooMany', field: 'photos' };
    case 'consent_required':
      return { key: 'empConsentNeeded', field: 'consent' };
    case 'photo_no_face':
      return { key: 'empErrPhotoNoFace', n, field: 'photos' };
    case 'photo_many_faces':
      return { key: 'empErrPhotoManyFaces', n, field: 'photos' };
    case 'photo_low_quality':
      return { key: 'empErrPhotoLowQuality', n, field: 'photos' };
    case 'photo_invalid':
      return { key: 'empErrPhotoInvalid', n, field: 'photos' };
    case 'face_unavailable':
      return { key: 'empErrFace' };
    case 'partial_identity':
      return { key: 'empErrPartialIdentity' };
    case 'partial_password':
      return { key: 'empErrPartialPassword' };
    case 'owner_protected':
      return { key: 'empErrOwner' };
    case 'admin_protected':
      return { key: 'empErrAdmin' };
    case 'shared_account':
      return { key: 'empErrShared' };
    case 'no_account':
      return { key: 'empErrNoAccount' };
    case 'seat_limit':
      return { key: 'empErrSeats' };
    case 'empty_update':
      return { key: 'empNothing' };
    default:
      return null;
  }
}
