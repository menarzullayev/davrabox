import type { PoolClient } from 'pg';
import { z } from 'zod';
import { DENSITY_IDS, STYLE_IDS } from '../prefs/ids.js';

export interface OrgPolicies {
  requirePasscode: boolean;
  waitingRoomDefault: boolean;
  maxParticipants: number;
  requireTotp: boolean;
  /** The most an organization lets hosts do about guests (people without an account): off < waiting_room < open. */
  guestPolicy: 'off' | 'waiting_room' | 'open';
  /** What a person who never chose a look gets, and the only looks people may pick (null = all of them). */
  defaultStyle: string;
  defaultDensity: string;
  allowedStyles: string[] | null;
}

export const DEFAULT_POLICIES: OrgPolicies = {
  requirePasscode: false,
  waitingRoomDefault: true,
  maxParticipants: 300,
  requireTotp: false,
  guestPolicy: 'off',
  defaultStyle: 'liquid-glass', // the product default since 2026-11-26 (migration 016)
  defaultDensity: 'comfortable',
  allowedStyles: null,
};

export const policiesSchema = z
  .object({
    requirePasscode: z.boolean(),
    waitingRoomDefault: z.boolean(),
    maxParticipants: z.number().int().min(2).max(300),
    requireTotp: z.boolean(),
    guestPolicy: z.enum(['off', 'waiting_room', 'open']).default('off'),
    defaultStyle: z.enum(STYLE_IDS).default('liquid-glass'),
    defaultDensity: z.enum(DENSITY_IDS).default('comfortable'),
    allowedStyles: z.array(z.enum(STYLE_IDS)).min(1).max(STYLE_IDS.length).nullable().default(null),
  })
  .strict()
  .refine((p) => p.allowedStyles === null || p.allowedStyles.includes(p.defaultStyle), { message: 'the default style must be among the allowed styles' });

/**
 * Reads the organization's policies inside a tenant transaction (RLS picks the org); defaults when never set.
 * A personal account has nobody else in it, so "no guests" cannot hold there: its meetings are always for everyone, and an account
 * that used to be an organisation (migration 057) has either no row or its old "off" (it could not open a meeting at all, 2026-12-24).
 */
export async function loadPolicies(c: PoolClient): Promise<OrgPolicies> {
  const r = await c.query(
    `SELECT o.kind, p.require_passcode, p.waiting_room_default, p.max_participants, p.require_totp, p.guest_policy, p.default_style, p.default_density, p.allowed_styles
       FROM organizations o LEFT JOIN org_policies p ON p.org_id = o.id`,
  );
  const found = r.rows[0] as { kind?: string; require_passcode: boolean | null } | undefined;
  const personal = found?.kind === 'personal';
  const row = (found && found.require_passcode !== null ? found : undefined) as
    | { require_passcode: boolean; waiting_room_default: boolean; max_participants: number; require_totp: boolean; guest_policy: 'off' | 'waiting_room' | 'open'; default_style: string; default_density: string; allowed_styles: string[] | null }
    | undefined;
  if (!row) return { ...DEFAULT_POLICIES, ...(personal ? { guestPolicy: 'open' as const } : {}) };
  return {
    requirePasscode: row.require_passcode,
    waitingRoomDefault: row.waiting_room_default,
    maxParticipants: row.max_participants,
    requireTotp: row.require_totp,
    guestPolicy: personal && row.guest_policy === 'off' ? 'waiting_room' : row.guest_policy,
    defaultStyle: row.default_style,
    defaultDensity: row.default_density,
    allowedStyles: row.allowed_styles,
  };
}
