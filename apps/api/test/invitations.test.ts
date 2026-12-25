import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { loadConfig } from '../src/config.js';
import { AuthGuard, POOL, VERIFIER, type AuthedUser } from '../src/auth/auth.guard.js';
import type { Identity } from '../src/auth/jwt.js';
import { AdminGuard } from '../src/admin/admin.controller.js';
import { IdentityAdminError, type IdentityAdmin, type NewIdentityUser, type OrgRole } from '../src/admin/identity-admin.js';
import { INVITES, InvitationService, InvitationsAdminController, InvitationsPublicController, InvitationsMeController } from '../src/admin/invitations.js';
import type { Mailer } from '../src/notify/mailer.js';
import { APP_ORIGINS } from '../src/onboarding/onboarding.controller.js';
import { RateLimitService } from '../src/rate-limit/service.js';

// Invite links over real HTTP (Nest app, real guards) against real Postgres (RLS + the SECURITY DEFINER functions).
// Only the identity provider and the mailer are fakes.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 6 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slugs = { a: `inv-a-${sfx}`, b: `inv-b-${sfx}`, seat: `inv-s-${sfx}` };
const ORIGIN = 'https://invites.example';

class FakeIdp implements IdentityAdmin {
  created: NewIdentityUser[] = [];
  deleted: string[] = [];
  failCreate: IdentityAdminError | null = null;
  async createUser(u: NewIdentityUser) {
    if (this.failCreate) throw this.failCreate;
    this.created.push(u);
    return { id: crypto.randomUUID() };
  }
  async updateUser(_sub: string, _slug: string, _patch: { role?: OrgRole; enabled?: boolean }) {
    return true;
  }
  async deleteUser(sub: string) {
    this.deleted.push(sub);
  }
}
const idp = new FakeIdp();
const mail = { enabled: true, fail: false, sent: [] as Array<{ to: string; subject: string; text: string }> };
const mailer: Mailer = {
  get enabled() {
    return mail.enabled;
  },
  async send(m) {
    if (mail.fail) throw new Error('smtp down');
    mail.sent.push(m);
  },
};

const fakeVerifier = async (token: string): Promise<Identity> => {
  try {
    return JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Identity;
  } catch {
    throw new Error('bad token');
  }
};

const mkModule = (rate: RateLimitService) => {
  @Module({
    controllers: [InvitationsAdminController, InvitationsPublicController, InvitationsMeController],
    providers: [
      { provide: POOL, useValue: pool },
      { provide: VERIFIER, useValue: fakeVerifier },
      { provide: RateLimitService, useValue: rate },
      { provide: APP_ORIGINS, useValue: [ORIGIN] },
      { provide: INVITES, useValue: new InvitationService(pool, idp, mailer, [ORIGIN]) },
      AuthGuard,
      AdminGuard,
    ],
  })
  class TestModule {}
  return TestModule;
};

let app: INestApplication;
let base = '';
let app2: INestApplication;
let base2 = '';
let app3: INestApplication;
let base3 = '';

interface Actor extends AuthedUser {
  token: string;
}
async function mkUser(slug: string, sub: string, role: 'org_admin' | 'member', name = sub, email = `${sub}@t.local`): Promise<Actor> {
  const r = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, sub, email, name, role]);
  const identity: Identity = { sub, email, name, orgSlug: slug, role };
  return { ...identity, orgId: r.rows[0].org_id, userId: r.rows[0].user_id, token: Buffer.from(JSON.stringify(identity)).toString('base64url') };
}

async function call(url: string, method: string, path: string, token: string | null, body?: unknown) {
  const res = await fetch(`${url}${path}`, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), host: 'invites.example' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* empty body */
  }
  return { status: res.status, body: json, text };
}
const api = (method: string, path: string, token: string | null, body?: unknown) => call(base, method, path, token, body);
const tokenOf = (link: string) => link.split('#')[1]!;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const GOOD_PW = 'Kz7!mQ2#vLp9xRt4';

let adminA: Actor, memberA: Actor, adminB: Actor, adminSeat: Actor;
let n = 0;
const uniq = (p: string) => `${p}${++n}-${sfx}@invite.test`;

