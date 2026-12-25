import { Body, Controller, Get, HttpCode, HttpException, Inject, Optional, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import type { RateLimiter } from '../rate-limit/limiter.js';
import { RateLimitService } from '../rate-limit/service.js';
import { KeysUnavailableError, type PendingIdentity } from '../auth/jwt.js';
import { appUrlFor } from '../meetings/public-url.js';
import { clientIp } from './limits.js';
import { SignupError, SignupService } from './signup.service.js';

export const SIGNUP = Symbol('SIGNUP');
/** Verifies a token whose account may have no organization yet (first sign-in through Google/Microsoft). */
export const PENDING_VERIFIER = Symbol('PENDING_VERIFIER');

import { weakPassword } from './password-rules.js';

const noControl = (s: string) => !/[\u0000-\u001f\u007f]/.test(s);

/** The date of the terms and privacy text the person agreed to (the web page sends the one it showed). */
const termsVersion = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const signupSchema = z
  .object({
    // Ignored since migration 049 (a sign-up opens a personal account); still accepted so an old cached page keeps working.
    orgName: z.string().trim().max(80).refine(noControl).optional(),
    name: z.string().trim().min(1).max(80).refine(noControl),
    email: z.string().trim().max(254).pipe(z.email()),
    password: z.string().min(12).max(128),
    altcha: z.string().min(1).max(2000),
    terms: termsVersion,
    lang: z.enum(['uz', 'ru', 'en']).optional(),
  })
  .strict()
  // Keycloak's realm policy refuses a password equal to the username (the email); refuse it before a captcha is spent.
  .refine((v) => v.password.toLowerCase() !== v.email.toLowerCase(), { path: ['password'] });

type Req = { headers: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } };

const hostOf = (req: Req): string | undefined => {
  const h = req.headers['x-forwarded-host'] ?? req.headers['host'];
  return Array.isArray(h) ? h[0] : h;
};

function fail(res: Response, status: number, code: string, message: string, retryAfter?: number): never {
  if (retryAfter) res.setHeader('Retry-After', String(retryAfter));
  throw new HttpException({ statusCode: status, code, message }, status);
}

/**
 * Public (unauthenticated) sign-up of a personal account. Responses never carry stack traces or provider detail: only a stable `code`
 * and a short English message. Nothing here is cacheable.
 */
@Controller('v1/public')
export class SignupController {
  // Issuing a challenge is cheap but unauthenticated: cap it per address. Shared between API instances when REDIS_URL is
  // set; during a Redis outage it keeps counting in memory (fail-closed to a local limit, never to unlimited).
  private readonly challengeLimiter: RateLimiter;
  // Cheap guard in front of the database for malformed floods; the real, database-backed limits live in signup_admit().
  private readonly requestLimiter: RateLimiter;

  constructor(@Inject(SIGNUP) private readonly svc: SignupService, @Optional() @Inject(RateLimitService) rate?: RateLimitService) {
    const r = rate ?? RateLimitService.memory();
    this.challengeLimiter = r.limiter({ name: 'signup-challenge', max: 60, windowMs: 60_000 });
    this.requestLimiter = r.limiter({ name: 'signup-request', max: 30, windowMs: 60_000 });
  }

