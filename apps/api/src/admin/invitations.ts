import { createHash, randomBytes } from 'node:crypto';
import { Body, Controller, Delete, Get, HttpCode, HttpException, Inject, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Pool } from 'pg';
import { z } from 'zod';
import { AuthGuard, IdentityGuard, type AuthedUser } from '../auth/auth.guard.js';
import { noControl } from '../common/text.js';
import { withTenant } from '../db/tenant.js';
import { appUrlFor } from '../meetings/public-url.js';
import type { Mailer } from '../notify/mailer.js';
import { APP_ORIGINS } from '../onboarding/onboarding.controller.js';
import type { RateLimiter } from '../rate-limit/limiter.js';
import { RateLimitService } from '../rate-limit/service.js';
import { weakPassword } from '../signup/password-rules.js';
import { AdminGuard } from './admin.controller.js';
import { AdminError, assertSeatFree } from './admin.service.js';
import { IdentityAdminError, type IdentityAdmin } from './identity-admin.js';
import { loadPolicies } from './policies.js';

// Invite links (owner decisions 25-31, 2026-12-02): personal, bound to one email, single use, 7 days, member role only,
// email optional and off by default. Only the SHA-256 of the token is stored; the link itself is shown once, when it is made.

export const INVITES = Symbol('INVITES');
export const INVITE_DAYS = 7;

export type Lang = 'uz' | 'ru' | 'en';

export interface InvitationItem {
  id: string;
  email: string;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
}
export interface EmailOutcome {
  requested: boolean;
  sent: boolean;
  /** Why nothing was sent although it was asked for. */
  reason?: 'mail_disabled' | 'mail_failed';
}
export interface IssuedInvitation {
  invitation: InvitationItem;
  /** Shown once: the token is not stored, only its hash. */
  link: string;
  email: EmailOutcome;
}
export interface InvitePreview {
  orgName: string;
  email: string;
  expiresAt: string;
  /** The email already has an account: the person signs in and chooses Accept or Decline instead of creating an account. */
  existingAccount: boolean;
}

/** Public-side failure with a stable code (the page maps it to a message). */
export class InviteError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message);
  }
}

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');
const newToken = (): string => randomBytes(32).toString('base64url');
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

interface InviteRow {
  id: string;
  email: string;
  created_at: Date;
  expires_at: Date;
}
const toItem = (r: InviteRow): InvitationItem => ({ id: r.id, email: r.email, createdAt: r.created_at.toISOString(), expiresAt: r.expires_at.toISOString(), expired: r.expires_at.getTime() <= Date.now() });

const MAIL: Record<Lang, (org: string, who: string, link: string) => { subject: string; text: string }> = {
  uz: (org, who, link) => ({
    subject: `${org} sizni SamMeet’ga taklif qildi`,
    text: `Salom!\n\n${who} sizni «${org}» tashkilotiga SamMeet’da qo‘shilishga taklif qildi.\nQo‘shilish uchun havolani oching va ism hamda parolingizni kiriting:\n${link}\n\nHavola ${INVITE_DAYS} kun amal qiladi va faqat bir marta ishlaydi. Xat sizga tegishli bo‘lmasa, unga e’tibor bermang.`,
  }),
  ru: (org, who, link) => ({
    subject: `${org} приглашает вас в SamMeet`,
    text: `Здравствуйте!\n\n${who} приглашает вас в организацию «${org}» в SamMeet.\nОткройте ссылку, укажите имя и пароль:\n${link}\n\nСсылка действует ${INVITE_DAYS} дней и работает один раз. Если письмо не для вас, просто проигнорируйте его.`,
  }),
  en: (org, who, link) => ({
    subject: `${org} invited you to SamMeet`,
    text: `Hello,\n\n${who} invited you to join "${org}" on SamMeet.\nOpen the link and choose your name and password:\n${link}\n\nThe link works once and expires in ${INVITE_DAYS} days. If this email is not for you, ignore it.`,
  }),
};

export class InvitationService {
  constructor(
    private readonly pool: Pool,
    private readonly idp: IdentityAdmin | null,
    private readonly mailer: Mailer,
    private readonly appOrigins: string[],
  ) {}

  private linkBase(appUrl: string | null): string {
    if (appUrl) return appUrl;
    const o = this.appOrigins[0]?.trim().replace(/\/+$/, '');
    return o ? `${o}/app` : '/app';
  }

