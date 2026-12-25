import { Body, CanActivate, Controller, ExecutionContext, ForbiddenException, Get, Header, HttpCode, HttpException, Inject, Injectable, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { IdentityGuard } from '../auth/auth.guard.js';
import type { Identity } from '../auth/jwt.js';
import { weakPassword } from '../signup/password-rules.js';
import { PlatformError, PlatformService } from './platform.service.js';

export const PLATFORM = Symbol('PLATFORM');

type Req = { user?: Identity };

/**
 * The platform administrator only: a verified token whose subject is listed in PLATFORM_OWNER_SUBS. The person's role in
 * any organisation does not matter (an organisation admin is not a platform admin), and nothing comes from the client.
 */
@Injectable()
export class PlatformGuard implements CanActivate {
  constructor(@Inject(PLATFORM) private readonly svc: PlatformService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const user = ctx.switchToHttp().getRequest<Req>().user;
    if (!user?.sub || !this.svc.isOwner(user.sub)) throw new ForbiddenException('platform administrator only');
    return true;
  }
}

const noControl = (s: string) => !/[\u0000-\u001f\u007f]/.test(s);

const adminFields = {
  adminName: z.string().trim().min(1).max(80).refine(noControl),
  adminEmail: z.string().trim().max(254).pipe(z.email()),
  adminPassword: z.string().min(12).max(128),
  lang: z.enum(['uz', 'ru', 'en']).optional(),
};
const notTheLogin = (v: { adminPassword: string; adminEmail: string }) => v.adminPassword.toLowerCase() !== v.adminEmail.toLowerCase();

export const createOrgSchema = z
  .object({ name: z.string().trim().min(2).max(120).refine(noControl), ...adminFields })
  .strict()
  .refine(notTheLogin, { path: ['adminPassword'] });

export const addAdminSchema = z.object(adminFields).strict().refine(notTheLogin, { path: ['adminPassword'] });

export const updateOrgSchema = z
  .object({ name: z.string().trim().min(2).max(120).refine(noControl).optional(), suspended: z.boolean().optional() })
  .strict()
  .refine((v) => v.name !== undefined || v.suspended !== undefined);

const planSchema = z.object({ plan: z.enum(['standard', 'max']) }).strict();
const handledSchema = z.object({ handled: z.boolean() }).strict();
const accountsQuery = z.object({ q: z.string().trim().max(100).default(''), offset: z.coerce.number().int().min(0).max(100_000).default(0) });

function fail(e: unknown): never {
  if (e instanceof PlatformError) throw new HttpException({ statusCode: e.status, code: e.code, message: e.message }, e.status);
  throw e;
}
const invalid = (code = 'invalid_input', message = 'the form data is not valid'): never => {
  throw new HttpException({ statusCode: 400, code, message }, 400);
};

/** The platform console: organisations are opened, renamed and suspended only here (owner decision 2026-12-22). */
@Controller('v1/platform')
@UseGuards(IdentityGuard)
export class PlatformController {
  constructor(@Inject(PLATFORM) private readonly svc: PlatformService) {}

  /** Whether the signed-in person is the platform administrator (the app shows the console link only then). */
  @Get('me')
  @Header('Cache-Control', 'no-store')
  me(@Req() req: Req) {
    return { owner: Boolean(req.user?.sub && this.svc.isOwner(req.user.sub)) };
  }

  @Get('orgs')
  @UseGuards(PlatformGuard)
  @Header('Cache-Control', 'no-store')
  async list() {
    return { items: await this.svc.list() };
  }

  @Get('attendance/today')
  @UseGuards(PlatformGuard)
  @Header('Cache-Control', 'no-store')
  today() {
    return this.svc.today();
  }

  @Get('orgs/:id')
  @UseGuards(PlatformGuard)
  @Header('Cache-Control', 'no-store')
  async detail(@Param('id') id: string) {
    return this.svc.detail(id).catch(fail);
  }

  @Get('accounts')
  @UseGuards(PlatformGuard)
  @Header('Cache-Control', 'no-store')
  accounts(@Query() query: unknown) {
    const parsed = accountsQuery.safeParse(query);
    if (!parsed.success) invalid();
    return this.svc.accounts(parsed.data!.q, parsed.data!.offset);
  }

  /** What organisations asked for through the public form (migration 068), the waiting ones first. */
  @Get('org-requests')
  @UseGuards(PlatformGuard)
  @Header('Cache-Control', 'no-store')
  orgRequests() {
    return this.svc.orgRequests();
  }

  @Put('org-requests/:id')
  @UseGuards(PlatformGuard)
  @Header('Cache-Control', 'no-store')
  async orgRequestHandled(@Param('id') id: string, @Body() body: unknown) {
    const parsed = handledSchema.safeParse(body);
    if (!parsed.success) invalid();
    return this.svc.setRequestHandled(id, parsed.data!.handled).catch(fail);
  }

  /** The plan of an organisation or a personal account. */
  @Put('orgs/:id/plan')
  @UseGuards(PlatformGuard)
  @Header('Cache-Control', 'no-store')
  async plan(@Req() req: Req, @Param('id') id: string, @Body() body: unknown) {
    const parsed = planSchema.safeParse(body);
    if (!parsed.success) invalid();
    return this.svc.setPlan(req.user!.sub, id, parsed.data!.plan).catch(fail);
  }

  @Post('orgs')
  @UseGuards(PlatformGuard)
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  async create(@Req() req: Req, @Body() body: unknown) {
    const parsed = createOrgSchema.safeParse(body);
    if (!parsed.success) invalid();
    if (weakPassword(parsed.data!.adminPassword)) invalid('weak_password', 'the password is too simple');
    return this.svc.create(req.user!.sub, parsed.data!).catch(fail);
  }

  @Post('orgs/:id/admins')
  @UseGuards(PlatformGuard)
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  async addAdmin(@Req() req: Req, @Param('id') id: string, @Body() body: unknown) {
    const parsed = addAdminSchema.safeParse(body);
    if (!parsed.success) invalid();
    if (weakPassword(parsed.data!.adminPassword)) invalid('weak_password', 'the password is too simple');
    return this.svc.addAdmin(req.user!.sub, id, parsed.data!).catch(fail);
  }

  @Patch('orgs/:id')
  @UseGuards(PlatformGuard)
  @Header('Cache-Control', 'no-store')
  async update(@Req() req: Req, @Param('id') id: string, @Body() body: unknown) {
    const parsed = updateOrgSchema.safeParse(body);
    if (!parsed.success) invalid();
    return this.svc.update(req.user!.sub, id, parsed.data!).catch(fail);
  }
}
