import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { MeetingError, MeetingsService } from '../src/meetings/meetings.service.js';
import { HistoryService, HISTORY_MAX_PER_MEETING } from '../src/meetings/history.service.js';
import { HistoryRetentionJob } from '../src/meetings/history.job.js';
import type { RateLimiter } from '../src/rate-limit/limiter.js';
import type { AuthedUser } from '../src/auth/auth.guard.js';

// Integration: real Postgres (RLS). Call history of decisions 74-77: 24 hours, "Everyone" to all, private to two people.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 4 });
const admin = new Pool({ connectionString: adminUrl, max: 2 });
const meetings = new MeetingsService(pool, cfg);
const open = { hit: async () => ({ allowed: true, count: 1, remaining: 1, retryAfterSec: 0 }) } as unknown as RateLimiter;
const history = new HistoryService(pool, open);
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `hs-a-${sfx}`;
const slugB = `hs-b-${sfx}`;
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
const say = (u: AuthedUser, code: string, payload: string, extra: { kind?: 'chat' | 'private' | 'activity' | 'board'; to?: string; enc?: boolean } = {}) =>
  history.addForMember(u.orgId, u.userId, u.role, code, { kind: extra.kind ?? 'chat', payload, ...(extra.to ? { to: extra.to } : {}), ...(extra.enc ? { enc: true } : {}) });

beforeAll(async () => {
  host = await mkUser(slugA, `hs-host-${sfx}`, 'org_admin');
  ann = await mkUser(slugA, `hs-ann-${sfx}`, 'member');
  bob = await mkUser(slugA, `hs-bob-${sfx}`, 'member');
  outsider = await mkUser(slugB, `hs-out-${sfx}`, 'member');
});
afterAll(async () => {
  await admin.query('DELETE FROM organizations WHERE slug IN ($1,$2)', [slugA, slugB]);
  await pool.end();
  await admin.end();
});

