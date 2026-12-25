import { ApiError } from '../http';
import type { Doc, DocKind, FilesClient, HrSettings, PeopleFilesItem, PersonFileData } from './filesApi';
import { fullDetails } from './filesApi';

// The employees' files of /lab/hr with invented people: one complete, one with missing and expired documents, one empty.
// ?refuse=too_large|bad_type|infected|scan_unavailable|too_many|changed shows how a refusal reads.
const at = (days: number) => new Date(Date.now() + 5 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);
const doc = (id: string, kind: DocKind, o: Partial<Doc> = {}): Doc => ({ id, kind, title: '', name: `${kind}.pdf`, mime: 'application/pdf', size: 420_000, number: '', issuedOn: null, expiresOn: null, orderId: null, createdAt: '2026-12-10T06:00:00Z', by: 'Alisher Narzullayev', ...o });
const PORTRAIT = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#9bb"/><circle cx="150" cy="150" r="70" fill="#fdd"/><rect x="50" y="250" width="200" height="150" rx="60" fill="#456"/></svg>';

const full = fullDetails({
  lastName: 'Karimova', firstName: 'Dilnoza', middleName: 'Namuna qizi', birthDate: '1990-04-17', birthPlace: 'Samarqand viloyati, Urgut tumani', gender: 'f', nationality: 'o‘zbek', citizenship: 'O‘zbekiston Respublikasi',
  position: 'Bosh buxgalter', education: 'oliy', graduated: '2012-y. Namuna iqtisodiyot universiteti (kunduzgi)', speciality: 'iqtisodchi', languages: 'rus, ingliz tillari', maritalStatus: 'turmush qurgan',
  passportNumber: 'AA 0000000', passportIssuedBy: 'Namuna tumani IIB', passportIssuedOn: '2020-05-02', passportExpiresOn: '2030-05-01', pinfl: '00000000000000', tin: '000000000', address: 'Samarqand shahri, Namuna ko‘chasi, 1-uy', phone: '+998 90 000 00 00',
  work: [
    { from: '2008', to: '2012', place: 'Namuna iqtisodiyot universiteti talabasi' },
    { from: '2012', to: '2019', place: 'Namuna Savdo MChJ buxgalteri' },
    { from: '2019', to: '', place: 'Namuna MChJ bosh buxgalteri' },
  ],
  relatives: [
    { relation: 'Otasi', fullName: 'Karimov Namuna Namunovich', birth: '1960, Samarqand viloyati', job: 'Nafaqada', address: 'Samarqand viloyati, Urgut tumani' },
    { relation: 'Onasi', fullName: 'Karimova Namuna Namunovna', birth: '1963, Samarqand viloyati', job: 'Uy bekasi', address: 'Samarqand viloyati, Urgut tumani' },
    { relation: 'Turmush o‘rtog‘i', fullName: 'Abdurahmonov Namuna Namuna o‘g‘li', birth: '1988, Samarqand shahri', job: 'Namuna maktabi o‘qituvchisi', address: 'Samarqand shahri, Namuna ko‘chasi, 1-uy' },
  ],
});
const partly = fullDetails({ lastName: 'Белоусов-Кравченко', firstName: 'Константин', middleName: 'Владимирович', position: 'Ведущий инженер отдела информационных технологий' });