beforeAll(async () => {
  app = await NestFactory.create(mkModule(RateLimitService.memory()), { logger: false });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  app2 = await NestFactory.create(mkModule(RateLimitService.memory()), { logger: false });
  await app2.listen(0, '127.0.0.1');
  base2 = `http://127.0.0.1:${(app2.getHttpServer().address() as { port: number }).port}`;
  app3 = await NestFactory.create(mkModule(RateLimitService.memory()), { logger: false });
  await app3.listen(0, '127.0.0.1');
  base3 = `http://127.0.0.1:${(app3.getHttpServer().address() as { port: number }).port}`;
  adminA = await mkUser(slugs.a, `inva-${sfx}`, 'org_admin', 'Admin A');
  memberA = await mkUser(slugs.a, `invm-${sfx}`, 'member', 'Member A');
  adminB = await mkUser(slugs.b, `invb-${sfx}`, 'org_admin', 'Admin B');
  adminSeat = await mkUser(slugs.seat, `invs-${sfx}`, 'org_admin', 'Admin Seat');
});
afterAll(async () => {
  await app.close();
  await app2.close();
  await app3.close();
  await owner.query('DELETE FROM organizations WHERE slug = ANY($1)', [Object.values(slugs)]);
  await pool.end();
  await owner.end();
});

const invite = async (admin: Actor, email: string, extra: Record<string, unknown> = {}) => {
  const r = await api('POST', '/v1/admin/invitations', admin.token, { email, ...extra });
  expect(r.status, r.text).toBe(201);
  return r.body as { invitation: { id: string; email: string; expired: boolean }; link: string; email: { requested: boolean; sent: boolean; reason?: string } };
};
const peek = (token: string) => api('POST', '/v1/public/invitations/peek', null, { token });

describe('access control', () => {
  const id = '00000000-0000-4000-8000-000000000000';
  const routes: Array<[string, string, unknown?]> = [
    ['GET', '/v1/admin/invitations'],
    ['POST', '/v1/admin/invitations', { email: 'x@t.local' }],
    ['POST', `/v1/admin/invitations/${id}/renew`, {}],
    ['DELETE', `/v1/admin/invitations/${id}`],
  ];
  it.each(routes)('a member gets 403 on %s %s', async (method, path, body) => {
    expect((await api(method, path, memberA.token, body)).status).toBe(403);
  });
  it.each(routes)('no token / garbage token gets 401 on %s %s', async (method, path, body) => {
    expect((await api(method, path, null, body)).status).toBe(401);
    expect((await api(method, path, 'garbage', body)).status).toBe(401);
  });
});

