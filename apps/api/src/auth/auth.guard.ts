import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, Optional, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Pool } from 'pg';
import { KeysUnavailableError, type Identity } from './jwt.js';
import { withTenant } from '../db/tenant.js';
import { platformOwners } from '../platform/owners.js';
import { RateLimitService } from '../rate-limit/service.js';

export const VERIFIER = Symbol('VERIFIER');
export const IDENTITY_VERIFIER = Symbol('IDENTITY_VERIFIER');
export const POOL = Symbol('POOL');
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

export interface AuthedUser extends Identity {
  orgId: string;
  userId: string;
  /** The platform administrator managing an organisation through X-Manage-Org (not one of its members). */
  platform?: true;
}

/** What the platform administrator may open in another organisation: its administration and its attendance, never its meetings, files or anybody's own settings. */
const MANAGED_PATH = /^\/v1\/(admin|attendance)\//;
const ENTRY_LOG_MS = 60 * 60_000;

/**
 * Whether a refused token says anything about the caller. An expired one does not: its signature was good (jose checks that
 * first), access tokens live five minutes, and every laptop that wakes up sends one before it renews. Counted, a few colleagues
 * opening their laptops would shut out the whole office behind one address.
 */
function countsAsAttack(e: unknown): boolean {
  return (e as { code?: unknown } | null)?.code !== 'ERR_JWT_EXPIRED';
}

/**
 * The answer to a token that did not verify. Without the signing keys nothing is known about it: 503, so the app tries again
 * instead of signing the person out, and nobody is counted. Otherwise 401, and a bad token counts against the address.
 */
async function refuseToken(e: unknown, req: unknown, rate?: RateLimitService): Promise<never> {
  if (e instanceof KeysUnavailableError) throw new ServiceUnavailableException('sign-in is not available right now, try again');
  if (countsAsAttack(e)) await rate?.authFailures.recordFailure(rate.clientKey(req as never));
  throw new UnauthorizedException();
}

@Injectable()
export class AuthGuard implements CanActivate {
  /** When each platform administrator's work in an organisation was last written to its audit log. */
  private readonly entered = new Map<string, number>();

  constructor(
    @Inject(VERIFIER) private readonly verify: (t: string) => Promise<Identity>,
    @Inject(POOL) private readonly pool: Pool,
    // Optional so the guard still works in a module that does not import RateLimitModule (a few test harnesses).
    @Optional() @Inject(RateLimitService) private readonly rate?: RateLimitService,
    // With X-Org the token only has to prove who the person is: an account that joined by invitation has no organisation or role in its token.
    @Optional() @Inject(IDENTITY_VERIFIER) private readonly verifyIdentity?: (t: string) => Promise<Identity>,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException();
    const manage = req.headers['x-manage-org'];
    if (manage !== undefined) return this.manage(req, header.slice(7), typeof manage === 'string' ? manage.trim() : '');
    const xorg = req.headers['x-org'];
    const verify = typeof xorg === 'string' && xorg.trim() && this.verifyIdentity ? this.verifyIdentity : this.verify;
    let identity: Identity;
    try {
      identity = await verify(header.slice(7));
    } catch (e) {
      return refuseToken(e, req, this.rate);
    }
    // Multi-organisation (decision 89): X-Org names another organisation of the SAME account. The token only proves who the
    // person is; membership, the user row and the role then come from the database. Without the header, or with the token's own
    // organisation, nothing changes.
    const asked = req.headers['x-org'];
    const askedSlug = typeof asked === 'string' ? asked.trim() : '';
    if (askedSlug && askedSlug !== identity.orgSlug) {
      if (!SLUG_RE.test(askedSlug)) throw new ForbiddenException('not a member of this organization');
      const m = (await this.pool.query('SELECT org_id, user_id, role, disabled FROM user_membership($1, $2)', [identity.sub, askedSlug])).rows[0] as
        | { org_id: string; user_id: string; role: 'org_admin' | 'member'; disabled: boolean }
        | undefined;
      // The same answer for "no such organisation" and "not yours": a caller learns nothing about other tenants.
      if (!m) throw new ForbiddenException('not a member of this organization');
      if (m.disabled) throw new ForbiddenException('account is disabled');
      req.user = { ...identity, orgSlug: askedSlug, role: m.role, orgId: m.org_id, userId: m.user_id } satisfies AuthedUser;
      return true;
    }
    // The token's own organisation named in X-Org (the switcher back to the home organisation): the identity verifier put a
    // placeholder role in, so the token is read again with the full verifier for its real role. Otherwise an organisation admin
    // would be written back as a member on every call, and a token without any role would pass as a member.
    if (verify !== this.verify) {
      try {
        identity = await this.verify(header.slice(7));
      } catch (e) {
        return refuseToken(e, req, this.rate);
      }
    }
    let row: { org_id: string; user_id: string; role: 'org_admin' | 'member'; disabled: boolean } | undefined;
    try {
      const res = await this.pool.query(
        'SELECT org_id, user_id, role, disabled FROM member_lookup($1, $2, $3, $4)',
        [identity.orgSlug, identity.sub, identity.email, identity.name],
      );
      row = res.rows[0];
    } catch (e) {
      // 53400: the organization has used all licensed seats and this would be a new user.
      if ((e as { code?: string }).code === '53400') throw new ForbiddenException('seat limit reached');
      // DB001: the organization was a trial that has been purged; its slug is retired for good.
      if ((e as { code?: string }).code === 'DB001') throw new ForbiddenException('organization closed');
      // DB002: the platform administrator suspended the organization (migration 050).
      if ((e as { code?: string }).code === 'DB002') throw new ForbiddenException('organization suspended');
      throw e;
    }
    // No row: the organisation does not exist (closed or never created). Organisations come only from sign-up, never from a token.
    if (!row) throw new UnauthorizedException();
    if (row.disabled) throw new ForbiddenException('account is disabled');
    req.user = { ...identity, role: row.role, orgId: row.org_id, userId: row.user_id } satisfies AuthedUser;
    return true;
  }

