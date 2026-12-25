import type { Pool } from 'pg';
import { loadPolicies } from '../admin/policies.js';
import { withTenant } from '../db/tenant.js';
import { MeetingError } from '../meetings/meetings.service.js';
import { STANDARD_MINUTES } from './limits.js';

export interface TrialStatus {
  trial: boolean;
  expired: boolean;
  endsAt: string | null;
  maxParticipants: number | null;
  maxMinutes: number | null;
}

export interface EffectiveLimits {
  trial: boolean;
  maxParticipants: number;
  /** Meeting length limit in minutes; null = no limit. */
  maxMinutes: number | null;
}

/**
 * Trial rules of an organization, read from org_licenses (trial_ends_at, max_participants, max_meeting_minutes).
 * The "max" plan is never limited by anything in here; on the standard plan a meeting lasts STANDARD_MINUTES unless the licence says otherwise.
 */
export class TrialLimits {
  constructor(private readonly pool: Pool) {}

  private license(orgId: string) {
    return withTenant(this.pool, orgId, async (c) => {
      const r = await c.query('SELECT plan, trial_ends_at, max_participants, max_meeting_minutes FROM org_licenses');
      const row = r.rows[0] as { plan: string; trial_ends_at: Date | null; max_participants: number | null; max_meeting_minutes: number | null } | undefined;
      if (row?.plan === 'max') return { trialEndsAt: null, participants: null, minutes: null }; // no licence limits of any kind (migration 058)
      return { trialEndsAt: row?.trial_ends_at ?? null, participants: row?.max_participants ?? null, minutes: row?.max_meeting_minutes ?? STANDARD_MINUTES };
    });
  }

  async status(orgId: string): Promise<TrialStatus> {
    const lic = await this.license(orgId);
    if (!lic.trialEndsAt) return { trial: false, expired: false, endsAt: null, maxParticipants: null, maxMinutes: lic.minutes };
    return {
      trial: true,
      expired: lic.trialEndsAt.getTime() <= Date.now(),
      endsAt: lic.trialEndsAt.toISOString(),
      maxParticipants: lic.participants,
      maxMinutes: lic.minutes,
    };
  }

  /** Throws MeetingError(402, 'trial expired') once the trial of this organization is over. */
  async assertTrialActive(orgId: string): Promise<void> {
    if ((await this.status(orgId)).expired) throw new MeetingError(402, 'trial expired');
  }

  /**
   * The participant cap is the lower of the organization policy and the licence cap; the time limit is the licence's.
   * Trials carry both caps; so does a personal workspace (migration 049), which never expires. Other organizations have only the time limit.
   */
  async effectiveLimits(orgId: string): Promise<EffectiveLimits> {
    const [policy, lic] = await Promise.all([withTenant(this.pool, orgId, (c) => loadPolicies(c)), this.license(orgId)]);
    const cap = lic.participants;
    return {
      trial: Boolean(lic.trialEndsAt),
      maxParticipants: cap ? Math.min(policy.maxParticipants, cap) : policy.maxParticipants,
      maxMinutes: lic.minutes,
    };
  }
}