  // --- admin side ----------------------------------------------------------------------------------------

  async list(actor: AuthedUser): Promise<{ items: InvitationItem[] }> {
    return withTenant(this.pool, actor.orgId, async (c) => {
      const r = await c.query(
        'SELECT id, email, created_at, expires_at FROM org_invitations WHERE accepted_at IS NULL AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 100',
      );
      return { items: (r.rows as InviteRow[]).map(toItem) };
    });
  }

  /** A new invitation for the email; a live one for the same email is revoked first (one live invitation per email). */
  async create(actor: AuthedUser, input: { email: string; sendEmail: boolean; lang: Lang }, appUrl: string | null): Promise<IssuedInvitation> {
    return this.issue(actor, input.email, input.sendEmail, input.lang, appUrl);
  }

  /** "Get a new link": the old link stops working and a fresh one is issued for the same email. */
  async renew(actor: AuthedUser, id: string, opts: { sendEmail: boolean; lang: Lang }, appUrl: string | null): Promise<IssuedInvitation> {
    const email = await withTenant(this.pool, actor.orgId, async (c) => {
      const r = await c.query('SELECT email FROM org_invitations WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL', [id]);
      return r.rows[0]?.email as string | undefined;
    });
    if (!email) throw new AdminError(404, 'invitation not found');
    return this.issue(actor, email, opts.sendEmail, opts.lang, appUrl);
  }