describe('call history', () => {
  it('everyone in the meeting reads the whole "Everyone" history in order, a late joiner too', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'History' });
    await say(ann, m.code, '{"t":"chat","text":"one"}');
    await say(bob, m.code, '{"t":"chat","text":"two"}');
    await say(host, m.code, '{"t":"poll","q":"x"}', { kind: 'activity' });
    const late = await history.listForMember(host.orgId, host.userId, m.code);
    expect(late.items.map((i) => i.kind)).toEqual(['chat', 'chat', 'activity']);
    expect(late.items[0]).toMatchObject({ sender: ann.userId, to: null, enc: false, payload: '{"t":"chat","text":"one"}' });
    expect((await history.listForMember(bob.orgId, bob.userId, m.code)).items).toHaveLength(3);
  });

  it('a private message is read only by the sender and the recipient', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Private' });
    await say(ann, m.code, 'secret for bob', { kind: 'private', to: bob.userId });
    const texts = async (u: AuthedUser) => (await history.listForMember(u.orgId, u.userId, m.code)).items.map((i) => i.payload);
    expect(await texts(ann)).toEqual(['secret for bob']);
    expect(await texts(bob)).toEqual(['secret for bob']);
    expect(await texts(host)).toEqual([]); // not even the host
  });

  it('keeps the encrypted flag and the payload as sent; the server stores ciphertext without reading it', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'E2EE', e2ee: true });
    await say(ann, m.code, 'AAECAwQFBgcICQoL', { enc: true });
    const row = (await history.listForMember(ann.orgId, ann.userId, m.code)).items[0];
    expect(row).toMatchObject({ enc: true, payload: 'AAECAwQFBgcICQoL' });
  });

  it('refuses a private item without a recipient and a recipient on a public item', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Rules' });
    expect(await status(say(ann, m.code, 'x', { kind: 'private' }))).toBe(400);
    expect(await status(say(ann, m.code, 'x', { kind: 'chat', to: bob.userId }))).toBe(400);
  });

  it('another organization cannot read or write; an unknown code is 404', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Walls' });
    await say(ann, m.code, 'hello');
    expect(await status(history.listForMember(outsider.orgId, outsider.userId, m.code))).toBe(404);
    expect(await status(say(outsider, m.code, 'x'))).toBe(404);
    expect(await status(history.listForMember(ann.orgId, ann.userId, '12345678901'))).toBe(404);
    expect(await status(history.listForMember(ann.orgId, ann.userId, 'abc'))).toBe(404);
  });

  it('an ended meeting takes no more history (410 ended) but can still be read', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Ends' });
    await say(ann, m.code, 'before');
    await meetings.end(host, m.code);
    expect(await status(say(ann, m.code, 'after'))).toBe(410);
    expect((await history.listForMember(ann.orgId, ann.userId, m.code)).items).toHaveLength(1);
  });

  it('a removed (banned) member can neither read nor write', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Ban' });
    await admin.query('INSERT INTO meeting_bans (meeting_id, user_id, org_id, banned_by) VALUES ($1, $2, $3, $4)', [m.id, bob.userId, host.orgId, host.userId]);
    expect(await status(say(bob, m.code, 'x'))).toBe(403);
    expect(await status(history.listForMember(bob.orgId, bob.userId, m.code))).toBe(403);
  });

  it('is limited per identity', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Limit' });
    const tight = new HistoryService(pool, { hit: async () => ({ allowed: false, count: 9, remaining: 0, retryAfterSec: 1 }) } as unknown as RateLimiter);
    expect(await status(tight.addForMember(ann.orgId, ann.userId, ann.role, m.code, { kind: 'chat', payload: 'x' }))).toBe(429);
  });

  it('stops at the per-meeting cap', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Cap' });
    await admin.query(
      `INSERT INTO meeting_history (org_id, meeting_id, kind, sender, payload) SELECT $1, $2, 'chat', 'x', 'p' FROM generate_series(1, $3)`,
      [host.orgId, m.id, HISTORY_MAX_PER_MEETING],
    );
    expect(await status(say(ann, m.code, 'one too many'))).toBe(429);
  });

  it('only the host side keeps polls and the whiteboard; a newer snapshot replaces the older one', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Snapshots' });
    expect(await status(say(ann, m.code, '{"t":"snap"}', { kind: 'activity' }))).toBe(403); // a plain member cannot
    expect(await status(say(ann, m.code, '{}', { kind: 'board' }))).toBe(403);
    expect(await status(history.addForGuest({ sid: '00000000-0000-4000-8000-000000000001', mid: m.id, org: host.orgId }, { kind: 'activity', payload: 'x' }))).toBe(403); // nor a guest
    await say(host, m.code, 'v1', { kind: 'activity' });
    await say(host, m.code, 'v2', { kind: 'activity' });
    await say(host, m.code, 'b1', { kind: 'board' });
    await say(ann, m.code, 'chat stays', { kind: 'chat' });
    const items = (await history.listForMember(bob.orgId, bob.userId, m.code)).items;
    expect(items.filter((i) => i.kind === 'activity').map((i) => i.payload)).toEqual(['v2']);
    expect(items.filter((i) => i.kind === 'board').map((i) => i.payload)).toEqual(['b1']);
    expect(items.filter((i) => i.kind === 'chat')).toHaveLength(1);
  });

  it('the hourly job deletes what is older than 24 hours and keeps the rest', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Purge' });
    await say(ann, m.code, 'old');
    await say(ann, m.code, 'new');
    await admin.query(`UPDATE meeting_history SET created_at = now() - interval '25 hours' WHERE meeting_id = $1 AND payload = 'old'`, [m.id]);
    const r = await new HistoryRetentionJob(pool).runOnce();
    expect(r.skipped).toBe(false);
    expect((await history.listForMember(ann.orgId, ann.userId, m.code)).items.map((i) => i.payload)).toEqual(['new']);
  });
});
