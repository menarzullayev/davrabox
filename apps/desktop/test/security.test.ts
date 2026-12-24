import { describe, expect, it } from 'vitest';
import { DEFAULT_APP_URL, AUTH_FLOW_MS, appOriginFrom, isAllowedAuthNavigation, nextAuthFlow, isAllowedNavigation, isAllowedPermission, isSafeExternalUrl, parseDeepLink, shouldShowOfflineForStatus } from '../src/security';

const ORIGIN = 'https://davrabox.example.com';

describe('appOriginFrom', () => {
  it('defaults to the production host and reduces to an origin', () => {
    expect(appOriginFrom(undefined)).toBe(new URL(DEFAULT_APP_URL).origin);
    expect(appOriginFrom('https://davrabox.example.com/some/path?x=1')).toBe(ORIGIN);
  });
  it('allows plain http only on localhost', () => {
    expect(appOriginFrom('http://localhost:5173')).toBe('http://localhost:5173');
    expect(() => appOriginFrom('http://davrabox.example.com')).toThrow();
  });
  it.each(['ftp://x.example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'https://user:pw@x.example.com', 'not a url'])('rejects %s', (v) => {
    expect(() => appOriginFrom(v)).toThrow();
  });
});

describe('isAllowedNavigation', () => {
  it('allows same-origin pages only', () => {
    expect(isAllowedNavigation(`${ORIGIN}/`, ORIGIN)).toBe(true);
    expect(isAllowedNavigation(`${ORIGIN}/auth/realms/davrabox/protocol/openid-connect/auth?x=1`, ORIGIN)).toBe(true);
  });
  it.each([
    'https://evil.example.org/',
    'https://davrabox.example.com.evil.org/',
    'http://davrabox.example.com/',
    'https://davrabox.example.com:8443/',
    'https://user:pw@davrabox.example.com/',
    'file:///C:/Windows/win.ini',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'about:blank',
    '',
  ])('blocks %s', (u) => expect(isAllowedNavigation(u, ORIGIN)).toBe(false));
});

describe('isSafeExternalUrl', () => {
  it('accepts https', () => expect(isSafeExternalUrl('https://example.org/page?a=1')).toBe(true));
  it.each(['http://example.org', 'file:///etc/passwd', 'javascript:alert(1)', 'smb://host/share', 'https://u:p@example.org', 'ms-msdt:/id', '//example.org', ''])('refuses %s', (u) => {
    expect(isSafeExternalUrl(u)).toBe(false);
  });
});

describe('parseDeepLink', () => {
  it('extracts a meeting code', () => {
    expect(parseDeepLink('davrabox://join/12345678901')).toEqual({ code: '12345678901' });
    expect(parseDeepLink('davrabox://join/123456789012/')).toEqual({ code: '123456789012' });
  });
  it.each([
    'davrabox://join/123',
    'davrabox://join/12345678901x',
    'davrabox://join/../../etc/passwd',
    'davrabox://join/12345678901?next=https://evil.example',
    "davrabox://join/12345678901#k=(x)'",
    'davrabox://open/12345678901',
    'davrabox://user@join/12345678901',
    'davrabox://join:99/12345678901',
    'https://join/12345678901',
    'davrabox:join/12345678901',
    '',
  ])('rejects %s', (u) => expect(parseDeepLink(u)).toBeNull());
});

describe('isAllowedPermission', () => {
  it('grants notifications, location and the save picker to the app origin only', () => {
    for (const p of ['notifications', 'geolocation', 'fileSystem']) {
      expect(isAllowedPermission(p, `${ORIGIN}/app`, ORIGIN)).toBe(true);
      expect(isAllowedPermission(p, 'https://evil.example.org/', ORIGIN)).toBe(false);
      expect(isAllowedPermission(p, 'file:///C:/x/picker.html', ORIGIN)).toBe(false);
    }
  });
  it('grants media and screen capture to the app origin only', () => {
    expect(isAllowedPermission('media', `${ORIGIN}/`, ORIGIN)).toBe(true);
    expect(isAllowedPermission('display-capture', `${ORIGIN}/x`, ORIGIN)).toBe(true);
    expect(isAllowedPermission('media', 'https://evil.example.org/', ORIGIN)).toBe(false);
    expect(isAllowedPermission('media', 'not a url', ORIGIN)).toBe(false);
  });
  it.each(['midi', 'hid', 'serial', 'usb', 'openExternal', 'clipboard-read', 'pointerLock', 'unknown'])('denies %s even for the app origin', (p) => {
    expect(isAllowedPermission(p, `${ORIGIN}/`, ORIGIN)).toBe(false);
  });
});

describe('sign-in flow (isAllowedAuthNavigation / nextAuthFlow)', () => {
  const O = 'https://sammeet.uz';
  const T0 = 1_000_000;
  it('starts at /auth/ on the app origin and allows https off-origin pages while active', () => {
    const flow = nextAuthFlow(`${O}/auth/realms/x/protocol/openid-connect/auth`, O, null, T0);
    expect(flow).toBe(T0);
    expect(isAllowedAuthNavigation('https://accounts.google.com/o/oauth2/v2/auth', O, flow, T0 + 1000)).toBe(true);
    expect(nextAuthFlow('https://login.microsoftonline.com/x', O, flow, T0 + 1000)).toBe(T0);
  });
  it('blocks off-origin pages outside a sign-in', () => {
    expect(isAllowedAuthNavigation('https://accounts.google.com/', O, null, T0)).toBe(false);
    expect(nextAuthFlow('https://accounts.google.com/', O, null, T0)).toBeNull();
    expect(nextAuthFlow(`${O}/app`, O, null, T0)).toBeNull();
  });
  it('never allows http, file, javascript, data or credentials, even during a sign-in', () => {
    for (const u of ['http://idp.example.com/', 'file:///C:/x', 'javascript:alert(1)', 'data:text/html,hi', 'https://u:p@idp.example.com/', 'ftp://idp.example.com/'])
      expect(isAllowedAuthNavigation(u, O, T0, T0 + 1), u).toBe(false);
  });
  it('ends when the window returns to the app origin', () => {
    expect(nextAuthFlow(`${O}/app?code=1`, O, T0, T0 + 5000)).toBeNull();
    expect(isAllowedAuthNavigation('https://accounts.google.com/', O, nextAuthFlow(`${O}/app`, O, T0, T0 + 5000), T0 + 6000)).toBe(false);
  });
  it('times out', () => {
    expect(isAllowedAuthNavigation('https://accounts.google.com/', O, T0, T0 + AUTH_FLOW_MS)).toBe(true);
    expect(isAllowedAuthNavigation('https://accounts.google.com/', O, T0, T0 + AUTH_FLOW_MS + 1)).toBe(false);
    expect(nextAuthFlow('https://accounts.google.com/', O, T0, T0 + AUTH_FLOW_MS + 1)).toBeNull();
  });
});

describe('server error pages', () => {
  it('shows the retry screen for a 5xx of the app itself only', () => {
    const o = 'https://sammeet.uz';
    expect(shouldShowOfflineForStatus(502, `${o}/app`, o)).toBe(true);
    expect(shouldShowOfflineForStatus(530, `${o}/auth/realms/davrabox`, o)).toBe(true);
    expect(shouldShowOfflineForStatus(404, `${o}/app`, o)).toBe(false);
    expect(shouldShowOfflineForStatus(200, `${o}/app`, o)).toBe(false);
    expect(shouldShowOfflineForStatus(503, 'https://accounts.google.com/x', o)).toBe(false);
    expect(shouldShowOfflineForStatus(503, 'not a url', o)).toBe(false);
  });
});
