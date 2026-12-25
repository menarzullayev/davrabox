import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { MeetingsService } from '../src/meetings/meetings.service.js';
import { PersonalRoomService } from '../src/meetings/personal-room.js';
import { openPasscode, passcodeKeyFrom, sealPasscode } from '../src/meetings/passcode-crypto.js';
import type { AuthedUser } from '../src/auth/auth.guard.js';

// The host (and co-hosts) can look a meeting's passcode up again, like in other meeting apps; nobody else gets it from the
// API. Integration against the real database (row-level security); the media server is not needed here.
const base = loadConfig();
const key = randomBytes(32).toString('base64');
const cfg = { ...base, PASSCODE_KEY: key };
const noKey = { ...base, PASSCODE_KEY: undefined, FILE_MASTER_KEY: undefined };
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 4 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const svc = new MeetingsService(pool, cfg);
const legacy = new MeetingsService(pool, noKey);
const rooms = new PersonalRoomService(pool, passcodeKeyFrom(cfg));
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `pv-a-${sfx}`;
const slugB = `pv-b-${sfx}`;

async function mkUser(slug: string, sub: string, role: 'org_admin' | 'member'): Promise<AuthedUser> {
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, sub, `${sub}@t.local`, sub, role]);
  return { sub, email: `${sub}@t.local`, name: sub, orgSlug: slug, role, orgId: r.rows[0].org_id, userId: r.rows[0].user_id };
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
  await owner.query('DELETE FROM organizations WHERE slug IN ($1,$2)', [slugA, slugB]);
  await pool.end();
  await owner.end();
});

const listed = async (u: AuthedUser, code: string) => (await svc.list(u)).find((m) => m.code === code);

