import 'reflect-metadata';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { AuthGuard, POOL, VERIFIER, type AuthedUser } from '../src/auth/auth.guard.js';
import type { Identity } from '../src/auth/jwt.js';
import { AdminGuard } from '../src/admin/admin.controller.js';
import { AttendanceService } from '../src/attendance/attendance.service.js';
import { CropRetentionJob } from '../src/attendance/crop-retention.job.js';
import { OrdersService } from '../src/attendance/orders.service.js';
import { PEOPLE_FILES, PeopleFilesController } from '../src/attendance/people-files.controller.js';
import { MAX_DOCUMENTS, MAX_DOCUMENT_BYTES, PeopleFilesService } from '../src/attendance/people-files.service.js';
import type { AttendanceStore } from '../src/attendance/store.js';
import { ByokService } from '../src/byok/byok.service.js';
import { KeyResolver } from '../src/byok/key-resolver.js';
import { deleteOrganization } from '../src/db/delete-org.js';
import { masterKeyFrom } from '../src/files/crypto.js';
import { PrivacyService } from '../src/privacy/privacy.service.js';
import { emptyDetails } from './people-files.fixtures.js';

// Integration: the employees' details and documents over real HTTP against real Postgres (RLS). Storage, antivirus and the customer's Vault are fakes.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 8 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slugs = { a: `pf-a-${sfx}`, b: `pf-b-${sfx}`, k: `pf-k-${sfx}`, d: `pf-d-${sfx}` };

class MemStore implements AttendanceStore {
  objects = new Map<string, Buffer>();
  down = false;
  async put(k: string, b: Buffer) {
    this.objects.set(k, b);
  }
  async get(k: string) {
    const o = this.objects.get(k);
    if (!o) throw new Error('NoSuchKey');
    return o;
  }
  async delete(k: string) {
    if (this.down) throw new Error('storage down');
    this.objects.delete(k);
  }
}
const store = new MemStore();
let scan: 'clean' | 'infected' | 'down' = 'clean';

/** Vault Transit in a few lines: the "ciphertext" carries the plain key and what it is bound to. */
const vault = (async (url: string | URL | Request, init?: RequestInit) => {
  const b = JSON.parse(String(init?.body)) as Record<string, string>;
  if (String(url).includes('/encrypt/')) return Response.json({ data: { ciphertext: `vault:v1:${b.plaintext}:${b.associated_data}` } });
  const [, , plaintext, bound] = b.ciphertext!.split(':');
  return bound === b.associated_data ? Response.json({ data: { plaintext } }) : new Response('{"errors":["authentication failed"]}', { status: 400 });
}) as typeof fetch;
const kms = { allowPrivate: true, fetch: vault };
const master = masterKeyFrom(randomBytes(32).toString('base64'));
const keys = new KeyResolver(pool, master, kms);
const svc = new PeopleFilesService(pool, {
  storage: { store, keys },
  scan: async () => {
    if (scan === 'down') throw new Error('clamd timeout');
    return { clean: scan === 'clean' };
  },
});
const attendance = new AttendanceService(pool, { faces: { configured: false, enroll: async () => Promise.reject(new Error('off')) }, storage: { store, keys } });
const privacy = new PrivacyService(pool, {
  idp: { eraseUser: async () => undefined },
  objects: { deleteFileObject: (k) => store.delete(k), deleteRecordingObject: async () => undefined },
  keys,
});

const fakeVerifier = async (token: string): Promise<Identity> => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Identity;

@Module({
  controllers: [PeopleFilesController],
  providers: [{ provide: POOL, useValue: pool }, { provide: VERIFIER, useValue: fakeVerifier }, { provide: PEOPLE_FILES, useValue: svc }, AuthGuard, AdminGuard],
})
class TestModule {}

