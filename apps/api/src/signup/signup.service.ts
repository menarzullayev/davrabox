import { createHash, createHmac } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { IdentityAdminError, type NewOrgAdmin, type OnboardingIdentity, type SignInProvider, type SignupIdentity } from '../admin/identity-admin.js';
import type { PendingIdentity } from '../auth/jwt.js';
import { createChallenge, inspectSolution, type AltchaChallenge } from './altcha.js';
import { isDisposable } from './disposable-domains.js';
import { emailDomain, normalizeEmail } from './email-normalize.js';
import { domainLimit, ipKey, PERSONAL, type SignupSettings } from './limits.js';
import { slugify } from './slug.js';
import { signupRefusals, signupSuccess } from '../metrics.js';

export type { NewOrgAdmin, SignupIdentity };

/** A refusal with a stable machine-readable `code` (the web client maps it to a message in the user's language). */
export class SignupError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly retryAfter?: number,
    /** What the audit row says when it differs from the public code (the client must not learn where a clash came from). */
    public readonly reason?: string,
  ) {
    super(message);
  }
}

export interface SignupInput {
  /** Ignored since migration 049: a sign-up opens a personal account, never an organisation (accepted for old pages). */
  orgName?: string;
  name: string;
  email: string;
  password: string;
  altcha: string;
  /** The date of the terms and privacy text the person agreed to. */
  terms: string;
  /** The page language; the account's emails use it. */
  lang?: 'uz' | 'ru' | 'en';
}

export interface SignupResult {
  slug: string;
  signInUrl: string;
}

/** The workspace an account without an organisation gets (POST /v1/onboarding/personal). */
export interface PersonalResult extends SignupResult {
  /** False when the account already had a workspace (the call is idempotent). */
  created: boolean;
}

/** The hash of the one-account-per-mailbox record of a personal workspace (trials use the bare hash; see migration 049). */
export function personalEmailHash(email: string): string {
  return createHash('sha256').update(`personal:${normalizeEmail(email)}`).digest('hex');
}

/** The internal name of a personal workspace (never shown as an organisation): the person's name, else the mailbox name. */
export function workspaceName(name: string, email: string): string {
  const n = name.trim();
  if (n.length >= 2) return n;
  const local = email.split('@')[0] ?? '';
  return local.length >= 2 ? local : `${n || local || 'SamMeet'} user`;
}

export class SignupService {
  private inflight = 0;
  private providersCache: { at: number; value: SignInProvider[] } | null = null;

  /** `settings` is read on every call, so a test (or an operator through a restart) can change limits. */
  constructor(
    private readonly pool: Pool,
    readonly settings: SignupSettings,
    private readonly identity: (SignupIdentity & Partial<OnboardingIdentity>) | null,
    private readonly now: () => number = Date.now,
  ) {}

  /** Full onboarding support (email verification, first sign-in through Google/Microsoft), when the provider offers it. */
  private get onboarding(): OnboardingIdentity | null {
    const i = this.identity;
    return i && i.sendVerifyEmail && i.account && i.attachOrgAdmin && i.detachOrg && i.emailVerified && i.signInProviders ? (i as OnboardingIdentity) : null;
  }

  /**
   * The external sign-in buttons the sign-up page may show: only providers really configured in the realm (cached for a
   * minute; an unreachable provider list means no buttons, never an error on the public page).
   */
  async signInOptions(): Promise<{ providers: SignInProvider[] }> {
    const kc = this.onboarding;
    if (!this.settings.enabled || !kc) return { providers: [] };
    const now = this.now();
    if (this.providersCache && now - this.providersCache.at < 60_000) return { providers: this.providersCache.value };
    let value: SignInProvider[] = [];
    try {
      value = await kc.signInProviders();
    } catch {
      value = [];
    }
    this.providersCache = { at: now, value };
    return { providers: value };
  }

  challenge(): AltchaChallenge {
    return createChallenge(this.settings.captchaSecret, this.now(), this.settings.maxNumber);
  }

  /** The hash that identifies a client address in the database (keyed, so the table alone does not reveal addresses). */
  ipHash(ip: string): string {
    return createHmac('sha256', this.settings.ipHashKey).update(ipKey(ip)).digest('hex').slice(0, 32);
  }

