import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { MeetingError, MeetingsService } from '../src/meetings/meetings.service.js';
import { HistoryService } from '../src/meetings/history.service.js';
import { HistoryRetentionJob } from '../src/meetings/history.job.js';
import { E2eeRelayService } from '../src/meetings/e2ee-relay.service.js';
import type { RateLimiter } from '../src/rate-limit/limiter.js';
import type { AuthedUser } from '../src/auth/auth.guard.js';

// Integration: real Postgres (RLS). The E2EE stage-2 relay stores opaque announcements and sealed sender keys; the server
// decides only who wrote a row (always the caller) and who may read it (the recipient; hellos: everyone in the meeting).
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 4 });
const admin = new Pool({ connectionString: adminUrl, max: 2 });
const meetings = new MeetingsService(pool, cfg);
const open = { hit: async () => ({ allowed: true, count: 1, remaining: 1, retryAfterSec: 0 }) } as unknown as RateLimiter;
const relay = new E2eeRelayService(pool, open, new HistoryService(pool, open));
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `er-a-${sfx}`;
const slugB = `er-b-${sfx}`;
let host: AuthedUser, ann: AuthedUser, bob: AuthedUser, outsider: AuthedUser;

async function mkUser(slug: string, sub: string, role: 'org_admin' | 'member'): Promise<AuthedUser> {
  const r = await pool.query('SELECT org_id, user_id, role FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, `Org ${slug}`, sub, `${sub}@t.local`, sub, role]);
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
const enter = (u: AuthedUser, meetingId: string) =>
  admin.query('INSERT INTO meeting_access (meeting_id, user_id, org_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [meetingId, u.userId, u.orgId]);
const hello = (u: AuthedUser, code: string, payload: string) => relay.helloForMember(u.orgId, u.userId, u.role, code, payload);
const keys = (u: AuthedUser, code: string, items: Array<{ to: string; payload: string }>) => relay.keysForMember(u.orgId, u.userId, u.role, code, items);
const state = (u: AuthedUser, code: string) => relay.stateForMember(u.orgId, u.userId, u.role, code);

beforeAll(async () => {
  host = await mkUser(slugA, `er-host-${sfx}`, 'org_admin');
  ann = await mkUser(slugA, `er-ann-${sfx}`, 'member');
  bob = await mkUser(slugA, `er-bob-${sfx}`, 'member');
  outsider = await mkUser(slugB, `er-out-${sfx}`, 'member');
});
afterAll(async () => {
  await admin.query('DELETE FROM organizations WHERE slug IN ($1,$2)', [slugA, slugB]);
  await pool.end();
  await admin.end();
});

describe('E2EE key relay', () => {
  it('everyone in the meeting reads every hello; a sealed key reaches only its recipient; the writer is always the caller', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Relay', e2ee: true });
    await enter(ann, m.id);
    await enter(bob, m.id);
    await hello(host, m.code, 'h-host');
    await hello(ann, m.code, 'h-ann-1');
    await hello(ann, m.code, 'h-ann-2'); // the latest replaces the earlier one
    await keys(host, m.code, [{ to: ann.userId, payload: 'k-host-ann' }, { to: bob.userId, payload: 'k-host-bob' }]);
    await keys(host, m.code, [{ to: ann.userId, payload: 'k-host-ann-2' }]);
    const sa = await state(ann, m.code);
    expect(sa.hellos).toEqual(expect.arrayContaining([{ identity: host.userId, payload: 'h-host' }, { identity: ann.userId, payload: 'h-ann-2' }]));
    expect(sa.hellos).toHaveLength(2);
    expect(sa.keys).toEqual([{ from: host.userId, payload: 'k-host-ann-2' }]);
    expect((await state(bob, m.code)).keys).toEqual([{ from: host.userId, payload: 'k-host-bob' }]);
    expect((await state(host, m.code)).keys).toEqual([]); // nobody sent the host anything
  });

  it('an incremental read (`since`) gives only what changed; a full read still gives everything', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Since', e2ee: 'auto' });
    await enter(ann, m.id);
    await hello(host, m.code, 'h-host');
    await keys(host, m.code, [{ to: ann.userId, payload: 'k-1' }]);
    await admin.query(`UPDATE meeting_e2ee_hellos SET updated_at = now() - interval '1 minute' WHERE meeting_id = $1`, [m.id]);
    await admin.query(`UPDATE meeting_e2ee_keys SET updated_at = now() - interval '1 minute' WHERE meeting_id = $1`, [m.id]);
    const full = await state(ann, m.code);
    expect(full).toMatchObject({ hellos: [{ payload: 'h-host' }], keys: [{ payload: 'k-1' }] });
    const since = (at: string) => relay.stateForMember(ann.orgId, ann.userId, ann.role, m.code, at);
    expect(await since(full.at)).toMatchObject({ hellos: [], keys: [] });
    await keys(host, m.code, [{ to: ann.userId, payload: 'k-2' }]);
    expect(await since(full.at)).toMatchObject({ hellos: [], keys: [{ from: host.userId, payload: 'k-2' }] });
  });

  it('a guest writes and reads under its guest identity', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Guest relay', e2ee: true });
    const claims = { sid: '00000000-0000-4000-8000-0000000000aa', mid: m.id, org: host.orgId };
    await relay.helloForGuest(claims, 'h-guest');
    await keys(host, m.code, [{ to: `guest:${claims.sid}`, payload: 'k-for-guest' }]);
    await relay.keysForGuest(claims, [{ to: host.userId, payload: 'k-from-guest' }]);
    expect((await relay.stateForGuest(claims)).keys).toEqual([{ from: host.userId, payload: 'k-for-guest' }]);
    expect((await state(host, m.code)).keys).toEqual([{ from: `guest:${claims.sid}`, payload: 'k-from-guest' }]);
    expect((await state(host, m.code)).hellos).toEqual([{ identity: `guest:${claims.sid}`, payload: 'h-guest' }]);
  });

  it('refuses bad input: oversize payload, a key to oneself, a repeated or malformed recipient, too many at once, none', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Bad', e2ee: true });
    expect(await status(hello(host, m.code, 'x'.repeat(2049)))).toBe(400);
    expect(await status(hello(host, m.code, ''))).toBe(400);
    expect(await status(keys(host, m.code, [{ to: host.userId, payload: 'k' }]))).toBe(400);
    expect(await status(keys(host, m.code, [{ to: ann.userId, payload: 'a' }, { to: ann.userId, payload: 'b' }]))).toBe(400);
    expect(await status(keys(host, m.code, [{ to: 'someone', payload: 'k' }]))).toBe(400);
    expect(await status(keys(host, m.code, [{ to: ann.userId, payload: 'x'.repeat(2049) }]))).toBe(400);
    expect(await status(keys(host, m.code, Array.from({ length: 301 }, (_, i) => ({ to: `guest:g${i}`, payload: 'k' }))))).toBe(400);
    expect(await status(keys(host, m.code, []))).toBe(400);
  });

  it('a member who never entered, a removed member and another organization get nothing (row-level security too)', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Walls', e2ee: true });
    await enter(bob, m.id);
    await hello(host, m.code, 'h-host');
    expect(await status(state(ann, m.code))).toBe(403); // never entered
    expect(await status(hello(ann, m.code, 'x'))).toBe(403);
    await admin.query('INSERT INTO meeting_bans (meeting_id, user_id, org_id, banned_by) VALUES ($1, $2, $3, $4)', [m.id, bob.userId, host.orgId, host.userId]);
    expect(await status(state(bob, m.code))).toBe(403);
    expect(await status(keys(bob, m.code, [{ to: host.userId, payload: 'k' }]))).toBe(403);
    expect(await status(state(outsider, m.code))).toBe(404);
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_org', $1, true)", [outsider.orgId]);
      expect((await c.query('SELECT 1 FROM meeting_e2ee_hellos WHERE meeting_id = $1', [m.id])).rowCount).toBe(0);
      expect((await c.query('SELECT 1 FROM meeting_e2ee_keys WHERE meeting_id = $1', [m.id])).rowCount).toBe(0);
      await c.query('ROLLBACK');
    } finally {
      c.release();
    }
  });

  it('an ended meeting takes and gives nothing; the rate limit applies; the hourly job removes rows older than 24 hours', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Ends', e2ee: true });
    await enter(ann, m.id);
    await hello(host, m.code, 'old');
    await keys(host, m.code, [{ to: ann.userId, payload: 'old-k' }]);
    const tight = new E2eeRelayService(pool, { hit: async () => ({ allowed: false, count: 9, remaining: 0, retryAfterSec: 1 }) } as unknown as RateLimiter, new HistoryService(pool, open));
    expect(await status(tight.stateForMember(ann.orgId, ann.userId, ann.role, m.code))).toBe(429);
    await admin.query(`UPDATE meeting_e2ee_hellos SET updated_at = now() - interval '25 hours' WHERE meeting_id = $1`, [m.id]);
    await admin.query(`UPDATE meeting_e2ee_keys SET updated_at = now() - interval '25 hours' WHERE meeting_id = $1`, [m.id]);
    await new HistoryRetentionJob(pool).runOnce();
    expect(await state(ann, m.code)).toMatchObject({ hellos: [], keys: [] });
    await meetings.end(host, m.code);
    expect(await status(state(ann, m.code))).toBe(410);
    expect(await status(hello(host, m.code, 'x'))).toBe(410);
  });
});
