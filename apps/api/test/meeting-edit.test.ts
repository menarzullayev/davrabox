import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { MeetingsService } from '../src/meetings/meetings.service.js';
import type { AuthedUser } from '../src/auth/auth.guard.js';

// "Edit meeting" (like Zoom): the host or an organization admin changes the title, start time, passcode and waiting room
// after creating the meeting. Integration against the real database (row-level security); no media server needed.
const base = loadConfig();
const cfg = { ...base, PASSCODE_KEY: randomBytes(32).toString('base64') };
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 4 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const svc = new MeetingsService(pool, cfg);
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `me-a-${sfx}`;
const slugB = `me-b-${sfx}`;

async function mkUser(slug: string, sub: string, role: 'org_admin' | 'member'): Promise<AuthedUser> {
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, sub, `${sub}@t.local`, sub, role]);
  return { sub, email: `${sub}@t.local`, name: sub, orgSlug: slug, role, orgId: r.rows[0].org_id, userId: r.rows[0].user_id };
}
const status = async (p: Promise<unknown>) => {
  try {
    await p;
    return 200;
  } catch (e) {
    return (e as { status?: number }).status ?? 500;
  }
};

let host: AuthedUser, member: AuthedUser, orgAdmin: AuthedUser, outsider: AuthedUser;
beforeAll(async () => {
  host = await mkUser(slugA, `host-${sfx}`, 'member');
  member = await mkUser(slugA, `mem-${sfx}`, 'member');
  orgAdmin = await mkUser(slugA, `adm-${sfx}`, 'org_admin');
  outsider = await mkUser(slugB, `out-${sfx}`, 'org_admin');
});
afterAll(async () => {
  await owner.query('DELETE FROM organizations WHERE slug IN ($1,$2)', [slugA, slugB]);
  await pool.end();
  await owner.end();
});

const listed = async (u: AuthedUser, code: string) => (await svc.list(u)).find((m) => m.code === code);

describe('edit meeting', () => {
  it('the host changes title, start time and waiting room; the list shows the new values', async () => {
    const m = await svc.create(host, { title: 'Before', passcode: 'first-pass-1', waitingRoom: true });
    const at = new Date(Date.now() + 86_400_000).toISOString();
    const out = await svc.edit(host, m.code, { title: 'After', scheduledAt: at, waitingRoom: false });
    expect(out).toMatchObject({ code: m.code, title: 'After', waiting_room: false, has_passcode: true, passcode: 'first-pass-1' });
    const row = await listed(host, m.code);
    expect(row?.title).toBe('After');
    expect(new Date(row!.scheduled_at as Date).toISOString()).toBe(at);
    expect(row?.waiting_room).toBe(false);
    // back to an instant meeting
    expect((await svc.edit(host, m.code, { scheduledAt: null })).scheduled_at).toBeNull();
  });

  it('a new passcode replaces the hash and the host can read it back; the old one no longer matches', async () => {
    const m = await svc.create(host, { title: 'Pass', passcode: 'old-pass-11' });
    const out = await svc.edit(host, m.code, { passcode: 'new-pass-22' });
    expect(out.passcode).toBe('new-pass-22');
    const db = (await owner.query('SELECT passcode_hash, passcode_enc FROM meetings WHERE id = $1', [m.id])).rows[0];
    expect(await argon2.verify(db.passcode_hash, 'new-pass-22')).toBe(true);
    expect(await argon2.verify(db.passcode_hash, 'old-pass-11')).toBe(false);
    expect(Buffer.from(db.passcode_enc, 'base64').toString('latin1')).not.toContain('new-pass-22');
    expect((await listed(host, m.code))?.passcode).toBe('new-pass-22');
  });

  it('removing the passcode clears both copies, unless the organization requires one', async () => {
    const m = await svc.create(host, { title: 'Open', passcode: 'remove-me-1' });
    const out = await svc.edit(host, m.code, { passcode: null });
    expect(out).toMatchObject({ has_passcode: false, passcode: null });
    const db = (await owner.query('SELECT passcode_hash, passcode_enc FROM meetings WHERE id = $1', [m.id])).rows[0];
    expect(db).toEqual({ passcode_hash: null, passcode_enc: null });
    await owner.query(
      'INSERT INTO org_policies (org_id, require_passcode) VALUES ($1, true) ON CONFLICT (org_id) DO UPDATE SET require_passcode = true',
      [host.orgId],
    );
    try {
      const n = await svc.create(host, { title: 'Must', passcode: 'keep-me-123' });
      expect(await status(svc.edit(host, n.code, { passcode: null }))).toBe(400);
    } finally {
      await owner.query('UPDATE org_policies SET require_passcode = false WHERE org_id = $1', [host.orgId]);
    }
  });

  it('only the host or an organization admin may edit; another organization cannot see it', async () => {
    const m = await svc.create(host, { title: 'Mine', passcode: 'only-host-1' });
    expect(await status(svc.edit(member, m.code, { title: 'x' }))).toBe(403);
    expect(await status(svc.edit(outsider, m.code, { title: 'x' }))).toBe(404);
    const byAdmin = await svc.edit(orgAdmin, m.code, { title: 'Renamed by admin' });
    expect(byAdmin.title).toBe('Renamed by admin');
    expect(byAdmin.passcode).toBeNull(); // the admin manages the meeting but does not get the passcode
  });

  it('a cancelled meeting cannot be edited, and an empty edit is refused', async () => {
    const m = await svc.create(host, { title: 'Gone', passcode: 'cancel-me-1' });
    expect(await status(svc.edit(host, m.code, {}))).toBe(400);
    await svc.cancel(host, m.code);
    expect(await status(svc.edit(host, m.code, { title: 'x' }))).toBe(409);
  });

  it('is written to the audit log', async () => {
    const m = await svc.create(host, { title: 'Audit', passcode: 'audit-me-11' });
    await svc.edit(host, m.code, { title: 'Audited', passcode: 'audit-me-22' });
    const r = await owner.query("SELECT target FROM audit_log WHERE action = 'meeting.edit' AND target LIKE $1", [`${m.code}:%`]);
    expect(r.rows.map((x) => x.target)).toEqual([`${m.code}:passcode,title`]);
  });
});
