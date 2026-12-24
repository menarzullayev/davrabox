import { describe, expect, it } from 'vitest';
import { MASK, desiredProviders, desiredRealm, diff, optionalEmailProfile, parseEnvFile } from './keycloak-onboarding.mjs';

describe('parseEnvFile', () => {
  it('reads CRLF files, quotes and trailing comments, and only the keys this script uses', () => {
    const text = 'PUBLIC_HOST=x  # not ours\r\nKEYCLOAK_ADMIN_PASSWORD=abc#def\r\nKC_SMTP_HOST=smtp-relay.brevo.com   # Brevo\r\nKC_SMTP_PASSWORD="p w#1"\r\n# comment\r\n\r\nIDP_GOOGLE_CLIENT_ID=\r\n';
    expect(parseEnvFile(text)).toEqual({ KEYCLOAK_ADMIN_PASSWORD: 'abc#def', KC_SMTP_HOST: 'smtp-relay.brevo.com', KC_SMTP_PASSWORD: 'p w#1', IDP_GOOGLE_CLIENT_ID: '' });
  });
});

describe('desiredRealm', () => {
  it('keeps verify-email non-blocking, sets the branded email theme, and offers reset only when mail can leave', () => {
    expect(desiredRealm({})).toEqual({ resetPasswordAllowed: false, verifyEmail: false, emailTheme: 'davrabox' });
    expect(desiredRealm({}, 'smtp-relay.brevo.com').resetPasswordAllowed).toBe(true);
    expect(desiredRealm({ KC_SMTP_HOST: 'h', KC_SMTP_FROM: 'a@b.c' }).resetPasswordAllowed).toBe(true);
    expect(desiredRealm({ KC_RESET_PASSWORD: 'false' }, 'smtp-relay.brevo.com').resetPasswordAllowed).toBe(false);
  });
  it('builds an authenticated STARTTLS server from the environment (Brevo style)', () => {
    const r = desiredRealm({ KC_SMTP_HOST: 'smtp-relay.brevo.com', KC_SMTP_PORT: '587', KC_SMTP_USER: 'u', KC_SMTP_PASSWORD: 'p', KC_SMTP_FROM: 'no-reply@mail.sammeet.uz' });
    expect(r.smtpServer).toEqual({
      host: 'smtp-relay.brevo.com',
      port: '587',
      from: 'no-reply@mail.sammeet.uz',
      fromDisplayName: 'SamMeet',
      starttls: 'true',
      ssl: 'false',
      auth: 'true',
      user: 'u',
      password: 'p',
    });
  });
  it('a local catcher (port 1025) gets no TLS and no auth; port 465 gets implicit TLS', () => {
    expect(desiredRealm({ KC_SMTP_HOST: 'mailpit', KC_SMTP_PORT: '1025', KC_SMTP_FROM: 'a@b.c' }).smtpServer).toMatchObject({ starttls: 'false', ssl: 'false', auth: 'false' });
    expect(desiredRealm({ KC_SMTP_HOST: 'h', KC_SMTP_PORT: '465', KC_SMTP_FROM: 'a@b.c' }).smtpServer).toMatchObject({ starttls: 'false', ssl: 'true' });
  });
  it('refuses a half configuration instead of writing a broken mail server', () => {
    expect(() => desiredRealm({ KC_SMTP_HOST: 'h' })).toThrow(/KC_SMTP_FROM/);
    expect(() => desiredRealm({ KC_SMTP_HOST: 'h', KC_SMTP_FROM: 'a@b.c', KC_SMTP_USER: 'u' })).toThrow(/KC_SMTP_PASSWORD/);
  });
});

describe('desiredProviders', () => {
  it('creates nothing without credentials', () => {
    expect(desiredProviders({})).toEqual([]);
  });
  it('Google trusts the email, Microsoft never does (no account takeover through an Entra-set address)', () => {
    const p = desiredProviders({ IDP_GOOGLE_CLIENT_ID: 'g', IDP_GOOGLE_CLIENT_SECRET: 'gs', IDP_MICROSOFT_CLIENT_ID: 'm', IDP_MICROSOFT_CLIENT_SECRET: 'ms' });
    expect(p.map((x) => [x.alias, x.trustEmail, x.firstBrokerLoginFlowAlias])).toEqual([
      ['google', true, 'first broker login'],
      ['microsoft', false, 'first broker login'],
    ]);
    expect(p[0].config).toMatchObject({ clientId: 'g', clientSecret: 'gs', syncMode: 'IMPORT' });
  });
  it('refuses an id without its secret', () => {
    expect(() => desiredProviders({ IDP_GOOGLE_CLIENT_ID: 'g' })).toThrow(/together/);
  });
});

describe('diff', () => {
  it('reports changed plain fields and nested ones', () => {
    expect(diff({ a: 1, s: { host: 'x' } }, { a: 1, s: { host: 'y' } })).toEqual(['s.host']);
  });
  it('a masked stored secret counts as equal unless secrets are forced', () => {
    expect(diff({ smtp: { password: MASK } }, { smtp: { password: 'new' } })).toEqual([]);
    expect(diff({ smtp: { password: MASK } }, { smtp: { password: 'new' } }, '', true)).toEqual(['smtp.password']);
    expect(diff({}, { config: { clientSecret: 's' } })).toEqual(['config.clientSecret']);
  });
  it('compares booleans and numbers as Keycloak returns them (strings in config maps)', () => {
    expect(diff({ resetPasswordAllowed: true, port: '587' }, { resetPasswordAllowed: true, port: 587 })).toEqual([]);
  });
});

describe('optionalEmailProfile', () => {
  const base = { attributes: [{ name: 'username' }, { name: 'email', validations: { email: {} }, required: { roles: ['user'] } }, { name: 'org_slug' }], groups: [] };
  it('drops only the required rule of the e-mail attribute and keeps the rest', () => {
    expect(optionalEmailProfile(base)).toEqual({ attributes: [{ name: 'username' }, { name: 'email', validations: { email: {} } }, { name: 'org_slug' }], groups: [] });
  });
  it('changes nothing when the address is already optional', () => {
    expect(optionalEmailProfile(optionalEmailProfile(base))).toBeNull();
    expect(optionalEmailProfile({})).toBeNull();
  });
});
