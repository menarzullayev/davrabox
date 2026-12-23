import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { Controller, Get, Module, Req, UseGuards } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { loadConfig } from '../src/config.js';
import { AuthGuard, IDENTITY_VERIFIER, POOL, VERIFIER, type AuthedUser } from '../src/auth/auth.guard.js';
import { OrgsController, UsableOrgsController } from '../src/auth/orgs.controller.js';
import { MeetingsService } from '../src/meetings/meetings.service.js';

// Integration: multi-organisation accounts (decisions 88-92) against real Postgres. The token names the home organisation;
// the X-Org header may name another organisation of the same account; membership and ROLE then come from the database.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 4 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slugA = `mo-a-${sfx}`;
const slugB = `mo-b-${sfx}`;
const slugC = `mo-c-${sfx}`;
const sub = `mo-ann-${sfx}`;

let base = '';
let close = async () => undefined as unknown;
let orgA = '', orgB = '', userA = '', userB = '';

@Controller('t')
@UseGuards(AuthGuard)
class WhoController {
  @Get('who')
  who(@Req() req: { user: AuthedUser }) {
    return { orgId: req.user.orgId, userId: req.user.userId, role: req.user.role, slug: req.user.orgSlug };
  }
}

async function provision(slug: string, s: string, role: 'org_admin' | 'member') {
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, `Org ${slug}`, s, `${s}@t.local`, s, role]);
  return { org: r.rows[0].org_id as string, user: r.rows[0].user_id as string };
}

beforeAll(async () => {
  // Ann: admin of her home organisation A (the token says so)...
  ({ org: orgA, user: userA } = await provision(slugA, sub, 'org_admin'));
  // ...and a plain member of B, where somebody else is the admin. Her B row is made by the database side (the invitation will).
  const b = await provision(slugB, `mo-bob-${sfx}`, 'org_admin');
  orgB = b.org;
  userB = (await owner.query("INSERT INTO users (org_id, external_sub, email, display_name, role) VALUES ($1,$2,$3,'Ann','member') RETURNING id", [orgB, sub, `${sub}@t.local`])).rows[0].id;
  // C exists but Ann is not in it.
  await provision(slugC, `mo-cy-${sfx}`, 'org_admin');
  const verifier = async () => ({ sub, email: `${sub}@t.local`, name: 'Ann', orgSlug: slugA, role: 'org_admin' as const });
  // As in production: the identity verifier (used whenever X-Org is sent) carries only a placeholder role.
  const identityVerifier = async () => ({ ...(await verifier()), role: 'member' as const });
  @Module({
    controllers: [WhoController, OrgsController, UsableOrgsController],
    providers: [{ provide: POOL, useValue: pool }, { provide: VERIFIER, useValue: verifier }, { provide: IDENTITY_VERIFIER, useValue: identityVerifier }],
  })
  class M {}
  const app = await NestFactory.create(M, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = (await app.getUrl()).replace('[::1]', '127.0.0.1');
  close = () => app.close();
});
afterAll(async () => {
  await close();
  await owner.query('DELETE FROM organizations WHERE slug IN ($1,$2,$3)', [slugA, slugB, slugC]);
  await pool.end();
  await owner.end();
});

const who = (org?: string) => fetch(`${base}/t/who`, { headers: { Authorization: 'Bearer x', ...(org !== undefined ? { 'X-Org': org } : {}) } });

describe('X-Org: another organisation of the same account', () => {
  it('without the header, or with the home organisation, nothing changes (role from the token)', async () => {
    for (const r of [await who(), await who(slugA), await who(`  ${slugA} `)]) {
      expect(await r.json()).toMatchObject({ orgId: orgA, userId: userA, role: 'org_admin', slug: slugA });
    }
    // ...and the database row keeps the admin role (switching back home must not demote the admin).
    expect((await owner.query('SELECT role FROM users WHERE id = $1', [userA])).rows[0].role).toBe('org_admin');
  });

  it('with a membership: that organisation, that user row, and the ROLE FROM THE DATABASE (not the token)', async () => {
    const r = await who(slugB);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ orgId: orgB, userId: userB, role: 'member', slug: slugB }); // the token says org_admin
  });

  it('refuses an organisation the account is not in, one that does not exist, and a malformed one: the same 403', async () => {
    for (const slug of [slugC, `nope-${sfx}`, 'A B', '../x', 'x'.repeat(80)]) {
      const r = await who(slug);
      expect(r.status).toBe(403);
      expect(await r.json()).toMatchObject({ message: 'not a member of this organization' });
    }
  });

  it('blocked at home, the person still learns where they can work', async () => {
    const usable = async () => (await (await fetch(`${base}/v1/me/usable-orgs`, { headers: { Authorization: 'Bearer x' } })).json()) as { items: Array<{ slug: string }> };
    expect((await usable()).items.map((o) => o.slug).sort()).toEqual([slugA, slugB].sort());
    await owner.query('UPDATE users SET disabled = true WHERE id = $1', [userA]);
    try {
      expect((await who()).status).toBe(403);
      expect((await usable()).items).toEqual([expect.objectContaining({ slug: slugB, kind: 'organization' })]);
      await owner.query('UPDATE organizations SET suspended_at = now() WHERE id = $1', [orgB]);
      expect((await usable()).items).toEqual([]);
    } finally {
      await owner.query('UPDATE organizations SET suspended_at = NULL WHERE id = $1', [orgB]);
      await owner.query('UPDATE users SET disabled = false WHERE id = $1', [userA]);
    }
    expect((await fetch(`${base}/v1/me/usable-orgs`)).status).toBe(401);
  });

  it('refuses a disabled membership', async () => {
    await owner.query('UPDATE users SET disabled = true WHERE id = $1', [userB]);
    try {
      expect((await who(slugB)).status).toBe(403);
    } finally {
      await owner.query('UPDATE users SET disabled = false WHERE id = $1', [userB]);
    }
    expect((await who(slugB)).status).toBe(200);
  });

  it('keeps the tenants apart: with the B user the meetings of A are not visible', async () => {
    const svc = new MeetingsService(pool, cfg);
    const inA = { sub, email: '', name: 'Ann', orgSlug: slugA, role: 'org_admin' as const, orgId: orgA, userId: userA };
    const inB = { ...inA, orgSlug: slugB, role: 'member' as const, orgId: orgB, userId: userB };
    const m = await svc.create(inA, { waitingRoom: false, title: 'Only in A' });
    expect((await svc.list(inB)).some((x: { code: string }) => x.code === m.code)).toBe(false);
    expect((await svc.list(inA)).some((x: { code: string }) => x.code === m.code)).toBe(true);
  });
});

describe('GET /v1/me/orgs', () => {
  it('lists the organisations of the account and marks the active one', async () => {
    const list = async (org?: string) => ((await (await fetch(`${base}/v1/me/orgs`, { headers: { Authorization: 'Bearer x', ...(org ? { 'X-Org': org } : {}) } })).json()) as { items: Array<{ slug: string; role: string; active: boolean }> }).items;
    const home = await list();
    expect(home.map((x) => [x.slug, x.role, x.active])).toEqual([[slugA, 'org_admin', true], [slugB, 'member', false]]);
    expect((await list(slugB)).map((x) => [x.slug, x.active])).toEqual([[slugA, false], [slugB, true]]);
  });
});
