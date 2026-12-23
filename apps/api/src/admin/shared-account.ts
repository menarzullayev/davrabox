import type { PoolClient } from 'pg';
import { platformOwners } from '../platform/platform.service.js';

/**
 * The sign-in account is one for all organisations of a person. An administrator of one organisation must not get at the
 * others through it: whoever sets the password (or the address a reset link goes to) can sign in as that person everywhere.
 */
export async function isSharedAccount(c: PoolClient, sub: string, orgId: string): Promise<boolean> {
  if (platformOwners(process.env).has(sub)) return true;
  return (await c.query('SELECT account_used_elsewhere($1, $2) AS used', [sub, orgId])).rows[0]?.used === true;
}
