import { Body, Controller, Delete, Get, HttpCode, HttpException, Inject, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import { AuthGuard, type AuthedUser } from '../auth/auth.guard.js';
import { AdminGuard } from '../admin/admin.controller.js';
import { noControl } from '../common/text.js';
import { AttendanceError } from './attendance.service.js';
import { HrService } from './hr.service.js';

export const HR = Symbol('HR');
type Request = IncomingMessage & { user: AuthedUser };

const uuid = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)));
const reason = z.string().trim().max(1000).refine(noControl).default('');

const historyQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), employeeId: uuid.optional() }).strict();
const listQuery = z.object({ state: z.enum(['pending', 'approved', 'rejected']).optional() }).strict();
const todayQuery = z.object({ departmentId: uuid.optional(), zoneId: uuid.optional() }).strict();
const requestBody = z.discriminatedUnion('type', [
  z.object({ type: z.literal('correction'), kind: z.literal('in').optional(), at: z.string().datetime({ offset: true }).transform((s) => new Date(s)), reason }).strict(),
  z.object({ type: z.literal('absence'), absenceTypeId: uuid, from: date, to: date, reason }).strict(),
]);
const decisionBody = z.object({ decision: z.enum(['approve', 'reject']), note: z.string().trim().max(500).refine(noControl).default('') }).strict();
const managerBody = z.object({ departmentId: uuid, userId: uuid }).strict();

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

/** The HR tab: history, requests and approvals, today's overview, and who manages which department. Scope follows the role the database gives. */
@Controller('v1')
@UseGuards(AuthGuard)
export class HrController {
  constructor(@Inject(HR) private readonly svc: HrService) {}

  @Get('attendance/access')
  access(@Req() req: Request) {
    return wrap(this.svc.access(req.user));
  }

  @Get('attendance/absence-types')
  absenceTypes(@Req() req: Request) {
    return wrap(this.svc.absenceTypes(req.user));
  }

  @Get('attendance/history')
  history(@Req() req: Request, @Query() q: unknown) {
    const p = parse(historyQuery, q);
    return wrap(this.svc.history(req.user, p.month, p.employeeId));
  }

  @Post('attendance/requests')
  create(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.createRequest(req.user, parse(requestBody, body)));
  }

  @Get('attendance/requests')
  list(@Req() req: Request, @Query() q: unknown) {
    return wrap(this.svc.listRequests(req.user, parse(listQuery, q).state));
  }

  @Post('attendance/requests/:id/decision')
  @HttpCode(200)
  decide(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    const b = parse(decisionBody, body);
    return wrap(this.svc.decide(req.user, id, b.decision, b.note));
  }

  @Post('attendance/requests/:id/withdraw')
  @HttpCode(200)
  withdraw(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.withdraw(req.user, id));
  }

  @Get('attendance/today')
  today(@Req() req: Request, @Query() q: unknown) {
    return wrap(this.svc.today(req.user, parse(todayQuery, q)));
  }

  @Get('attendance/notices')
  notices(@Req() req: Request) {
    return wrap(this.svc.notices(req.user));
  }

  @Post('attendance/notices/:id/read')
  @HttpCode(200)
  readNotice(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.readNotice(req.user, id));
  }

  @Get('admin/attendance/department-managers')
  @UseGuards(AdminGuard)
  managers(@Req() req: Request) {
    return wrap(this.svc.listManagers(req.user));
  }

  @Post('admin/attendance/department-managers')
  @HttpCode(200)
  @UseGuards(AdminGuard)
  addManager(@Req() req: Request, @Body() body: unknown) {
    const b = parse(managerBody, body);
    return wrap(this.svc.addManager(req.user, b.departmentId, b.userId));
  }

  @Delete('admin/attendance/department-managers/:departmentId/:userId')
  @UseGuards(AdminGuard)
  removeManager(@Req() req: Request, @Param('departmentId') departmentId: string, @Param('userId') userId: string) {
    parse(uuid, departmentId);
    parse(uuid, userId);
    return wrap(this.svc.removeManager(req.user, departmentId, userId));
  }
}