  /** `verifyRedirect`: where the link in the verification email lands (the application on the host the visitor used). */
  async signup(input: SignupInput, ip: string, verifyRedirect: string | null = null): Promise<SignupResult> {
    const s = this.settings;
    const email = input.email.trim().toLowerCase();
    const domain = emailDomain(email);
    const ipHash = this.ipHash(ip);

    const refuse = async (status: number, code: string, message: string, retryAfter?: number, reason?: string): Promise<never> => {
      await this.event('refusal', reason ?? code, ipHash, domain);
      throw new SignupError(status, code, message, retryAfter, reason);
    };

    if (!s.enabled || !this.identity) throw new SignupError(503, 'signup_unavailable', 'sign-up is not available right now');

    // 1. Proof of work: a valid, unexpired solution of a challenge this server issued, used once.
    const check = inspectSolution(input.altcha, s.captchaSecret, this.now());
    if (!check.ok) {
      return refuse(400, check.reason === 'expired' ? 'captcha_expired' : 'captcha_invalid', 'the captcha was not accepted, please try again');
    }
    const fresh = await this.pool.query('SELECT altcha_consume($1) AS fresh', [createHash('sha256').update(check.challenge).digest('hex')]);
    if (!fresh.rows[0]?.fresh) return refuse(400, 'captcha_replayed', 'the captcha was already used, please try again');

    // 2. Throwaway mailboxes.
    if (isDisposable(email, s.blockedDomains)) return refuse(422, 'disposable_email', 'please use a permanent work or personal email address');

    // 3. Abuse limits (kept in the database, so they hold across API instances); a passing attempt is recorded atomically.
    const admit = (
      await this.pool.query('SELECT allowed, reason, retry_after FROM signup_admit($1, $2, $3, $4, $5)', [
        ipHash,
        domain,
        s.ipPerHour,
        domainLimit(domain, s.domainPerHour),
        s.dailyCap,
      ])
    ).rows[0] as { allowed: boolean; reason: string; retry_after: number };
    if (!admit.allowed) {
      if (admit.reason === 'daily_cap') return refuse(503, 'daily_cap', 'new trials are paused for today, please try again later', admit.retry_after);
      return refuse(429, 'rate_limited', 'too many sign-ups, please try again later', admit.retry_after);
    }

    // 4. Create everything or nothing. The transaction stays open across the identity-provider call on purpose: if that
    //    call fails, the organization, licence and mailbox record disappear with the rollback.
    if (this.inflight >= s.maxConcurrent) return refuse(503, 'busy', 'the service is busy, please try again in a moment', 5);
    this.inflight += 1;
    try {
      const { slug, sub } = await this.create(input, email, domain, ipHash, refuse);
      await this.event('success', '', ipHash, domain, slug);
      // Decision 2 (2026-11-27): the organization opens at once; the verification email goes out now and nothing waits for it.
      // Best effort: a mail failure never undoes the sign-up (the home screen offers "send again").
      const kc = this.onboarding;
      if (kc) void kc.sendVerifyEmail(sub, verifyRedirect).catch(() => undefined);
      return { slug, signInUrl: '/app' };
    } finally {
      this.inflight -= 1;
    }
  }

