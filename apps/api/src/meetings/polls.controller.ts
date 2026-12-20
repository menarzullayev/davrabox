import { Body, Controller, Get, Headers, HttpCode, HttpException, Inject, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AuthGuard } from '../auth/auth.guard.js';
import { GUESTS } from './guest.controller.js';
import type { GuestService } from './guest.service.js';
import { MeetingError } from './meetings.service.js';
import { PollsService } from './polls.service.js';

export const POLLS = Symbol('POLLS');

const createSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{6,40}$/),
    def: z.string().min(1).max(16_384),
    optionCount: z.number().int().min(2).max(10),
    multi: z.boolean(),
    anon: z.boolean(),
  })
  .strict();
const voteSchema = z.object({ choices: z.array(z.number().int().min(0).max(9)).min(1).max(10) }).strict();

type Req = { user: { orgId: string; userId: string; role: string } };

function wrap<T>(p: Promise<T>): Promise<T> {
  return p.catch((e) => {
    if (e instanceof MeetingError) throw new HttpException(e.extra ? { statusCode: e.status, message: e.message, ...e.extra } : e.message, e.status);
    throw e;
  });
}
function parse<S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
  const r = schema.safeParse(body);
  if (!r.success) throw new HttpException('invalid input', 400);
  return r.data;
}

/** Call polls for members: managers create and close, everyone who entered the meeting votes and reads the result. */
@Controller('v1/meetings')
@UseGuards(AuthGuard)
export class PollsController {
  constructor(@Inject(POLLS) private readonly svc: PollsService) {}

  @Post(':code/polls')
  @HttpCode(200)
  create(@Req() req: Req, @Param('code') code: string, @Body() body: unknown) {
    return wrap(this.svc.createForMember(req.user.orgId, req.user.userId, req.user.role, code, parse(createSchema, body)));
  }

  @Post(':code/polls/:pollId/close')
  @HttpCode(200)
  close(@Req() req: Req, @Param('code') code: string, @Param('pollId') pollId: string) {
    return wrap(this.svc.closeForMember(req.user.orgId, req.user.userId, req.user.role, code, pollId));
  }

  @Put(':code/polls/:pollId/vote')
  @HttpCode(200)
  vote(@Req() req: Req, @Param('code') code: string, @Param('pollId') pollId: string, @Body() body: unknown) {
    return wrap(this.svc.voteForMember(req.user.orgId, req.user.userId, req.user.role, code, pollId, parse(voteSchema, body).choices));
  }

  @Get(':code/polls')
  list(@Req() req: Req, @Param('code') code: string) {
    return wrap(this.svc.listForMember(req.user.orgId, req.user.userId, req.user.role, code));
  }
}

/** The same for admitted guests (they vote and read; they never manage polls). */
@Controller('v1/guest')
export class GuestPollsController {
  constructor(@Inject(POLLS) private readonly svc: PollsService, @Inject(GUESTS) private readonly guests: GuestService) {}

  private bearer(authorization?: string): string {
    if (!authorization?.startsWith('Bearer ')) throw new HttpException('unauthorized', 401);
    return authorization.slice(7);
  }

  @Put('polls/:pollId/vote')
  @HttpCode(200)
  vote(@Headers('authorization') authorization: string | undefined, @Param('pollId') pollId: string, @Body() body: unknown) {
    const { choices } = parse(voteSchema, body);
    return wrap(this.guests.sessionFor(this.bearer(authorization)).then((claims) => this.svc.voteForGuest(claims, pollId, choices)));
  }

  @Get('polls')
  list(@Headers('authorization') authorization?: string) {
    return wrap(this.guests.sessionFor(this.bearer(authorization)).then((claims) => this.svc.listForGuest(claims)));
  }
}
