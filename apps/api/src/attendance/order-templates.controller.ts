import { Body, Controller, Delete, Get, Inject, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import { AuthGuard, type AuthedUser } from '../auth/auth.guard.js';
import { AdminGuard } from '../admin/admin.controller.js';
import { noControl } from '../common/text.js';
import { OrderTemplatesService } from './order-templates.service.js';
import { orderText, parse, wrap } from './orders.controller.js';
import { ORDER_KINDS } from './orders.service.js';

export const ORDER_TEMPLATES = Symbol('ORDER_TEMPLATES');
type Request = IncomingMessage & { user: AuthedUser };

const uuid = z.string().uuid();
export const orderTemplateBody = z
  .object({
    kind: z.enum(ORDER_KINDS),
    name: z.string().trim().min(1).max(120).refine(noControl),
    body: orderText.refine((s) => s.length > 0, 'empty'),
  })
  .strict();

/** Templates of HR orders (administrators). */
@Controller('v1/admin/attendance/order-templates')
@UseGuards(AuthGuard, AdminGuard)
export class OrderTemplatesController {
  constructor(@Inject(ORDER_TEMPLATES) private readonly svc: OrderTemplatesService) {}

  @Get()
  list(@Req() req: Request) {
    return this.svc.list(req.user);
  }

  @Post()
  create(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.create(req.user, parse(orderTemplateBody, body)));
  }

  @Put(':id')
  update(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return wrap(this.svc.update(req.user, parse(uuid, id), parse(orderTemplateBody, body)));
  }

  @Delete(':id')
  remove(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.remove(req.user, parse(uuid, id)));
  }
}
