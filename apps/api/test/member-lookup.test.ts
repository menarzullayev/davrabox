import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { Controller, Get, Module, Req, UseGuards } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { loadConfig } from '../src/config.js';
import { AuthGuard, POOL, VERIFIER, type AuthedUser } from '../src/auth/auth.guard.js';
import { AdminGuard } from '../src/admin/admin.controller.js';
import type { Identity } from '../src/auth/jwt.js';

// The database decides a member's role (docs/adr/0004); the token only says who the caller is.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 4 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slug = `ml-${sfx}`;
const ghost = `ml-ghost-${sfx}`;
let orgId = '';
let tokenIdentity: Identity;
let base = '';
let close = async () => undefined as unknown;

@Controller('t')
@UseGuards(AuthGuard)
class WhoController {
  @Get('who')
  who(@Req() req: { user: AuthedUser }) {
    return { role: req.user.role, userId: req.user.userId };
  }
  @Get('admin')
  @UseGuards(AdminGuard)
  admin() {
    return { ok: true };
  }
}

const ident = (sub: string, role: 'org_admin' | 'member', extra: Partial<Identity> = {}): Identity => ({ sub, email: `${sub}@t.local`, name: sub, orgSlug: slug, role, ...extra });
const call = async (path: string, id: Identity) => {
  tokenIdentity = id;
  return fetch(`${base}/t/${path}`, { headers: { Authorization: 'Bearer x' } });
};
const addUser = async (sub: string, role: string) =>
  (await owner.query("INSERT INTO users (org_id, external_sub, email, display_name, role) VALUES ($1,$2,$3,$2,$4) RETURNING id", [orgId, sub, `${sub}@t.local`, role])).rows[0].id as string;
const row = async (sub: string) => (await owner.query('SELECT role, email, xmin::text AS x FROM users WHERE org_id = $1 AND external_sub = $2', [orgId, sub])).rows[0];

beforeAll(async () => {
  orgId = (await owner.query('INSERT INTO organizations (slug, name) VALUES ($1,$1) RETURNING id', [slug])).rows[0].id;
  @Module({ controllers: [WhoController], providers: [{ provide: POOL, useValue: pool }, { provide: VERIFIER, useValue: async () => tokenIdentity }] })
  class M {}
  const app = await NestFactory.create(M, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = (await app.getUrl()).replace('[::1]', '127.0.0.1');
  close = () => app.close();
});
afterAll(async () => {
  await close();
  await owner.query('DELETE FROM organizations WHERE slug IN ($1,$2)', [slug, ghost]);
  await pool.end();
  await owner.end();
});

describe('role comes from the database, never from the token', () => {
  it('a token claiming org_admin for a member is refused on an admin endpoint and does not change the row', async () => {
    await addUser('liar', 'member');
    expect((await call('admin', ident('liar', 'org_admin'))).status).toBe(403);
    expect((await row('liar')).role).toBe('member');
  });

  it('a demoted admin is a member on the very next request with the old token', async () => {
    await addUser('boss', 'org_admin');
    expect((await call('admin', ident('boss', 'org_admin'))).status).toBe(200);
    await owner.query("UPDATE users SET role = 'member' WHERE org_id = $1 AND external_sub = 'boss'", [orgId]);
    expect((await call('admin', ident('boss', 'org_admin'))).status).toBe(403);
    expect(await (await call('who', ident('boss', 'org_admin'))).json()).toMatchObject({ role: 'member' });
    expect((await row('boss')).role).toBe('member');
  });

  it('a normal request writes nothing; a changed email is refreshed once', async () => {
    await addUser('quiet', 'member');
    const before = (await row('quiet')).x;
    await call('who', ident('quiet', 'member'));
    await call('who', ident('quiet', 'member'));
    expect((await row('quiet')).x).toBe(before);
    await call('who', ident('quiet', 'member', { email: 'new@t.local' }));
    const after = await row('quiet');
    expect(after.email).toBe('new@t.local');
    expect(after.x).not.toBe(before);
    await call('who', ident('quiet', 'member', { email: 'new@t.local' }));
    expect((await row('quiet')).x).toBe(after.x);
  });

  it('a token for an organisation that does not exist is refused and creates nothing', async () => {
    expect((await call('who', ident('x', 'org_admin', { orgSlug: ghost }))).status).toBe(401);
    expect((await owner.query('SELECT 1 FROM organizations WHERE slug = $1', [ghost])).rowCount).toBe(0);
  });

  it('the first sign-in of a new account in an existing organisation makes a member, even if the token says org_admin', async () => {
    expect(await (await call('who', ident('newcomer', 'org_admin'))).json()).toMatchObject({ role: 'member' });
    expect((await row('newcomer')).role).toBe('member');
  });
});
