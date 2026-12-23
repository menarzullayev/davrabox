import { Controller, Get, Header, Inject, Req, UseGuards } from '@nestjs/common';
import type { Pool } from 'pg';
import { AuthGuard, IdentityGuard, POOL, type AuthedUser } from './auth.guard.js';
import type { Identity } from './jwt.js';

/** The organisations this account belongs to (decisions 88-91): feeds the organisation switcher. */
@Controller('v1/me/orgs')
@UseGuards(AuthGuard)
export class OrgsController {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() req: { user: AuthedUser }) {
    const r = await this.pool.query('SELECT org_id, slug, name, role, disabled, kind FROM user_memberships($1)', [req.user.sub]);
    const items = (r.rows as Array<{ org_id: string; slug: string; name: string; role: string; disabled: boolean; kind: string }>).map((x) => ({
      orgId: x.org_id,
      slug: x.slug,
      name: x.name,
      role: x.role,
      disabled: x.disabled,
      // 'personal': the account's own workspace (migration 049); the organisation-only screens are hidden there.
      kind: x.kind === 'personal' ? 'personal' : 'organization',
      active: x.org_id === req.user.orgId,
    }));
    return { items };
  }
}

/**
 * Where the account can still work. Asked only by the "your account is blocked" screen: the home organisation is suspended or
 * closed, or the person is blocked in it, so AuthGuard refuses the list above. The token proves who is asking; nothing about
 * the closed organisation is returned.
 */
@Controller('v1/me/usable-orgs')
@UseGuards(IdentityGuard)
export class UsableOrgsController {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(@Req() req: { user: Identity }) {
    const r = await this.pool.query('SELECT slug, name, kind FROM user_memberships($1) WHERE NOT disabled', [req.user.sub]);
    return { items: (r.rows as Array<{ slug: string; name: string; kind: string }>).map((x) => ({ slug: x.slug, name: x.name, kind: x.kind === 'personal' ? 'personal' : 'organization' })) };
  }
}
