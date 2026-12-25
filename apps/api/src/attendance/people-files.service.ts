import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { gcmDecrypt, gcmEncrypt, openWith, sealWith, unwrapDataKeyWith, type KeyWrapper } from '../files/crypto.js';
import type { ScanResult } from '../files/clamav.js';
import { isBlockedName, sanitizeName } from '../files/policy.js';
import { KeyResolver, KeyUnavailableError } from '../byok/key-resolver.js';
import { AttendanceError } from './attendance.service.js';
import { HIRED_ON } from './hired-on.js';
import { readHrSettings, type DocKind } from './hr-settings.service.js';
import type { Details, DocumentPatch } from './people-files.schema.js';
import { documentMime } from './people-files.type.js';
import { localTime } from './schedule.js';
import type { AttendanceStore } from './store.js';

export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;
export const MAX_DOCUMENTS = 100;
const NAME = "COALESCE(NULLIF(u.display_name, ''), e.display_name)";
const DOC = `f.id, f.kind, f.mime, f.size_bytes, f.issued_on::text AS issued_on, f.expires_on::text AS expires_on, f.order_id, f.created_at, f.meta_enc, f.meta_wrapped_key, f.kek_id,
             (SELECT COALESCE(NULLIF(b.display_name, ''), b.email) FROM users b WHERE b.id = f.created_by) AS by`;

type Row = Record<string, any>;
interface Meta {
  title: string;
  name: string;
  number: string;
}
const refuse = (status: number, code: string) => new AttendanceError(status, code, { code });
const keyRefused = (e: KeyUnavailableError) => new AttendanceError(e.status, e.message, { code: 'key_unavailable' });
const metaId = (id: string) => `${id}:meta`;
const metaBytes = (m: Meta) => Buffer.from(JSON.stringify(m), 'utf8');

export interface PeopleFilesDeps {
  /** null = object storage or the master key is not configured (503, except for the list). */
  storage: { store: AttendanceStore; keys: KeyResolver } | null;
  /** null = no antivirus configured: nothing is accepted. */
  scan: ((data: Buffer) => Promise<ScanResult>) | null;
}

const toDoc = (r: Row, m: Meta) => ({
  id: r.id as string,
  kind: r.kind as DocKind,
  title: m.title,
  name: m.name,
  mime: r.mime as string,
  size: r.size_bytes as number,
  number: m.number,
  issuedOn: r.issued_on as string | null,
  expiresOn: r.expires_on as string | null,
  orderId: r.order_id as string | null,
  createdAt: (r.created_at as Date).toISOString(),
  by: r.by as string | null,
});

/** Opens many sealed values of one organisation: the wrapper of each key is looked up once, ten values are opened at a time. */
export class Opener {
  private readonly wrappers = new Map<string | null, Promise<KeyWrapper>>();
  constructor(private readonly keys: KeyResolver, private readonly orgId: string) {}

  wrapper(kekId: string | null): Promise<KeyWrapper> {
    let w = this.wrappers.get(kekId);
    if (!w) this.wrappers.set(kekId, (w = this.keys.wrapperForRead(this.orgId, kekId)));
    return w;
  }

  async json<T>(id: string, blob: Buffer, wrappedKey: string, kekId: string | null): Promise<T> {
    return JSON.parse((await openWith(await this.wrapper(kekId), id, blob, wrappedKey)).toString('utf8')) as T;
  }

  async metas(rows: Row[]): Promise<Meta[]> {
    const out: Meta[] = [];
    for (let i = 0; i < rows.length; i += 10) out.push(...(await Promise.all(rows.slice(i, i + 10).map((r) => this.json<Meta>(metaId(r.id), r.meta_enc, r.meta_wrapped_key, r.kek_id)))));
    return out;
  }
}

/** The employees' personal details and documents (administrators only; the controller checks the role). Personal values never reach the audit log. */
export class PeopleFilesService {
  private readonly now: () => Date;
  constructor(private readonly pool: Pool, private readonly deps: PeopleFilesDeps & { now?: () => Date }) {
    this.now = deps.now ?? (() => new Date());
  }

  private get storage() {
    if (!this.deps.storage) throw refuse(503, 'storage_unavailable');
    return this.deps.storage;
  }

