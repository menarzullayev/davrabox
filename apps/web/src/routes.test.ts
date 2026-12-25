import { describe, expect, it } from 'vitest';
import { adminPath, appUrl, canonicalPath, hrPath, isKioskPath, isKnownPath, isLandingPath, isSignupPath, legacyAdminRedirect, legacyJoinRedirect, meetingPath, parseAppRoute, rootIsApp } from './routes';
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

describe('the site has one address (owner decision 2026-12-23)', () => {
  it('"/" is the application for a signed-in browser and the landing page for everybody else', () => {
    expect(rootIsApp(loc('/'), true)).toBe(true);
    expect(rootIsApp(loc('/', '', '#new'), true)).toBe(true);
    expect(rootIsApp(loc('/'), false)).toBe(false);
    // Links to a part of the landing page, or to it in a language, always open the landing page.
    expect(rootIsApp(loc('/', '', '#pricing'), true)).toBe(false);
    expect(rootIsApp(loc('/', '?lang=ru'), true)).toBe(false);
    expect(rootIsApp(loc('/help'), true)).toBe(false);
  });
  it('an old /app address leads to the same page without the prefix; the sign-in entry itself stays', () => {
    expect(canonicalPath('/app/meetings')).toBe('/meetings');
    expect(canonicalPath('/app/m/12345678901/call')).toBe('/m/12345678901/call');
    expect(canonicalPath('/app/')).toBe('/app');
    expect(canonicalPath('/')).toBe('/');
    expect(canonicalPath('/app/attendance')).toBe('/hr');
    expect(canonicalPath('/app/admin/users')).toBe('/hr/people');
    expect(canonicalPath('/admin/attendance')).toBe('/hr/settings');
    expect(canonicalPath('/app/admin/audit')).toBe('/admin/audit');
  });
  it('HR names its section and tab in the address', () => {
    expect(hrPath()).toBe('/hr');
    expect(parseAppRoute(hrPath('settings', 'zones'))).toEqual({ kind: 'hr', section: 'settings', tab: 'zones' });
    expect(isKnownPath('/hr/people')).toBe(true);
    expect(parseAppRoute(hrPath('files', '0f8fad5b-d9cb-469f-a165-70867728950e'))).toEqual({ kind: 'hr', section: 'files', tab: '0f8fad5b-d9cb-469f-a165-70867728950e' });
  });
});

describe('isLandingPath / isSignupPath', () => {
  it('only the root is the landing page', () => {
    expect(isLandingPath('/')).toBe(true);
    expect(isLandingPath('')).toBe(true);
    expect(isLandingPath('/app')).toBe(false);
    expect(isLandingPath('/admin')).toBe(false);
  });
  it('signup lives at /signup (the old /app/signup too, with or without a trailing slash)', () => {
    expect(isSignupPath('/signup')).toBe(true);
    expect(isSignupPath('/app/signup')).toBe(true);
    expect(isSignupPath('/app/signup/')).toBe(true);
    expect(isSignupPath('/app')).toBe(false);
    expect(isSignupPath('/app/signup/x')).toBe(false);
  });
});

describe('appUrl', () => {
  it('builds paths under /app', () => {
    expect(appUrl()).toBe('/app');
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
    expect(meetingPath(C, 'prejoin')).toBe(`/m/${C}`);
    expect(meetingPath(C, 'call')).toBe(`/m/${C}/call`);
    expect(adminPath('audit')).toBe('/admin/audit');
    expect(adminPath('', 'x')).toBe('/admin');
    for (const p of [meetingPath(C, 'wait'), adminPath('audit')]) expect(isKnownPath(p)).toBe(true);
    expect(isKnownPath('/app/m/1')).toBe(false);
  });
  it('maps the old admin console addresses', () => {
    expect(legacyAdminRedirect({ pathname: '/admin', hash: '#users' })).toBe('/hr/people');
    expect(legacyAdminRedirect({ pathname: '/admin', hash: '#settings/security' })).toBe('/admin/settings/security');
    expect(legacyAdminRedirect({ pathname: '/admin/' })).toBeNull();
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