  /** Which "Continue with Google / Microsoft" buttons the sign-up page shows (decision 4). */
  @Get('signin-options')
  async signinOptions(@Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'public, max-age=60');
    return this.svc.signInOptions();
  }

  @Post('challenge')
  @HttpCode(200)
  async challenge(@Req() req: Req, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    const d = await this.challengeLimiter.hit(clientIp(req, this.svc.settings.trustedProxyHops));
    if (!d.allowed) fail(res, 429, 'rate_limited', 'too many requests, please try again later', d.retryAfterSec);
    return this.svc.challenge();
  }

  @Post('signup')
  @HttpCode(201)
  async signup(@Req() req: Req, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    const ip = clientIp(req, this.svc.settings.trustedProxyHops);
    const d = await this.requestLimiter.hit(ip);
    if (!d.allowed) fail(res, 429, 'rate_limited', 'too many requests, please try again later', d.retryAfterSec);
    const parsed = signupSchema.safeParse(body);
    if (!parsed.success) {
      if (parsed.error.issues.every((i) => i.path[0] === 'terms')) fail(res, 400, 'terms_required', 'the terms of use and the privacy notice must be accepted');
      fail(res, 400, 'invalid_input', 'the form data is not valid');
    }
    if (weakPassword(parsed.data.password)) fail(res, 400, 'weak_password', 'the password is too simple'); // before a captcha is spent
    try {
      return await this.svc.signup(parsed.data, ip, appUrlFor(hostOf(req), this.svc.settings.appOrigins));
    } catch (e) {
      if (e instanceof SignupError) fail(res, e.status, e.code, e.message, e.retryAfter);
      throw e;
    }
  }
}

const setupSchema = z.object({ orgName: z.string().trim().max(80).refine(noControl).optional(), lang: z.enum(['uz', 'ru', 'en']).optional(), terms: termsVersion.optional() }).strict();

/**
 * The personal workspace of an account that has none (first sign-in through Google or Microsoft, or an account that only
 * joined another organisation by invitation). Authenticated with the person's own token, which may lack an organisation and
 * a role (that is the point); everything else about the token is checked as usual.
 */
@Controller('v1/onboarding')
export class OrgSetupController {
  private readonly limiter: RateLimiter;

  constructor(
    @Inject(SIGNUP) private readonly svc: SignupService,
    @Inject(PENDING_VERIFIER) private readonly verify: (t: string) => Promise<PendingIdentity>,
    @Optional() @Inject(RateLimitService) rate?: RateLimitService,
  ) {
    this.limiter = (rate ?? RateLimitService.memory()).limiter({ name: 'org-setup', max: 10, windowMs: 60_000 });
  }

  /** Idempotent: 201 when the workspace was made now, 200 when the account already had one. */
  @Post('personal')
  async personal(@Req() req: Req, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.ensure(req, body, res);
  }

  /**
   * The former self-serve "set up your organisation" call. Organisations are opened only by the platform administrator
   * (/v1/platform/orgs, migration 050): this answers 410 and creates nothing.
   */
  @Post('organization')
  organization(@Res({ passthrough: true }) res: Response): never {
    res.setHeader('Cache-Control', 'no-store');
    throw new HttpException({ statusCode: 410, code: 'gone', message: 'organisations are created by the platform administrator' }, 410);
  }

  private async ensure(req: Req, body: unknown, res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    const ip = clientIp(req, this.svc.settings.trustedProxyHops);
    const d = await this.limiter.hit(ip);
    if (!d.allowed) fail(res, 429, 'rate_limited', 'too many requests, please try again later', d.retryAfterSec);
    const header = req.headers['authorization'];
    const raw = Array.isArray(header) ? header[0] : header;
    if (!raw?.startsWith('Bearer ')) throw new UnauthorizedException();
    let who: PendingIdentity;
    try {
      who = await this.verify(raw.slice(7));
    } catch (e) {
      if (e instanceof KeysUnavailableError) fail(res, 503, 'unavailable', 'sign-in is not available right now, try again');
      throw new UnauthorizedException();
    }
    const parsed = setupSchema.safeParse(body ?? {});
    if (!parsed.success) fail(res, 400, 'invalid_input', 'the form data is not valid');
    try {
      const out = await this.svc.ensurePersonal(who, ip, parsed.data.lang, parsed.data.terms);
      res.status(out.created ? 201 : 200);
      return out;
    } catch (e) {
      if (e instanceof SignupError) fail(res, e.status, e.code, e.message, e.retryAfter);
      throw e;
    }
  }
}