describe('creating an invitation', () => {
  it('returns a link on the allowed host, stores only the hash, and sends no email by default', async () => {
    mail.sent.length = 0;
    const email = uniq('plain');
    const r = await invite(adminA, email);
    expect(r.link.startsWith(`${ORIGIN}/app/join-org#`)).toBe(true);
    const token = tokenOf(r.link);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(r.email).toEqual({ requested: false, sent: false });
    expect(mail.sent).toHaveLength(0);
    const row = (await owner.query('SELECT token_hash, email, expires_at, created_by FROM org_invitations WHERE id = $1', [r.invitation.id])).rows[0];
    expect(row.token_hash).toBe(sha(token));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row.created_by).toBe(adminA.userId);
    const days = (row.expires_at.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
    const audit = (await owner.query("SELECT target FROM audit_log WHERE org_id = $1 AND action = 'admin.invitation.create'", [adminA.orgId])).rows;
    expect(audit.map((a) => a.target)).toContain(r.invitation.id);
  });

  it('a forged Host header cannot steer the link elsewhere', async () => {
    const res = await fetch(`${base}/v1/admin/invitations`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminA.token}`, 'Content-Type': 'application/json', 'X-Forwarded-Host': 'evil.example' },
      body: JSON.stringify({ email: uniq('host') }),
    });
    const j = (await res.json()) as { link: string };
    expect(j.link.startsWith(`${ORIGIN}/app/join-org#`)).toBe(true);
  });

  it('sends an email only when asked, in the requested language, with the link', async () => {
    mail.sent.length = 0;
    const email = uniq('mail');
    const r = await invite(adminA, email, { sendEmail: true, lang: 'uz' });
    expect(r.email).toEqual({ requested: true, sent: true });
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]!.to).toBe(email);
    expect(mail.sent[0]!.text).toContain(r.link);
    expect(mail.sent[0]!.text).toContain('taklif');
  });

  it('asked for email while mail is off: still 201 with the link and the reason', async () => {
    mail.enabled = false;
    const r = await invite(adminA, uniq('off'), { sendEmail: true });
    mail.enabled = true;
    expect(r.email).toEqual({ requested: true, sent: false, reason: 'mail_disabled' });
    expect(r.link).toContain('/join-org#');
  });

  it('a mail failure does not lose the invitation', async () => {
    mail.fail = true;
    const r = await invite(adminA, uniq('fail'), { sendEmail: true });
    mail.fail = false;
    expect(r.email).toEqual({ requested: true, sent: false, reason: 'mail_failed' });
    expect((await peek(tokenOf(r.link))).status).toBe(200);
  });

  it('an email that has an account in ANOTHER organization may be invited; someone already in this one may not (decision 88)', async () => {
    const r = await api('POST', '/v1/admin/invitations', adminA.token, { email: adminB.email });
    expect(r.status).toBe(201);
    const same = await api('POST', '/v1/admin/invitations', adminA.token, { email: memberA.email!.toUpperCase() });
    expect(same.status).toBe(409);
  });

  it('a second invitation for the same email revokes the first (one live invitation per email)', async () => {
    const email = uniq('twice');
    const first = await invite(adminA, email);
    const second = await invite(adminA, email.toUpperCase());
    expect((await peek(tokenOf(first.link))).status).toBe(404);
    expect((await peek(tokenOf(second.link))).status).toBe(200);
    const live = (await owner.query('SELECT count(*)::int AS n FROM org_invitations WHERE org_id = $1 AND lower(email) = $2 AND accepted_at IS NULL AND revoked_at IS NULL', [adminA.orgId, email.toLowerCase()])).rows[0].n;
    expect(live).toBe(1);
  });

  it.each([
    ['not an email', { email: 'nope' }],
    ['a role field (invitations create members only)', { email: 'role@invite.test', role: 'org_admin' }],
    ['an unknown field', { email: 'x@invite.test', departmentId: '00000000-0000-4000-8000-000000000000' }],
    ['a non-boolean sendEmail', { email: 'y@invite.test', sendEmail: 'yes' }],
    ['a bad language', { email: 'z@invite.test', lang: 'de' }],
  ])('rejects %s with 400', async (_n, body) => {
    expect((await api('POST', '/v1/admin/invitations', adminA.token, body)).status).toBe(400);
  });
});

describe('retention', () => {
  it('finished invitations older than 30 days are deleted when the next one is made; recent ones stay', async () => {
    const hash = (x: string) => sha(`retention-${sfx}-${x}`);
    const ins = (tag: string, cols: string) =>
      owner.query(`INSERT INTO org_invitations (org_id, email, token_hash, expires_at, ${cols}) VALUES ($1, $2, $3, now() + interval '1 day', now() - interval '${tag === 'new' ? '2' : '40'} days')`, [adminA.orgId, `${tag}-${cols}-${sfx}@old.test`, hash(`${tag}${cols}`)]);
    await ins('old', 'accepted_at');
    await ins('old', 'revoked_at');
    await ins('new', 'revoked_at');
    await owner.query("INSERT INTO org_invitations (org_id, email, token_hash, expires_at) VALUES ($1, $2, $3, now() - interval '40 days')", [adminA.orgId, `old-exp-${sfx}@old.test`, hash('oldexp')]);
    await invite(adminA, uniq('ret'));
    const left = (await owner.query("SELECT email FROM org_invitations WHERE org_id = $1 AND email LIKE '%@old.test'", [adminA.orgId])).rows.map((r) => r.email as string);
    expect(left).toEqual([`new-revoked_at-${sfx}@old.test`]);
  });
});

