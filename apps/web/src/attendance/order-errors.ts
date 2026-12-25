import { ApiError } from '../http';
import type { Lang } from '../i18n';
import { monthYearText } from '../ui/dates';
import { ot, type OrdKey } from './i18n-orders';

const ERRORS: Record<string, OrdKey> = { number_taken: 'errTaken', absence_overlap: 'errOverlap', own_request: 'errOwn', bad_dates: 'errDates', name_taken: 'errName', too_many: 'errMany' };
export function errorText(lang: Lang, e: unknown): string {
  const code = e instanceof ApiError ? e.code : undefined;
  const month = e instanceof ApiError ? /^(\d{4})-(\d{2})$/u.exec(String(e.extra?.month)) : null;
  if (code === 'month_closed' && month) return ot(lang, 'errClosed', { m: monthYearText(lang, new Date(Number(month[1]), Number(month[2]) - 1, 1)) });
  return ot(lang, (code && ERRORS[code]) || 'errFailed');
}

const SIGNED: Record<string, OrdKey> = { bad_type: 'signedType', infected: 'signedVirus', too_many: 'signedMany', too_large: 'signedBig' };
/** Why a signed scan was not taken. */
export function uploadErrorText(lang: Lang, e: unknown): string {
  if (e instanceof ApiError) return ot(lang, (e.code && SIGNED[e.code]) || (e.status === 413 ? 'signedBig' : e.status === 415 ? 'signedType' : e.status === 422 ? 'signedVirus' : 'signedErr'));
  return ot(lang, 'signedErr');
}
