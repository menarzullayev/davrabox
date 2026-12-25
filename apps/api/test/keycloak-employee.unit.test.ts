import { afterEach, describe, expect, it, vi } from 'vitest';
import { IdentityAdminError, KeycloakAdmin, refusal } from '../src/admin/identity-admin.js';

// Unit: what KeycloakAdmin sends for the employee form and how it reads Keycloak's refusals (fetch is faked; no secrets are real).
const kc = () => new KeycloakAdmin({ baseUrl: 'http://kc.test/auth', realm: 'davrabox', clientId: 'api', clientSecret: 'x' });
const SUB = '11111111-2222-4333-8444-555555555555';
type Call = { method: string; url: string; body: any };

function fakeFetch(handler: (c: Call) => Response): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (url.endsWith('/protocol/openid-connect/token')) return Response.json({ access_token: 't', expires_in: 300 });
    const c = { method: init.method ?? 'GET', url: url.replace('http://kc.test/auth/admin/realms/davrabox', ''), body: init.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    return handler(c);
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

const base = { login: 'ali.valiyev', email: null, firstName: 'Ali', lastName: 'Valiyev', orgSlug: 'acme', role: 'member' as const, requireTotp: false, password: 'Kz7!mQ2#vLp9xRt4', mustChangePassword: false };

describe('KeycloakAdmin.createEmployee', () => {
  it('creates a username account without e-mail and a permanent password when no change is asked', async () => {
    const calls = fakeFetch((c) => {
      if (c.method === 'POST' && c.url === '/users') return new Response(null, { status: 201, headers: { location: `http://kc.test/users/${SUB}` } });
      if (c.url.startsWith('/roles/')) return Response.json({ id: c.url, name: c.url.split('/').pop() });
      return new Response(null, { status: 204 });
    });
    expect(await kc().createEmployee(base)).toEqual({ id: SUB });
    const post = calls.find((c) => c.method === 'POST' && c.url === '/users')!;
    expect(post.body).toMatchObject({ username: 'ali.valiyev', firstName: 'Ali', attributes: { org_slug: ['acme'] }, requiredActions: [], credentials: [{ type: 'password', temporary: false }] });
    expect('email' in post.body).toBe(false);
  });

  it('asks for a new password at first sign-in when the admin ticked it; 2FA only when the organization requires it, admins included', async () => {
    const calls = fakeFetch((c) => {
      if (c.method === 'POST' && c.url === '/users') return new Response(null, { status: 201, headers: { location: `http://kc.test/users/${SUB}` } });
      if (c.url.startsWith('/roles/')) return Response.json({ id: c.url, name: c.url.split('/').pop() });
      return new Response(null, { status: 204 });
    });
    await kc().createEmployee({ ...base, email: 'ali@t.local', role: 'org_admin', mustChangePassword: true });
    const post = calls.find((c) => c.method === 'POST' && c.url === '/users')!;
    expect(post.body).toMatchObject({ email: 'ali@t.local', requiredActions: ['UPDATE_PASSWORD'], credentials: [{ temporary: true }] });
    await kc().createEmployee({ ...base, role: 'org_admin', requireTotp: true });
    expect(calls.filter((c) => c.method === 'POST' && c.url === '/users')[1]!.body).toMatchObject({ requiredActions: ['CONFIGURE_TOTP'] });
  });

  it.each([
    [409, { errorMessage: 'User exists with same username' }, 'login_taken'],
    [409, { errorMessage: 'User exists with same email' }, 'email_taken'],
    [400, { error: 'invalidPasswordMinLengthMessage', error_description: 'Invalid password: minimum length 12.' }, 'weak_password'],
    [400, { field: 'email', errorMessage: 'invalidEmailMessage' }, 'invalid_email'],
  ])('maps Keycloak %s %j to %s', async (status, body, code) => {
    fakeFetch(() => Response.json(body, { status }));
    await expect(kc().createEmployee(base)).rejects.toMatchObject({ status, code });
  });
});

describe('KeycloakAdmin employee edits', () => {
  const user = { id: SUB, username: 'ali.valiyev', email: '', firstName: 'Ali', lastName: 'Valiyev', enabled: true, attributes: { org_slug: ['acme'] } };

  it('updates the full representation and returns the profile as it was', async () => {
    const calls = fakeFetch((c) => (c.method === 'GET' ? Response.json(user) : new Response(null, { status: 204 })));
    const before = await kc().updateEmployee(SUB, 'acme', { login: 'vali.aliyev', email: 'v@t.local' });
    expect(before).toEqual({ login: 'ali.valiyev', email: null, firstName: 'Ali', lastName: 'Valiyev' });
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.body).toMatchObject({ username: 'vali.aliyev', email: 'v@t.local', emailVerified: false, attributes: { org_slug: ['acme'] } });
  });

  it('never touches an account of another organization', async () => {
    const calls = fakeFetch(() => Response.json({ ...user, attributes: { org_slug: ['other'] } }));
    await expect(kc().setPassword(SUB, 'acme', 'Kz7!mQ2#vLp9xRt4', false)).rejects.toBeInstanceOf(IdentityAdminError);
    expect(await kc().readEmployee(SUB, 'acme')).toBeNull();
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('resets the password through reset-password and ends the sessions', async () => {
    const calls = fakeFetch((c) => (c.method === 'GET' ? Response.json(user) : new Response(null, { status: 204 })));
    await kc().setPassword(SUB, 'acme', 'Kz7!mQ2#vLp9xRt4', true);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`GET /users/${SUB}`, `PUT /users/${SUB}/reset-password`, `POST /users/${SUB}/logout`]);
    expect(calls[1]!.body).toEqual({ type: 'password', value: 'Kz7!mQ2#vLp9xRt4', temporary: true });
  });
});

describe('refusal', () => {
  it('an unexpected status is a 502 without the body', async () => {
    const e = await refusal(new Response('secret stuff', { status: 500 }), 'could not');
    expect(e).toMatchObject({ status: 502, message: 'could not' });
  });
});
