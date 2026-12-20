import { Body, Controller, Get, HttpCode, HttpException, Inject, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import { AuthGuard, type AuthedUser } from '../auth/auth.guard.js';
import { AttendanceError } from './attendance.service.js';
import { swapCreateSchema, swapDecisionSchema, swapPartnerSchema } from './schemas.js';
import { SwapsService } from './swaps.service.js';

export const SWAPS = Symbol('SWAPS');
type Request = IncomingMessage & { user: AuthedUser };

const listQuery = z.object({ state: z.enum(['pending_partner', 'pending_manager', 'approved', 'declined', 'rejected', 'cancelled', 'expired']).optional() }).strict();

function parse<S extends z.ZodType>(schema: S, v: unknown): z.output<S> {
  const r = schema.safeParse(v);
  if (!r.success) throw new HttpException('invalid input', 400);
  return r.data;
}

function wrap<T>(p: Promise<T>): Promise<T> {
  return p.catch((e) => {
    if (e instanceof AttendanceError) throw new HttpException({ statusCode: e.status, message: e.message, ...e.extra }, e.status);
    throw e;
  });
}

/** Shift swaps between colleagues of one department; the role comes from the database (employee, department manager, administrator). */
@Controller('v1/attendance/swaps')
@UseGuards(AuthGuard)
export class SwapsController {
  constructor(@Inject(SWAPS) private readonly svc: SwapsService) {}

  @Get('colleagues')
  colleagues(@Req() req: Request) {
    return wrap(this.svc.colleagues(req.user));
  }

  @Get()
  list(@Req() req: Request, @Query() query: unknown) {
    return wrap(this.svc.list(req.user, parse(listQuery, query).state));
  }

  @Post()
  create(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.create(req.user, parse(swapCreateSchema, body)));
  }

  @Post(':id/partner')
  @HttpCode(200)
  partner(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return wrap(this.svc.partnerDecide(req.user, id, parse(swapPartnerSchema, body).decision));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.cancel(req.user, id));
  }

  @Post(':id/decision')
  @HttpCode(200)
  decide(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(swapDecisionSchema, body);
    return wrap(this.svc.decide(req.user, id, b.decision, b.note));
  }
}