  private async create(
    input: SignupInput,
    email: string,
    domain: string,
    ipHash: string,
    refuse: (status: number, code: string, message: string, retryAfter?: number, reason?: string) => Promise<never>,
  ): Promise<{ slug: string; sub: string }> {
    const emailHash = personalEmailHash(email);
    const name = input.name.trim();
    const client = await this.pool.connect();
    let kcId: string | null = null;
    let slug: string | null = null;
    let ambiguous = false;
    const since = new Date();
    try {
      await client.query('BEGIN');
      let org: { org_id: string; slug: string };
      try {
        org = await this.createWorkspace(client, name, email, emailHash, ipHash);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new SignupError(409, 'email_taken', 'this email is already registered, sign in instead');
        throw e;
      }
      slug = org.slug;

      try {
        // A plain member of the personal workspace: no admin console, no invitations, no attendance (migration 049).
        kcId = (await this.identity!.createOrgAdmin({ email, name, orgSlug: slug, password: input.password, role: 'member', ...(input.lang ? { locale: input.lang } : {}) })).id;
      } catch (e) {
        if (e instanceof IdentityAdminError && e.status === 409) {
          throw new SignupError(409, 'email_taken', 'this email is already registered, sign in instead', undefined, 'identity_email_taken');
        }
        if (e instanceof IdentityAdminError && e.status === 400) {
          throw new SignupError(422, 'identity_rejected', 'the email or password was rejected, please check them');
        }
        ambiguous = true; // the request may have reached the provider even though we saw a failure
        throw new SignupError(503, 'identity_unavailable', 'the sign-in service is not reachable, please try again', 10);
      }

      await this.finishInTenant(client, org.org_id, kcId, email, name, slug, input.terms);
      await client.query('COMMIT');
      return { slug, sub: kcId };
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      // Remove what the identity provider may hold. Both are best effort: a failure here cannot change the answer.
      if (kcId) await this.identity!.deleteUser(kcId).catch(() => undefined);
      else if (ambiguous && slug) await this.identity!.deleteOrgAdminByEmail(email, slug, since).catch(() => undefined);
      if (e instanceof SignupError) return refuse(e.status, e.code, e.message, e.retryAfter, e.reason);
      return refuse(503, 'signup_failed', 'sign-up could not be completed, please try again', 10);
    } finally {
      client.release();
    }
  }

  /**
   * An account without an organisation of its own (a first sign-in through Google or Microsoft, or an account that only joined
   * another organisation by invitation) gets its personal workspace (migration 049), and then lands on the meetings home.
   * Idempotent: an account that already has a workspace gets it back (`created: false`), also when two calls race. The same
   * abuse limits as the form apply to a real creation (minus the proof of work: the account already cost a sign-in).
   */
  async ensurePersonal(who: PendingIdentity, ip: string, lang?: 'uz' | 'ru' | 'en', terms?: string): Promise<PersonalResult> {
    const s = this.settings;
    const email = who.email.trim().toLowerCase();
    const domain = emailDomain(email);
    const ipHash = this.ipHash(ip);
    const refuse = async (status: number, code: string, message: string, retryAfter?: number, reason?: string): Promise<never> => {
      await this.event('refusal', reason ?? code, ipHash, domain);
      throw new SignupError(status, code, message, retryAfter, reason);
    };
    const kc = this.onboarding;
    if (!s.enabled || !kc) throw new SignupError(503, 'signup_unavailable', 'sign-up is not available right now');
    if (who.orgSlug) return { slug: who.orgSlug, signInUrl: '/app', created: false };

    const readAccount = async () => {
      try {
        return await kc.account(who.sub);
      } catch {
        throw new SignupError(503, 'identity_unavailable', 'the sign-in service is not reachable, please try again', 10);
      }
    };
    const account = await readAccount();
    if (!account) throw new SignupError(403, 'no_account', 'the account was not found');
    if (account.orgSlug) return { slug: account.orgSlug, signInUrl: '/app', created: false };
    if (isDisposable(email, s.blockedDomains)) return refuse(422, 'disposable_email', 'please use a permanent work or personal email address');

    const admit = (
      await this.pool.query('SELECT allowed, reason, retry_after FROM signup_admit($1, $2, $3, $4, $5)', [ipHash, domain, s.ipPerHour, domainLimit(domain, s.domainPerHour), s.dailyCap])
    ).rows[0] as { allowed: boolean; reason: string; retry_after: number };
    if (!admit.allowed) {
      if (admit.reason === 'daily_cap') return refuse(503, 'daily_cap', 'new accounts are paused for today, please try again later', admit.retry_after);
      return refuse(429, 'rate_limited', 'too many sign-ups, please try again later', admit.retry_after);
    }
    if (this.inflight >= s.maxConcurrent) return refuse(503, 'busy', 'the service is busy, please try again in a moment', 5);
    this.inflight += 1;
    const name = who.name || email.split('@')[0]!;
    const providers = account.providers.join('+') || 'password';
    let client: PoolClient;
    try {
      client = await this.pool.connect();
    } catch (e) {
      this.inflight -= 1; // no connection: this sign-up is over, its place must not stay taken
      throw e;
    }
    let slug: string | null = null;
    let attached = false;
    try {
      await client.query('BEGIN');
      let org: { org_id: string; slug: string };
      try {
        org = await this.createWorkspace(client, name, email, personalEmailHash(email), ipHash);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new SignupError(409, 'already_member', 'this account already has a workspace');
        throw e;
      }
      slug = org.slug;
      attached = true; // from here the provider may hold the attribute even if the call below fails: the rollback undoes it
      try {
        await kc.attachOrgAdmin(who.sub, slug, lang, 'member');
      } catch (e) {
        if (e instanceof IdentityAdminError && e.status === 409) throw new SignupError(409, 'already_member', 'this account already has a workspace');
        throw new SignupError(503, 'identity_unavailable', 'the sign-in service is not reachable, please try again', 10);
      }
      await this.finishInTenant(client, org.org_id, who.sub, email, name, slug, terms ?? null, `${slug}:${providers}`);
      await client.query('COMMIT');
      attached = false;
      await this.event('success', 'personal', ipHash, domain, slug);
      return { slug, signInUrl: '/app', created: true };
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (attached && slug) await kc.detachOrg(who.sub, slug).catch(() => undefined);
      // A parallel call won the race: answer with the workspace it made.
      if (e instanceof SignupError && e.code === 'already_member') {
        const again = await readAccount().catch(() => null);
        if (again?.orgSlug) return { slug: again.orgSlug, signInUrl: '/app', created: false };
      }
      if (e instanceof SignupError) return refuse(e.status, e.code, e.message, e.retryAfter, e.reason);
      return refuse(503, 'signup_failed', 'sign-up could not be completed, please try again', 10);
    } finally {
      client.release();
      this.inflight -= 1;
    }
  }

