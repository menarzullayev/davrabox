import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { MeetingError, MeetingsService } from '../src/meetings/meetings.service.js';
import { HistoryService } from '../src/meetings/history.service.js';
import { HistoryRetentionJob } from '../src/meetings/history.job.js';
import { PollsService } from '../src/meetings/polls.service.js';
import type { RateLimiter } from '../src/rate-limit/limiter.js';
import type { AuthedUser } from '../src/auth/auth.guard.js';

// Integration: real Postgres (RLS). Polls and ballots are held by the API, not by a browser.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 4 });
const admin = new Pool({ connectionString: adminUrl, max: 2 });
const meetings = new MeetingsService(pool, cfg);
const open = { hit: async () => ({ allowed: true, count: 1, remaining: 1, retryAfterSec: 0 }) } as unknown as RateLimiter;
const polls = new PollsService(pool, open, new HistoryService(pool, open));
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `po-a-${sfx}`;
const slugB = `po-b-${sfx}`;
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
let n = 0;
const mk = (u: AuthedUser, code: string, o: { options?: number; multi?: boolean; anon?: boolean } = {}) => {
  const id = `poll-${sfx}-${++n}`;
  return polls.createForMember(u.orgId, u.userId, u.role, code, { id, def: '{"q":"x"}', optionCount: o.options ?? 3, multi: o.multi ?? false, anon: o.anon ?? false }).then(() => id);
};
const vote = (u: AuthedUser, code: string, id: string, choices: number[]) => polls.voteForMember(u.orgId, u.userId, u.role, code, id, choices);
const list = (u: AuthedUser, code: string) => polls.listForMember(u.orgId, u.userId, u.role, code).then((r) => r.polls);

beforeAll(async () => {
  host = await mkUser(slugA, `po-host-${sfx}`, 'org_admin');
  ann = await mkUser(slugA, `po-ann-${sfx}`, 'member');
  bob = await mkUser(slugA, `po-bob-${sfx}`, 'member');
  outsider = await mkUser(slugB, `po-out-${sfx}`, 'member');
});
afterAll(async () => {
  await admin.query('DELETE FROM organizations WHERE slug IN ($1,$2)', [slugA, slugB]);
  await pool.end();
  await admin.end();
});

