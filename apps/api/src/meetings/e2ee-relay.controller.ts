import { Body, Controller, Get, Headers, HttpCode, HttpException, Inject, Param, Put, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AuthGuard } from '../auth/auth.guard.js';
import { E2EE_KEYS_PER_PUT, E2EE_PAYLOAD_MAX, E2eeRelayService } from './e2ee-relay.service.js';
import { GUESTS } from './guest.controller.js';
import type { GuestService } from './guest.service.js';
import { MeetingError } from './meetings.service.js';

export const E2EE_RELAY = Symbol('E2EE_RELAY');

const helloSchema = z.object({ payload: z.string().min(1).max(E2EE_PAYLOAD_MAX) }).strict();
const keysSchema = z
  .object({ items: z.array(z.object({ to: z.string().min(1).max(80), payload: z.string().min(1).max(E2EE_PAYLOAD_MAX) }).strict()).min(1).max(E2EE_KEYS_PER_PUT) })
  .strict();

const sinceSchema = z.string().datetime().optional();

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

/** The E2EE key-exchange relay for members who entered the meeting (stage 2): announcements and sealed sender keys only. */
@Controller('v1/meetings')
@UseGuards(AuthGuard)
export class E2eeRelayController {
  constructor(@Inject(E2EE_RELAY) private readonly svc: E2eeRelayService) {}

  @Put(':code/e2ee/hello')
  @HttpCode(200)
  hello(@Req() req: Req, @Param('code') code: string, @Body() body: unknown) {
    return wrap(this.svc.helloForMember(req.user.orgId, req.user.userId, req.user.role, code, parse(helloSchema, body).payload));
  }

  @Put(':code/e2ee/keys')
  @HttpCode(200)
  keys(@Req() req: Req, @Param('code') code: string, @Body() body: unknown) {
    return wrap(this.svc.keysForMember(req.user.orgId, req.user.userId, req.user.role, code, parse(keysSchema, body).items));
  }

  @Get(':code/e2ee')
  state(@Req() req: Req, @Param('code') code: string, @Query('since') since?: string) {
    return wrap(this.svc.stateForMember(req.user.orgId, req.user.userId, req.user.role, code, parse(sinceSchema, since)));
  }
}

/** The same for admitted guests (the guest session token says who and which meeting). */
@Controller('v1/guest')
export class GuestE2eeRelayController {
  constructor(@Inject(E2EE_RELAY) private readonly svc: E2eeRelayService, @Inject(GUESTS) private readonly guests: GuestService) {}

  private bearer(authorization?: string): string {
    if (!authorization?.startsWith('Bearer ')) throw new HttpException('unauthorized', 401);
    return authorization.slice(7);
  }

  @Put('e2ee/hello')
  @HttpCode(200)
  hello(@Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    const { payload } = parse(helloSchema, body);
    return wrap(this.guests.sessionFor(this.bearer(authorization)).then((c) => this.svc.helloForGuest(c, payload)));
  }

  @Put('e2ee/keys')
  @HttpCode(200)
  keys(@Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    const { items } = parse(keysSchema, body);
    return wrap(this.guests.sessionFor(this.bearer(authorization)).then((c) => this.svc.keysForGuest(c, items)));
  }

  @Get('e2ee')
  state(@Headers('authorization') authorization?: string, @Query('since') since?: string) {
    const from = parse(sinceSchema, since);
    return wrap(this.guests.sessionFor(this.bearer(authorization)).then((c) => this.svc.stateForGuest(c, from)));
  }
}
