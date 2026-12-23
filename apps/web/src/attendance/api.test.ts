import { describe, expect, it, vi } from 'vitest';
import { createCheckinClient } from './api';

describe('check-in client', () => {
  it('sends the check-in as a raw JSON body (frames exceed the JSON parser limit) with the bearer token', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ id: 'x' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    const c = createCheckinClient(async () => 'tok', f as never);
    await c.checkin({ kind: 'in', challengeId: 'c', frames: ['a', 'b'], location: { lat: 1, lng: 2, accuracy_m: 3, mock: false, source: 'android' }, device: 'd' });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/v1/attendance/checkins');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/octet-stream');
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer tok');
    expect(JSON.parse(init.body as string).challengeId).toBe('c');
    await c.me();
    await c.challenge();
    expect((f.mock.calls[2] as unknown as [string, RequestInit])[1].method).toBe('POST');
  });
});
