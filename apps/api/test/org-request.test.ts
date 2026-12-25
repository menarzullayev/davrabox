import 'reflect-metadata';
import { createHash, randomInt } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { IdentityGuard, IDENTITY_VERIFIER, VERIFIER } from '../src/auth/auth.guard.js';
import type { Identity } from '../src/auth/jwt.js';
import { loadConfig } from '../src/config.js';
import type { Mail } from '../src/notify/mailer.js';
import { PLATFORM, PlatformController, PlatformGuard } from '../src/platform/platform.controller.js';
import { platformOwners, PlatformService } from '../src/platform/platform.service.js';
import { createChallenge } from '../src/signup/altcha.js';
import { loadSignupSettings } from '../src/signup/limits.js';
import { isContact, ORG_REQUESTS, OrgRequestController, OrgRequestService } from '../src/signup/org-request.js';

// Integration: the public organisation request and its list in the platform console, over HTTP against real Postgres.
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 4 });
const owner = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const settings = loadSignupSettings({ SIGNUP_ALTCHA_MAX_NUMBER: '1000', SIGNUP_CAPTCHA_SECRET: `req-${sfx}`.padEnd(40, 'x') }, cfg.LIVEKIT_API_SECRET);
const mails: Mail[] = [];
const service = new OrgRequestService(pool, settings, { enabled: true, send: async (m) => void mails.push(m) });
const verify = async (t: string): Promise<Identity> => ({ sub: t, email: `${t}@t.local`, name: t, orgSlug: 'x', role: 'org_admin' });

@Module({
  controllers: [OrgRequestController, PlatformController],
  providers: [
    { provide: ORG_REQUESTS, useValue: service },
    { provide: PLATFORM, useValue: new PlatformService(pool, null, platformOwners({ PLATFORM_OWNER_SUBS: 'boss' })) },
    { provide: VERIFIER, useValue: verify },
    { provide: IDENTITY_VERIFIER, useValue: verify },
    IdentityGuard,
    PlatformGuard,
  ],
})
class TestModule {}

let app: INestApplication;
let base = '';
beforeAll(async () => {
  app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = (await app.getUrl()).replace('[::1]', '127.0.0.1');
});
afterAll(async () => {
  await owner.query('DELETE FROM org_requests WHERE org_name LIKE $1', [`%${sfx}%`]);
  await app.close();
  await pool.end();
  await owner.end();
});

const solve = (): string => {
  const ch = createChallenge(settings.captchaSecret, Date.now(), settings.maxNumber);
  for (let i = 0; i <= ch.maxnumber; i++) {
    if (createHash('sha256').update(ch.salt + i).digest('hex') === ch.challenge)
      return Buffer.from(JSON.stringify({ algorithm: ch.algorithm, challenge: ch.challenge, number: i, salt: ch.salt, signature: ch.signature })).toString('base64');
  }
  throw new Error('unsolvable');
};
const freshIp = () => `10.${randomInt(1, 255)}.${randomInt(1, 255)}.${randomInt(1, 255)}`;
const send = async (over: Record<string, unknown> = {}, ip = freshIp()) => {
  const res = await fetch(`${base}/v1/public/org-request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ orgName: `Namuna ${sfx}`, name: 'Dilnoza', contact: '+998 90 123-45-67', employees: 40, plan: 'business', altcha: solve(), ...over }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};
const platform = async (method: string, path: string, body?: unknown, who = 'boss') => {
  const res = await fetch(`${base}/v1/platform${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};
const mine = async () => ((await platform('GET', '/org-requests')).body.items as Array<Record<string, any>>).filter((x) => x.orgName.includes(sfx));

describe('organisation request', () => {
  it('a phone number or a Telegram name is a contact', () => {
    for (const ok of ['+998 90 123-45-67', '901234567', '(998) 901234567', '@sammeet_uz']) expect(isContact(ok), ok).toBe(true);
    for (const no of ['', '12345', '@a', 'call me', '+998 90 123-45-67 ext', '1'.repeat(16)]) expect(isContact(no), no).toBe(false);
  });

  it('is stored, announced without personal data, and read only by the platform administrator', async () => {
    expect(await send()).toEqual({ status: 201, body: { ok: true } });
    expect(mails).toHaveLength(1);
    expect(JSON.stringify(mails[0])).not.toMatch(/Dilnoza|998|Namuna/);
    expect((await platform('GET', '/org-requests', undefined, 'somebody')).status).toBe(403);
    const [r] = await mine();
    expect(r).toMatchObject({ name: 'Dilnoza', contact: '+998 90 123-45-67', employees: 40, plan: 'business', handled: false });
    expect(r).not.toHaveProperty('ipHash');
    expect((await platform('PUT', `/org-requests/${r!.id}`, { handled: true }, 'somebody')).status).toBe(403);
    expect((await platform('PUT', `/org-requests/${r!.id}`, { handled: true })).status).toBe(200);
    expect((await mine())[0]!.handled).toBe(true);
    expect((await platform('PUT', `/org-requests/${r!.id}`, { handled: false })).status).toBe(200);
    expect((await mine())[0]!.handled).toBe(false);
    expect((await platform('PUT', '/org-requests/nope', { handled: true })).status).toBe(404);
  });

  it('refuses bad input, a wrong or used proof of work, and a flood from one address', async () => {
    for (const bad of [{ orgName: 'x' }, { name: '' }, { contact: 'me' }, { employees: 0 }, { employees: '40' }, { plan: 'gold' }, { extra: 1 }]) expect((await send(bad)).body.code, JSON.stringify(bad)).toBe('invalid_input');
    expect((await send({ altcha: 'AAAA' })).body.code).toBe('captcha_invalid');
    const altcha = solve();
    expect((await send({ altcha })).status).toBe(201);
    expect((await send({ altcha })).body.code).toBe('captcha_replayed');
    const ip = freshIp();
    for (let i = 0; i < 5; i++) expect((await send({}, ip)).status).toBe(201);
    expect(await send({}, ip)).toMatchObject({ status: 429, body: { code: 'rate_limited' } });
  });

  it('the application role cannot read the table itself; old requests go after a year, the address hash after a day', async () => {
    await expect(pool.query('SELECT * FROM org_requests')).rejects.toThrow(/permission denied/);
    await owner.query("UPDATE org_requests SET created_at = now() - interval '2 days' WHERE org_name LIKE $1", [`%${sfx}%`]);
    await owner.query("INSERT INTO org_requests (org_name, person, contact, employees, ip_hash, created_at) VALUES ($1, 'Old', '901234567', 1, 'h', now() - interval '366 days')", [`Eski ${sfx}`]);
    expect(await service.purge()).toBeGreaterThanOrEqual(1);
    const left = (await owner.query('SELECT org_name, ip_hash FROM org_requests WHERE org_name LIKE $1', [`%${sfx}%`])).rows as Array<{ org_name: string; ip_hash: string }>;
    expect(left.length).toBeGreaterThan(0);
    expect(left.every((x) => x.ip_hash === '' && !x.org_name.startsWith('Eski'))).toBe(true);
  });
});