describe('meeting passcode for the host', () => {
  it('is stored encrypted next to the hash, never in clear', async () => {
    const m = await svc.create(host, { title: 'PV', passcode: 'open-sesame-1' });
    expect(m.passcode).toBe('open-sesame-1');
    const row = (await owner.query('SELECT passcode_hash, passcode_enc FROM meetings WHERE id = $1', [m.id])).rows[0];
    expect(row.passcode_hash).toMatch(/^\$argon2id\$/);
    expect(row.passcode_enc).toBeTruthy();
    expect(Buffer.from(row.passcode_enc, 'base64').toString('latin1')).not.toContain('open-sesame-1');
  });

  it('the host sees it in the list and in their role, on every later request', async () => {
    const m = await svc.create(host, { title: 'PV', passcode: 'host-sees-it' });
    expect((await listed(host, m.code))?.passcode).toBe('host-sees-it');
    expect(await svc.myRole(host, m.code)).toMatchObject({ role: 'host', passcode: 'host-sees-it' });
  });

  it('a co-host sees it once promoted, and no longer after the grant is revoked', async () => {
    const m = await svc.create(host, { title: 'PV', passcode: 'cohost-too-1' });
    expect(await listed(co, m.code)).toBeUndefined(); // not theirs, never entered: the code is not shown
    await svc.setCohost(host, m.code, co.userId, true);
    expect((await listed(co, m.code))?.passcode).toBe('cohost-too-1');
    expect(await svc.myRole(co, m.code)).toMatchObject({ role: 'cohost', passcode: 'cohost-too-1' });
    await svc.setCohost(host, m.code, co.userId, false);
    expect(await listed(co, m.code)).toBeUndefined();
    expect(await svc.myRole(co, m.code)).toEqual({ role: 'member' });
  });

  it('other members and org admins never get it (they still see that there is one)', async () => {
    const m = await svc.create(host, { title: 'PV', passcode: 'not-for-you' });
    expect(await listed(member, m.code)).toBeUndefined();
    await owner.query('INSERT INTO meeting_access (meeting_id, user_id, org_id) VALUES ($1, $2, $3)', [m.id, member.userId, member.orgId]); // they were let in once
    for (const u of [member, orgAdmin]) {
      const row = await listed(u, m.code);
      expect(row?.has_passcode).toBe(true);
      expect(row?.passcode).toBeNull();
      expect(JSON.stringify(row)).not.toContain('not-for-you');
      expect((await svc.myRole(u, m.code)).passcode).toBeUndefined();
    }
  });

  it('another organization cannot see the meeting at all', async () => {
    const m = await svc.create(host, { title: 'PV', passcode: 'other-org-no' });
    expect((await svc.list(outsider)).some((x) => x.code === m.code)).toBe(false);
    await expect(svc.myRole(outsider, m.code)).rejects.toMatchObject({ status: 404 });
  });

  it('the list never carries the ciphertext or the host id', async () => {
    const m = await svc.create(host, { title: 'PV', passcode: 'no-leak-1234' });
    const row = (await listed(host, m.code)) as unknown as Record<string, unknown>;
    expect(row).not.toHaveProperty('passcode_enc');
    expect(row).not.toHaveProperty('host_user_id');
  });

  it('meetings without a passcode, or from before it was stored, have none to show', async () => {
    const plain = await svc.create(host, { title: 'PV' });
    expect((await listed(host, plain.code))?.passcode).toBeNull();
    const old = await legacy.create(host, { title: 'PV', passcode: 'hash-only-1' });
    const row = await listed(host, old.code);
    expect(row?.has_passcode).toBe(true);
    expect(row?.passcode).toBeNull();
    expect((await owner.query('SELECT passcode_enc FROM meetings WHERE id = $1', [old.id])).rows[0].passcode_enc).toBeNull();
  });

  it('a value moved to another meeting, or read with another key, does not decrypt', async () => {
    const a = await svc.create(host, { title: 'PV', passcode: 'meeting-a-pass' });
    const b = await svc.create(host, { title: 'PV', passcode: 'meeting-b-pass' });
    const encA = (await owner.query('SELECT passcode_enc FROM meetings WHERE id = $1', [a.id])).rows[0].passcode_enc as string;
    await owner.query('UPDATE meetings SET passcode_enc = $2 WHERE id = $1', [b.id, encA]);
    expect((await listed(host, b.code))?.passcode).toBeNull();
    const other = new MeetingsService(pool, { ...base, PASSCODE_KEY: randomBytes(32).toString('base64') });
    expect((await other.list(host)).find((x) => x.code === a.code)?.passcode).toBeNull();
  });

  it('the personal room shows its owner the passcode, follows a change and forgets a removed one', async () => {
    const r = await rooms.ensure(host, { title: 'Mine', passcode: 'personal-1' });
    expect(r.passcode).toBe('personal-1');
    expect((await rooms.get(host)).room?.passcode).toBe('personal-1');
    expect((await rooms.update(host, { passcode: 'personal-2' })).passcode).toBe('personal-2');
    const off = await rooms.update(host, { passcode: null });
    expect(off.hasPasscode).toBe(false);
    expect(off.passcode).toBeNull();
    expect((await owner.query('SELECT passcode_enc FROM meetings WHERE personal_owner = $1', [host.userId])).rows[0].passcode_enc).toBeNull();
  });
});

describe('passcode key', () => {
  it('uses PASSCODE_KEY, else a key derived from FILE_MASTER_KEY, else none', () => {
    const k = randomBytes(32).toString('base64');
    const m = randomBytes(32).toString('base64');
    expect(passcodeKeyFrom({ PASSCODE_KEY: k, FILE_MASTER_KEY: m })?.equals(Buffer.from(k, 'base64'))).toBe(true);
    const derived = passcodeKeyFrom({ FILE_MASTER_KEY: m })!;
    expect(derived).toHaveLength(32);
    expect(derived.equals(Buffer.from(m, 'base64'))).toBe(false); // never the file master key itself
    expect(passcodeKeyFrom({})).toBeNull();
    expect(() => passcodeKeyFrom({ PASSCODE_KEY: 'c2hvcnQ=' })).toThrow(/32 bytes/);
  });

  it('round-trips and authenticates the meeting id', () => {
    const k = randomBytes(32);
    const sealed = sealPasscode(k, 'id-1', 'abc123');
    expect(openPasscode(k, 'id-1', sealed)).toBe('abc123');
    expect(openPasscode(k, 'id-2', sealed)).toBeNull();
    expect(openPasscode(null, 'id-1', sealed)).toBeNull();
    expect(openPasscode(k, 'id-1', 'garbage')).toBeNull();
  });
});
