import { createHash, randomInt } from 'node:crypto';
import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import type { Pool } from 'pg';
import { POOL } from '../auth/auth.guard.js';
import { RateLimitService } from '../rate-limit/service.js';

/** What a kiosk token resolves to. A kiosk is bound to one organization and one zone. */
export interface KioskPrincipal {
  id: string;
  orgId: string;
  zoneId: string;
  name: string;
}

export const hashSecret = (s: string): string => createHash('sha256').update(s).digest('hex');

// No 0/O/1/I/L: a code is read off an admin screen and typed on the kiosk.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const PAIRING_TTL_MS = 15 * 60_000;

/** 8 characters from a 31-letter alphabet (about 39 bits): fine for a code that works once, for 15 minutes, behind a rate limit. */
export function newPairingCode(): string {
  let c = '';
  for (let n = 0; n < 8; n++) c += ALPHABET[randomInt(ALPHABET.length)];
  return c;
}
export const normalizeCode = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const showCode = (c: string): string => `${c.slice(0, 4)}-${c.slice(4)}`;

/**
 * The only way in for kiosk endpoints. It is deliberately not the user AuthGuard: a kiosk token is an opaque random string that
 * only matches a kiosk row (never a user session), and a user token never matches a kiosk row.
 */
@Injectable()
export class KioskGuard implements CanActivate {
  constructor(@Inject(POOL) private readonly pool: Pool, @Optional() @Inject(RateLimitService) private readonly rate?: RateLimitService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    if (!header?.startsWith('Bearer ') || header.length > 200) throw new UnauthorizedException();
    const row = (await this.pool.query('SELECT id, org_id, zone_id, name, revoked, suspended FROM kiosk_lookup($1)', [hashSecret(header.slice(7))])).rows[0];
    if (!row || row.revoked) {
      await this.rate?.authFailures.recordFailure(this.rate.clientKey(req));
      throw new UnauthorizedException();
    }
    if (row.suspended) throw new ForbiddenException('organization suspended');
    req.kiosk = { id: row.id, orgId: row.org_id, zoneId: row.zone_id, name: row.name } satisfies KioskPrincipal;
    return true;
  }
}
