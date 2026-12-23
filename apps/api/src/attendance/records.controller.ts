import { Controller, Get, HttpException, Inject, Param, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthGuard, type AuthedUser } from '../auth/auth.guard.js';
import { wrap } from './checkin.controller.js';
import { RecordsService } from './records.service.js';

export const RECORDS = Symbol('RECORDS');
type Request = IncomingMessage & { user: AuthedUser };
const uuid = z.string().uuid();
const query = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), employeeId: uuid.optional(), before: uuid.optional() }).strict();

/** The check-in journal and its photos. Who may see whom is decided in the service from the database's role. */
@Controller('v1/attendance/records')
@UseGuards(AuthGuard)
export class RecordsController {
  constructor(@Inject(RECORDS) private readonly svc: RecordsService) {}

  @Get()
  list(@Req() req: Request, @Query() q: unknown) {
    const p = query.safeParse(q);
    if (!p.success) throw new HttpException('invalid input', 400);
    return wrap(this.svc.list(req.user, p.data));
  }

  @Get(':id/photo')
  async photo(@Req() req: Request, @Param('id') id: string, @Res() res: Response) {
    if (!uuid.safeParse(id).success) throw new HttpException('invalid input', 400);
    const p = await wrap(this.svc.photo(req.user, id));
    res.setHeader('Content-Type', p.mime);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.end(p.data);
  }
}