  async revoke(actor: AuthedUser, id: string): Promise<{ ok: true }> {
    await withTenant(this.pool, actor.orgId, async (c) => {
      const r = await c.query('UPDATE org_invitations SET revoked_at = now() WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING id', [id]);
      if (!r.rowCount) throw new AdminError(404, 'invitation not found');
      await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [actor.orgId, actor.userId, 'admin.invitation.revoke', id]);
    });
    return { ok: true };
  }

  private async issue(actor: AuthedUser, email: string, sendEmail: boolean, lang: Lang, appUrl: string | null): Promise<IssuedInvitation> {
    const token = newToken();
    const { item, orgName, inviter } = await withTenant(this.pool, actor.orgId, async (c) => {
      // A person who has an account in ANOTHER organisation may be invited (they accept with that account, decision 88); only
      // someone who already belongs to this organisation cannot be (the tenant policy shows this organisation's people only).
      const member = await c.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [email]);
      if (member.rowCount) throw new AdminError(409, 'this person is already a member of the organization');
      await assertSeatFree(c, actor.orgId);
      // Retention (docs/privacy-data-inventory.md): finished invitations keep an email address, so they go 30 days after they ended.
      await c.query("DELETE FROM org_invitations WHERE coalesce(accepted_at, revoked_at, expires_at) < now() - interval '30 days'");
      await c.query('UPDATE org_invitations SET revoked_at = now() WHERE lower(email) = lower($1) AND accepted_at IS NULL AND revoked_at IS NULL', [email]);
      const ins = await c.query(
        `INSERT INTO org_invitations (org_id, email, token_hash, created_by, expires_at)
         VALUES ($1, $2, $3, $4, now() + make_interval(days => $5)) RETURNING id, email, created_at, expires_at`,
        [actor.orgId, email, hashToken(token), actor.userId, INVITE_DAYS],
      );
      const row = ins.rows[0] as InviteRow;
      await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [actor.orgId, actor.userId, 'admin.invitation.create', row.id]);
      const org = await c.query('SELECT name FROM organizations');
      const me = await c.query('SELECT display_name FROM users WHERE id = $1', [actor.userId]);
      return { item: toItem(row), orgName: (org.rows[0]?.name as string | undefined) ?? '', inviter: (me.rows[0]?.display_name as string | undefined) ?? (actor.platform ? actor.name : '') };
    });

    const link = `${this.linkBase(appUrl)}/join-org#${token}`;
    const outcome: EmailOutcome = { requested: sendEmail, sent: false };
    if (sendEmail) {
      if (!this.mailer.enabled) outcome.reason = 'mail_disabled';
      else {
        try {
          const m = MAIL[lang](orgName, inviter || orgName, link);
          await this.mailer.send({ to: email, subject: m.subject, text: m.text });
          outcome.sent = true;
        } catch {
          outcome.reason = 'mail_failed'; // the link is still valid and shown to the admin
        }
      }
    }
    return { invitation: item, link, email: outcome };
  }

  // --- public side (the invitee has no account and no tenant yet) ---------------------------------------------

  async peek(token: string): Promise<InvitePreview> {
    if (!TOKEN_RE.test(token)) throw new InviteError(404, 'invalid_invite', 'this invitation is not valid');
    const r = await this.pool.query('SELECT org_name, email, expires_at FROM invite_peek($1)', [hashToken(token)]);
    const row = r.rows[0] as { org_name: string; email: string; expires_at: Date } | undefined;
    if (!row) throw new InviteError(404, 'invalid_invite', 'this invitation is not valid');
    // Whoever holds the link is the invitee: they learn whether they sign in (an account exists) or create one.
    const taken = await this.pool.query('SELECT invite_email_taken($1) AS taken', [row.email]);
    return { orgName: row.org_name, email: row.email, expiresAt: row.expires_at.toISOString(), existingAccount: taken.rows[0]?.taken === true };
  }

  /** An existing account accepts (decision 90): the verified email of the signed-in account must be the invited one. */
  async acceptExisting(who: { sub: string; email: string; name: string; emailVerified: boolean }, token: string): Promise<{ orgSlug: string; orgName: string }> {
    if (!TOKEN_RE.test(token)) throw new InviteError(404, 'invalid_invite', 'this invitation is not valid');
    const peek = await this.pool.query('SELECT org_name, email FROM invite_peek($1)', [hashToken(token)]);
    const p = peek.rows[0] as { org_name: string; email: string } | undefined;
    if (!p) throw new InviteError(404, 'invalid_invite', 'this invitation is not valid');
    // The same answer for every mismatch: nothing says which accounts exist.
    if (p.email.toLowerCase() !== who.email.toLowerCase()) throw new InviteError(403, 'wrong_email', 'this invitation is for another email');
    if (!who.emailVerified) throw new InviteError(403, 'email_not_verified', 'verify your email first');
    const claimed = await this.pool.query('SELECT id, org_id, org_slug, email FROM invite_claim($1)', [hashToken(token)]);
    const claim = claimed.rows[0] as { id: string; org_id: string; org_slug: string; email: string } | undefined;
    if (!claim) throw new InviteError(404, 'invalid_invite', 'this invitation is not valid');
    try {
      await withTenant(this.pool, claim.org_id, async (c) => {
        const there = await c.query('SELECT 1 FROM users WHERE external_sub = $1', [who.sub]);
        if (there.rowCount) throw new InviteError(409, 'already_member', 'you already belong to this organization');
        await assertSeatFree(c, claim.org_id); // under the organization lock
        const ins = await c.query(
          `INSERT INTO users (org_id, external_sub, email, display_name, role) VALUES ($1, $2, $3, $4, 'member') RETURNING id`,
          [claim.org_id, who.sub, claim.email, who.name],
        );
        await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [claim.org_id, ins.rows[0].id, 'invitation.accept', claim.id]);
      });
    } catch (e) {
      await this.release(claim.id); // the person can try again with the same link
      if (e instanceof InviteError) throw e;
      if (e instanceof AdminError && e.status === 409) throw new InviteError(409, 'seat_limit', 'the organization has no free seat');
      throw e;
    }
    return { orgSlug: claim.org_slug, orgName: p.org_name };
  }

  /** An existing account declines: the invitation ends for good. Only the invited (verified) email can. */
  async declineExisting(who: { email: string; emailVerified: boolean }, token: string): Promise<{ ok: true }> {
    if (!TOKEN_RE.test(token)) throw new InviteError(404, 'invalid_invite', 'this invitation is not valid');
    if (!who.emailVerified) throw new InviteError(403, 'email_not_verified', 'verify your email first');
    const r = await this.pool.query('SELECT invite_decline($1, $2) AS ok', [hashToken(token), who.email]);
    if (r.rows[0]?.ok !== true) throw new InviteError(404, 'invalid_invite', 'this invitation is not valid');
    return { ok: true };
  }

  async accept(token: string, input: { firstName: string; lastName: string; password: string }): Promise<{ email: string }> {
    if (!TOKEN_RE.test(token)) throw new InviteError(404, 'invalid_invite', 'this invitation is not valid');
    if (!this.idp) throw new InviteError(503, 'unavailable', 'joining is not available right now');
    const idp = this.idp;
    const claimed = await this.pool.query('SELECT id, org_id, org_slug, email FROM invite_claim($1)', [hashToken(token)]);
    const claim = claimed.rows[0] as { id: string; org_id: string; org_slug: string; email: string } | undefined;
    if (!claim) throw new InviteError(404, 'invalid_invite', 'this invitation is not valid');
    if (input.password.toLowerCase() === claim.email.toLowerCase()) {
      await this.release(claim.id);
      throw new InviteError(400, 'weak_password', 'the password is too simple');
    }
    let sub: string | null = null;
    try {
      const requireTotp = await withTenant(this.pool, claim.org_id, async (c) => {
        await assertSeatFree(c, claim.org_id);
        return (await loadPolicies(c)).requireTotp;
      });
      ({ id: sub } = await idp.createUser({ email: claim.email, firstName: input.firstName, lastName: input.lastName, orgSlug: claim.org_slug, role: 'member', requireTotp, password: input.password }));
      const newSub = sub;
      await withTenant(this.pool, claim.org_id, async (c) => {
        await assertSeatFree(c, claim.org_id); // again under the organization lock
        const ins = await c.query(
          `INSERT INTO users (org_id, external_sub, email, display_name, role) VALUES ($1, $2, $3, $4, 'member') RETURNING id`,
          [claim.org_id, newSub, claim.email, `${input.firstName} ${input.lastName}`.trim()],
        );
        await c.query('INSERT INTO audit_log (org_id, actor_id, action, target) VALUES ($1, $2, $3, $4)', [claim.org_id, ins.rows[0].id, 'invitation.accept', claim.id]);
      });
      return { email: claim.email };
    } catch (e) {
      if (sub) await idp.deleteUser(sub).catch(() => undefined); // keep the provider and the database consistent
      await this.release(claim.id); // the person can try again with the same link
      if (e instanceof AdminError && e.status === 409) throw new InviteError(409, 'seat_limit', 'the organization has no free seat');
      if (e instanceof IdentityAdminError && e.status === 409) throw new InviteError(409, 'email_taken', 'an account with this email already exists');
      if (e instanceof IdentityAdminError && e.status === 400) throw new InviteError(400, 'weak_password', 'the password was refused');
      if ((e as { code?: string }).code === '23505') throw new InviteError(409, 'email_taken', 'an account with this email already exists');
      throw e;
    }
  }

  private async release(id: string): Promise<void> {
    await this.pool.query('SELECT invite_release($1)', [id]).catch(() => undefined);
  }
}

