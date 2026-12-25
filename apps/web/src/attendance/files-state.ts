import type { DetailKey, Details, DocKind, PeopleFilesItem } from './filesApi';

// What the list and the employee's page say about documents: one place, so that the numbers, the rows and the badges agree.
export const SOON_DAYS = 30;
export type Expiry = 'ok' | 'soon' | 'expired';

const plus = (ymd: string, days: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
/** A document is good through its last day. */
export const expiryOf = (date: string, today: string): Expiry => (date < today ? 'expired' : date <= plus(today, SOON_DAYS) ? 'soon' : 'ok');

/** Several of these are separate documents; of every other kind a later one takes the place of the earlier. */
const SEPARATE: readonly DocKind[] = ['certificate', 'other'];
export interface Due {
  kind: DocKind;
  date: string;
  state: Expiry;
}
/** The expiry dates that matter, nearest first: an old passport does not count once a newer one is stored. */
export function duesOf(documents: ReadonlyArray<{ kind: DocKind; expiresOn: string | null }>, today: string): Due[] {
  const last = new Map<DocKind, string>();
  const out: Due[] = [];
  for (const { kind, expiresOn } of documents) {
    if (!expiresOn) continue;
    if (SEPARATE.includes(kind)) out.push({ kind, date: expiresOn, state: expiryOf(expiresOn, today) });
    else if (expiresOn > (last.get(kind) ?? '')) last.set(kind, expiresOn);
  }
  for (const [kind, date] of last) out.push({ kind, date, state: expiryOf(date, today) });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export interface FileRow extends PeopleFilesItem {
  missing: DocKind[];
  dues: Due[];
  /** Every required document is there and none of them is out of date. */
  complete: boolean;
}
export function fileRows(items: PeopleFilesItem[], requiredDocs: DocKind[], today: string): FileRow[] {
  const required = requiredDocs.filter((k: DocKind): boolean => k !== 'signedOrder'); // the list does not carry signed orders
  return items
    .map((p) => {
      const has = new Set(p.documents.map((d) => d.kind));
      const missing = required.filter((k) => !has.has(k));
      const dues = duesOf(p.documents, today);
      return { ...p, missing, dues, complete: missing.length === 0 && !dues.some((d) => d.state === 'expired' && required.includes(d.kind)) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type FileFilter = 'all' | 'complete' | 'missing' | 'expiring';
export const FILE_FILTER: Record<FileFilter, (r: FileRow) => boolean> = {
  all: () => true,
  complete: (r) => r.complete,
  missing: (r) => r.missing.length > 0,
  expiring: (r) => r.dues.some((d) => d.state !== 'ok'),
};

/** "31.12.1990" of "1990-12-31". */
export const dmy = (ymd: string) => /^\d{4}-\d{2}-\d{2}$/u.test(ymd) ? `${ymd.slice(8)}.${ymd.slice(5, 7)}.${ymd.slice(0, 4)}` : ymd;
/** The day a person typed ("31.12.1990", "31/12/1990", "1990-12-31") as "1990-12-31"; null when there is no such day. */
export function parseDmy(text: string): string | null {
  const s = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(s);
  const own = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/u.exec(s);
  const [y, m, d] = iso ? [iso[1]!, iso[2]!, iso[3]!] : own ? [own[3]!, own[2]!.padStart(2, '0'), own[1]!.padStart(2, '0')] : [];
  if (!y || !m || !d || Number(y) < 1900 || Number(y) > 2199) return null;
  const ymd = `${y}-${m}-${d}`;
  const at = new Date(`${ymd}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === ymd ? ymd : null;
}
/** Empty is fine; anything else has to be a real day. */
export const badDate = (v: string) => v !== '' && parseDmy(v) !== v;

/** What is stored: no spaces around the words and no rows left blank. */
export function tidy(d: Details): Details {
  const trim = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])) as T;
  const some = (o: object) => Object.values(o).some((v) => v !== '');
  return { ...trim(d), work: d.work.map(trim).filter(some), relatives: d.relatives.map(trim).filter(some) };
}
export const sameDetails = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Two administrators changed the same details. What I did not touch takes their value, what I changed stays mine; `clashes` are
 * the parts that both changed differently.
 */
export function mergeDetails(base: Details, mine: Details, theirs: Details): { merged: Details; clashes: Array<DetailKey | 'work' | 'relatives'> } {
  const merged = { ...theirs } as Record<string, unknown>;
  const clashes: Array<DetailKey | 'work' | 'relatives'> = [];
  for (const k of Object.keys(mine) as Array<DetailKey | 'work' | 'relatives'>) {
    if (sameDetails(mine[k], base[k])) continue;
    merged[k] = mine[k];
    if (!sameDetails(theirs[k], base[k]) && !sameDetails(theirs[k], mine[k])) clashes.push(k);
  }
  return { merged: merged as Details, clashes };
}
