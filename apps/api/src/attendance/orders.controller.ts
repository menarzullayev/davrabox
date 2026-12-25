import { Body, Controller, Get, HttpCode, HttpException, Inject, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import { AuthGuard, type AuthedUser } from '../auth/auth.guard.js';
import { AdminGuard } from '../admin/admin.controller.js';
import { noControl } from '../common/text.js';
import { AttendanceError } from './attendance.service.js';
import { ORDER_KINDS, OrdersService } from './orders.service.js';

export const ORDERS = Symbol('ORDERS');
type Request = IncomingMessage & { user: AuthedUser };

const uuid = z.string().uuid();
const ymd = z
  .string()
  .regex(/^2[01]\d{2}-\d{2}-\d{2}$/)
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'not a date');
const listQuery = z.object({ year: z.string().regex(/^2[01]\d{2}$/).transform(Number) }).strict();
/** The text of an order has paragraphs: line breaks are allowed, other control characters are not. */
const text = z.string().trim().max(4000).refine((s) => noControl(s.replace(/[\r\n\t]/g, ' ')));
export const orderBody = z
  .object({
    number: z.string().trim().min(1).max(30).refine(noControl),
    date: ymd,
    kind: z.enum(ORDER_KINDS),
    employeeId: uuid.nullable(),
    from: ymd.nullable(),
    to: ymd.nullable(),
    body: text,
    absenceTypeId: uuid.nullable(),
  })
  .strict()
  .refine((o) => o.to === null || (o.from !== null && o.to >= o.from), 'dates')
  .refine((o) => o.kind === 'other' || o.employeeId !== null, 'employee');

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

/** HR orders (administrators): the register of a year, a new order, cancelling one. */
@Controller('v1/admin/attendance/orders')
@UseGuards(AuthGuard, AdminGuard)
export class OrdersController {
  constructor(@Inject(ORDERS) private readonly svc: OrdersService) {}

  @Get()
  list(@Req() req: Request, @Query() q: unknown) {
    return wrap(this.svc.list(req.user, parse(listQuery, q).year));
  }

  @Post()
  create(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.create(req.user, parse(orderBody, body)));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.cancel(req.user, parse(uuid, id)));
  }
}
