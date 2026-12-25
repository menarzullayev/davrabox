import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { MeetingError, MeetingsService } from '../src/meetings/meetings.service.js';
import { GuestService, type GuestWaiting } from '../src/meetings/guest.service.js';
import { TrialLimits } from '../src/signup/trial.guard.js';
import { PERSONAL } from '../src/signup/limits.js';
import { OrgsController } from '../src/auth/orgs.controller.js';
import type { AuthedUser } from '../src/auth/auth.guard.js';

// Integration (real Postgres RLS, real LiveKit): personal workspaces (migration 049) and meeting visibility.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 6 });
const admin = new Pool({ connectionString: adminUrl, max: 2 });
const meetings = new MeetingsService(pool, cfg);
const guests = new GuestService(pool, cfg);
const sfx = Math.random().toString(36).slice(2, 8);
const orgSlug = `pw-org-${sfx}`;
let ipN = 0;
const ip = () => `10.88.${Math.floor(++ipN / 250)}.${(ipN % 250) + 1}`;
const slugs: string[] = [orgSlug];

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p;
    return 200;
  } catch (e) {
    if (e instanceof MeetingError) return e.status;
    throw e;
  }
}

/** A personal workspace made the way the sign-up makes it (create_personal_workspace + member row + open guest policy). */
async function personalUser(tag: string): Promise<AuthedUser> {
  const sub = `${tag}-${sfx}`;
  const w = (await pool.query('SELECT org_id, slug FROM create_personal_workspace($1, $2, $3, $4, $5, $6)', [sub, `Person ${tag}`, `hash-${sub}`, 'ip', PERSONAL.participants, PERSONAL.minutes])).rows[0] as {
    org_id: string;
    slug: string;
  };
  slugs.push(w.slug);
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.current_org', $1, true)", [w.org_id]);
    const u = await c.query(`INSERT INTO users (org_id, external_sub, email, display_name, role) VALUES ($1, $2, $3, $4, 'member') RETURNING id`, [w.org_id, sub, `${sub}@t.local`, sub]);
    await c.query(`INSERT INTO org_policies (org_id, guest_policy) VALUES ($1, 'open')`, [w.org_id]);
    await c.query('COMMIT');
    return { sub, email: `${sub}@t.local`, name: sub, orgSlug: w.slug, role: 'member', orgId: w.org_id, userId: u.rows[0].id };
  } finally {
    c.release();
  }
}

let solo: AuthedUser, orgMember: AuthedUser;
beforeAll(async () => {
  solo = await personalUser('solo');
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [orgSlug, orgSlug, `m-${sfx}`, `m-${sfx}@t.local`, 'M', 'member']);
  orgMember = { sub: `m-${sfx}`, email: `m-${sfx}@t.local`, name: 'M', orgSlug, role: 'member', orgId: r.rows[0].org_id, userId: r.rows[0].user_id };
  await admin.query(`INSERT INTO org_policies (org_id, guest_policy) VALUES ($1, 'waiting_room') ON CONFLICT (org_id) DO UPDATE SET guest_policy = 'waiting_room'`, [orgMember.orgId]);
});
afterAll(async () => {
  await admin.query('DELETE FROM organizations WHERE slug = ANY($1)', [slugs]);
  await pool.end();
  await admin.end();
});

describe('personal workspace', () => {
  it('has one seat: nobody else can be provisioned into it', async () => {
    const r = await pool.query('SELECT org_id FROM member_lookup($1, $2, $3, $4)', [solo.orgSlug, `intruder-${sfx}`, 'i@t.local', 'I']).catch((e: { code?: string }) => e);
    expect((r as { code?: string }).code).toBe('53400');
  });

  it('meetings are always for everyone: guests off is raised to the waiting room, and cannot be set later', async () => {
    const m = await meetings.create(solo, { title: 'Mine', guests: 'off' });
    expect(m.guest_mode).toBe('waiting_room');
    expect(await status(meetings.update(solo, m.code, { guests: 'off' }))).toBe(400);
    expect((await meetings.update(solo, m.code, { guests: 'open' })).guest_mode).toBe('open');
    // A person from anywhere (signed in elsewhere or not at all) gets in through the guest path.
    const joined = await guests.join({ code: m.code, name: 'Friend' }, { ipKey: ip() });
    expect(joined.status).toBe('joined');
  });

  it('a default meeting waits in the lobby for the host', async () => {
    const m = await meetings.create(solo, { title: 'Default' });
    expect(m.guest_mode).toBe('waiting_room');
    const r = (await guests.join({ code: m.code, name: 'Friend' }, { ipKey: ip() })) as GuestWaiting;
    expect(r.status).toBe('waiting');
  });

  it('never expires, but meetings carry the personal size and length caps', async () => {
    const t = new TrialLimits(pool);
    expect(await t.status(solo.orgId)).toMatchObject({ trial: false, expired: false });
    expect(await t.effectiveLimits(solo.orgId)).toEqual({ trial: false, maxParticipants: PERSONAL.participants, maxMinutes: PERSONAL.minutes });
    // A real organisation without a licence row is on the standard plan: the same hour per meeting.
    expect(await t.effectiveLimits(orgMember.orgId)).toMatchObject({ trial: false, maxMinutes: 60 });
  });

  it('the organisation list marks it as personal', async () => {
    const list = await new OrgsController(pool).list({ user: solo });
    expect(list.items).toEqual([expect.objectContaining({ slug: solo.orgSlug, kind: 'personal', role: 'member', active: true })]);
    const org = await new OrgsController(pool).list({ user: orgMember });
    expect(org.items[0]).toMatchObject({ kind: 'organization' });
  });

  it('one live workspace per mailbox record', async () => {
    const again = await pool.query('SELECT * FROM create_personal_workspace($1, $2, $3, $4, 10, 30)', [`dup-${sfx}`, 'Dup', `hash-solo-${sfx}`, 'ip']).catch((e: { code?: string }) => e);
    expect((again as { code?: string }).code).toBe('23505');
  });
});

describe('meeting visibility of a real organisation', () => {
  it('"only for my organisation" (guests off): outsiders are refused with org_only, members still join', async () => {
    const m = await meetings.create(orgMember, { title: 'Internal', guests: 'off' });
    expect(m.guest_mode).toBe('off');
    const e = await guests.join({ code: m.code, name: 'Outsider' }, { ipKey: ip() }).catch((x) => x as MeetingError);
    expect(e).toBeInstanceOf(MeetingError);
    expect((e as MeetingError).status).toBe(403);
    expect((e as MeetingError).extra).toMatchObject({ code: 'org_only' });
    // A signed-in person of ANOTHER workspace cannot see it as a member either (tenant isolation): 404 on the member path.
    expect(await status(meetings.join(solo, m.code))).toBe(404);
    expect((await meetings.join(orgMember, m.code)).status).toBe('joined');
  });

  it('"for everyone": anyone with the code gets in through the waiting room the organisation requires', async () => {
    const m = await meetings.create(orgMember, { title: 'Public', guests: 'waiting_room' });
    const r = (await guests.join({ code: m.code, name: 'Visitor' }, { ipKey: ip() })) as GuestWaiting;
    expect(r.status).toBe('waiting');
    // Never looser than the organisation allows.
    expect(await status(meetings.create(orgMember, { title: 'Too open', guests: 'open' }))).toBe(400);
  });
});
