import { Controller, Get, HttpCode, HttpException, Inject, Post, Req, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { AuthGuard, type AuthedUser } from '../auth/auth.guard.js';
import { AttendanceError } from './attendance.service.js';
import { readCapped } from './attendance.controller.js';
import { CheckinService } from './checkin.service.js';
import { checkinSchema, MAX_CHECKIN_BODY_BYTES } from './schemas.js';

export const CHECKIN = Symbol('CHECKIN');
/** Where the client address comes from (the trusted-proxy rule); a function so tests need no rate-limit service. */
export const CLIENT_IP = Symbol('CLIENT_IP');

type Request = IncomingMessage & { user: AuthedUser };

export function wrap<T>(p: Promise<T>): Promise<T> {
  return p.catch((e) => {
    if (e instanceof AttendanceError) throw new HttpException({ statusCode: e.status, message: e.message, ...e.extra }, e.status);
    throw e;
  });
}

/** What an employee does: see today, get a challenge, check in or out. Any signed-in member; being an active employee is checked inside. */
@Controller('v1/attendance')
@UseGuards(AuthGuard)
export class CheckinController {
  constructor(@Inject(CHECKIN) private readonly svc: CheckinService, @Inject(CLIENT_IP) private readonly ipOf: (req: IncomingMessage) => string) {}

  @Get('me')
  me(@Req() req: Request) {
    return wrap(this.svc.me(req.user));
  }

  @Post('challenge')
  @HttpCode(200)
  challenge(@Req() req: Request) {
    return wrap(this.svc.challenge(req.user));
  }

  /** The body is JSON sent as application/octet-stream: the global JSON parser stops at 100 kB, and frames are bigger. */
  @Post('checkins')
  @HttpCode(200)
  checkin(@Req() req: Request) {
    return wrap(
      (async () => {
        const body = await readCapped(req, MAX_CHECKIN_BODY_BYTES, 'request');
        let parsed: ReturnType<typeof checkinSchema.safeParse>;
        try {
          parsed = checkinSchema.safeParse(JSON.parse(body.toString('utf8')));
        } catch {
          throw new HttpException('invalid input', 400);
        }
        if (!parsed.success) throw new HttpException('invalid input', 400);
        return this.svc.checkin(req.user, parsed.data, { ip: this.ipOf(req) });
      })(),
    );
  }
}
