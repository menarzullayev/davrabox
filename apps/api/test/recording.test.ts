import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { MeetingError, MeetingsService } from '../src/meetings/meetings.service.js';
import { platformWrapper } from '../src/files/crypto.js';
import { RecordingService } from '../src/recording/recording.service.js';
import type { AuthedUser } from '../src/auth/auth.guard.js';
import { MemStore, seedRecording } from './legacy-recording.js';

// Integration: the stored (legacy) recordings against real Postgres (RLS). The server records nothing any more; the object
// store is faked and the recordings are seeded the way the old server recorder left them (legacy-recording.ts).
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 4 });
const admin = new Pool({ connectionString: adminUrl, max: 2 });
const meetings = new MeetingsService(pool, cfg);
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `rec-a-${sfx}`;
const slugB = `rec-b-${sfx}`;
const master = randomBytes(32);
const PLAIN = Buffer.concat([Buffer.from('RAW-MP4-MARKER-'), randomBytes(5000)]);

const store = new MemStore();
const rec = new RecordingService(pool, { store, master });

async function mkUser(slug: string, sub: string, role: 'org_admin' | 'member'): Promise<AuthedUser> {
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, sub, `${sub}@t.local`, sub, role]);
  return { sub, email: `${sub}@t.local`, name: sub, orgSlug: slug, role, orgId: r.rows[0].org_id, userId: r.rows[0].user_id };
}
async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 200;
  } catch (e) {
    if (e instanceof MeetingError) return e.status;
    throw e;
  }
}
async function audit(code: string): Promise<string[]> {
  const r = await admin.query('SELECT action FROM audit_log WHERE target LIKE $1 ORDER BY id', [`${code}%`]);
  return r.rows.map((x: { action: string }) => x.action);
}
async function drain(s: Readable): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const p of s) parts.push(p as Buffer);
  return Buffer.concat(parts);
}

let host: AuthedUser, co: AuthedUser, member: AuthedUser, orgAdmin: AuthedUser, outsider: AuthedUser;
beforeAll(async () => {
  host = await mkUser(slugA, `host-${sfx}`, 'member');
  co = await mkUser(slugA, `co-${sfx}`, 'member');
  member = await mkUser(slugA, `mem-${sfx}`, 'member');
  orgAdmin = await mkUser(slugA, `adm-${sfx}`, 'org_admin');
  outsider = await mkUser(slugB, `out-${sfx}`, 'org_admin');
});
afterAll(async () => {
  await admin.query('DELETE FROM organizations WHERE slug IN ($1,$2)', [slugA, slugB]);
  await pool.end();
  await admin.end();
});

const meeting = async () => (await meetings.create(host, { title: 'REC' })) as { id: string; code: string };
const stored = async (m: { id: string }, status: 'ready' | 'failed' | 'active' = 'ready') =>
  seedRecording(admin, store, platformWrapper(master), { orgId: host.orgId, meetingId: m.id, startedBy: host.userId, plain: PLAIN, status });

