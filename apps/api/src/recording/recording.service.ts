import type { Readable } from 'node:stream';
import type { Pool, PoolClient } from 'pg';
import { withTenant } from '../db/tenant.js';
import type { AuthedUser } from '../auth/auth.guard.js';
import { MeetingError } from '../meetings/meetings.service.js';
import { decryptStream } from './recording-crypto.js';
import { unwrapDataKeyWith } from '../files/crypto.js';
import { KeyResolver, KeyUnavailableError } from '../byok/key-resolver.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE_RE = /^[0-9]{11,12}$/;

/** Where the stored recordings live (the recordings bucket). Faked in tests; S3Store in production. */
export interface ObjectStore {
  get(key: string): Promise<Readable>;
  delete(key: string): Promise<void>;
}

export interface RecordingDeps {
  store: ObjectStore;
  master: Buffer;
  /** Finds the key that wraps each recording's data key: the organization's own key (BYOK) or the master key. Defaults to a resolver on `master`. */
  keys?: KeyResolver;
}

export interface RecordingSummary {
  id: string;
  status: string;
  startedAt: Date;
  endedAt: Date | null;
  sizeBytes: number | null;
  startedBy: string;
}

interface MeetingInfo {
  id: string;
  manages: boolean;
}

function safeFileName(title: string, at: Date): string {
  const base = title.replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^[._]+|[._]+$/g, '').slice(0, 60) || 'recording';
  return `${base}-${at.toISOString().slice(0, 10)}.mp4`;
}

/**
 * Recordings the server stored before recordings moved to the browser (owner decision 2026-12-15). The server records
 * nothing any more (local recording: meetings.service setLocalRecording keeps only the consent flag); what it stored before
 * stays listable, downloadable and deletable by the host, a co-host or an organization admin until retention removes it.
 * Every file is envelope-encrypted (recording-crypto.ts) and decrypted on the fly, so authorization is checked on every
 * request. Every action, including each refusal, is audited. Without the storage settings (S3 + FILE_MASTER_KEY) the list
 * still answers (enabled=false) and the rest answers 503.
 */
export class RecordingService {
  private readonly keys: KeyResolver | null;

  constructor(private readonly pool: Pool, private readonly deps: RecordingDeps | null) {
    this.keys = deps ? (deps.keys ?? new KeyResolver(pool, deps.master)) : null;
  }

  get enabled(): boolean {
    return this.deps !== null;
  }

  private require(): RecordingDeps {
    if (!this.deps) throw new MeetingError(503, 'recording storage is not configured');
    return this.deps;
  }

  // --- API ------------------------------------------------------------------------------------------------------

  /**
   * The "Recordings" section of the app: finished recordings of the meetings this person manages (host or co-host; an
   * organization admin sees the organization's). Works without the storage settings too (enabled=false), so the page can
   * say so instead of offering downloads that cannot work. Downloads go through download(), which checks again.
   */
  async mine(user: AuthedUser): Promise<{ enabled: boolean; items: Array<{ id: string; meetingCode: string; title: string; startedAt: Date; endedAt: Date | null; sizeBytes: number | null }> }> {
    const items = await withTenant(this.pool, user.orgId, async (c) => {
      const r = await c.query(
        `SELECT r.id, m.code, m.title, r.started_at, r.ended_at, r.size_bytes::float8 AS size_bytes
           FROM recordings r JOIN meetings m ON m.id = r.meeting_id
          WHERE r.status = 'ready'
            AND ($2 OR m.host_user_id = $1 OR EXISTS (SELECT 1 FROM meeting_cohosts ch WHERE ch.meeting_id = m.id AND ch.user_id = $1))
          ORDER BY r.started_at DESC LIMIT 100`,
        [user.userId, user.role === 'org_admin'],
      );
      return r.rows.map((x) => ({ id: x.id as string, meetingCode: x.code as string, title: x.title as string, startedAt: x.started_at as Date, endedAt: x.ended_at as Date | null, sizeBytes: x.size_bytes as number | null }));
    });
    return { enabled: this.enabled, items };
  }

  async list(user: AuthedUser, code: string): Promise<RecordingSummary[]> {
    this.require();
    const m = await this.meeting(user, code);
    if (!m.manages) await this.refuse(user, 'recording.list.denied', code, 'forbidden', 403, 'only the host can do this');
    return withTenant(this.pool, user.orgId, async (c) => {
      const r = await c.query(
        `SELECT id, status, started_at, ended_at, size_bytes::float8 AS size_bytes, started_by FROM recordings
         WHERE meeting_id = $1 ORDER BY started_at DESC LIMIT 100`,
        [m.id],
      );
      await this.audit(c, user, 'recording.list', code);
      return r.rows.map((x) => ({ id: x.id, status: x.status, startedAt: x.started_at, endedAt: x.ended_at, sizeBytes: x.size_bytes, startedBy: x.started_by }));
    });
  }