describe('call polls', () => {
  it('counts ballots on the server; a changed vote replaces the old one; each reader sees their own choice', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Count' });
    await enter(ann, m.id);
    await enter(bob, m.id);
    const id = await mk(host, m.code, { multi: true });
    await vote(ann, m.code, id, [0, 2]);
    await vote(bob, m.code, id, [2]);
    await vote(bob, m.code, id, [1]); // changed, not added
    const asAnn = (await list(ann, m.code))[0]!;
    expect(asAnn).toMatchObject({ id, open: true, counts: [1, 1, 1], voters: 2, mine: [0, 2], def: '{"q":"x"}' });
    expect(asAnn.ballots).toBeUndefined(); // names are for managers only
    expect((await list(bob, m.code))[0]!.mine).toEqual([1]);
    const asHost = (await list(host, m.code))[0]!;
    expect(asHost.mine).toBeNull();
    expect(asHost.ballots?.map((b) => b.voter).sort()).toEqual([ann.userId, bob.userId].sort());
  });

  it('an anonymous poll never gives names, not even to the host; it still counts', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Anon' });
    await enter(ann, m.id);
    const id = await mk(host, m.code, { anon: true });
    await vote(ann, m.code, id, [1]);
    const p = (await list(host, m.code))[0]!;
    expect(p).toMatchObject({ counts: [0, 1, 0], voters: 1 });
    expect(p.ballots).toBeUndefined();
  });

  it('a guest votes and reads with the guest identity', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Guest' });
    const id = await mk(host, m.code);
    const claims = { sid: '00000000-0000-4000-8000-000000000002', mid: m.id, org: host.orgId };
    await polls.voteForGuest(claims, id, [2]);
    expect((await polls.listForGuest(claims)).polls[0]).toMatchObject({ counts: [0, 0, 1], mine: [2] });
    expect((await list(host, m.code))[0]!.ballots).toEqual([{ voter: `guest:${claims.sid}`, choices: [2] }]);
  });

  it('refuses a wrong option index, a repeated or too many choices, and none', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Bad' });
    await enter(ann, m.id);
    const one = await mk(host, m.code);
    const many = await mk(host, m.code, { multi: true });
    expect(await status(vote(ann, m.code, one, [3]))).toBe(400);
    expect(await status(vote(ann, m.code, one, [-1]))).toBe(400);
    expect(await status(vote(ann, m.code, one, [0, 1]))).toBe(400); // single choice
    expect(await status(vote(ann, m.code, one, []))).toBe(400);
    expect(await status(vote(ann, m.code, many, [1, 1]))).toBe(400);
    expect(await status(vote(ann, m.code, many, [0, 1, 2, 2]))).toBe(400);
    expect(await status(vote(ann, m.code, 'nope-nope', [0]))).toBe(404);
    expect((await list(ann, m.code))[0]!.voters).toBe(0);
  });

  it('a closed poll takes no ballots and keeps its result; closing twice is harmless', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Close' });
    await enter(ann, m.id);
    await enter(bob, m.id);
    const id = await mk(host, m.code);
    await vote(ann, m.code, id, [0]);
    await polls.closeForMember(host.orgId, host.userId, host.role, m.code, id);
    await polls.closeForMember(host.orgId, host.userId, host.role, m.code, id);
    expect(await status(vote(bob, m.code, id, [1]))).toBe(409);
    expect(await status(vote(ann, m.code, id, [1]))).toBe(409);
    expect((await list(bob, m.code))[0]).toMatchObject({ open: false, counts: [1, 0, 0], voters: 1 });
  });

  it('only managers create and close; a member and a stranger cannot', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Managers' });
    await enter(ann, m.id);
    expect(await status(mk(ann, m.code))).toBe(403);
    const id = await mk(host, m.code);
    expect(await status(polls.closeForMember(ann.orgId, ann.userId, ann.role, m.code, id))).toBe(403);
    expect(await status(mk(bob, m.code))).toBe(403); // never entered
    expect(await status(polls.createForMember(host.orgId, host.userId, host.role, m.code, { id, def: 'x', optionCount: 3, multi: false, anon: false }))).toBe(409); // same id twice
    expect(await status(polls.createForMember(host.orgId, host.userId, host.role, m.code, { id: 'BAD ID', def: 'x', optionCount: 3, multi: false, anon: false }))).toBe(400);
    expect(await status(polls.createForMember(host.orgId, host.userId, host.role, m.code, { id: `poll-${sfx}-opt`, def: 'x', optionCount: 11, multi: false, anon: false }))).toBe(400);
    const co = await mkUser(slugA, `po-co-${sfx}`, 'member');
    await admin.query('INSERT INTO meeting_cohosts (meeting_id, user_id, org_id) VALUES ($1, $2, $3)', [m.id, co.userId, co.orgId]);
    await polls.closeForMember(co.orgId, co.userId, co.role, m.code, id);
    expect((await list(ann, m.code))[0]!.open).toBe(false);
  });

  it('a removed (banned) member and a member who never entered can neither vote nor read', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Ban' });
    await enter(bob, m.id);
    const id = await mk(host, m.code);
    await admin.query('INSERT INTO meeting_bans (meeting_id, user_id, org_id, banned_by) VALUES ($1, $2, $3, $4)', [m.id, bob.userId, host.orgId, host.userId]);
    expect(await status(vote(bob, m.code, id, [0]))).toBe(403);
    expect(await status(list(bob, m.code))).toBe(403);
    expect(await status(vote(ann, m.code, id, [0]))).toBe(403);
  });

  it('another organization cannot read, vote or see rows (row-level security)', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Walls' });
    const id = await mk(host, m.code);
    expect(await status(list(outsider, m.code))).toBe(404);
    expect(await status(vote(outsider, m.code, id, [0]))).toBe(404);
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('app.current_org', $1, true)", [outsider.orgId]);
      expect((await c.query('SELECT 1 FROM meeting_polls WHERE meeting_id = $1', [m.id])).rowCount).toBe(0);
      expect((await c.query('SELECT 1 FROM meeting_poll_ballots WHERE meeting_id = $1', [m.id])).rowCount).toBe(0);
      await c.query('ROLLBACK');
    } finally {
      c.release();
    }
  });

  it('an ended meeting takes no new polls or ballots but can still be read; the rate limit applies', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Ends' });
    await enter(ann, m.id);
    const id = await mk(host, m.code);
    await vote(ann, m.code, id, [0]);
    const tight = new PollsService(pool, { hit: async () => ({ allowed: false, count: 9, remaining: 0, retryAfterSec: 1 }) } as unknown as RateLimiter, new HistoryService(pool, open));
    expect(await status(tight.voteForMember(ann.orgId, ann.userId, ann.role, m.code, id, [1]))).toBe(429);
    await meetings.end(host, m.code);
    expect(await status(vote(ann, m.code, id, [1]))).toBe(410);
    expect(await status(mk(host, m.code))).toBe(410);
    expect((await list(ann, m.code))[0]!.counts).toEqual([1, 0, 0]);
  });

  it('the hourly job removes polls and their ballots after 24 hours', async () => {
    const m = await meetings.create(host, { waitingRoom: false, title: 'Purge' });
    await enter(ann, m.id);
    const oldId = await mk(host, m.code);
    const newId = await mk(host, m.code);
    await vote(ann, m.code, oldId, [0]);
    await admin.query(`UPDATE meeting_polls SET created_at = now() - interval '25 hours' WHERE meeting_id = $1 AND poll_id = $2`, [m.id, oldId]);
    await new HistoryRetentionJob(pool).runOnce();
    expect((await list(ann, m.code)).map((p) => p.id)).toEqual([newId]);
    expect((await admin.query('SELECT 1 FROM meeting_poll_ballots WHERE meeting_id = $1', [m.id])).rowCount).toBe(0);
  });
});
