import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checks, runChecks, summary } from './synthetic-check.mjs';

const TOKEN = 'probe-token-0123456789abcdef';
let state;
let server;
let base;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const s = state[req.url] ?? { status: 404, body: '' };
    if (req.url === '/api/health/checkin' && req.headers.authorization !== `Bearer ${TOKEN}`) return res.writeHead(404).end();
    if (s.hang) return; // never answers
    res.writeHead(s.status, { 'Content-Type': 'text/html' }).end(s.body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => server.close());

const healthy = () => ({
  '/': { status: 200, body: '<title>SamMeet</title><div id="root"></div>' },
  '/app': { status: 200, body: '<div id="root"></div><script src="/assets/x.js"></script>' },
  '/api/healthz': { status: 200, body: '{"status":"ok"}' },
  '/api/readyz': { status: 200, body: '{"status":"ok","postgres":true,"livekit":true}' },
  '/auth/realms/davrabox/.well-known/openid-configuration': { status: 200, body: '{"issuer":"https://x/auth/realms/davrabox"}' },
  '/api/health/checkin': { status: 200, body: '{"status":"ok","db":true,"face":true}' },
});
const fast = { attempts: 2, retryDelayMs: 10, timeoutMs: 500 };

describe('synthetic check', () => {
  it('passes on a healthy site, with the check-in probe only when a token is given', async () => {
    state = healthy();
    const r = await runChecks(base, { ...fast, token: TOKEN });
    expect(r.map((x) => x.name)).toEqual(['landing', 'app', 'api', 'ready', 'keycloak', 'checkin']);
    expect(r.every((x) => x.ok)).toBe(true);
    expect(summary(r)).toContain('Hammasi ishlayapti');
    expect(checks(undefined).map((c) => c.name)).not.toContain('checkin');
  });

  it('names what is broken, echoing only known booleans', async () => {
    state = healthy();
    state['/api/readyz'] = { status: 503, body: '{"status":"unavailable","postgres":false,"livekit":true,"secret":"x"}' };
    state['/api/health/checkin'] = { status: 503, body: '{"status":"fail","db":true,"face":false,"faceState":"antispoof_missing"}' };
    state['/auth/realms/davrabox/.well-known/openid-configuration'] = { status: 502, body: 'Bad gateway' };
    const r = await runChecks(base, { ...fast, token: TOKEN });
    const s = summary(r);
    expect(s).toContain('readyz');
    expect(s).toContain('postgres=false');
    expect(s).not.toContain('secret');
    expect(s).toContain('face=false, faceState=antispoof_missing');
    expect(s).toContain('Keycloak OIDC): HTTP 502');
  });

  it('a wrong token reads as "not enabled", a hang as a timeout', async () => {
    state = healthy();
    state['/api/healthz'] = { hang: true };
    const r = await runChecks(base, { ...fast, token: 'wrong-token-wrong-token-wrong' });
    expect(r.find((x) => x.name === 'checkin').error).toContain('404');
    expect(r.find((x) => x.name === 'api').error).toContain("javob yo‘q");
  });

  it('a landing page without the product name fails', async () => {
    state = healthy();
    state['/'] = { status: 200, body: '<html>Welcome to nginx</html>' };
    const r = await runChecks(base, fast);
    expect(r.find((x) => x.name === 'landing').ok).toBe(false);
  });
});
