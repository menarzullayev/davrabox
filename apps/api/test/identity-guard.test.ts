import { describe, expect, it } from 'vitest';
import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { AuthGuard, IdentityGuard } from '../src/auth/auth.guard.js';
import type { Identity } from '../src/auth/jwt.js';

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
