import { afterAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { deleteOrganization } from '../src/db/delete-org.js';

// Real Postgres with the owner role (as the CLI runs it). BUG-002: a deleted organization must not come back from an old
// token; BUG-003: test resets can forget the trial mailbox, production keeps it.
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);

async function makeOrg(slug: string): Promise<string> {
  const r = await owner.query('SELECT org_id FROM provision_user($1, $2, $3, $4, $5, $6)', [slug, slug, `sub-${slug}`, `${slug}@example.test`, 'Owner', 'org_admin']);
  const orgId = (r.rows[0] as { org_id: string }).org_id;
  await owner.query('INSERT INTO trial_signups (org_id, email_hash, ip_hash) VALUES ($1, $2, $3)', [orgId, `hash-${slug}`, 'ip']);
  return orgId;
}
const exists = async (slug: string) => (await owner.query('SELECT 1 FROM organizations WHERE slug = $1', [slug])).rowCount === 1;
const signup = async (slug: string) => (await owner.query('SELECT org_id FROM trial_signups WHERE email_hash = $1', [`hash-${slug}`])).rows[0] as { org_id: string | null } | undefined;
async function run<T>(fn: (c: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const c = await owner.connect();
  try {
    return await fn(c);
  } finally {
    c.release();
  }
}

afterAll(async () => {
  await owner.query("DELETE FROM trial_signups WHERE email_hash LIKE 'hash-del-%'");
  await owner.end();
});

describe('deleteOrganization', () => {
  it('a dry run counts and changes nothing', async () => {
    const slug = `del-dry-${sfx}`;
    await makeOrg(slug);
    const r = await run((c) => deleteOrganization(c, slug, { dryRun: true, forgetSignup: true }));
    expect(r).toMatchObject({ slug, users: 1, meetings: 0, forgotSignups: 1, deleted: false });
    expect(await exists(slug)).toBe(true);
    expect(await signup(slug)).toBeDefined();
    expect((await owner.query('SELECT 1 FROM retired_slugs WHERE slug = $1', [slug])).rowCount).toBe(0);
  });

  it('deletes, retires the slug, and an old token can no longer re-create the organization (BUG-002)', async () => {
    const slug = `del-ret-${sfx}`;
    await makeOrg(slug);
    expect(await run((c) => deleteOrganization(c, slug))).toMatchObject({ users: 1, forgotSignups: 0, deleted: true });
    expect(await exists(slug)).toBe(false);
    expect((await owner.query('SELECT 1 FROM retired_slugs WHERE slug = $1', [slug])).rowCount).toBe(1);
    // What AuthGuard does with a still-valid token that names the organization:
    await expect(owner.query('SELECT * FROM provision_user($1, $2, $3, $4, $5, $6)', [slug, slug, `sub-${slug}`, `${slug}@example.test`, 'Owner', 'org_admin'])).rejects.toMatchObject({ code: 'DB001' });
    expect(await exists(slug)).toBe(false);
    // Production keeps the trial mailbox record (a deleted trial cannot simply be restarted).
    expect(await signup(slug)).toEqual({ org_id: null });
  });

  it('forgetSignup also drops the trial mailbox record, so a test reset can sign up again (BUG-003)', async () => {
    const slug = `del-fgt-${sfx}`;
    await makeOrg(slug);
    expect(await run((c) => deleteOrganization(c, slug, { forgetSignup: true }))).toMatchObject({ forgotSignups: 1, deleted: true });
    expect(await signup(slug)).toBeUndefined();
  });

  it('refuses a malformed or unknown slug and leaves the database as it was', async () => {
    await expect(run((c) => deleteOrganization(c, "x'; DROP TABLE organizations; --"))).rejects.toThrow('invalid organization slug');
    await expect(run((c) => deleteOrganization(c, `del-none-${sfx}`))).rejects.toThrow('no organization');
    expect((await owner.query('SELECT 1 FROM retired_slugs WHERE slug = $1', [`del-none-${sfx}`])).rowCount).toBe(0);
  });
});