  async download(user: AuthedUser, id: string): Promise<{ name: string; stream: Readable }> {
    const { store } = this.require();
    if (!UUID_RE.test(id)) throw new MeetingError(404, 'recording not found');
    const row = await withTenant(this.pool, user.orgId, async (c) => {
      const r = await c.query(
        `SELECT r.id, r.status, r.object_key, r.wrapped_key, r.kek_id, r.started_at, m.code, m.title,
                (m.host_user_id = $2 OR EXISTS (SELECT 1 FROM meeting_cohosts ch WHERE ch.meeting_id = m.id AND ch.user_id = $2)) AS manages
         FROM recordings r JOIN meetings m ON m.id = r.meeting_id WHERE r.id = $1`,
        [id, user.userId],
      );
      return r.rows[0] as { id: string; status: string; object_key: string; wrapped_key: string | null; kek_id: string | null; started_at: Date; code: string; title: string; manages: boolean } | undefined;
    });
    if (!row) throw new MeetingError(404, 'recording not found'); // also another organization's recording (RLS)
    if (!(row.manages || user.role === 'org_admin')) await this.refuse(user, 'recording.download.denied', row.code, id, 403, 'only the host can do this');
    // Only a finished recording has a file; nothing can finish any more (migration 035 failed the unfinished ones).
    if (row.status !== 'ready' || !row.wrapped_key) throw new MeetingError(409, 'the recording failed');
    let dataKey: Buffer;
    try {
      dataKey = await unwrapDataKeyWith(await this.keys!.wrapperForRead(user.orgId, row.kek_id), id, row.wrapped_key);
    } catch (e) {
      // The customer key is disabled, revoked, unreachable or not the one this recording was written with: stop, never fall back.
      if (e instanceof KeyUnavailableError) await this.refuse(user, 'recording.download.denied', row.code, `kms_${e.reason}`, e.status, e.status === 500 ? 'the recording failed its integrity check' : e.message);
      throw new MeetingError(500, 'the recording failed its integrity check');
    }
    let src: Readable;
    try {
      src = await store.get(row.object_key);
    } catch {
      throw new MeetingError(404, 'recording not found');
    }
    await withTenant(this.pool, user.orgId, (c) => this.audit(c, user, 'recording.download', `${row.code}:${id}`));
    const out = decryptStream(dataKey, id);
    src.on('error', (e) => out.destroy(e));
    out.on('close', () => src.destroy());
    src.pipe(out);
    return { name: safeFileName(row.title, row.started_at), stream: out };
  }

  /** Deletes one stored recording (its object, any plaintext left behind, and its row). Host side or org admin. Audited. */
  async remove(user: AuthedUser, id: string): Promise<{ deleted: true }> {
    const { store } = this.require();
    if (!UUID_RE.test(id)) throw new MeetingError(404, 'recording not found');
    const row = await withTenant(this.pool, user.orgId, async (c) => {
      const r = await c.query(
        `SELECT r.id, r.status, r.object_key, r.staging_key, m.code,
                (m.host_user_id = $2 OR EXISTS (SELECT 1 FROM meeting_cohosts ch WHERE ch.meeting_id = m.id AND ch.user_id = $2)) AS manages
         FROM recordings r JOIN meetings m ON m.id = r.meeting_id WHERE r.id = $1`,
        [id, user.userId],
      );
      return r.rows[0] as { id: string; status: string; object_key: string; staging_key: string; code: string; manages: boolean } | undefined;
    });
    if (!row) throw new MeetingError(404, 'recording not found'); // also another organization's recording (RLS)
    if (!(row.manages || user.role === 'org_admin')) await this.refuse(user, 'recording.delete.denied', row.code, id, 403, 'only the host can do this');
    // Objects first: a row is only dropped once nothing of it is left in storage (the same order as retention).
    try {
      await store.delete(row.object_key);
      await store.delete(row.staging_key);
    } catch {
      throw new MeetingError(502, 'the storage is unavailable, try again');
    }
    await withTenant(this.pool, user.orgId, async (c) => {
      await c.query('DELETE FROM recordings WHERE id = $1', [id]);
      await this.audit(c, user, 'recording.delete', `${row.code}:${id}`);
    });
    return { deleted: true };
  }

  // --- helpers ---------------------------------------------------------------------------------------------------

  private async meeting(user: AuthedUser, code: string): Promise<MeetingInfo> {
    if (!CODE_RE.test(code)) throw new MeetingError(404, 'meeting not found');
    return withTenant(this.pool, user.orgId, async (c) => {
      const r = await c.query(
        `SELECT m.id,
                (m.host_user_id = $2 OR EXISTS (SELECT 1 FROM meeting_cohosts ch WHERE ch.meeting_id = m.id AND ch.user_id = $2)) AS manages
         FROM meetings m WHERE m.code = $1`,
        [code, user.userId],
      );
      const row = r.rows[0] as MeetingInfo | undefined;
      if (!row) throw new MeetingError(404, 'meeting not found');
      return { ...row, manages: row.manages || user.role === 'org_admin' };
    });
  }

  /** Writes the audit row in its own transaction (so it survives the refusal) and throws the refusal. */
  private async refuse(user: AuthedUser, action: string, code: string, reason: string, status: number, message: string): Promise<never> {
    await withTenant(this.pool, user.orgId, (c) => this.audit(c, user, action, `${code}:${reason}`));
    throw new MeetingError(status, message);
  }

  private audit(c: PoolClient, user: AuthedUser, action: string, target: string) {
    return c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [user.orgId, user.userId, action, target]);
  }
}
