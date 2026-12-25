// English strings of i18n-privacy.ts, loaded only when that language is chosen (see loadLang in i18n.ts).
import type { privacyUz } from './i18n-privacy';

export const privacyEn: Record<keyof typeof privacyUz, string> = {
  privLegalNav: 'Legal',
  privLinkPrivacy: 'Privacy',
  privLinkTerms: 'Terms',
  privBackHome: 'SamMeet home',
  privToc: 'Contents',
  admPrivacy: 'Privacy',
  admPrivIntro:
    'Download a person’s data as a file, or erase their account for good. The same actions are in Admin panel → Employees.',
  admPrivExport: 'Export data',
  admPrivErase: 'Erase',
  admPrivErased: 'Erased',
  admPrivExportDone: 'Data of {name} downloaded',
  admPrivEraseTitle: 'Erase the account of {name}',
  admPrivEraseBody:
    'The name and email address are anonymised, the sign-in account is deleted, the files and recordings the person uploaded are deleted, the calendar connection is removed and their API keys are revoked. This cannot be undone.',
  admPrivEraseType: 'To confirm, type the email address of this account ({email})',
  admPrivEraseGo: 'Erase permanently',
  admPrivEraseDone: '{name} was erased',
  admPrivErrMismatch: 'The address you typed does not match the account',
  admPrivErrConflict: 'Cannot erase: this is the last organisation admin, or a recording they started is still running',
  admPrivErrUpstream: 'The sign-in service or storage is temporarily unavailable. The request is saved and will be finished automatically; you can also try again',
  admPrivErrGone: 'This account has already been erased',
};