describe('listing, renewing, revoking', () => {
  it('lists only live invitations of the caller organization', async () => {
    const mine = await invite(adminA, uniq('list'));
    const theirs = await invite(adminB, uniq('listb'));
    const a = await api('GET', '/v1/admin/invitations', adminA.token);
    const ids = a.body.items.map((i: { id: string }) => i.id);
    expect(ids).toContain(mine.invitation.id);
    expect(ids).not.toContain(theirs.invitation.id);
    expect(a.body.items[0]).toEqual(expect.objectContaining({ id: expect.any(String), email: expect.any(String), expiresAt: expect.any(String), expired: false }));
    expect(JSON.stringify(a.body)).not.toMatch(/token/i);
  });

  it('renew: the old link dies and a new one works; another organization cannot renew or revoke it', async () => {
    const r = await invite(adminA, uniq('renew'));
    expect((await api('POST', `/v1/admin/invitations/${r.invitation.id}/renew`, adminB.token, {})).status).toBe(404);
    expect((await api('DELETE', `/v1/admin/invitations/${r.invitation.id}`, adminB.token)).status).toBe(404);
    const again = await api('POST', `/v1/admin/invitations/${r.invitation.id}/renew`, adminA.token, {});
    expect(again.status).toBe(200);
    expect(again.body.link).not.toBe(r.link);
    expect((await peek(tokenOf(r.link))).status).toBe(404);
    expect((await peek(tokenOf(again.body.link))).status).toBe(200);
  });

  it('revoke: the link stops working; revoking twice or an unknown id is 404; a bad id is 404', async () => {
    const r = await invite(adminA, uniq('revoke'));
    expect((await api('DELETE', `/v1/admin/invitations/${r.invitation.id}`, adminA.token)).status).toBe(200);
    expect((await peek(tokenOf(r.link))).status).toBe(404);
    expect((await api('DELETE', `/v1/admin/invitations/${r.invitation.id}`, adminA.token)).status).toBe(404);
    expect((await api('DELETE', '/v1/admin/invitations/not-a-uuid', adminA.token)).status).toBe(404);
    expect((await api('POST', '/v1/admin/invitations/not-a-uuid/renew', adminA.token, {})).status).toBe(404);
  });
});