  /** The workspace row, its licence and the mailbox record (create_personal_workspace, migration 049). */
  private async createWorkspace(c: PoolClient, name: string, email: string, emailHash: string, ipHash: string): Promise<{ org_id: string; slug: string }> {
    const label = workspaceName(name, email);
    const r = await c.query('SELECT org_id, slug FROM create_personal_workspace($1, $2, $3, $4, $5, $6)', [
      slugify(label),
      label,
      emailHash,
      ipHash,
      PERSONAL.participants,
      PERSONAL.minutes,
    ]);
    return r.rows[0] as { org_id: string; slug: string };
  }

  /**
   * Inside the same transaction: the user row (so the first sign-in needs no provisioning), the workspace's guest rule and the
   * audit row. The person is a plain member of the personal workspace; meetings there are always open to people with the link,
   * through the waiting room by default (the host may let them straight in).
   */
  private async finishInTenant(c: PoolClient, orgId: string, sub: string, email: string, name: string, slug: string, terms: string | null, target = slug): Promise<void> {
    await c.query("SELECT set_config('app.current_org', $1, true)", [orgId]);
    const u = await c.query(
      `INSERT INTO users (org_id, external_sub, email, display_name, role, terms_version, terms_accepted_at)
       VALUES ($1, $2, $3, $4, 'member', $5, CASE WHEN $5::text IS NULL THEN NULL ELSE now() END) RETURNING id`,
      [orgId, sub, email, name, terms],
    );
    await c.query(
      `INSERT INTO org_policies (org_id, guest_policy, waiting_room_default) VALUES ($1, 'open', true)
       ON CONFLICT (org_id) DO UPDATE SET guest_policy = 'open'`,
      [orgId],
    );
    await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [orgId, u.rows[0].id, 'signup.personal', target]);
  }

  private async event(kind: 'refusal' | 'success', reason: string, ipHash: string, domain: string, slug: string | null = null): Promise<void> {
    if (kind === 'refusal') signupRefusals.inc({ reason });
    else signupSuccess.inc();
    try {
      await this.pool.query('SELECT signup_event_add($1, $2, $3, $4, $5)', [kind, reason, ipHash, domain, slug]);
    } catch {
      /* the audit write must never change the answer given to the caller */
    }
  }
}
