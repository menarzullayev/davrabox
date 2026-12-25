import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { CROP_RETENTION_LOCK, CropRetentionJob } from '../src/attendance/crop-retention.job.js';
import type { AttendanceStore } from '../src/attendance/store.js';

// Integration against real Postgres (RLS, column grants) with a controllable clock; the object store is a double.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 6 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slug = `crop-ret-${sfx}`;
const DAY = 86_400_000;
const now = Date.now();
const ago = (days: number) => new Date(now - days * DAY).toISOString();

class Objects implements AttendanceStore {
  deleted: string[] = [];
  fail = false;
  async put() {}
  async get(): Promise<Buffer> {
    throw new Error('not used');
  }
  async delete(k: string) {
    if (this.fail) throw new Error('storage down');
    this.deleted.push(k);
  }
}

let orgId = '';
let empId = '';
const orgs: string[] = [];
const job = (store: AttendanceStore | null) => new CropRetentionJob(pool, { store, now: () => now, onlyOrgs: orgs });

async function checkin(daysAgo: number, withCrop = true): Promise<{ id: string; key: string }> {
  const id = randomUUID();
  const key = `attendance/${orgId}/${empId}/checkins/${id}`;
  await owner.query(
    `INSERT INTO attendance_checkins (id, org_id, employee_id, kind, at, crop_object_key, crop_wrapped_key, crop_kek_id) VALUES ($1,$2,$3,'in',$4,$5,$6,$7)`,
    [id, orgId, empId, ago(daysAgo), withCrop ? key : null, withCrop ? 'wrapped' : null, withCrop ? '' : null],
  );
  return { id, key };
}
const row = async (id: string) => (await owner.query('SELECT crop_object_key, crop_wrapped_key, crop_kek_id FROM attendance_checkins WHERE id = $1', [id])).rows[0];
const setDays = (days: number | null) =>
  owner.query('INSERT INTO attendance_settings (org_id, photo_retention_days) VALUES ($1,$2) ON CONFLICT (org_id) DO UPDATE SET photo_retention_days = $2', [orgId, days]);
const purgeAudits = async () => Number((await owner.query("SELECT count(*) FROM audit_log WHERE org_id = $1 AND action = 'attendance.crop.purge'", [orgId])).rows[0].count);

beforeAll(async () => {
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, `u-${sfx}`, `u-${sfx}@t.local`, 'U', 'org_admin']);
  orgId = r.rows[0].org_id;
  orgs.push(orgId);
  empId = (await owner.query('INSERT INTO attendance_employees (org_id, user_id) VALUES ($1,$2) RETURNING id', [orgId, r.rows[0].user_id])).rows[0].id;
});
beforeEach(async () => {
  await owner.query('DELETE FROM attendance_checkins WHERE org_id = $1', [orgId]);
});
afterAll(async () => {
  await owner.query('DELETE FROM organizations WHERE slug = $1', [slug]);
  await pool.end();
  await owner.end();
});

describe('check-in photo retention (photo_retention_days)', () => {
  it('uses one year when the organization has not chosen a period (NULL days), so photos never pile up for ever', async () => {
    await setDays(null);
    const old = await checkin(366);
    const kept = await checkin(364);
    const objects = new Objects();
    expect(await job(objects).runOnce()).toMatchObject({ skipped: false, purged: 1, failures: 0 });
    expect(objects.deleted).toEqual([old.key]);
    expect((await row(kept.id)).crop_object_key).toBe(kept.key);
  });

  it('deletes the object and clears the crop of check-ins older than the retention days; the check-in row and newer crops stay', async () => {
    await setDays(30);
    const old = await checkin(31);
    const older = await checkin(200);
    const fresh = await checkin(29);
    const bare = await checkin(90, false);
    const before = await purgeAudits();
    const objects = new Objects();
    const rep = await job(objects).runOnce();
    expect(rep).toMatchObject({ skipped: false, purged: 2, failures: 0 });
    expect(objects.deleted.sort()).toEqual([old.key, older.key].sort());
    expect(await row(old.id)).toEqual({ crop_object_key: null, crop_wrapped_key: null, crop_kek_id: null });
    expect(await row(older.id)).toEqual({ crop_object_key: null, crop_wrapped_key: null, crop_kek_id: null });
    expect((await row(fresh.id)).crop_object_key).toBe(fresh.key);
    expect(await row(bare.id)).toBeDefined(); // the attendance record itself is never deleted
    expect(await purgeAudits()).toBe(before + 1);
    // A second pass finds nothing more to do.
    expect(await job(objects).runOnce()).toMatchObject({ purged: 0, failures: 0 });
  });

  it('keeps the crop key when the object cannot be deleted, so the next pass retries', async () => {
    await setDays(7);
    const old = await checkin(10);
    const objects = new Objects();
    objects.fail = true;
    expect(await job(objects).runOnce()).toMatchObject({ purged: 0, failures: 1 });
    expect((await row(old.id)).crop_object_key).toBe(old.key);
    objects.fail = false;
    expect(await job(objects).runOnce()).toMatchObject({ purged: 1, failures: 0 });
    expect((await row(old.id)).crop_object_key).toBeNull();
  });

  it('clears nothing without object storage (the objects might still exist) and reports it', async () => {
    await setDays(7);
    const old = await checkin(10);
    expect(await job(null).runOnce()).toMatchObject({ purged: 0, failures: 1 });
    expect((await row(old.id)).crop_object_key).toBe(old.key);
  });

  it('deletes the reference photos of people who left more than 30 days ago, not of those who left lately', async () => {
    const leaver = async (days: number) => {
      const n = randomUUID().slice(0, 8);
      const u = (await pool.query('SELECT user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, `l-${n}`, `l-${n}@t.local`, 'L', 'member'])).rows[0].user_id;
      const e = (await owner.query('INSERT INTO attendance_employees (org_id, user_id) VALUES ($1,$2) RETURNING id', [orgId, u])).rows[0].id;
      await owner.query('UPDATE attendance_employees SET active = false, ended_on = $2 WHERE id = $1', [e, ago(days).slice(0, 10)]);
      const key = `attendance/${orgId}/${e}/x`;
      await owner.query("INSERT INTO attendance_photos (org_id, employee_id, object_key, wrapped_key, embedding_enc, embedding_wrapped_key, quality, consent_at, consent_by, consent_version) VALUES ($1,$2,$3,'w','\\x00','w',1,now(),$4,'v1')", [orgId, e, key, u]);
      return key;
    };
    const old = await leaver(32);
    const recent = await leaver(28);
    const objects = new Objects();
    expect(await job(objects).runOnce()).toMatchObject({ purged: 1, failures: 0 });
    expect(objects.deleted).toEqual([old]);
    expect((await owner.query('SELECT object_key FROM attendance_photos WHERE org_id = $1', [orgId])).rows).toEqual([{ object_key: recent }]);
  });

  it('skips its turn while another instance holds the lock', async () => {
    const c = await pool.connect();
    try {
      await c.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [CROP_RETENTION_LOCK]);
      expect(await job(new Objects()).runOnce()).toMatchObject({ skipped: true, purged: 0 });
    } finally {
      await c.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [CROP_RETENTION_LOCK]);
      c.release();
    }
  });
});