describe('opening and accepting a link', () => {
  it('peek shows the organization and the email only; garbage and malformed tokens are 404 / 400', async () => {
    const email = uniq('peek');
    const r = await invite(adminA, email);
    const p = await peek(tokenOf(r.link));
    expect(p.status).toBe(200);
    expect(Object.keys(p.body).sort()).toEqual(['email', 'existingAccount', 'expiresAt', 'orgName']);
    expect(p.body.existingAccount).toBe(false);
    expect(p.body.email).toBe(email);
    expect(p.body.orgName).toBe(slugs.a);
    expect((await peek('A'.repeat(43))).status).toBe(404);
    expect((await peek('short')).status).toBe(404);
    expect((await api('POST', '/v1/public/invitations/peek', null, {})).status).toBe(400);
    expect((await api('POST', '/v1/public/invitations/peek', null, { token: 'x', extra: 1 })).status).toBe(400);
  });

  it('accept: creates a MEMBER with the chosen password, once; the link is then dead', async () => {
    idp.created.length = 0;
    const email = uniq('accept');
    const r = await invite(adminA, email);
    const token = tokenOf(r.link);
    const weak = await api('POST', '/v1/public/invitations/accept', null, { token, firstName: 'Ali', lastName: 'Vali', password: 'aaaaaaaaaaaa' });
    expect(weak.status).toBe(400);
    expect(weak.body.code).toBe('weak_password');
    expect((await peek(token)).status).toBe(200); // a refused attempt does not burn the link
    const ok = await api('POST', '/v1/public/invitations/accept', null, { token, firstName: 'Ali', lastName: 'Vali', password: GOOD_PW });
    expect(ok.status, ok.text).toBe(201);
    expect(ok.body).toEqual({ email });
    expect(idp.created).toHaveLength(1);
    expect(idp.created[0]).toEqual(expect.objectContaining({ email, orgSlug: slugs.a, role: 'member', password: GOOD_PW }));
    expect(idp.created[0]!.temporaryPassword).toBeUndefined();
    const u = (await owner.query('SELECT role, org_id, display_name FROM users WHERE lower(email) = $1', [email])).rows[0];
    expect(u).toEqual({ role: 'member', org_id: adminA.orgId, display_name: 'Ali Vali' });
    expect((await peek(token)).status).toBe(404);
    const again = await api('POST', '/v1/public/invitations/accept', null, { token, firstName: 'Ali', lastName: 'Vali', password: GOOD_PW });
    expect(again.status).toBe(404);
    expect(idp.created).toHaveLength(1);
    const list = await api('GET', '/v1/admin/invitations', adminA.token);
    expect(list.body.items.map((i: { email: string }) => i.email)).not.toContain(email);
    const audit = (await owner.query("SELECT 1 FROM audit_log WHERE org_id = $1 AND action = 'invitation.accept'", [adminA.orgId])).rowCount;
    expect(audit).toBeGreaterThan(0);
  });

  it('the password may not equal the email', async () => {
    const email = uniq('same');
    const r = await invite(adminA, email);
    const bad = await api('POST', '/v1/public/invitations/accept', null, { token: tokenOf(r.link), firstName: 'A', lastName: 'B', password: email });
    expect(bad.status).toBe(400);
    expect((await peek(tokenOf(r.link))).status).toBe(200);
  });

  it('a provider failure releases the link so the person can try again', async () => {
    const r = await invite(adminA, uniq('idp'));
    const token = tokenOf(r.link);
    idp.failCreate = new IdentityAdminError(409, 'a user with this email already exists');
    const taken = await api('POST', '/v1/public/invitations/accept', null, { token, firstName: 'A', lastName: 'B', password: GOOD_PW });
    idp.failCreate = null;
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('email_taken');
    expect((await peek(token)).status).toBe(200);
    idp.failCreate = new IdentityAdminError(502, 'identity provider could not create the user');
    const down = await api('POST', '/v1/public/invitations/accept', null, { token, firstName: 'A', lastName: 'B', password: GOOD_PW });
    idp.failCreate = null;
    expect(down.status).toBe(500);
    expect((await peek(token)).status).toBe(200);
  });

  it('an expired invitation can be neither opened nor accepted', async () => {
    const r = await invite(adminA, uniq('exp'));
    await owner.query("UPDATE org_invitations SET expires_at = now() - interval '1 minute' WHERE id = $1", [r.invitation.id]);
    expect((await peek(tokenOf(r.link))).status).toBe(404);
    const acc = await api('POST', '/v1/public/invitations/accept', null, { token: tokenOf(r.link), firstName: 'A', lastName: 'B', password: GOOD_PW });
    expect(acc.status).toBe(404);
    const list = await api('GET', '/v1/admin/invitations', adminA.token);
    expect(list.body.items.find((i: { id: string }) => i.id === r.invitation.id)?.expired).toBe(true);
  });

  it('two simultaneous acceptances: exactly one account is made', async () => {
    idp.created.length = 0;
    const r = await invite(adminA, uniq('race'));
    const body = { token: tokenOf(r.link), firstName: 'A', lastName: 'B', password: GOOD_PW };
    const res = await Promise.all([call(base2, 'POST', '/v1/public/invitations/accept', null, body), call(base2, 'POST', '/v1/public/invitations/accept', null, body)]);
    expect(res.map((x) => x.status).sort()).toEqual([201, 404]);
    expect(idp.created).toHaveLength(1);
  });
});

