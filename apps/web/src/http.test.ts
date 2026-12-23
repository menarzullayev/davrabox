// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, json, onSessionLost, request, send, setRenewer } from './http';
import { setManagedOrg } from './platform/manage';
import { setActiveOrg } from './platform/org';

const ok = (b: unknown = {}) => new Response(JSON.stringify(b), { status: 200 });
const status = (s: number, b: unknown = {}, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status: s, headers: h });

beforeEach(() => localStorage.clear());
afterEach(() => {
  onSessionLost(null);
  setRenewer(null);
  vi.unstubAllGlobals();
});

describe('http client', () => {
  it('sends the bearer token and the chosen organisation to signed-in paths only', async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => ok());
    setActiveOrg('acme-team');
    await json('/v1/meetings', { token: 't', fetchFn: f });
    await json('/v1/guest/history', { token: 'g', fetchFn: f, unauthorized: 'throw' });
    await json('/v1/meetings', { fetchFn: f });
    const h = f.mock.calls.map((c) => c[1]!.headers as Record<string, string>);
    expect(h[0]).toMatchObject({ Authorization: 'Bearer t', 'X-Org': 'acme-team' });
    expect(h[1]!['X-Org']).toBeUndefined();
    expect(h[2]!['Authorization']).toBeUndefined();
    expect(h[2]!['X-Org']).toBeUndefined();
  });

  it("the platform administrator's opened organisation goes with its administration and attendance calls, on those screens only", async () => {
    const f = vi.fn(async (_u: string, _i?: RequestInit) => ok());
    const sent = async (path: string) => {
      f.mockClear();
      await json(path, { token: 't', fetchFn: f });
      return f.mock.calls[0]![1]!.headers as Record<string, string>;
    };
    setActiveOrg('home-org');
    setManagedOrg({ slug: 'acme', name: 'Acme' });
    history.replaceState({}, '', '/hr/people');
    for (const p of ['/v1/admin/users', '/v1/attendance/access']) {
      const h = await sent(p);
      expect(h['X-Manage-Org']).toBe('acme');
      expect(h['X-Org']).toBeUndefined();
    }
    // Everything of the person's own stays in their own organisation.
    expect(await sent('/v1/meetings')).toMatchObject({ 'X-Org': 'home-org' });
    expect((await sent('/v1/me/orgs'))['X-Manage-Org']).toBeUndefined();
    history.replaceState({}, '', '/');
    expect((await sent('/v1/attendance/access'))['X-Manage-Org']).toBeUndefined();
    setManagedOrg(null);
  });

  it('renews once on 401 and retries with the new token', async () => {
    const f = vi.fn(async (_u: string, i?: RequestInit) => ((i!.headers as Record<string, string>)['Authorization'] === 'Bearer new' ? ok({ a: 1 }) : status(401)));
    const renew = vi.fn(async () => 'new');
    setRenewer(renew);
    const lost = vi.fn();
    onSessionLost(lost);
    expect(await json('/v1/me/profile', { token: 'old', fetchFn: f })).toEqual({ a: 1 });
    expect(renew).toHaveBeenCalledTimes(1);
    expect(lost).not.toHaveBeenCalled();
  });

  it('reports the session lost (with the token the app knew) when the renewal fails', async () => {
    setRenewer(async () => null);
    const lost = vi.fn();
    onSessionLost(lost);
    await expect(request('/v1/me/profile', { token: 'old', fetchFn: async () => status(401) })).rejects.toMatchObject({ status: 401 });
    expect(lost).toHaveBeenCalledWith('old');
  });

  it('signs nobody out when the identity provider could not be asked', async () => {
    setRenewer(async () => Promise.reject(new TypeError('Failed to fetch')));
    const lost = vi.fn();
    onSessionLost(lost);
    await expect(request('/v1/me/profile', { token: 'old', fetchFn: async () => status(401) })).rejects.toMatchObject({ status: 401 });
    expect(lost).not.toHaveBeenCalled();
  });

  it('leaves a 401 alone for guest calls', async () => {
    const renew = vi.fn(async () => 'x');
    setRenewer(renew);
    await expect(request('/v1/guest/history', { token: 'g', unauthorized: 'throw', fetchFn: async () => status(401) })).rejects.toBeInstanceOf(ApiError);
    expect(renew).not.toHaveBeenCalled();
  });

  it('builds one ApiError with message, code and Retry-After', async () => {
    const e = await request('/v1/x', { fetchFn: async () => status(429, { message: 'slow', code: 'rate' }, { 'Retry-After': '7' }) }).catch((x) => x as ApiError);
    expect(e).toMatchObject({ status: 429, detail: 'slow', code: 'rate', retryAfter: 7 });
  });

  it('send returns refusals instead of throwing, and a timeout aborts', async () => {
    expect((await send('/v1/x', { fetchFn: async () => status(409) })).status).toBe(409);
    const hang = (_u: string, i?: RequestInit) => new Promise<Response>((_r, rej) => i!.signal!.addEventListener('abort', () => rej(new Error('aborted'))));
    await expect(send('/v1/x', { fetchFn: hang, timeoutMs: 5 })).rejects.toThrow('aborted');
  });
});