// --- HTTP ------------------------------------------------------------------------------------------------------

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const lang = z.enum(['uz', 'ru', 'en']).default('en');
const createSchema = z.object({ email, sendEmail: z.boolean().default(false), lang }).strict();
const renewSchema = z.object({ sendEmail: z.boolean().default(false), lang }).strict();
const personName = z.string().trim().min(1).max(80).refine(noControl);
const tokenSchema = z.object({ token: z.string().max(100) }).strict();
const acceptSchema = z.object({ token: z.string().max(100), firstName: personName, lastName: personName, password: z.string().min(12).max(128) }).strict();
const uuid = z.string().uuid();

type Request = { user: AuthedUser; headers: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } };
const hostOf = (req: Request): string | undefined => {
  const h = req.headers['x-forwarded-host'] ?? req.headers['host'];
  return Array.isArray(h) ? h[0] : h;
};

function parse<T>(schema: z.ZodType<T>, v: unknown): T {
  const r = schema.safeParse(v);
  if (!r.success) throw new HttpException('invalid input', 400);
  return r.data;
}
function wrapAdmin<T>(p: Promise<T>): Promise<T> {
  return p.catch((e) => {
    if (e instanceof AdminError) {
      throw new HttpException(e.code ? { statusCode: e.status, code: e.code, message: e.message } : e.message, e.status);
    }
    throw e;
  });
}

/** Administrators manage invitations. The app origins decide which host a link may point to (a forged Host header cannot redirect it). */
@Controller('v1/admin/invitations')
@UseGuards(AuthGuard, AdminGuard)
export class InvitationsAdminController {
  constructor(@Inject(INVITES) private readonly svc: InvitationService, @Inject(APP_ORIGINS) private readonly origins: string[]) {}