describe('existing accounts answer an invitation (decisions 88-90)', () => {
  const verified = (u: Actor, over: Partial<Identity> = {}) => Buffer.from(JSON.stringify({ sub: u.sub, email: u.email, name: u.name, orgSlug: u.orgSlug, role: u.role, emailVerified: true, ...over })).toString('base64url');
  const answer = (what: 'accept' | 'decline', token: string | null, invToken: string) => api('POST', `/v1/me/invitations/${what}`, token, { token: invToken });

  it('peek tells an existing account to sign in (existingAccount), a new email to create one', async () => {
    const known = await mkUser(slugs.b, `ex-known-${sfx}`, 'member', 'Known', uniq('known'));
    expect((await peek(tokenOf((await invite(adminA, known.email!)).link))).body.existingAccount).toBe(true);
    expect((await peek(tokenOf((await invite(adminA, uniq('fresh'))).link))).body.existingAccount).toBe(false);
  });

  it('accept: the invited account becomes a MEMBER of the new organization (role from the database), once; the link is then dead', async () => {
    const person = await mkUser(slugs.b, `ex-acc-${sfx}`, 'org_admin', 'Pat', uniq('acc')); // an admin at home
    const link = tokenOf((await invite(adminA, person.email!)).link);
    const r = await answer('accept', verified(person), link);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ orgSlug: slugs.a });
    const row = await owner.query('SELECT u.role, u.email FROM users u JOIN organizations o ON o.id = u.org_id WHERE o.slug = $1 AND u.external_sub = $2', [slugs.a, person.sub]);
    expect(row.rows).toEqual([{ role: 'member', email: person.email }]);
    // with X-Org the account now works in the new organization as a plain member: the admin API refuses it
    const asMember = await fetch(`${base}/v1/admin/invitations`, { headers: { Authorization: `Bearer ${verified(person)}`, 'X-Org': slugs.a } });
    expect(asMember.status).toBe(403);
    expect((await answer('accept', verified(person), link)).status).toBe(404);
    expect((await peek(link)).status).toBe(404);
    expect((await owner.query("SELECT 1 FROM audit_log WHERE action = 'invitation.accept' AND org_id = $1", [adminA.orgId])).rowCount).toBeGreaterThan(0);
    // a second invitation for someone who is now a member is refused
    expect((await api('POST', '/v1/admin/invitations', adminA.token, { email: person.email })).status).toBe(409);
  });

  it('another account (another email) is refused with the same answer and the link stays usable', async () => {
    const person = await mkUser(slugs.b, `ex-ok-${sfx}`, 'member', 'Ok', uniq('ok'));
    const stranger = await mkUser(slugs.b, `ex-str-${sfx}`, 'member', 'Str', uniq('str'));
    const link = tokenOf((await invite(adminA, person.email!)).link);
    const r = await answer('accept', verified(stranger), link);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('wrong_email');
    expect((await answer('decline', verified(stranger), link)).status).toBe(404); // nor can they decline it
    expect((await answer('accept', verified(person), link)).status).toBe(201);
  });

  it('an unverified email may neither accept nor decline', async () => {
    const person = await mkUser(slugs.b, `ex-unv-${sfx}`, 'member', 'Unv', uniq('unv'));
    const link = tokenOf((await invite(adminA, person.email!)).link);
    const unverified = verified(person, { emailVerified: false });
    expect((await answer('accept', unverified, link)).body.code).toBe('email_not_verified');
    expect((await answer('decline', unverified, link)).body.code).toBe('email_not_verified');
    expect((await peek(link)).status).toBe(200); // still alive
  });

  it('decline ends the invitation for good and adds nobody', async () => {
    const person = await mkUser(slugs.b, `ex-dec-${sfx}`, 'member', 'Dec', uniq('dec'));
    const link = tokenOf((await invite(adminA, person.email!)).link);
    expect((await answer('decline', verified(person), link)).status).toBe(200);
    expect((await peek(link)).status).toBe(404);
    expect((await answer('accept', verified(person), link)).status).toBe(404);
    expect((await owner.query('SELECT 1 FROM users u JOIN organizations o ON o.id = u.org_id WHERE o.slug = $1 AND u.external_sub = $2', [slugs.a, person.sub])).rowCount).toBe(0);
  });

  it('a person with NO organization (a new Google account) accepts directly and then works in the new organization (decision 94)', async () => {
    const email = uniq('orgless');
    const sub = `ex-orgless-${sfx}`;
    const tok = Buffer.from(JSON.stringify({ sub, email, name: 'New Google', orgSlug: '', role: 'member', emailVerified: true })).toString('base64url');
    const link = tokenOf((await invite(adminA, email)).link);
    expect((await peek(link)).body.existingAccount).toBe(false); // no users row anywhere: the page still lets a signed-in person answer
    expect((await answer('accept', tok, link)).status).toBe(201);
    expect((await owner.query('SELECT u.role FROM users u JOIN organizations o ON o.id = u.org_id WHERE o.slug = $1 AND u.external_sub = $2', [slugs.a, sub])).rows).toEqual([{ role: 'member' }]);
    // the token names no organization, the X-Org header does: the guard finds the membership (and refuses the admin API by role)
    const r = await fetch(`${base}/v1/admin/invitations`, { headers: { Authorization: `Bearer ${tok}`, 'X-Org': slugs.a } });
    expect(r.status).toBe(403);
    expect(JSON.stringify(await r.json())).not.toContain('not a member of this organization');
    const noHeader = await fetch(`${base}/v1/admin/invitations`, { headers: { Authorization: `Bearer ${tok}` } });
    expect(noHeader.status).toBeGreaterThanOrEqual(400); // without it an account without an organization has no tenant
  });

  it('needs a signed-in account and a well-formed token', async () => {
    expect((await answer('accept', null, 'A'.repeat(43))).status).toBe(401);
    expect((await answer('accept', adminA.token, 'short')).status).toBe(404);
    expect((await api('POST', '/v1/me/invitations/accept', adminA.token, { token: 'x', extra: 1 })).status).toBe(400);
  });
});

