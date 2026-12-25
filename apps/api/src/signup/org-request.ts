import { createHash, createHmac } from 'node:crypto';
import { Body, Controller, HttpCode, HttpException, Inject, Optional, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { Mailer } from '../notify/mailer.js';
import type { RateLimiter } from '../rate-limit/limiter.js';
import { RateLimitService } from '../rate-limit/service.js';
import { inspectSolution } from './altcha.js';
import { clientIp, ipKey, type SignupSettings } from './limits.js';

export const ORG_REQUESTS = Symbol('ORG_REQUESTS');

const PER_ADDRESS_HOUR = 5;
const PER_DAY = 100;
/** Where "a request has arrived" goes; the same address as CONTACT_EMAIL of the web client. */
const NOTIFY_TO = 'sammeeet.uz@gmail.com';

const noControl = (s: string) => !/[\u0000-\u001f\u007f]/.test(s);
/** A phone number (9 to 15 digits, written any usual way) or a Telegram name. */
export const isContact = (s: string): boolean => /^@[A-Za-z0-9_]{4,32}$/.test(s) || (/^\+?[\d\s()-]+$/.test(s) && /^\d{9,15}$/.test(s.replace(/\D/g, '')));

const schema = z
  .object({
    orgName: z.string().trim().min(2).max(120).refine(noControl),
    name: z.string().trim().min(1).max(80).refine(noControl),
    contact: z.string().trim().max(40).refine(isContact),
    employees: z.number().int().min(1).max(1_000_000),
    plan: z.enum(['business', 'enterprise']).optional(),
    altcha: z.string().min(1).max(2000),
  })
  .strict();
export type OrgRequestInput = z.infer<typeof schema>;

type Refusal = 'captcha_expired' | 'captcha_invalid' | 'captcha_replayed' | 'rate_ip' | 'daily_cap';

export class OrgRequestService {
  constructor(
    private readonly pool: Pool,
    readonly settings: SignupSettings,
    private readonly mailer: Mailer,
    private readonly now: () => number = Date.now,
  ) {}

  /** Writes the request; the answer names the refusal, or null when it was accepted. */
  async add(input: OrgRequestInput, ip: string): Promise<Refusal | null> {
    const s = this.settings;
    const check = inspectSolution(input.altcha, s.captchaSecret, this.now());
    if (!check.ok) return check.reason === 'expired' ? 'captcha_expired' : 'captcha_invalid';
    const fresh = await this.pool.query('SELECT altcha_consume($1) AS fresh', [createHash('sha256').update(check.challenge).digest('hex')]);
    if (!fresh.rows[0]?.fresh) return 'captcha_replayed';
    const ipHash = createHmac('sha256', s.ipHashKey).update(`org-request:${ipKey(ip)}`).digest('hex').slice(0, 32);
    const r = await this.pool.query('SELECT org_request_add($1, $2, $3, $4, $5, $6, $7, $8) AS refused', [input.orgName, input.name, input.contact, input.employees, input.plan ?? null, ipHash, PER_ADDRESS_HOUR, PER_DAY]);
    const refused = r.rows[0].refused as '' | 'rate_ip' | 'daily_cap';
    if (refused) return refused;
    // No personal data in the mail, only that there is something to read; a mail failure never loses the request.
    void this.mailer
      .send({ to: NOTIFY_TO, subject: 'SamMeet: yangi tashkilot arizasi', text: 'Tashkilot uchun yangi ariza keldi. Ko‘rish: SamMeet, Platforma bo‘limi, «Arizalar».' })
      .catch((e: unknown) => console.error('org request mail failed:', e instanceof Error ? e.message : 'error'));
    return null;
  }

  async purge(): Promise<number> {
    return Number((await this.pool.query('SELECT purge_org_requests() AS n')).rows[0].n);
  }
}

type HttpReq = { headers: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } };

/** "Contact us" for an organisation, from the public page: no account, so a proof of work and limits stand in front of it. */
@Controller('v1/public')
export class OrgRequestController {
  private readonly limiter: RateLimiter;

  constructor(@Inject(ORG_REQUESTS) private readonly svc: OrgRequestService, @Optional() @Inject(RateLimitService) rate?: RateLimitService) {
    this.limiter = (rate ?? RateLimitService.memory()).limiter({ name: 'org-request', max: 20, windowMs: 60_000 });
  }

  @Post('org-request')
  @HttpCode(201)
  async add(@Req() req: HttpReq, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    const ip = clientIp(req, this.svc.settings.trustedProxyHops);
    const fail = (status: number, code: string, message: string, retryAfter?: number): never => {
      if (retryAfter) res.setHeader('Retry-After', String(retryAfter));
      throw new HttpException({ statusCode: status, code, message }, status);
    };
    const d = await this.limiter.hit(ip);
    if (!d.allowed) fail(429, 'rate_limited', 'too many requests, please try again later', d.retryAfterSec);
    const parsed = schema.safeParse(body);
    if (!parsed.success) return fail(400, 'invalid_input', 'the form data is not valid');
    const refused = await this.svc.add(parsed.data, ip);
    if (refused?.startsWith('captcha_')) fail(400, refused, 'the captcha was not accepted, please try again');
    if (refused) fail(429, 'rate_limited', 'too many requests, please try again later', 3600);
    return { ok: true };
  }
}
