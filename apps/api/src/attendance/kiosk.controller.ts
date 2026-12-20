import { Body, Controller, Get, HttpCode, HttpException, Inject, Post, Req, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import type { z } from 'zod';
import { readCapped } from './attendance.controller.js';
import { CLIENT_IP, wrap } from './checkin.controller.js';
import { KioskGuard, type KioskPrincipal } from './kiosk-auth.js';
import { KioskService } from './kiosk.service.js';
import { kioskCheckinSchema, kioskConfirmSchema, kioskPairSchema, MAX_CHECKIN_BODY_BYTES } from './schemas.js';

export const KIOSK = Symbol('KIOSK');

type Request = IncomingMessage & { kiosk: KioskPrincipal };

/** Frames are bigger than the global JSON limit, so the body is JSON sent as application/octet-stream (as for the employee check-in). */
async function readJson<T>(req: IncomingMessage, schema: z.ZodType<T>): Promise<T> {
  const body = await readCapped(req, MAX_CHECKIN_BODY_BYTES, 'request');
  let parsed;
  try {
    parsed = schema.safeParse(JSON.parse(body.toString('utf8')));
  } catch {
    throw new HttpException('invalid input', 400);
  }
  if (!parsed.success) throw new HttpException('invalid input', 400);
  return parsed.data;
}

/** The office kiosk. Only /pair is open (it needs a one-time code); the rest takes a kiosk token and nothing else. */
@Controller('v1/kiosk')
export class KioskController {
  constructor(@Inject(KIOSK) private readonly svc: KioskService, @Inject(CLIENT_IP) private readonly ipOf: (req: IncomingMessage) => string) {}

  @Post('pair')
  @HttpCode(200)
  pair(@Req() req: IncomingMessage, @Body() body: unknown) {
    const parsed = kioskPairSchema.safeParse(body);
    if (!parsed.success) throw new HttpException('invalid input', 400);
    return wrap(this.svc.pair(parsed.data.code, this.ipOf(req)));
  }

  @Get('me')
  @UseGuards(KioskGuard)
  me(@Req() req: Request) {
    return wrap(this.svc.me(req.kiosk));
  }

  @Post('challenge')
  @HttpCode(200)
  @UseGuards(KioskGuard)
  challenge(@Req() req: Request) {
    return wrap(this.svc.challenge(req.kiosk));
  }

  @Post('checkins')
  @HttpCode(200)
  @UseGuards(KioskGuard)
  checkin(@Req() req: Request) {
    return wrap(readJson(req, kioskCheckinSchema).then((b) => this.svc.checkin(req.kiosk, b, { ip: this.ipOf(req) })));
  }

  @Post('confirm')
  @HttpCode(200)
  @UseGuards(KioskGuard)
  confirm(@Req() req: Request) {
    return wrap(readJson(req, kioskConfirmSchema).then((b) => this.svc.confirm(req.kiosk, b, { ip: this.ipOf(req) })));
  }
}
