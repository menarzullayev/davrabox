import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PROD_SETTINGS, ProdRealmError, auditProdRealm, toProdRealm } from './prod-realm.mjs';

const dev = JSON.parse(readFileSync(new URL('../../deploy/keycloak/davrabox-realm.json', import.meta.url), 'utf8'));

describe('toProdRealm', () => {
  const prod = toProdRealm(dev);

  it('requires TLS, rotates refresh tokens and records events', () => {
    for (const [k, v] of Object.entries(PROD_SETTINGS)) expect(prod[k]).toEqual(v);
    expect(auditProdRealm(prod)).toEqual([]);
  });

  it('remember-me sessions end after 8 h idle and 7 days absolute', () => {
    expect(prod.ssoSessionIdleTimeoutRememberMe).toBe(28800);
    expect(prod.ssoSessionMaxLifespanRememberMe).toBe(604800);
  });

  it('drops every demo user but keeps the API service account', () => {
    expect(prod.users.map((u) => u.username)).toEqual(['service-account-davrabox-admin-api']);
    expect(JSON.stringify(prod)).not.toMatch(/DEMO_USER_PASSWORD/);
  });

  it('keeps only the production host as redirect URI and web origin', () => {
    const web = prod.clients.find((c) => c.clientId === 'davrabox-web');
    expect(web.redirectUris).toEqual(['https://${PUBLIC_HOST}/app', 'https://${PUBLIC_HOST}/app/*']);
    expect(web.webOrigins).toEqual(['https://${PUBLIC_HOST}']);
    expect(JSON.stringify(prod)).not.toMatch(/localhost|bugvector/);
  });

  it('passwords: at least 12 and at most 128 characters, not the user name or email, not one of the last three', () => {
    expect(prod.passwordPolicy).toBe('length(12) and maxLength(128) and notUsername and notEmail and passwordHistory(3)');
  });

  it('does not modify the development realm', () => {
    expect(dev.sslRequired).toBe('none');
    expect(dev.users.length).toBeGreaterThan(1);
  });
});

describe('negative cases', () => {
  it('rejects a realm that is not the davrabox one', () => {
    expect(() => toProdRealm({ realm: 'other' })).toThrow(ProdRealmError);
    expect(() => toProdRealm(null)).toThrow(ProdRealmError);
  });
  it('refuses to produce a realm without the service account', () => {
    const d = structuredClone(dev);
    d.users = d.users.filter((u) => u.username !== 'service-account-davrabox-admin-api');
    expect(() => toProdRealm(d)).toThrow(/service account/);
  });
  it('audit flags the development realm and each weakened setting', () => {
    expect(auditProdRealm(dev).length).toBeGreaterThan(3);
    const p = toProdRealm(dev);
    expect(auditProdRealm({ ...p, sslRequired: 'none' })).toContain('sslRequired is none');
    expect(auditProdRealm({ ...p, revokeRefreshToken: false })).toContain('refresh token rotation with reuse detection is off');
    expect(auditProdRealm({ ...p, accessTokenLifespan: 86400 })).toContain('access token lifespan must be 1..900 s');
    const withUser = { ...p, users: [...p.users, { username: 'admin.demo' }] };
    expect(auditProdRealm(withUser)).toContain('user admin.demo must not exist in production');
    const wide = structuredClone(p);
    wide.clients[0].redirectUris.push('https://localhost:8443/*');
    expect(auditProdRealm(wide).join(' ')).toMatch(/localhost/);
    const anyPath = structuredClone(p);
    anyPath.clients[0].redirectUris.push('https://${PUBLIC_HOST}/*');
    expect(auditProdRealm(anyPath).join(' ')).toMatch(/any path of the host/);
    expect(auditProdRealm({ ...p, passwordPolicy: 'length(8) and notUsername' })).toContain('password policy must demand at least 12 characters');
    expect(auditProdRealm({ ...p, passwordPolicy: undefined })).toContain('password policy must demand at least 12 characters');
  });
});
