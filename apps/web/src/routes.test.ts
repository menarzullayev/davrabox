import { describe, expect, it } from 'vitest';
import { adminPath, appUrl, isAppPath, isKioskPath, isKnownPath, isLandingPath, isSignupPath, legacyAdminRedirect, legacyJoinRedirect, meetingPath, parseAppRoute } from './routes';
import { SECTIONS, pathFor } from './shell/nav';

const loc = (pathname: string, search = '', hash = '') => ({ pathname, search, hash });

describe('isKnownPath', () => {
  it('knows every page of the site, the app sections included', () => {
    for (const p of ['/', '/help', '/kiosk', '/kiosk/', '/privacy', '/terms', '/admin', '/admin/', '/j/12345678901', '/app', '/app/', '/app/signup', '/app/join-org']) expect(isKnownPath(p)).toBe(true);
    for (const s of SECTIONS) expect(isKnownPath(pathFor(s))).toBe(true);
  });
  it('anything else is not found (no home screen under a wrong address)', () => {
    for (const p of ['/foo', '/app/xyz', '/app/settings/extra', '/application', '/helpme', '/kiosk/x', '/kiosks', '/j/1/2']) expect(isKnownPath(p)).toBe(false);
  });
});

describe('isAppPath', () => {
  it('accepts /app and /app/ and nested app paths', () => {
    expect(isAppPath('/app')).toBe(true);
    expect(isAppPath('/app/')).toBe(true);
    expect(isAppPath('/app/anything')).toBe(true);
  });
  it('rejects the landing, the admin console and look-alikes', () => {
    expect(isAppPath('/')).toBe(false);
    expect(isAppPath('/admin')).toBe(false);
    expect(isAppPath('/application')).toBe(false);
    expect(isAppPath('/apple')).toBe(false);
    expect(isAppPath('/x/app')).toBe(false);
  });
});

describe('isLandingPath / isSignupPath', () => {
  it('only the root is the landing page', () => {
    expect(isLandingPath('/')).toBe(true);
    expect(isLandingPath('')).toBe(true);
    expect(isLandingPath('/app')).toBe(false);
    expect(isLandingPath('/admin')).toBe(false);
  });
  it('signup lives at /app/signup (with or without a trailing slash)', () => {
    expect(isSignupPath('/app/signup')).toBe(true);
    expect(isSignupPath('/app/signup/')).toBe(true);
    expect(isSignupPath('/app')).toBe(false);
    expect(isSignupPath('/app/signup/x')).toBe(false);
  });
});

describe('appUrl', () => {
  it('builds paths under /app', () => {
    expect(appUrl()).toBe('/app');
    expect(appUrl('signup')).toBe('/app/signup');
    expect(appUrl('/signup')).toBe('/app/signup');
    expect(appUrl('?join=12345678901')).toBe('/app?join=12345678901');
  });
});

