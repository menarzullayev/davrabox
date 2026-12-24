import { createServer } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { ServiceUnavailableException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { AuthGuard, IdentityGuard } from '../src/auth/auth.guard.js';
import { createVerifier, type Identity } from '../src/auth/jwt.js';

// A new Google account has no organisation and no role in its token. The strict verifier rejects it (401 in production,
// which broke "Join" on an invitation); the identity verifier accepts it.
const ctx = (header?: string) => {
  const req: { headers: Record<string, string>; user?: Identity } = { headers: header ? { authorization: header } : {} };
  return { req, c: { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext };
};
const strict = async () => {
  throw new Error('token lacks a valid organization');
};
const who: Identity = { sub: 's1', email: 'a@b.test', name: 'A', orgSlug: '', role: 'member', emailVerified: true };

describe('IdentityGuard', () => {
  it('accepts an account without an organisation through the identity verifier', async () => {
    const { req, c } = ctx('Bearer t');
    expect(await new IdentityGuard(strict, async () => who).canActivate(c)).toBe(true);
    expect(req.user).toMatchObject({ sub: 's1', email: 'a@b.test' });
  });

  it('refuses a missing header and a token the verifier rejects', async () => {
    await expect(new IdentityGuard(strict, async () => who).canActivate(ctx().c)).rejects.toBeInstanceOf(UnauthorizedException);
    const bad = async () => {
      throw new Error('bad signature');
    };
    await expect(new IdentityGuard(strict, bad).canActivate(ctx('Bearer t').c)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('falls back to the strict verifier when no identity verifier is provided', async () => {
    await expect(new IdentityGuard(strict).canActivate(ctx('Bearer t').c)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

// While the identity provider restarts its keys cannot be fetched: that is not the caller's fault.
describe('signing keys that cannot be fetched', () => {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = `${part({ alg: 'RS256', kid: 'k1' })}.${part({ sub: 's' })}.${Buffer.from('x').toString('base64url')}`;
  const run = async (status: number, body: string) => {
    const srv = createServer((_q, r) => r.writeHead(status, { 'content-type': 'application/json' }).end(body));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const verify = createVerifier(['http://issuer.test'], 'web', `http://127.0.0.1:${(srv.address() as { port: number }).port}/certs`);
    const recordFailure = vi.fn(async () => undefined);
    const rate = { authFailures: { recordFailure }, clientKey: () => 'ip' };
    const e = await new AuthGuard(verify, {} as never, rate as never).canActivate(ctx(`Bearer ${token}`).c).catch((x: unknown) => x);
    await new Promise((r) => srv.close(r));
    return { e, counted: recordFailure.mock.calls.length };
  };
  it('answers 503 and counts nobody', async () => {
    const r = await run(502, 'restarting');
    expect(r.e).toBeInstanceOf(ServiceUnavailableException);
    expect(r.counted).toBe(0);
  });
  it('a token signed with a key that does not exist is still 401 and counted', async () => {
    const r = await run(200, '{"keys":[]}');
    expect(r.e).toBeInstanceOf(UnauthorizedException);
    expect(r.counted).toBe(1);
  });
});

// Joined by invitation: the token has no organisation or role, and the client names the organisation in X-Org.
describe('AuthGuard with an account whose token has no organisation', () => {
  const pool = { query: async () => ({ rows: [{ org_id: 'o1', user_id: 'u1', role: 'member', disabled: false }] }) };
  const run = (guard: AuthGuard, org?: string) => {
    const { req, c } = ctx('Bearer t');
    if (org) req.headers['x-org'] = org;
    return guard.canActivate(c).then(() => req.user);
  };

  it('with X-Org: membership and role come from the database', async () => {
    const g = new AuthGuard(strict, pool as never, undefined, async () => who);
    expect(await run(g, 'acme')).toMatchObject({ orgSlug: 'acme', role: 'member', orgId: 'o1', userId: 'u1' });
  });

  it('without X-Org the strict check still applies', async () => {
    const g = new AuthGuard(strict, pool as never, undefined, async () => who);
    await expect(run(g)).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