describe('stored recordings: list and download', () => {
  it('the stored object is encrypted and download returns the original', async () => {
    const m = await meeting();
    const s = await stored(m);
    const blob = store.objects.get(s.objectKey)!;
    expect(blob.includes(Buffer.from('RAW-MP4-MARKER-'))).toBe(false);
    const d = await rec.download(host, s.id);
    expect((await drain(d.stream)).equals(PLAIN)).toBe(true);
    expect(d.name).toMatch(/\.mp4$/);
  });

  it('the host, a co-host and an org admin may download', async () => {
    const m = await meeting();
    const s = await stored(m);
    await meetings.setCohost(host, m.code, co.userId, true);
    for (const who of [host, co, orgAdmin]) expect((await drain((await rec.download(who, s.id)).stream)).equals(PLAIN)).toBe(true);
  });

  it('a recording that never finished (failed, or left in flight) is not downloadable: 409', async () => {
    const m = await meeting();
    expect(await status(rec.download(host, (await stored(m, 'failed')).id))).toBe(409);
    expect(await status(rec.download(host, (await stored(m, 'active')).id))).toBe(409);
  });

  it('records list and download in the audit log', async () => {
    const m = await meeting();
    const s = await stored(m);
    await rec.list(host, m.code);
    await rec.download(host, s.id);
    expect(await audit(m.code)).toContain('recording.list');
    const d = await admin.query("SELECT action FROM audit_log WHERE target = $1 AND action = 'recording.download'", [`${m.code}:${s.id}`]);
    expect(d.rowCount).toBe(1);
  });

  it('download by a plain member is 403 with an audit row; by another organization it is 404', async () => {
    const m = await meeting();
    const s = await stored(m);
    expect(await status(rec.download(member, s.id))).toBe(403);
    expect(await status(rec.download(outsider, s.id))).toBe(404);
    expect(await audit(m.code)).toContain('recording.download.denied');
    for (const bad of ['', 'x', '00000000-0000-0000-0000-000000000000', "1'; DROP TABLE recordings;--"]) {
      expect(await status(rec.download(host, bad))).toBe(404);
    }
  });

  it('list is for managers only and never exposes object keys or wrapped keys', async () => {
    const m = await meeting();
    await stored(m);
    expect(await status(rec.list(member, m.code))).toBe(403);
    expect(await status(rec.list(outsider, m.code))).toBe(404);
    for (const bad of ['', 'x', "1'; DROP TABLE recordings;--", '00000000000']) expect(await status(rec.list(host, bad))).toBe(404);
    const l = await rec.list(orgAdmin, m.code);
    expect(l.length).toBe(1);
    expect(l[0]!.status).toBe('ready');
    expect(Object.keys(l[0]!).sort()).toEqual(['endedAt', 'id', 'sizeBytes', 'startedAt', 'startedBy', 'status']);
  });

  it('"my recordings" lists the finished ones of the meetings the person manages', async () => {
    const m = await meeting();
    const s = await stored(m);
    await stored(m, 'failed');
    const mine = await rec.mine(host);
    expect(mine.enabled).toBe(true);
    expect(mine.items.filter((x) => x.meetingCode === m.code).map((x) => x.id)).toEqual([s.id]);
    expect((await rec.mine(member)).items.some((x) => x.meetingCode === m.code)).toBe(false);
  });

  it('a tampered or truncated stored object fails its integrity check instead of streaming garbage', async () => {
    const m = await meeting();
    const s = await stored(m);
    const good = store.objects.get(s.objectKey)!;
    const bad = Buffer.from(good);
    bad.writeUInt8(bad.readUInt8(100) ^ 0xff, 100);
    store.objects.set(s.objectKey, bad);
    await expect(drain((await rec.download(host, s.id)).stream)).rejects.toThrow();
    store.objects.set(s.objectKey, good.subarray(0, good.length - 10));
    await expect(drain((await rec.download(host, s.id)).stream)).rejects.toThrow();
  });
});

describe('stored recordings: delete', () => {
  it('the host side deletes the object, any plaintext left behind and the row; audited', async () => {
    const m = await meeting();
    const s = await stored(m);
    store.objects.set(s.stagingKey, Buffer.from('left-over plaintext'));
    expect(await status(rec.remove(member, s.id))).toBe(403);
    expect(await audit(m.code)).toContain('recording.delete.denied');
    expect(await rec.remove(host, s.id)).toEqual({ deleted: true });
    expect(store.objects.has(s.objectKey)).toBe(false);
    expect(store.objects.has(s.stagingKey)).toBe(false);
    expect((await admin.query('SELECT 1 FROM recordings WHERE id = $1', [s.id])).rowCount).toBe(0);
    expect(await audit(m.code)).toContain('recording.delete');
  });

  it('a recording left in flight by the old recorder can be deleted too (it can never finish)', async () => {
    const m = await meeting();
    const s = await stored(m, 'active');
    expect(await rec.remove(host, s.id)).toEqual({ deleted: true });
  });
});

describe('stored recordings: storage not configured', () => {
  it('the list says so; the rest answers 503 and touches nothing', async () => {
    const off = new RecordingService(pool, null);
    expect(off.enabled).toBe(false);
    expect((await off.mine(host)).enabled).toBe(false);
    const m = await meeting();
    expect(await status(off.list(host, m.code))).toBe(503);
    expect(await status(off.download(host, '00000000-0000-0000-0000-000000000000'))).toBe(503);
    expect(await status(off.remove(host, '00000000-0000-0000-0000-000000000000'))).toBe(503);
  });
});
