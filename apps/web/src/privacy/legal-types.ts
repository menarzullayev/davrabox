import { CONTACT_EMAIL } from '../brand/contact';
import type { Lang } from '../i18n';

export interface LegalSection {
  id: string;
  heading: string;
  paragraphs?: string[];
  items?: string[];
}

export interface LegalDoc {
  title: string;
  /** Date of the last update, in the reader's language. */
  updated: string;
  sections: LegalSection[];
}

export type LegalTexts = Record<Lang, LegalDoc>;

/** Contact address of the privacy and terms pages: the same mailbox as everywhere else (decided 2026-12-23). */
export const PRIVACY_CONTACT = CONTACT_EMAIL;
