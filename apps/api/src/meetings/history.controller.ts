import { Body, Controller, Get, Headers, HttpCode, HttpException, Inject, Logger, Param, Post, Req, UseGuards, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { z } from 'zod';
import { AuthGuard } from '../auth/auth.guard.js';
import { GUESTS } from './guest.controller.js';
import type { GuestService } from './guest.service.js';
import { HISTORY_KINDS, HistoryService } from './history.service.js';
import type { HistoryRetentionJob } from './history.job.js';
import { MeetingError } from './meetings.service.js';

export const HISTORY = Symbol('HISTORY');
export const HISTORY_JOB = Symbol('HISTORY_JOB');

const addSchema = z
  .object({
    kind: z.enum(HISTORY_KINDS),
    to: z.string().min(1).max(80).optional(),
    enc: z.boolean().optional(),
    payload: z.string().min(1).max(131_072),
  })
  .strict();

type Req = { user: { orgId: string; userId: string; role: string } };

function wrap<T>(p: Promise<T>): Promise<T> {
  return p.catch((e) => {
    if (e instanceof MeetingError) throw new HttpException(e.extra ? { statusCode: e.status, message: e.message, ...e.extra } : e.message, e.status);
    throw e;
  });
}

function parse(body: unknown) {
  const r = addSchema.safeParse(body);
  if (!r.success) throw new HttpException('invalid input', 400);
  return r.data;
}

/** Call history for members (chat, polls, Q&A, whiteboard): written as it happens, read back after a reload. */
@Controller('v1/meetings')
@UseGuards(AuthGuard)
export class HistoryController {
  constructor(@Inject(HISTORY) private readonly svc: HistoryService) {}

  @Post(':code/history')
  @HttpCode(200)
  add(@Req() req: Req, @Param('code') code: string, @Body() body: unknown) {
    return wrap(this.svc.addForMember(req.user.orgId, req.user.userId, req.user.role, code, parse(body)));
  }

  @Get(':code/history')
  list(@Req() req: Req, @Param('code') code: string) {
    return wrap(this.svc.listForMember(req.user.orgId, req.user.userId, req.user.role, code));
  }
}

/** The same for guests: the guest session token (admitted, not banned) says who and which meeting. */
@Controller('v1/guest')
export class GuestHistoryController {
  constructor(@Inject(HISTORY) private readonly svc: HistoryService, @Inject(GUESTS) private readonly guests: GuestService) {}

  private bearer(authorization?: string): string {
    if (!authorization?.startsWith('Bearer ')) throw new HttpException('unauthorized', 401);
    return authorization.slice(7);
  }

  @Post('history')
  @HttpCode(200)
  add(@Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    const input = parse(body);
    return wrap(this.guests.sessionFor(this.bearer(authorization)).then((claims) => this.svc.addForGuest(claims, input)));
  }

  @Get('history')
  list(@Headers('authorization') authorization?: string) {
    return wrap(this.guests.sessionFor(this.bearer(authorization)).then((claims) => this.svc.listForGuest(claims)));
  }
}

/** Starts the hourly purge with the application (off when background jobs are off, like the other jobs). */
export class HistoryLifecycle implements OnApplicationBootstrap, OnApplicationShutdown {
  constructor(@Inject(HISTORY_JOB) private readonly job: HistoryRetentionJob) {}

  onApplicationBootstrap(): void {
    if (process.env['PRIVACY_BACKGROUND_JOBS'] === '0' || process.env['SIGNUP_BACKGROUND_JOBS'] === '0') return;
    new Logger('History').log('call history kept 24 hours');
    this.job.start();
  }

  onApplicationShutdown(): void {
    this.job.stop();
  }
}