  private audit(c: PoolClient, a: AuthedUser, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [a.orgId, a.userId, action, target]);
  }

  /** A key that cannot be used is a refusal, never a fallback; anything else that fails to open is damaged. */
  private async opened<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      if (e instanceof KeyUnavailableError) throw keyRefused(e);
      if (e instanceof AttendanceError) throw e;
      throw refuse(500, 'damaged');
    }
  }

  private async sealed<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (e) {
      throw e instanceof KeyUnavailableError ? keyRefused(e) : e;
    }
  }

  /**
   * Locks the employee for a write. The account is locked too: an erasure that has begun takes no new data, and one that begins now
   * waits for this transaction and then finds what it wrote.
   */
  private async lock(c: PoolClient, employeeId: string): Promise<void> {
    const e = (await c.query('SELECT user_id FROM attendance_employees WHERE id = $1 FOR UPDATE', [employeeId])).rows[0] as Row | undefined;
    if (!e) throw new AttendanceError(404, 'employee not found');
    if (!e.user_id) return;
    const u = (await c.query('SELECT erasure_requested_at, erased_at FROM users WHERE id = $1 FOR SHARE', [e.user_id])).rows[0] as Row | undefined;
    if (!u || u.erasure_requested_at || u.erased_at) throw new AttendanceError(404, 'employee not found');
  }

  /** Everybody the orders page offers, and whoever left earlier but still has something stored here. Nothing is decrypted. */
  list(a: AuthedUser) {
    return withTenant(this.pool, a.orgId, async (c) => {
      const r = await c.query(
        `SELECT e.id, e.user_id, ${NAME} AS name, d.name AS department, NULLIF(p.position, '') AS position, e.active, p.id IS NOT NULL AS has_details, COALESCE(x.docs, '[]'::jsonb) AS documents
           FROM attendance_employees e
           LEFT JOIN users u ON u.id = e.user_id
           LEFT JOIN departments d ON d.id = e.department_id
           LEFT JOIN hr_person_details p ON p.employee_id = e.id
           LEFT JOIN (SELECT f.employee_id, jsonb_agg(jsonb_build_object('kind', f.kind, 'expiresOn', f.expires_on) ORDER BY f.created_at, f.id) FILTER (WHERE f.kind <> 'signedOrder') AS docs
                        FROM hr_documents f GROUP BY f.employee_id) x ON x.employee_id = e.id
          WHERE (e.active OR e.ended_on > $1::date - 366 OR p.id IS NOT NULL OR x.employee_id IS NOT NULL) AND u.erased_at IS NULL
          ORDER BY lower(${NAME}), e.id`,
        [localTime(this.now()).date],
      );
      return {
        requiredDocs: (await readHrSettings(c)).requiredDocs,
        items: r.rows.map((x: Row) => ({
          employeeId: x.id as string,
          userId: x.user_id as string | null,
          name: x.name as string,
          department: x.department as string | null,
          position: x.position as string | null,
          active: x.active as boolean,
          hasDetails: x.has_details as boolean,
          documents: x.documents as Array<{ kind: DocKind; expiresOn: string | null }>,
        })),
      };
    });
  }

  async person(a: AuthedUser, employeeId: string) {
    const { keys } = this.storage;
    const { e, p, docs, requiredDocs } = await withTenant(this.pool, a.orgId, async (c) => {
      const emp = (
        await c.query(
          `SELECT e.id, ${NAME} AS name, d.name AS department, (${HIRED_ON})::text AS hired_on, e.active
             FROM attendance_employees e LEFT JOIN users u ON u.id = e.user_id LEFT JOIN departments d ON d.id = e.department_id WHERE e.id = $1 AND u.erased_at IS NULL`,
          [employeeId],
        )
      ).rows[0] as Row | undefined;
      if (!emp) throw new AttendanceError(404, 'employee not found');
      const details = (await c.query('SELECT id, data_enc, wrapped_key, kek_id, version FROM hr_person_details WHERE employee_id = $1', [employeeId])).rows[0] as Row | undefined;
      const rows = (await c.query(`SELECT ${DOC} FROM hr_documents f WHERE f.employee_id = $1 ORDER BY f.created_at DESC, f.id`, [employeeId])).rows as Row[];
      await this.audit(c, a, 'attendance.details.view', employeeId);
      return { e: emp, p: details, docs: rows, requiredDocs: (await readHrSettings(c)).requiredDocs };
    });
    const open = new Opener(keys, a.orgId);
    return this.opened(async () => {
      const details = p ? await open.json<Details>(p.id, p.data_enc, p.wrapped_key, p.kek_id) : null;
      const metas = await open.metas(docs);
      return {
        employee: { id: e.id as string, name: e.name as string, department: e.department as string | null, hiredOn: e.hired_on as string | null, active: e.active as boolean },
        details,
        version: (p?.version ?? 0) as number,
        requiredDocs,
        documents: docs.map((d, i) => toDoc(d, metas[i]!)),
      };
    });
  }

  /** Saves the details if nobody saved them in between: `version` is the one the page was opened with, 0 = none yet. */
  async saveDetails(a: AuthedUser, employeeId: string, version: number, details: Details): Promise<{ version: number }> {
    const current = (c: PoolClient) => c.query('SELECT id, version FROM hr_person_details WHERE employee_id = $1', [employeeId]).then((r) => r.rows[0] as { id: string; version: number } | undefined);
    const seen = await withTenant(this.pool, a.orgId, current);
    if ((seen?.version ?? 0) !== version) throw refuse(409, 'changed');
    // Sealed before the transaction: the organisation's key may be a slow call to another server.
    const id = seen?.id ?? randomUUID();
    const { w, sealed } = await this.sealed(async () => {
      const w = await this.storage.keys.wrapperForWrite(a.orgId);
      return { w, sealed: await sealWith(w, id, Buffer.from(JSON.stringify(details), 'utf8')) };
    });
    return withTenant(this.pool, a.orgId, async (c) => {
      await this.lock(c, employeeId);
      const now = await current(c);
      if (now?.version !== seen?.version || now?.id !== seen?.id) throw refuse(409, 'changed');
      await c.query(
        now
          ? 'UPDATE hr_person_details SET position = $4, data_enc = $5, wrapped_key = $6, kek_id = $7, version = $8, updated_by = $9, updated_at = now() WHERE id = $1 AND org_id = $2 AND employee_id = $3'
          : 'INSERT INTO hr_person_details (id, org_id, employee_id, position, data_enc, wrapped_key, kek_id, version, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
        [id, a.orgId, employeeId, details.position, sealed.blob, sealed.wrappedKey, w.kekId, version + 1, a.userId],
      );
      await this.audit(c, a, 'attendance.details.update', employeeId);
      return { version: version + 1 };
    });
  }

  private async assertRoom(c: PoolClient, employeeId: string): Promise<void> {
    if ((await c.query('SELECT count(*)::int AS n FROM hr_documents WHERE employee_id = $1', [employeeId])).rows[0].n >= MAX_DOCUMENTS) throw refuse(409, 'too_many');
  }

  /** Everything that can be refused without the bytes; the controller calls it before it reads the body. Returns the clean name. */
  async prepare(a: AuthedUser, employeeId: string, rawName: string, declaredSize: number): Promise<string> {
    if (declaredSize > MAX_DOCUMENT_BYTES) throw refuse(413, 'too_large');
    if (!this.storage || !this.deps.scan) throw refuse(503, 'scan_unavailable');
    const name = sanitizeName(rawName)?.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, ''); // a shortened name can end in half a character
    if (!name) throw refuse(400, 'bad_name');
    if (isBlockedName(name)) throw refuse(415, 'bad_type');
    await withTenant(this.pool, a.orgId, async (c) => {
      await this.lock(c, employeeId);
      await this.assertRoom(c, employeeId);
    });
    return name;
  }

  async addDocument(a: AuthedUser, employeeId: string, kind: DocKind, name: string, data: Buffer) {
    const { store, keys } = this.storage;
    if (!data.length) throw refuse(400, 'empty');
    if (data.length > MAX_DOCUMENT_BYTES) throw refuse(413, 'too_large');
    const mime = documentMime(data);
    if (!mime) throw refuse(415, 'bad_type');
    let scan: ScanResult;
    try {
      scan = await this.deps.scan!(data);
    } catch {
      throw refuse(503, 'scan_unavailable'); // fails closed: an unchecked file is not stored
    }
    if (!scan.clean) throw refuse(422, 'infected');

    const id = randomUUID();
    const meta: Meta = { title: '', name, number: '' };
    const { w, file, sealedMeta } = await this.sealed(async () => {
      const w = await keys.wrapperForWrite(a.orgId);
      return { w, file: await sealWith(w, id, data), sealedMeta: await sealWith(w, metaId(id), metaBytes(meta)) };
    });
    const objectKey = `attendance/${a.orgId}/${employeeId}/documents/${id}`;
    await store.put(objectKey, file.blob);
    try {
      return await withTenant(this.pool, a.orgId, async (c) => {
        await this.lock(c, employeeId); // two uploads at once cannot both take the last place
        await this.assertRoom(c, employeeId);
        await c.query(
          `INSERT INTO hr_documents (id, org_id, employee_id, kind, object_key, wrapped_key, meta_enc, meta_wrapped_key, kek_id, size_bytes, mime, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [id, a.orgId, employeeId, kind, objectKey, file.wrappedKey, sealedMeta.blob, sealedMeta.wrappedKey, w.kekId, data.length, mime, a.userId],
        );
        await this.audit(c, a, 'attendance.document.add', `${employeeId}:${id}:${kind}`);
        return toDoc((await c.query(`SELECT ${DOC} FROM hr_documents f WHERE f.id = $1`, [id])).rows[0], meta);
      });
    } catch (e) {
      await store.delete(objectKey).catch(() => undefined); // no object without its row
      throw e;
    }
  }

  async updateDocument(a: AuthedUser, employeeId: string, id: string, p: DocumentPatch) {
    const { keys } = this.storage;
    const row = await withTenant(this.pool, a.orgId, async (c) => (await c.query('SELECT meta_wrapped_key, kek_id FROM hr_documents WHERE id = $1 AND employee_id = $2', [id, employeeId])).rows[0] as Row | undefined);
    if (!row) throw new AttendanceError(404, 'document not found');
    // The data key of the text stays the same, so a re-wrap running at the same moment cannot part them.
    const dataKey = await this.opened(async () => unwrapDataKeyWith(await keys.wrapperForRead(a.orgId, row.kek_id), metaId(id), row.meta_wrapped_key));
    try {
      return await withTenant(this.pool, a.orgId, async (c) => {
        await this.lock(c, employeeId);
        const cur = (await c.query('SELECT meta_enc FROM hr_documents WHERE id = $1 AND employee_id = $2 FOR UPDATE', [id, employeeId])).rows[0] as Row | undefined;
        if (!cur) throw new AttendanceError(404, 'document not found');
        if (p.orderId && !(await c.query('SELECT 1 FROM hr_orders WHERE id = $1 AND employee_id = $2', [p.orderId, employeeId])).rowCount) throw refuse(400, 'bad_order');
        const aad = Buffer.from(metaId(id), 'utf8');
        const old = await this.opened(async () => JSON.parse(gcmDecrypt(dataKey, cur.meta_enc, aad).toString('utf8')) as Meta);
        const meta: Meta = { ...old, title: p.title ?? old.title, number: p.number ?? old.number };
        const cols: Array<[string, unknown]> = [
          ['kind', p.kind],
          ['issued_on', p.issuedOn],
          ['expires_on', p.expiresOn],
          ['order_id', p.orderId],
          ['meta_enc', gcmEncrypt(dataKey, metaBytes(meta), aad)],
        ];
        const set = cols.filter(([, v]) => v !== undefined);
        await c.query(`UPDATE hr_documents SET ${set.map(([k], n) => `${k} = $${n + 2}`).join(', ')} WHERE id = $1`, [id, ...set.map(([, v]) => v)]);
        const doc = (await c.query(`SELECT ${DOC} FROM hr_documents f WHERE f.id = $1`, [id])).rows[0] as Row;
        await this.audit(c, a, 'attendance.document.update', `${employeeId}:${id}:${doc.kind}`);
        return toDoc(doc, meta);
      });
    } finally {
      dataKey.fill(0);
    }
  }

  async readDocument(a: AuthedUser, employeeId: string, id: string): Promise<{ name: string; mime: string; data: Buffer }> {
    const { store, keys } = this.storage;
    const row = await withTenant(this.pool, a.orgId, async (c) => {
      const r = (await c.query('SELECT kind, mime, object_key, wrapped_key, meta_enc, meta_wrapped_key, kek_id FROM hr_documents WHERE id = $1 AND employee_id = $2', [id, employeeId])).rows[0] as Row | undefined;
      if (!r) throw new AttendanceError(404, 'document not found');
      await this.audit(c, a, 'attendance.document.view', `${employeeId}:${id}:${r.kind}`);
      return r;
    });
    return this.opened(async () => {
      const open = new Opener(keys, a.orgId);
      const meta = await open.json<Meta>(metaId(id), row.meta_enc, row.meta_wrapped_key, row.kek_id);
      const data = await openWith(await open.wrapper(row.kek_id), id, await store.get(row.object_key), row.wrapped_key);
      return { name: meta.name, mime: row.mime as string, data };
    });
  }

  async deleteDocument(a: AuthedUser, employeeId: string, id: string): Promise<{ id: string }> {
    const key = await withTenant(this.pool, a.orgId, async (c) => {
      const r = (await c.query('DELETE FROM hr_documents WHERE id = $1 AND employee_id = $2 RETURNING object_key, kind', [id, employeeId])).rows[0] as Row | undefined;
      if (!r) throw new AttendanceError(404, 'document not found');
      await this.audit(c, a, 'attendance.document.delete', `${employeeId}:${id}:${r.kind}`);
      return r.object_key as string;
    });
    await this.deps.storage?.store.delete(key).catch(() => undefined); // the hourly job tries again
    return { id };
  }
}