let app: INestApplication;
let base = '';
type Actor = AuthedUser & { token: string };
async function mkUser(slug: string, name: string, role: 'org_admin' | 'member'): Promise<Actor> {
  const sub = `${name}-${sfx}`;
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, sub, `${sub}@t.local`, sub, role]);
  const identity: Identity = { sub, email: `${sub}@t.local`, name: sub, orgSlug: slug, role };
  return { ...identity, orgId: r.rows[0].org_id, userId: r.rows[0].user_id, token: Buffer.from(JSON.stringify(identity)).toString('base64url') };
}
async function mkEmployee(slug: string, name: string): Promise<{ id: string; user: Actor }> {
  const user = await mkUser(slug, name, 'member');
  return { id: (await owner.query('INSERT INTO attendance_employees (org_id, user_id) VALUES ($1, $2) RETURNING id', [user.orgId, user.userId])).rows[0].id, user };
}
async function api(method: string, path: string, token: string | null, body?: unknown, raw?: { data: Buffer; name?: string }) {
  const res = await fetch(`${base}/v1/admin/attendance/people-files${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(raw ? { 'Content-Type': 'application/octet-stream', ...(raw.name ? { 'X-File-Name': encodeURIComponent(raw.name) } : {}) } : body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: raw ? (raw.data as unknown as BodyInit) : body === undefined ? undefined : JSON.stringify(body),
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let json: any = null;
  try {
    json = JSON.parse(buf.toString('utf8'));
  } catch {
    /* binary or empty */
  }
  return { status: res.status, body: json, buf, headers: res.headers };
}
const pdf = (text = 'x') => Buffer.from(`%PDF-1.4 ${text}`);
const upload = (emp: string, token: string, o: { kind?: string; data?: Buffer; name?: string } = {}) => api('PUT', `/${emp}/documents?kind=${o.kind ?? 'passport'}`, token, undefined, { data: o.data ?? pdf(), name: o.name ?? 'pasport.pdf' });
const trail = async (orgId: string) => (await owner.query('SELECT action, target FROM audit_log WHERE org_id = $1 ORDER BY id', [orgId])).rows as Array<{ action: string; target: string }>;
const PASSPORT = 'AB7654321';
const details = { ...emptyDetails, lastName: 'Namunaviy', position: 'Muhandis', passportNumber: PASSPORT, relatives: [{ relation: 'ota', fullName: 'Namuna Ota', birth: '1950', job: '', address: '' }] };

let adminA: Actor, memberA: Actor, adminB: Actor;
let emp: string;
beforeAll(async () => {
  app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  adminA = await mkUser(slugs.a, 'pf-ada', 'org_admin');
  adminB = await mkUser(slugs.b, 'pf-adb', 'org_admin');
  const e = await mkEmployee(slugs.a, 'pf-mem');
  memberA = e.user;
  emp = e.id;
});
afterAll(async () => {
  await app.close();
  await owner.query('DELETE FROM organizations WHERE slug = ANY($1)', [Object.values(slugs)]);
  await owner.query('DELETE FROM hr_deleted_objects WHERE org_id = ANY($1)', [[adminA.orgId, adminB.orgId]]);
  await pool.end();
  await owner.end();
});

describe('access', () => {
  const nil = randomUUID();
  it.each([
    ['GET', ''],
    ['GET', `/${nil}`],
    ['PUT', `/${nil}/details`, { version: 0, details: emptyDetails }],
    ['PUT', `/${nil}/documents?kind=passport`],
    ['PATCH', `/${nil}/documents/${nil}`, { title: 'x' }],
    ['GET', `/${nil}/documents/${nil}`],
    ['DELETE', `/${nil}/documents/${nil}`],
  ] as Array<[string, string, unknown?]>)('%s %s: a member gets 403, nobody gets in without a token', async (m, p, b) => {
    expect((await api(m, p, memberA.token, b)).status).toBe(403);
    expect((await api(m, p, null, b)).status).toBe(401);
  });

  it('another organisation finds nothing', async () => {
    const d = (await upload(emp, adminA.token)).body;
    expect((await api('GET', '', adminB.token)).body.items).toEqual([]);
    expect((await api('GET', `/${emp}`, adminB.token)).status).toBe(404);
    expect((await api('PUT', `/${emp}/details`, adminB.token, { version: 0, details })).status).toBe(404);
    expect((await upload(emp, adminB.token)).status).toBe(404);
    expect((await api('GET', `/${emp}/documents/${d.id}`, adminB.token)).status).toBe(404);
    expect((await api('PATCH', `/${emp}/documents/${d.id}`, adminB.token, { title: 'x' })).status).toBe(404);
    expect((await api('DELETE', `/${emp}/documents/${d.id}`, adminB.token)).status).toBe(404);
    expect((await api('DELETE', `/${emp}/documents/${d.id}`, adminA.token)).body).toEqual({ id: d.id });
  });
});

describe('details', () => {
  it('are saved sealed, read back, and a second page with the old version gets 409', async () => {
    expect((await api('GET', `/${emp}`, adminA.token)).body).toMatchObject({ employee: { id: emp, active: true }, details: null, version: 0, requiredDocs: ['passport', 'workbook'], documents: [] });
    expect((await api('PUT', `/${emp}/details`, adminA.token, { version: 0, details })).body).toEqual({ version: 1 });
    expect((await api('PUT', `/${emp}/details`, adminA.token, { version: 0, details })).body).toMatchObject({ code: 'changed' });
    expect((await api('PUT', `/${emp}/details`, adminA.token, { version: 1, details: { ...details, phone: '+998000000000' } })).body).toEqual({ version: 2 });
    const r = await api('GET', `/${emp}`, adminA.token);
    expect(r.body).toMatchObject({ version: 2, details: { ...details, phone: '+998000000000' } });
    expect(r.headers.get('cache-control')).toContain('no-store');

    const row = (await owner.query('SELECT position, data_enc, t::text AS whole FROM hr_person_details t WHERE employee_id = $1', [emp])).rows[0];
    expect(row.position).toBe('Muhandis');
    expect(row.data_enc.includes(Buffer.from(PASSPORT))).toBe(false);
    expect(row.whole).not.toContain('Namunaviy');
    expect((await api('PUT', `/${emp}/details`, adminA.token, { version: 2, details: { ...details, salary: '1' } })).status).toBe(400);
  });

  it('two saves at the same moment: one wins', async () => {
    const e = await mkEmployee(slugs.a, 'pf-race');
    const r = await Promise.all([1, 2, 3].map(() => api('PUT', `/${e.id}/details`, adminA.token, { version: 0, details })));
    expect(r.map((x) => x.status).sort()).toEqual([200, 409, 409]);
  });
});

describe('documents', () => {
  it('are stored encrypted, come back as an attachment, and can be described and deleted', async () => {
    const data = pdf(`number ${PASSPORT}`);
    const up = await upload(emp, adminA.token, { data, name: 'Pasport ‘nusxa’.pdf' });
    expect(up.body).toMatchObject({ kind: 'passport', title: '', name: 'Pasport ‘nusxa’.pdf', mime: 'application/pdf', size: data.length, number: '', issuedOn: null, expiresOn: null, orderId: null });
    const path = `/${emp}/documents/${up.body.id}`;
    const ch = await api('PATCH', path, adminA.token, { title: 'Yangi pasport', number: PASSPORT, expiresOn: '2033-01-31' });
    expect(ch.body).toMatchObject({ title: 'Yangi pasport', number: PASSPORT, expiresOn: '2033-01-31', name: 'Pasport ‘nusxa’.pdf' });
    expect((await api('PATCH', path, adminA.token, { issuedOn: '2023-01-31', kind: 'pinfl' })).body).toMatchObject({ title: 'Yangi pasport', kind: 'pinfl', issuedOn: '2023-01-31', expiresOn: '2033-01-31' });

    const row = (await owner.query('SELECT object_key, meta_enc, t::text AS whole FROM hr_documents t WHERE id = $1', [up.body.id])).rows[0];
    expect(row.whole).not.toContain(PASSPORT);
    expect(row.whole).not.toContain('nusxa');
    expect(row.meta_enc.includes(Buffer.from(PASSPORT))).toBe(false);
    expect(store.objects.get(row.object_key)!.includes(Buffer.from(PASSPORT))).toBe(false);

    const f = await api('GET', path, adminA.token);
    expect(f.buf.equals(data)).toBe(true);
    expect(f.headers.get('content-disposition')).toMatch(/^attachment; .*filename\*=UTF-8''Pasport/);
    expect(f.headers.get('x-content-type-options')).toBe('nosniff');
    expect(f.headers.get('cache-control')).toContain('no-store');

    expect((await api('DELETE', path, adminA.token)).body).toEqual({ id: up.body.id });
    expect(store.objects.has(row.object_key)).toBe(false);
    expect((await api('GET', path, adminA.token)).status).toBe(404);

    // Who looked at what is written down, and nothing personal is.
    const t = await trail(adminA.orgId);
    expect(t.map((x) => x.action)).toEqual(expect.arrayContaining(['attendance.details.view', 'attendance.details.update', 'attendance.document.add', 'attendance.document.update', 'attendance.document.view', 'attendance.document.delete']));
    expect(JSON.stringify(t)).not.toMatch(/AB7654321|nusxa|Yangi pasport|Namunaviy/);
  });

  it('refuses a wrong type, an infected file, no antivirus, an empty or too large file and a missing name; nothing stays behind', async () => {
    const before = store.objects.size;
    const no = async (o: Parameters<typeof upload>[2], status: number, code: string) => expect(await upload(emp, adminA.token, o)).toMatchObject({ status, body: { code } });
    await no({ data: Buffer.from('<html>'), name: 'a.pdf' }, 415, 'bad_type');
    await no({ name: 'a.pdf.exe' }, 415, 'bad_type');
    await no({ data: Buffer.alloc(0) }, 400, 'empty');
    await no({ data: Buffer.concat([pdf(), Buffer.alloc(MAX_DOCUMENT_BYTES)]) }, 413, 'too_large');
    scan = 'infected';
    await no({}, 422, 'infected');
    scan = 'down';
    await no({}, 503, 'scan_unavailable');
    scan = 'clean';
    expect((await api('PUT', `/${emp}/documents?kind=passport`, adminA.token, undefined, { data: pdf() })).body).toMatchObject({ code: 'bad_name' });
    expect((await upload(emp, adminA.token, { kind: 'visa' })).status).toBe(400);
    expect((await upload(randomUUID(), adminA.token)).status).toBe(404);
    expect(store.objects.size).toBe(before);
  });

  it('at most 100 for a person, also when two arrive at once', async () => {
    const e = await mkEmployee(slugs.a, 'pf-many');
    const first = (await upload(e.id, adminA.token)).body.id as string;
    await owner.query(
      `INSERT INTO hr_documents (id, org_id, employee_id, kind, object_key, wrapped_key, meta_enc, meta_wrapped_key, size_bytes, mime)
       SELECT gen_random_uuid(), org_id, employee_id, kind, 'none/' || n, wrapped_key, meta_enc, meta_wrapped_key, 1, mime FROM hr_documents, generate_series(1, $2::int) n WHERE id = $1`,
      [first, MAX_DOCUMENTS - 2],
    );
    const before = store.objects.size;
    const r = await Promise.all([upload(e.id, adminA.token), upload(e.id, adminA.token)]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 409]);
    expect((await upload(e.id, adminA.token)).body).toMatchObject({ code: 'too_many' });
    expect(store.objects.size).toBe(before + 1);
  });

  it('a signed copy belongs to an order of the same person', async () => {
    const other = await mkEmployee(slugs.a, 'pf-other');
    const order = async (employee: string, n: string) =>
      (await owner.query("INSERT INTO hr_orders (org_id, number, order_date, kind, employee_id) VALUES ($1, $2, '2026-12-01', 'hire', $3) RETURNING id", [adminA.orgId, n, employee])).rows[0].id as string;
    const [mine, theirs] = [await order(emp, `pf1-${sfx}`), await order(other.id, `pf2-${sfx}`)];
    const d = (await upload(emp, adminA.token, { kind: 'signedOrder' })).body;
    expect((await api('PATCH', `/${emp}/documents/${d.id}`, adminA.token, { orderId: theirs })).body).toMatchObject({ code: 'bad_order' });
    expect((await api('PATCH', `/${emp}/documents/${d.id}`, adminA.token, { orderId: mine })).body.orderId).toBe(mine);
    const signed = async () => Object.fromEntries((await new OrdersService(pool).list(adminA, 2026)).items.map((x) => [x.id, x.signedDocumentId]));
    expect(await signed()).toMatchObject({ [mine]: d.id, [theirs]: null });
    const newer = (await upload(emp, adminA.token, { kind: 'signedOrder' })).body;
    await api('PATCH', `/${emp}/documents/${newer.id}`, adminA.token, { orderId: mine });
    expect((await signed())[mine]).toBe(newer.id); // the newest copy
    await api('DELETE', `/${emp}/documents/${newer.id}`, adminA.token);
    expect((await signed())[mine]).toBe(d.id);
    expect((await api('PATCH', `/${emp}/documents/${d.id}`, adminA.token, { orderId: null })).body.orderId).toBeNull();
    expect((await signed())[mine]).toBeNull();
  });
});

describe('the list', () => {
  it('shows the position and the documents without signed orders, and reads no key', async () => {
    const e = await mkEmployee(slugs.a, 'pf-list');
    await api('PUT', `/${e.id}/details`, adminA.token, { version: 0, details });
    const d = (await upload(e.id, adminA.token, { kind: 'medical086' })).body;
    await api('PATCH', `/${e.id}/documents/${d.id}`, adminA.token, { expiresOn: '2027-05-01' });
    await upload(e.id, adminA.token, { kind: 'signedOrder' });
    const closed = new PeopleFilesService(pool, { storage: null, scan: null });
    const r = await closed.list(adminA);
    expect(r.requiredDocs).toEqual(['passport', 'workbook']);
    expect(r.items.find((x) => x.employeeId === e.id)).toMatchObject({ userId: e.user.userId, position: 'Muhandis', active: true, hasDetails: true, documents: [{ kind: 'medical086', expiresOn: '2027-05-01' }] });
  });

  it('leaves out who left long ago, unless something of theirs is stored here', async () => {
    const gone = await mkEmployee(slugs.a, 'pf-gone');
    const kept = await mkEmployee(slugs.a, 'pf-kept');
    await upload(kept.id, adminA.token);
    await owner.query("UPDATE attendance_employees SET active = false, ended_on = '2020-01-01' WHERE id = ANY($1::uuid[])", [[gone.id, kept.id]]);
    const ids = (await svc.list(adminA)).items.map((x) => x.employeeId);
    expect(ids).toContain(kept.id);
    expect(ids).not.toContain(gone.id);
  });
});

describe('removal', () => {
  const objectsOf = (id: string) => [...store.objects.keys()].filter((k) => k.includes(`/${id}/`));

  it('deleting the employee takes the rows and the objects', async () => {
    const e = await mkEmployee(slugs.a, 'pf-del');
    await api('PUT', `/${e.id}/details`, adminA.token, { version: 0, details });
    await upload(e.id, adminA.token);
    expect(objectsOf(e.id)).toHaveLength(1);
    await attendance.deleteEmployee(adminA, e.id);
    expect(objectsOf(e.id)).toEqual([]);
    expect((await owner.query('SELECT 1 FROM hr_person_details WHERE employee_id = $1 UNION ALL SELECT 1 FROM hr_documents WHERE employee_id = $1', [e.id])).rowCount).toBe(0);
  });

  it('the export opens the details and names the documents; the erasure removes everything and blanks the title of the order', async () => {
    const e = await mkEmployee(slugs.a, 'pf-erase');
    await api('PUT', `/${e.id}/details`, adminA.token, { version: 0, details });
    const d = (await upload(e.id, adminA.token, { name: 'diplom.pdf', kind: 'diploma' })).body;
    await owner.query("INSERT INTO hr_orders (org_id, number, order_date, kind, employee_id, employee_user_id, title, body) VALUES ($1, $2, '2026-12-01', 'hire', $3, $4, 'Namunaviy haqida', 'matn')", [adminA.orgId, `pf3-${sfx}`, e.id, e.user.userId]);
    const x = (await privacy.exportUser(adminA, e.user.userId)) as any;
    expect(x.employment.personalDetails).toMatchObject({ passportNumber: PASSPORT, lastName: 'Namunaviy' });
    expect(x.employment.documents).toEqual([expect.objectContaining({ kind: 'diploma', name: 'diplom.pdf' })]);
    expect(JSON.stringify(x)).not.toMatch(/wrapped_key|object_key|attendance\/[0-9a-f-]{36}\//);

    store.down = true;
    await expect(privacy.eraseUser(adminA, e.user.userId, e.user.email)).rejects.toMatchObject({ status: 502 });
    expect((await owner.query('SELECT 1 FROM hr_documents WHERE id = $1', [d.id])).rowCount).toBe(1); // the row waits for its object
    expect((await upload(e.id, adminA.token)).status).toBe(404); // nothing new once an erasure has begun
    store.down = false;
    await privacy.eraseUser(adminA, e.user.userId, e.user.email);
    expect(objectsOf(e.id)).toEqual([]);
    expect((await owner.query('SELECT 1 FROM hr_person_details WHERE employee_id = $1 UNION ALL SELECT 1 FROM hr_documents WHERE employee_id = $1', [e.id])).rowCount).toBe(0);
    expect((await owner.query('SELECT title, body, employee_name FROM hr_orders WHERE employee_id = $1', [e.id])).rows).toEqual([{ title: '', body: '', employee_name: null }]);
    expect((await api('GET', `/${e.id}`, adminA.token)).status).toBe(404);
  });

  it('deleting the organisation leaves the objects to the hourly job', async () => {
    const adm = await mkUser(slugs.d, 'pf-add', 'org_admin');
    const e = await mkEmployee(slugs.d, 'pf-emd');
    await upload(e.id, adm.token);
    const c = await owner.connect();
    try {
      await deleteOrganization(c, slugs.d);
    } finally {
      c.release();
    }
    expect(objectsOf(e.id)).toHaveLength(1);
    const job = new CropRetentionJob(pool, { store, onlyOrgs: [adm.orgId] });
    store.down = true;
    expect(await job.runOnce()).toMatchObject({ failures: 1 });
    store.down = false;
    expect(await job.runOnce()).toMatchObject({ failures: 0 });
    expect(objectsOf(e.id)).toEqual([]);
    expect((await owner.query('SELECT 1 FROM hr_deleted_objects WHERE org_id = $1', [adm.orgId])).rowCount).toBe(0);
  });
});

describe("the organisation's own key", () => {
  it('counts the details and documents, moves both keys of a document there and back, and they stay readable and editable', async () => {
    const adm = await mkUser(slugs.k, 'pf-adk', 'org_admin');
    const e = await mkEmployee(slugs.k, 'pf-emk');
    await api('PUT', `/${e.id}/details`, adm.token, { version: 0, details });
    const d = (await upload(e.id, adm.token, { data: pdf('secret') })).body;
    const byok = new ByokService(pool, master, kms);
    await byok.put(adm, { addr: 'http://vault.test:8200', token: 't', keyName: 'k1' });

    // One at a time: the cursor passes from the details to the documents.
    const first = await byok.rewrap(adm, { limit: 1 });
    expect(first).toMatchObject({ processed: 1, failed: 0, remaining: 1, next: expect.stringMatching(/^d:/) });
    expect(await byok.rewrap(adm, { limit: 5, after: first.next! })).toMatchObject({ processed: 1, failed: 0, remaining: 0, next: null });
    expect(await byok.get(adm)).toMatchObject({ wrapped: { files: 2, recordings: 0, photos: 0 } });
    await expect(byok.remove(adm)).rejects.toMatchObject({ status: 409 });
    const row = (await owner.query('SELECT wrapped_key, meta_wrapped_key FROM hr_documents WHERE id = $1', [d.id])).rows[0];
    for (const k of [row.wrapped_key, row.meta_wrapped_key]) expect(Buffer.from(k, 'base64').toString()).toMatch(/^vault:v1:/);

    expect((await api('PATCH', `/${e.id}/documents/${d.id}`, adm.token, { title: 'Yangi nom' })).body.title).toBe('Yangi nom');
    expect((await api('PUT', `/${e.id}/details`, adm.token, { version: 1, details })).body).toEqual({ version: 2 });
    await upload(e.id, adm.token);

    expect(await byok.rewrap(adm, { target: 'platform' })).toMatchObject({ processed: 3, failed: 0, remaining: 0, next: null });
    await byok.remove(adm);
    const r = (await api('GET', `/${e.id}`, adm.token)).body;
    expect(r.details.passportNumber).toBe(PASSPORT);
    expect(r.documents.map((x: { title: string }) => x.title).sort()).toEqual(['', 'Yangi nom']);
    expect((await api('GET', `/${e.id}/documents/${d.id}`, adm.token)).buf.toString()).toContain('secret');
  });
});

describe('row-level security', () => {
  it('is enabled and forced; the application cannot read the keys of deleted objects directly', async () => {
    const r = await owner.query("SELECT relrowsecurity AND relforcerowsecurity AS ok FROM pg_class WHERE relname IN ('hr_person_details', 'hr_documents')");
    expect(r.rows).toEqual([{ ok: true }, { ok: true }]);
    await expect(pool.query('SELECT 1 FROM hr_deleted_objects')).rejects.toThrow(/permission denied/);
    await expect(pool.query("UPDATE hr_documents SET object_key = 'x'")).rejects.toThrow(/permission denied/);
    expect((await pool.query('SELECT 1 FROM hr_documents')).rowCount).toBe(0); // no organisation set: nothing visible
  });
});