  @Get()
  list(@Req() req: Request) {
    return wrapAdmin(this.svc.list(req.user));
  }

  @Post()
  create(@Req() req: Request, @Body() body: unknown) {
    const b = parse(createSchema, body);
    return wrapAdmin(this.svc.create(req.user, b, appUrlFor(hostOf(req), this.origins)));
  }

  @Post(':id/renew')
  @HttpCode(200)
  renew(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    if (!uuid.safeParse(id).success) throw new HttpException('invitation not found', 404);
    return wrapAdmin(this.svc.renew(req.user, id, parse(renewSchema, body ?? {}), appUrlFor(hostOf(req), this.origins)));
  }

  @Delete(':id')
  @HttpCode(200)
  revoke(@Req() req: Request, @Param('id') id: string) {
    if (!uuid.safeParse(id).success) throw new HttpException('invitation not found', 404);
    return wrapAdmin(this.svc.revoke(req.user, id));
  }
}

function fail(status: number, code: string, message: string): never {
  throw new HttpException({ statusCode: status, code, message }, status);
}

/** The invitee's side: no account, no token. Rate-limited per address; the token travels in the body, never in a URL. */
@Controller('v1/public/invitations')
export class InvitationsPublicController {
  private readonly peekLimiter: RateLimiter;
  private readonly acceptLimiter: RateLimiter;

  constructor(@Inject(INVITES) private readonly svc: InvitationService, @Inject(RateLimitService) private readonly rate: RateLimitService) {
    this.peekLimiter = rate.limiter({ name: 'invite-peek', max: 30, windowMs: 60_000 });
    this.acceptLimiter = rate.limiter({ name: 'invite-accept', max: 10, windowMs: 60_000 });
  }

  @Post('peek')
  @HttpCode(200)
  async peek(@Req() req: Request, @Body() body: unknown) {
    if (!(await this.peekLimiter.hit(this.rate.clientIp(req))).allowed) fail(429, 'rate_limited', 'too many requests, please try again later');
    const b = tokenSchema.safeParse(body);
    if (!b.success) fail(400, 'invalid_input', 'the data is not valid');
    return this.run(() => this.svc.peek(b.data.token));
  }

  @Post('accept')
  @HttpCode(201)
  async accept(@Req() req: Request, @Body() body: unknown) {
    if (!(await this.acceptLimiter.hit(this.rate.clientIp(req))).allowed) fail(429, 'rate_limited', 'too many requests, please try again later');
    const b = acceptSchema.safeParse(body);
    if (!b.success) fail(400, 'invalid_input', 'the form data is not valid');
    if (weakPassword(b.data.password)) fail(400, 'weak_password', 'the password is too simple');
    return this.run(() => this.svc.accept(b.data.token, b.data));
  }

  private async run<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (e) {
      if (e instanceof InviteError) fail(e.status, e.code, e.message);
      throw e;
    }
  }
}

const tokenBody = z.object({ token: z.string().max(100) }).strict();

/** An existing account answers an invitation (decision 90): signed in, the verified email must be the invited one. */
@Controller('v1/me/invitations')
@UseGuards(IdentityGuard)
export class InvitationsMeController {
  constructor(@Inject(INVITES) private readonly svc: InvitationService, @Inject(RateLimitService) private readonly rate: RateLimitService) {}

  private async run<T>(f: () => Promise<T>): Promise<T> {
    try {
      return await f();
    } catch (e) {
      if (e instanceof InviteError) fail(e.status, e.code, e.message);
      throw e;
    }
  }

  @Post('accept')
  @HttpCode(201)
  accept(@Req() req: Request, @Body() body: unknown) {
    const b = parse(tokenBody, body);
    return this.run(() => this.svc.acceptExisting({ sub: req.user.sub, email: req.user.email, name: req.user.name, emailVerified: req.user.emailVerified === true }, b.token));
  }

  @Post('decline')
  @HttpCode(200)
  decline(@Req() req: Request, @Body() body: unknown) {
    const b = parse(tokenBody, body);
    return this.run(() => this.svc.declineExisting({ email: req.user.email, emailVerified: req.user.emailVerified === true }, b.token));
  }
}
