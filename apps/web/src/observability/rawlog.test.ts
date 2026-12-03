// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeTarget, readConfig, redact, sanitizeUrl, startRawLog } from './rawlog';

const TOKEN = 'k'.repeat(32);

describe('rawlog helpers', () => {
  it('sanitizeUrl keeps the path only (no query, no E2EE fragment, no origin)', () => {
    expect(sanitizeUrl('https://h.example/app/j/12345678901?join=12345678901#key=E2EEKEY')).toBe('/app/j/12345678901');
    expect(sanitizeUrl('/api/v1/me?x=1')).toBe('/api/v1/me');
  });

  it('redact hides bearer tokens, jwts and secret assignments', () => {
    const s = redact('Bearer abc.def password=hunter2 eyJhbGciOi.eyJzdWIiOi.sig');
    expect(s).not.toMatch(/hunter2|abc\.def|eyJhbGciOi/);
  });

  it('describeTarget never reports an input value or typed text', () => {
    document.body.innerHTML = '<label><input id="pw" type="password" name="password" value="hunter2"></label><button aria-label="Join"><span>Join now</span></button>';
    const pw = describeTarget(document.getElementById('pw'));
    expect(JSON.stringify(pw)).not.toContain('hunter2');
    expect(pw).toMatchObject({ tag: 'input', type: 'password', id: 'pw' });
    expect(describeTarget(document.querySelector('span'))).toMatchObject({ tag: 'button', aria: 'Join', text: 'Join now' });
  });
});

describe('readConfig', () => {
  const mk = (search: string) => {
    window.history.replaceState(null, '', `/app${search}#key=SECRETFRAG`);
    return readConfig(window.location, localStorage, window.history);
  };
  afterEach(() => localStorage.clear());

  it('is off by default', () => expect(mk('')).toBeNull());
  it('stores the token, cleans the address bar and keeps the other params and the fragment', () => {
    expect(mk(`?rawlog=${TOKEN}&dev=iphone&join=123`)).toEqual({ token: TOKEN, dev: 'iphone' });
    expect(window.location.search).toBe('?join=123');
    expect(window.location.hash).toBe('#key=SECRETFRAG');
    expect(readConfig(window.location, localStorage, window.history)).toEqual({ token: TOKEN, dev: 'iphone' });
  });
  it('rawlog=off clears it; a short token is refused', () => {
    mk(`?rawlog=${TOKEN}`);
    expect(mk('?rawlog=off')).toBeNull();
    expect(mk('?rawlog=short')).toBeNull();
  });
});

describe('startRawLog', () => {
  it('adds x-request-id to /api calls only, logs the result, and posts batches without secrets', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const orig = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(null, { status: String(input).includes('/api/v1/rawlog') ? 204 : 401 });
    });
    window.fetch = orig as unknown as typeof fetch;
    const stop = startRawLog({ token: TOKEN, dev: 'pc' });
    await window.fetch('/api/v1/me?secret=1', { headers: { Authorization: 'Bearer abc.def.ghi' } });
    await window.fetch('https://other.example/x');
    document.body.innerHTML = '<button id="b">Go</button>';
    document.getElementById('b')!.click();
    stop();
    await vi.waitFor(() => expect(calls.some((c) => c.url === '/api/v1/rawlog')).toBe(true));
    const api = calls.find((c) => c.url.startsWith('/api/v1/me'))!;
    expect(new Headers(api.init?.headers).get('x-request-id')).toMatch(/^[0-9a-f]{8}-1$/);
    expect(new Headers(calls.find((c) => c.url.startsWith('https://other'))!.init?.headers).get('x-request-id')).toBeNull();
    const sent = JSON.parse(String(calls.find((c) => c.url === '/api/v1/rawlog')!.init!.body)) as { events: Array<Record<string, unknown>> };
    const text = JSON.stringify(sent.events);
    expect(sent.events.map((e) => e.k)).toEqual(expect.arrayContaining(['start', 'net', 'tap']));
    expect(text).not.toMatch(/abc\.def\.ghi|secret=1/);
    expect(sent.events.find((e) => e.k === 'net' && e.path === '/api/v1/me')).toMatchObject({ status: 401, m: 'GET' });
  });
});
