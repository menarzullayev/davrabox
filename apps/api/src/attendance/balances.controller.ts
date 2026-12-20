import { Body, Controller, Get, HttpCode, HttpException, Inject, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import { AuthGuard, type AuthedUser } from '../auth/auth.guard.js';
import { AdminGuard } from '../admin/admin.controller.js';
import { noControl } from '../common/text.js';
import { AttendanceError } from './attendance.service.js';
import { BalancesService } from './balances.service.js';

export const BALANCES = Symbol('BALANCES');
type Request = IncomingMessage & { user: AuthedUser };

const uuid = z.string().uuid();
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'not a date');

const previewQuery = z.object({ absenceTypeId: uuid, from: ymd, to: ymd }).strict();
const teamQuery = z.object({ departmentId: uuid.optional() }).strict();
const ledgerQuery = z.object({ absenceTypeId: uuid, employeeId: uuid.optional() }).strict();
const adjustBody = z
  .object({
    employeeId: uuid,
    absenceTypeId: uuid,
    days: z.number().min(-366).max(366).refine((n) => n !== 0 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, 'not zero, at most two decimals'),
    note: z.string().trim().min(1).max(500).refine(noControl),
  })
  .strict();
const hiredBody = z.object({ hiredOn: ymd.nullable() }).strict();

function parse<T>(schema: z.ZodType<T>, v: unknown): T {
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

/** Leave balances. Employee, manager and administrator views share the paths under /attendance; the scope comes from the database role. */
@Controller('v1')
@UseGuards(AuthGuard)
export class BalancesController {
  constructor(@Inject(BALANCES) private readonly svc: BalancesService) {}

  @Get('attendance/balances')
  mine(@Req() req: Request) {
    return wrap(this.svc.mine(req.user));
  }

  @Get('attendance/balances/preview')
  preview(@Req() req: Request, @Query() q: unknown) {
    const p = parse(previewQuery, q);
    return wrap(this.svc.preview(req.user, p.absenceTypeId, p.from, p.to));
  }

  @Get('attendance/balances/team')
  team(@Req() req: Request, @Query() q: unknown) {
    return wrap(this.svc.team(req.user, parse(teamQuery, q).departmentId));
  }

  @Get('attendance/balances/ledger')
  ledger(@Req() req: Request, @Query() q: unknown) {
    const p = parse(ledgerQuery, q);
    return wrap(this.svc.ledger(req.user, p.employeeId, p.absenceTypeId));
  }

  @Post('admin/attendance/balances/adjustments')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  adjust(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.adjust(req.user, parse(adjustBody, body)));
  }

  @Put('admin/attendance/balances/employees/:id/hired-on')
  @UseGuards(AdminGuard)
  hiredOn(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    parse(uuid, id);
    return wrap(this.svc.setHiredOn(req.user, id, parse(hiredBody, body).hiredOn));
  }
}