describe('legacyJoinRedirect', () => {
  it('the short link keeps the key and the passcode of its fragment through the redirect, and nothing else (decision 60)', () => {
    const key = 'A'.repeat(43);
    expect(legacyJoinRedirect(loc('/j/12345678901', '', `#k=${key}&pwd=p%20w`))).toBe(`/app?join=12345678901#k=${key}&pwd=p%20w`);
    expect(legacyJoinRedirect(loc('/j/12345678901', '', '#pwd=secret'))).toBe('/app?join=12345678901#pwd=secret');
    expect(legacyJoinRedirect(loc('/j/12345678901', '', '#pwd=a&pwd=b&x=1'))).toBe('/app?join=12345678901');
    expect(legacyJoinRedirect(loc('/j/12345678901', '', '#x=1'))).toBe('/app?join=12345678901');
  });
  it('maps /j/<code> to /app?join=<code>', () => {
    expect(legacyJoinRedirect(loc('/j/12345678901'))).toBe('/app?join=12345678901');
    expect(legacyJoinRedirect(loc('/j/123456789012/'))).toBe('/app?join=123456789012');
  });
  it('maps /?code=<code> and /?join=<code> to /app?join=<code>', () => {
    expect(legacyJoinRedirect(loc('/', '?code=12345678901'))).toBe('/app?join=12345678901');
    expect(legacyJoinRedirect(loc('/', '?join=12345678901'))).toBe('/app?join=12345678901');
  });
  it('leaves everything else alone', () => {
    expect(legacyJoinRedirect(loc('/'))).toBeNull();
    expect(legacyJoinRedirect(loc('/app', '?join=12345678901'))).toBeNull();
    expect(legacyJoinRedirect(loc('/admin'))).toBeNull();
  });
  it('refuses malformed codes (no open redirect, no injection)', () => {
    expect(legacyJoinRedirect(loc('/j/123'))).toBeNull();
    expect(legacyJoinRedirect(loc('/j/1234567890123'))).toBeNull();
    expect(legacyJoinRedirect(loc('/j/12345678901x'))).toBeNull();
    expect(legacyJoinRedirect(loc('/', '?code=abc'))).toBeNull();
    expect(legacyJoinRedirect(loc('/', '?join=//evil.example'))).toBeNull();
    expect(legacyJoinRedirect(loc('/', '?join=12345678901%26x=1'))).toBeNull();
  });
  it('does not treat an OIDC callback (code + state) as a join link', () => {
    expect(legacyJoinRedirect(loc('/', '?code=12345678901&state=abc'))).toBeNull();
  });
  it('keeps an E2EE meeting key (the #k= fragment) through the redirect, and only a valid one', () => {
    const k = 'A'.repeat(42) + 'A';
    expect(legacyJoinRedirect({ ...loc('/j/12345678901'), hash: '#k=' + k })).toBe('/app?join=12345678901#k=' + k);
    expect(legacyJoinRedirect({ ...loc('/', '?join=12345678901'), hash: '#k=' + k })).toBe('/app?join=12345678901#k=' + k);
    expect(legacyJoinRedirect({ ...loc('/j/12345678901'), hash: '#k=short' })).toBe('/app?join=12345678901');
    expect(legacyJoinRedirect({ ...loc('/j/12345678901'), hash: '#other=1' })).toBe('/app?join=12345678901');
    expect(legacyJoinRedirect({ ...loc('/j/12345678901'), hash: '#k=' + k + '&evil=//x.example' })).toBe('/app?join=12345678901#k=' + k);
  });
});

describe('app routes (call, waiting room, pre-join, admin)', () => {
  const C = '12345678901';
  it('names the screen by its address', () => {
    expect(parseAppRoute('/app')).toEqual({ kind: 'page' });
    expect(parseAppRoute(`/app/m/${C}`)).toEqual({ kind: 'meeting', code: C, stage: 'prejoin' });
    expect(parseAppRoute(`/app/m/${C}/wait`)).toEqual({ kind: 'meeting', code: C, stage: 'wait' });
    expect(parseAppRoute(`/app/m/${C}/call/`)).toEqual({ kind: 'meeting', code: C, stage: 'call' });
    expect(parseAppRoute('/app/admin/settings/security')).toEqual({ kind: 'admin', section: 'settings', tab: 'security' });
    expect(parseAppRoute('/app/admin')).toEqual({ kind: 'admin', section: '', tab: '' });
  });
  it('rejects malformed codes and extra segments', () => {
    for (const p of ['/app/m/123', `/app/m/${C}/other`, `/app/m/${C}/call/x`, '/app/m/abc']) expect(parseAppRoute(p).kind).toBe('page');
  });
  it('builds the same addresses and knows them as pages of the site', () => {
    expect(meetingPath(C, 'prejoin')).toBe(`/app/m/${C}`);
    expect(meetingPath(C, 'call')).toBe(`/app/m/${C}/call`);
    expect(adminPath('users')).toBe('/app/admin/users');
    expect(adminPath('', 'x')).toBe('/app/admin');
    for (const p of [meetingPath(C, 'wait'), adminPath('audit')]) expect(isKnownPath(p)).toBe(true);
    expect(isKnownPath('/app/m/1')).toBe(false);
  });
  it('maps the old admin console addresses', () => {
    expect(legacyAdminRedirect({ pathname: '/admin', hash: '#users' })).toBe('/app/admin/users');
    expect(legacyAdminRedirect({ pathname: '/admin', hash: '#settings/security' })).toBe('/app/admin/settings/security');
    expect(legacyAdminRedirect({ pathname: '/admin/' })).toBe('/app/admin');
    expect(legacyAdminRedirect({ pathname: '/app/admin' })).toBeNull();
  });
});

describe('isKioskPath', () => {
  it('is the exact /kiosk address', () => {
    expect(isKioskPath('/kiosk')).toBe(true);
    expect(isKioskPath('/kiosk/')).toBe(true);
    for (const p of ['/', '/app/kiosk', '/kiosks', '/kiosk/x']) expect(isKioskPath(p)).toBe(false);
  });
});
