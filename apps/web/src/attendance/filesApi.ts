import { json, request, type TokenArg } from '../http';

// The employees' files (administrators only): documents handed in on hiring and the personal details. Loaded with its page.
export const DOC_KINDS = ['passport', 'workbook', 'diploma', 'military', 'medical086', 'photo', 'pinfl', 'application', 'contract', 'certificate', 'signedOrder', 'other'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export interface PeopleFilesItem {
  employeeId: string;
  userId: string | null;
  name: string;
  department: string | null;
  position: string | null;
  active: boolean;
  hasDetails: boolean;
  documents: Array<{ kind: DocKind; expiresOn: string | null }>;
}
export interface PeopleFilesList {
  requiredDocs: DocKind[];
  items: PeopleFilesItem[];
}
export interface Doc {
  id: string;
  kind: DocKind;
  title: string | null;
  name: string;
  mime: string;
  size: number;
  number: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  orderId: string | null;
  createdAt: string;
  by: string | null;
}
export type DocPatch = Partial<Pick<Doc, 'kind' | 'title' | 'number' | 'issuedOn' | 'expiresOn' | 'orderId'>>;
export interface Work {
  from: string;
  to: string;
  place: string;
}
export interface Relative {
  relation: string;
  fullName: string;
  birth: string;
  job: string;
  address: string;
}
const TEXTS = [
  'lastName', 'firstName', 'middleName', 'birthDate', 'birthPlace', 'gender', 'nationality', 'citizenship', 'partyMembership', 'position', 'education', 'graduated', 'speciality', 'degree', 'academicTitle',
  'languages', 'awards', 'elected', 'militaryService', 'passportNumber', 'passportIssuedBy', 'passportIssuedOn', 'passportExpiresOn', 'pinfl', 'tin', 'address', 'livingAddress', 'phone', 'phone2',
  'personalEmail', 'maritalStatus', 'bankAccount', 'note',
] as const;
export type DetailKey = (typeof TEXTS)[number];
export type Details = Record<DetailKey, string> & { work: Work[]; relatives: Relative[] };
/** The server refuses unknown keys and stores '' for what is not known: always the whole set. */
export const fullDetails = (d: Partial<Details> | null): Details => ({
  ...(Object.fromEntries(TEXTS.map((k) => [k, d?.[k] ?? ''])) as Record<DetailKey, string>),
  work: d?.work ?? [],
  relatives: d?.relatives ?? [],
});

export interface PersonFileData {
  employee: { id: string; name: string; department: string | null; hiredOn: string | null; active: boolean };
  details: Partial<Details> | null;
  version: number;
  requiredDocs: DocKind[];
  documents: Doc[];
}
/** The organisation's own words for orders and sheets, and the list of required documents. */
export interface HrSettings {
  fullName: string;
  city: string;
  address: string;
  tin: string;
  headName: string;
  headPosition: string;
  requiredDocs: DocKind[];
}

const X = '/v1/admin/attendance';
export function createFilesClient(token: TokenArg) {
  const o = { token };
  const of = (id: string) => `${X}/people-files/${encodeURIComponent(id)}`;
  const doc = (id: string, docId: string) => `${of(id)}/documents/${encodeURIComponent(docId)}`;
  return {
    people: () => json<PeopleFilesList>(`${X}/people-files`, o),
    person: (id: string) => json<PersonFileData>(of(id), o),
    saveDetails: (id: string, version: number, details: Details) => json<{ version: number }>(`${of(id)}/details`, { ...o, method: 'PUT', body: { version, details } }),
    upload: (id: string, kind: DocKind, file: File) => json<Doc>(`${of(id)}/documents?kind=${kind}`, { ...o, method: 'PUT', raw: file, headers: { 'X-File-Name': encodeURIComponent(file.name) } }),
    patch: (id: string, docId: string, body: DocPatch) => json<Doc>(doc(id, docId), { ...o, method: 'PATCH', body }),
    download: async (id: string, docId: string) => (await request(doc(id, docId), o)).blob(),
    remove: (id: string, docId: string) => json<{ id: string }>(doc(id, docId), { ...o, method: 'DELETE' }),
    settings: () => json<HrSettings>(`${X}/hr-settings`, o),
    saveSettings: (body: HrSettings) => json<unknown>(`${X}/hr-settings`, { ...o, method: 'PUT', body }),
  };
}
export type FilesClient = ReturnType<typeof createFilesClient>;