describe('an existing account is asked to join, by its exact email or login', () => {
  const as = (u: { sub: string; email: string; name: string; orgSlug: string; role: string }, emailVerified = false) => Buffer.from(JSON.stringify({ sub: u.sub, email: u.email, name: u.name, orgSlug: u.orgSlug, role: u.role, emailVerified })).toString('base64url');
  const find = (key: string, admin = adminA) => api('POST', '/v1/admin/invitations/find-account', admin.token, { key });
  const ask = (key: string, extra: Record<string, unknown> = {}, admin = adminA) => api('POST', '/v1/admin/invitations/account', admin.token, { key, ...extra });
  const mine = async (tok: string) => (await api('GET', '/v1/me/invitations', tok)).body.items as Array<{ id: string; orgName: string; needsEmail: boolean }>;
  const inA = async (sub: string) => (await owner.query('SELECT u.role, u.login, u.department_id FROM users u WHERE u.org_id = $1 AND u.external_sub = $2', [adminA.orgId, sub])).rows;
  const withLogin = async (login: string, name: string) => {
    const u = await mkUser(slugs.b, `acc-${login}`, 'member', name, '');
    await owner.query('UPDATE users SET login = $2 WHERE id = $1', [u.userId, login]);
    return u;
  };

  it('finds nobody by a part of a name and tells no more than a short name', async () => {
    await withLogin(`find.${sfx}`, 'Ali Valiyev');
    expect((await find(`FIND.${sfx}`)).body).toEqual({ name: 'Ali V.', member: false });
    for (const key of ['Ali', 'find', `find.${sfx.slice(0, -1)}`, '%%%']) expect((await find(key)).body.code).toBe('no_such_account');
    expect((await find(`${adminA.sub}@t.local`)).body.member).toBe(true);
    expect((await api('POST', '/v1/admin/invitations/find-account', memberA.token, { key: `find.${sfx}` })).status).toBe(403);
  });

  it('a person with a login and no email accepts inside the app and lands in the chosen department, as a member', async () => {
    const p = await withLogin(`join.${sfx}`, 'Olim Salimov');
    const dept = (await owner.query("INSERT INTO departments (org_id, name) VALUES ($1, 'Savdo') RETURNING id", [adminA.orgId])).rows[0].id as string;
    const asked = await ask(`join.${sfx}`, { departmentId: dept });
    expect(asked.status, asked.text).toBe(201);
    expect(asked.body.invitation).toMatchObject({ email: `join.${sfx}`, account: true });
    expect(asked.text).not.toContain('join-org'); // no link: only the account itself can answer
    expect(await inA(p.sub)).toEqual([]); // nothing happens without their yes
    const [inv] = await mine(as(p));
    expect(inv).toMatchObject({ needsEmail: false });
    expect(await mine(as(adminB))).toEqual([]);
    expect((await api('POST', `/v1/me/invitations/${inv!.id}/accept`, as(adminB))).status).toBe(404); // nobody else can
    const ok = await api('POST', `/v1/me/invitations/${inv!.id}/accept`, as(p));
    expect(ok.status, ok.text).toBe(201);
    expect(ok.body.orgSlug).toBe(slugs.a);
    expect(await inA(p.sub)).toEqual([{ role: 'member', login: `join.${sfx}`, department_id: dept }]);
    expect(await mine(as(p))).toEqual([]);
    expect((await ask(`join.${sfx}`)).body.code).toBe('already_member');
  });

  it('asked by an address, the person accepts once it is verified; declining needs nothing', async () => {
    const p = await mkUser(slugs.b, `acc-mail-${sfx}`, 'member', 'Mail', uniq('acc'));
    expect((await ask(p.email)).status).toBe(201);
    const [inv] = await mine(as(p));
    expect(inv!.needsEmail).toBe(true);
    expect((await api('POST', `/v1/me/invitations/${inv!.id}/accept`, as(p))).body.code).toBe('email_not_verified');
    expect((await mine(as(p, true)))[0]!.needsEmail).toBe(false);
    expect((await api('POST', `/v1/me/invitations/${inv!.id}/decline`, as(p))).status).toBe(200);
    expect(await mine(as(p, true))).toEqual([]);
    expect(await inA(p.sub)).toEqual([]);
  });

  it('an invitation by email link is also waiting in the app, for the verified address only', async () => {
    const p = await mkUser(slugs.b, `acc-link-${sfx}`, 'member', 'Link', uniq('acclink'));
    await invite(adminA, p.email);
    expect(await mine(as(p))).toEqual([]);
    const [inv] = await mine(as(p, true));
    expect((await api('POST', `/v1/me/invitations/${inv!.id}/accept`, as(p, true))).status).toBe(201);
    expect(await inA(p.sub)).toHaveLength(1);
  });

  it('asking again replaces the last one, the administrator can take it back, and a department of another organisation is refused', async () => {
    const p = await withLogin(`again.${sfx}`, 'Again');
    await ask(`again.${sfx}`);
    const second = (await ask(`again.${sfx}`)).body.invitation.id as string;
    expect((await mine(as(p))).map((i) => i.id)).toEqual([second]);
    expect((await api('POST', `/v1/admin/invitations/${second}/renew`, adminA.token, {})).status).toBe(404); // there is no link to renew
    expect((await api('DELETE', `/v1/admin/invitations/${second}`, adminA.token)).status).toBe(200);
    expect(await mine(as(p))).toEqual([]);
    const foreign = (await owner.query("INSERT INTO departments (org_id, name) VALUES ($1, 'Boshqa') RETURNING id", [adminB.orgId])).rows[0].id as string;
    expect((await ask(`again.${sfx}`, { departmentId: foreign })).status).toBe(404);
  });
});