export function fakeFiles(names: string[], departments: string[], empty: boolean, fail: boolean): FilesClient {
  const refuse = new URLSearchParams(location.search).get('refuse');
  const settings: HrSettings = { fullName: '«Namuna» mas’uliyati cheklangan jamiyati', city: 'Samarqand', address: 'Namuna ko‘chasi, 1-uy', tin: '000000000', headName: 'A. Narzullayev', headPosition: 'Direktor', requiredDocs: ['passport', 'workbook', 'diploma', 'medical086'] };
  const people = new Map<string, PersonFileData>(
    names.map((name, i) => [
      `e${i}`,
      {
        employee: { id: `e${i}`, name, department: i === 7 ? null : departments[i % departments.length]!, hiredOn: i === 0 ? null : '2019-09-01', active: i !== 8 },
        details: i === 1 ? full : i === 2 ? partly : null,
        version: i === 1 || i === 2 ? 1 : 0,
        requiredDocs: settings.requiredDocs,
        documents:
          i === 1
            ? [
                doc('a1', 'passport', { number: 'AA 0000000', issuedOn: '2020-05-02', expiresOn: '2030-05-01', name: 'pasport.pdf' }),
                doc('a2', 'workbook', { name: 'mehnat-daftarchasi.pdf', size: 3_400_000 }),
                doc('a3', 'diploma', { number: 'B 000000', issuedOn: '2012-07-01' }),
                doc('a4', 'medical086', { issuedOn: at(-200), expiresOn: at(165) }),
                doc('a5', 'photo', { name: 'rasm.jpg', mime: 'image/jpeg', size: 88_000 }),
                doc('a6', 'signedOrder', { title: 'Ishga qabul qilish buyrug‘i', name: 'buyruq-2.pdf', orderId: 'o2' }),
              ]
            : i === 2
              ? [doc('b1', 'passport', { number: 'AB 0000000', issuedOn: '2016-01-20', expiresOn: at(-40), name: 'паспорт-скан-очень-длинное-имя-файла-с-телефона-2016-01-20.pdf' }), doc('b2', 'medical086', { issuedOn: at(-350), expiresOn: at(12) })]
              : i % 3 === 1
                ? [doc(`c${i}`, 'passport', { expiresOn: at(900 + i) }), doc(`d${i}`, 'workbook')]
                : [],
      },
    ]),
  );
  let next = 0;
  const wait = () => new Promise((r) => setTimeout(r, 400));
  const refused = async (codes: Record<string, number>) => {
    await wait();
    if (refuse && codes[refuse]) throw new ApiError(codes[refuse], '', refuse);
  };
  const of = async (id: string) => {
    if (fail) throw new Error('lab: offline');
    const p = people.get(id);
    if (!p) throw new ApiError(404, '');
    return p;
  };
  const change = (p: PersonFileData, o: Partial<PersonFileData>) => void people.set(p.employee.id, { ...p, ...o });
  return {
    people: async () => {
      if (fail) throw new Error('lab: offline');
      const item = (p: PersonFileData): PeopleFilesItem => ({ employeeId: p.employee.id, userId: null, name: p.employee.name, department: p.employee.department, position: p.details?.position || null, active: p.employee.active, hasDetails: p.details !== null, documents: p.documents.filter((d) => d.kind !== 'signedOrder').map(({ kind, expiresOn }) => ({ kind, expiresOn })) });
      return { requiredDocs: settings.requiredDocs, items: empty ? [] : [...people.values()].map(item) };
    },
    person: async (id) => ({ ...(await of(id)), requiredDocs: settings.requiredDocs }),
    saveDetails: async (id, version, details) => {
      await refused({ changed: 409 });
      change(await of(id), { details, version: version + 1 });
      return { version: version + 1 };
    },
    upload: async (id, kind, file) => {
      await refused({ too_large: 413, bad_type: 415, infected: 422, scan_unavailable: 503, too_many: 409 });
      const p = await of(id);
      const d = doc(`n${++next}`, kind, { name: file.name, mime: file.type || 'application/pdf', size: file.size, createdAt: new Date().toISOString() });
      change(p, { documents: [d, ...p.documents] });
      return d;
    },
    patch: async (id, docId, body) => {
      const p = await of(id);
      change(p, { documents: p.documents.map((d) => (d.id === docId ? { ...d, ...body } : d)) });
      return people.get(id)!.documents.find((d) => d.id === docId)!;
    },
    download: async (id, docId) => {
      const p = await of(id);
      return p.documents.find((d) => d.id === docId)?.kind === 'photo' ? portrait() : new Blob(['lab'], { type: 'application/pdf' });
    },
    remove: async (id, docId) => {
      const p = await of(id);
      change(p, { documents: p.documents.filter((d) => d.id !== docId) });
      return { id: docId };
    },
    settings: async () => (fail ? Promise.reject(new Error('lab: offline')) : { ...settings }),
    saveSettings: async (body) => Object.assign(settings, body),
  };
}

/** The drawing as a real JPEG: the page shows a photo under the type the list gives. */
async function portrait(): Promise<Blob> {
  const img = new Image();
  img.src = `data:image/svg+xml,${encodeURIComponent(PORTRAIT)}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = 300;
  c.height = 400;
  c.getContext('2d')!.drawImage(img, 0, 0);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('lab'))), 'image/jpeg'));
}