  /**
   * The platform administrator in any organisation, with its administrator's rights (owner decision 2026-12-23). The header
   * grants nothing by itself: the token's subject must be listed in PLATFORM_OWNER_SUBS, and everybody else (an organisation
   * administrator included) gets 403 whatever they send. The organisation's own audit log shows when it was opened.
   */
  private async manage(req: { user?: AuthedUser; originalUrl?: string; url?: string }, token: string, slug: string): Promise<boolean> {
    let identity: Identity;
    try {
      identity = await (this.verifyIdentity ?? this.verify)(token);
    } catch (e) {
      return refuseToken(e, req, this.rate);
    }
    if (!platformOwners(process.env).has(identity.sub)) throw new ForbiddenException('platform administrator only');
    if (!MANAGED_PATH.test(req.originalUrl ?? req.url ?? '')) throw new ForbiddenException('not available while managing an organization');
    const m = SLUG_RE.test(slug) ? ((await this.pool.query('SELECT org_id, user_id FROM platform_manage($1, $2)', [identity.sub, slug])).rows[0] as { org_id: string; user_id: string | null } | undefined) : undefined;
    if (!m?.user_id) throw new ForbiddenException('no such organization');
    const key = `${m.user_id}:${m.org_id}`;
    const now = Date.now();
    if (now - (this.entered.get(key) ?? 0) > ENTRY_LOG_MS) {
      await withTenant(this.pool, m.org_id, (c) => c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [m.org_id, m.user_id, 'platform.org.open', slug]));
      this.entered.set(key, now);
    }
    req.user = { ...identity, orgSlug: slug, role: 'org_admin', orgId: m.org_id, userId: m.user_id, platform: true };
    return true;
  }
}

/**
 * Who is calling, and nothing more: the token is verified but no organisation is looked up or created. For the few calls a
 * person without any organisation may make (answering an invitation for their email, decision 94); everything else uses AuthGuard.
 */
@Injectable()
export class IdentityGuard implements CanActivate {
  constructor(
    @Inject(VERIFIER) private readonly verify: (t: string) => Promise<Identity>,
    // Accepts a token without an organisation or role (an account that has none yet); falls back to VERIFIER where absent (test harnesses).
    @Optional() @Inject(IDENTITY_VERIFIER) private readonly verifyIdentity?: (t: string) => Promise<Identity>,
    @Optional() @Inject(RateLimitService) private readonly rate?: RateLimitService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException();
    try {
      req.user = await (this.verifyIdentity ?? this.verify)(header.slice(7));
    } catch (e) {
      return refuseToken(e, req, this.rate);
    }
    return true;
  }
}