describe('seats', () => {
  it('no invitation when the organization is full; a seat taken after inviting blocks acceptance and releases the link', async () => {
    await owner.query('INSERT INTO org_licenses (org_id, seats_limit) VALUES ($1, 2)', [adminSeat.orgId]);
    const ok = await invite(adminSeat, uniq('seat'));
    await mkUser(slugs.seat, `invs2-${sfx}`, 'member'); // the second seat is gone now
    const full = await api('POST', '/v1/admin/invitations', adminSeat.token, { email: uniq('full') });
    expect(full.status).toBe(409);
    const acc = await api('POST', '/v1/public/invitations/accept', null, { token: tokenOf(ok.link), firstName: 'A', lastName: 'B', password: GOOD_PW });
    expect(acc.status).toBe(409);
    expect(acc.body.code).toBe('seat_limit');
    expect((await peek(tokenOf(ok.link))).status).toBe(200);
  });
});

describe('abuse limits', () => {
  it('accepting is rate limited per address', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await call(base3, 'POST', '/v1/public/invitations/accept', null, { token: 'A'.repeat(43), firstName: 'A', lastName: 'B', password: GOOD_PW })).status);
    expect(codes.filter((c) => c === 429).length).toBeGreaterThan(0);
    expect(codes[0]).toBe(404);
  });

  it('looking accounts up is limited per administrator', async () => {
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await call(base3, 'POST', '/v1/admin/invitations/find-account', adminA.token, { key: `nobody.${i}` })).status;
    expect(last).toBe(429);
  });
});
