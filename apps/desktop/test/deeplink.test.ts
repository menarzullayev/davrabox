import { describe, expect, it } from 'vitest';
import { isAllowedDownload, joinLinkFromArgv, parseDeepLink, resolveJoinLink, shouldShowOffline } from '../src/security';

const O = 'https://sammeet.uz';

describe('meeting links from outside the window', () => {
  it('keeps the E2EE key and passcode of a davrabox:// link', () => {
    expect(parseDeepLink('davrabox://join/12345678901#k=AbC-_d&pwd=123456')).toEqual({ code: '12345678901', hash: '#k=AbC-_d&pwd=123456' });
    expect(resolveJoinLink('davrabox://join/12345678901', O)).toEqual({ code: '12345678901', url: `${O}/j/12345678901` });
    expect(resolveJoinLink('davrabox://join/123456789012#k=x', O)).toEqual({ code: '123456789012', url: `${O}/j/123456789012#k=x` });
  });
  it('accepts the app short link /j/<code> on the app origin only', () => {
    expect(resolveJoinLink(`${O}/j/12345678901`, O)).toEqual({ code: '12345678901', url: `${O}/j/12345678901` });
    expect(resolveJoinLink(`${O}/j/12345678901/#k=abc&pwd=1`, O)).toEqual({ code: '12345678901', url: `${O}/j/12345678901#k=abc&pwd=1` });
  });
  it.each([
    'https://evil.example/j/12345678901',
    'https://sammeet.uz.evil.example/j/12345678901',
    'http://sammeet.uz/j/12345678901',
    'https://user:pw@sammeet.uz/j/12345678901',
    'https://sammeet.uz/j/123',
    'https://sammeet.uz/j/12345678901?next=https://evil.example',
    'https://sammeet.uz/j/12345678901/../../admin',
    'https://sammeet.uz/admin',
    "https://sammeet.uz/j/12345678901#k=');alert(1)//",
    'javascript:alert(1)',
    '--inspect=9229',
    '',
  ])('rejects %s', (u) => expect(resolveJoinLink(u, O)).toBeNull());
  it('rejects absurdly long input', () => expect(resolveJoinLink(`${O}/j/12345678901#k=${'a'.repeat(3000)}`, O)).toBeNull());
  it('finds the link among command-line arguments (Windows/Linux second instance)', () => {
    expect(joinLinkFromArgv(['C:\\SamMeet\\SamMeet.exe', '--allow-file-access', 'davrabox://join/12345678901'], O)?.code).toBe('12345678901');
    expect(joinLinkFromArgv(['/usr/bin/davrabox', `${O}/j/123456789012`], O)?.code).toBe('123456789012');
    expect(joinLinkFromArgv(['SamMeet.exe', '--smoke-test'], O)).toBeNull();
  });
});

describe('downloads', () => {
  it('accepts files from the app page and its blob: URLs only', () => {
    expect(isAllowedDownload(`${O}/api/recordings/1/file`, O)).toBe(true);
    expect(isAllowedDownload(`blob:${O}/3b0c-11`, O)).toBe(true);
    expect(isAllowedDownload('blob:https://evil.example/3b0c', O)).toBe(false);
    expect(isAllowedDownload('https://evil.example/x.exe', O)).toBe(false);
    expect(isAllowedDownload('data:application/octet-stream;base64,AAAA', O)).toBe(false);
    expect(isAllowedDownload('file:///C:/Windows/win.ini', O)).toBe(false);
  });
});

describe('offline page', () => {
  it('shows for a failed app page in the main frame', () => {
    expect(shouldShowOffline(-106, true, `${O}/app`, O)).toBe(true); // ERR_INTERNET_DISCONNECTED
    expect(shouldShowOffline(-105, true, `${O}/j/12345678901`, O)).toBe(true); // ERR_NAME_NOT_RESOLVED
  });
  it('does not show for aborted or blocked loads, subframes or other origins', () => {
    expect(shouldShowOffline(-3, true, `${O}/app`, O)).toBe(false);
    expect(shouldShowOffline(-20, true, `${O}/app`, O)).toBe(false);
    expect(shouldShowOffline(-106, false, `${O}/app`, O)).toBe(false);
    expect(shouldShowOffline(-106, true, 'https://accounts.google.com/', O)).toBe(false);
    expect(shouldShowOffline(0, true, `${O}/app`, O)).toBe(false);
  });
});

import { shellFileFor } from '../src/security';
describe('shell pages', () => {
  it('serves only the fixed list of packaged files', () => {
    expect(shellFileFor('sammeet-shell://app/offline.html?title=x')).toBe('offline.html');
    expect(shellFileFor('sammeet-shell://app/picker.js')).toBe('picker.js');
    for (const bad of ['sammeet-shell://app/main.cjs', 'sammeet-shell://app/../package.json', 'sammeet-shell://app/%2e%2e/main.cjs', 'sammeet-shell://other/offline.html', 'file:///C:/x/offline.html', 'https://sammeet.uz/offline.html', 'sammeet-shell://app/', 'nonsense']) {
      expect(shellFileFor(bad)).toBeNull();
    }
  });
});
