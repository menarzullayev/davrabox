import { describe, expect, it } from 'vitest';
import { identityFromClaims, pendingIdentityFromClaims } from '../src/auth/jwt.js';
import { loadConfig } from '../src/config.js';

describe('identityFromClaims', () => {
  const ok = { sub: 's1', email: 'a@b.c', name: 'A', org_slug: 'acme', realm_access: { roles: ['member'] } };
  it('maps valid claims', () => {
    expect(identityFromClaims(ok)).toEqual({ sub: 's1', email: 'a@b.c', name: 'A', orgSlug: 'acme', role: 'member', emailVerified: false });
  });
  it('carries email_verified only when the claim is exactly true', () => {
    expect(identityFromClaims({ ...ok, email_verified: true }).emailVerified).toBe(true);
    expect(identityFromClaims({ ...ok, email_verified: 'true' }).emailVerified).toBe(false);
  });
  it('org_admin wins over member', () => {
    expect(identityFromClaims({ ...ok, realm_access: { roles: ['member', 'org_admin'] } }).role).toBe('org_admin');
  });
  it.each([
    ['missing sub', { ...ok, sub: undefined }],
    ['missing email', { ...ok, email: undefined }],
    ['missing org', { ...ok, org_slug: undefined }],
    ['hostile org slug', { ...ok, org_slug: "x'; DROP--" }],
    ['uppercase org slug', { ...ok, org_slug: 'ACME' }],
    ['no roles', { ...ok, realm_access: { roles: [] } }],
    ['unknown role only', { ...ok, realm_access: { roles: ['superadmin'] } }],
    ['roles not an array', { ...ok, realm_access: { roles: 'org_admin' } }],
  ])('rejects %s', (_n, claims) => {
    expect(() => identityFromClaims(claims as never)).toThrow();
  });
  it('accepts a login-only employee (no e-mail, a valid login and an organization) and names them by the login if needed', () => {
    const emp = { sub: 's2', preferred_username: 'ali.valiyev', org_slug: 'acme', realm_access: { roles: ['member'] } };
    expect(identityFromClaims({ ...emp, name: 'Ali Valiyev' })).toMatchObject({ sub: 's2', email: '', name: 'Ali Valiyev', orgSlug: 'acme' });
    expect(identityFromClaims(emp).name).toBe('ali.valiyev');
  });
  it.each([
    ['no e-mail and no login', { sub: 's2', org_slug: 'acme', realm_access: { roles: ['member'] } }],
    ['no e-mail and a login that breaks the rule', { sub: 's2', preferred_username: 'Ali Valiyev', org_slug: 'acme', realm_access: { roles: ['member'] } }],
  ])('still rejects %s', (_n, claims) => {
    expect(() => identityFromClaims(claims as never)).toThrow();
  });
});

describe('pendingIdentityFromClaims', () => {
  it('accepts an account without organization or role', () => {
    expect(pendingIdentityFromClaims({ sub: 's1', email: 'a@b.c', email_verified: true, name: ' Ali Valiyev ' })).toEqual({ sub: 's1', email: 'a@b.c', emailVerified: true, name: 'Ali Valiyev', orgSlug: '' });
  });
  it('drops a malformed organization slug instead of trusting it', () => {
    expect(pendingIdentityFromClaims({ sub: 's1', email: 'a@b.c', org_slug: "x'; DROP--" }).orgSlug).toBe('');
    expect(pendingIdentityFromClaims({ sub: 's1', email: 'a@b.c', org_slug: 'acme' }).orgSlug).toBe('acme');
  });
  it('accepts a login-only account only when it carries an organization', () => {
    expect(pendingIdentityFromClaims({ sub: 's1', preferred_username: 'ali.valiyev', org_slug: 'acme' })).toMatchObject({ email: '', name: 'ali.valiyev', orgSlug: 'acme' });
    expect(() => pendingIdentityFromClaims({ sub: 's1', preferred_username: 'ali.valiyev' } as never)).toThrow();
  });
  it.each([['missing sub', { email: 'a@b.c' }], ['missing email', { sub: 's1' }]])('rejects %s', (_n, claims) => {
    expect(() => pendingIdentityFromClaims(claims as never)).toThrow();
  });
});

describe('loadConfig', () => {
  it('rejects a short LiveKit secret and missing values', () => {
    expect(() => loadConfig({ DATABASE_URL: 'x' } as never)).toThrow(/Invalid configuration/);
  });
  const base = {
    DATABASE_URL: 'postgres://u:p@h/d',
    KEYCLOAK_ISSUER: 'https://k.example/auth/realms/r',
    LIVEKIT_URL: 'wss://p.livekit.cloud',
    LIVEKIT_API_URL: 'https://p.livekit.cloud',
    LIVEKIT_API_KEY: 'key',
    LIVEKIT_API_SECRET: 'x'.repeat(32),
  };
  it('LIVEKIT_URL_FIXED defaults to off and accepts 1/true/0/false only', () => {
    expect(loadConfig(base as never).LIVEKIT_URL_FIXED).toBe(false);
    expect(loadConfig({ ...base, LIVEKIT_URL_FIXED: '1' } as never).LIVEKIT_URL_FIXED).toBe(true);
    expect(loadConfig({ ...base, LIVEKIT_URL_FIXED: 'true' } as never).LIVEKIT_URL_FIXED).toBe(true);
    expect(loadConfig({ ...base, LIVEKIT_URL_FIXED: '0' } as never).LIVEKIT_URL_FIXED).toBe(false);
    expect(() => loadConfig({ ...base, LIVEKIT_URL_FIXED: 'yes' } as never)).toThrow(/LIVEKIT_URL_FIXED/);
  });
});
