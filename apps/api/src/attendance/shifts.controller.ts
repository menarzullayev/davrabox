import { Body, Controller, Delete, Get, HttpCode, HttpException, Inject, Param, Post, Put, Query, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import { AuthGuard, type AuthedUser } from '../auth/auth.guard.js';
import { readCapped } from './attendance.controller.js';
import { AttendanceError } from './attendance.service.js';
import { MAX_ROSTER_FILE_BYTES } from './roster-xlsx.js';
import { holidaySchema, monthSchema, rosterImportQuery, shiftAssignmentSchema, shiftAssignmentUpdateSchema, shiftOverrideSchema, shiftPatternSchema, shiftQuerySchemas as q, shiftSettingsSchema, shiftTypeSchema } from './schemas.js';
import { ShiftsService } from './shifts.service.js';

export const SHIFTS = Symbol('SHIFTS');
type Request = IncomingMessage & { user: AuthedUser };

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

/**
 * Shifts: types, rotating patterns, assignments, day overrides, holidays, month publication and the roster. The role is read from the
 * database by the service (administrator, or manager of the employee's department), never from the token alone.
 */
@Controller('v1/attendance/shifts')
@UseGuards(AuthGuard)
export class ShiftsController {
  constructor(@Inject(SHIFTS) private readonly svc: ShiftsService) {}

  @Get('settings')
  settings(@Req() req: Request) {
    return wrap(this.svc.getSettings(req.user));
  }
  @Put('settings')
  putSettings(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.putSettings(req.user, parse(shiftSettingsSchema, body)));
  }

  @Get('types')
  types(@Req() req: Request) {
    return wrap(this.svc.listTypes(req.user));
  }
  @Post('types')
  createType(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.createType(req.user, parse(shiftTypeSchema, body)));
  }
  @Put('types/:id')
  updateType(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return wrap(this.svc.updateType(req.user, id, parse(shiftTypeSchema, body)));
  }
  @Delete('types/:id')
  deleteType(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.deleteType(req.user, id));
  }

  @Get('patterns')
  patterns(@Req() req: Request) {
    return wrap(this.svc.listPatterns(req.user));
  }
  @Post('patterns')
  createPattern(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.createPattern(req.user, parse(shiftPatternSchema, body)));
  }
  @Put('patterns/:id')
  updatePattern(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return wrap(this.svc.updatePattern(req.user, id, parse(shiftPatternSchema, body)));
  }
  @Delete('patterns/:id')
  deletePattern(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.deletePattern(req.user, id));
  }

  @Get('assignments')
  assignments(@Req() req: Request, @Query() query: unknown) {
    return wrap(this.svc.listAssignments(req.user, parse(q.optMonth, query).employeeId));
  }
  @Post('assignments')
  createAssignment(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.createAssignment(req.user, parse(shiftAssignmentSchema, body)));
  }
  @Put('assignments/:id')
  updateAssignment(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return wrap(this.svc.updateAssignment(req.user, id, parse(shiftAssignmentUpdateSchema, body)));
  }
  @Delete('assignments/:id')
  deleteAssignment(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.deleteAssignment(req.user, id));
  }

  @Get('overrides')
  overrides(@Req() req: Request, @Query() query: unknown) {
    const p = parse(q.optMonth, query);
    return wrap(this.svc.listOverrides(req.user, p.month, p.employeeId));
  }
  @Put('overrides')
  setOverride(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.setOverride(req.user, parse(shiftOverrideSchema, body)));
  }
  @Delete('overrides/:id')
  deleteOverride(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.deleteOverride(req.user, id));
  }

  @Get('holidays')
  holidays(@Req() req: Request, @Query() query: unknown) {
    return wrap(this.svc.listHolidays(req.user, parse(q.year, query).year));
  }
  @Post('holidays')
  createHoliday(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.createHoliday(req.user, parse(holidaySchema, body)));
  }
  @Put('holidays/:id')
  updateHoliday(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return wrap(this.svc.updateHoliday(req.user, id, parse(holidaySchema, body)));
  }
  @Delete('holidays/:id')
  deleteHoliday(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.deleteHoliday(req.user, id));
  }

  @Get('roster')
  roster(@Req() req: Request, @Query() query: unknown) {
    const p = parse(q.month, query);
    return wrap(this.svc.roster(req.user, p.month, p.departmentId));
  }
  @Get('roster/:month')
  publication(@Req() req: Request, @Param('month') month: string, @Query() query: unknown) {
    return wrap(this.svc.publication(req.user, parse(monthSchema, month), parse(q.pub, query).departmentId));
  }
  @Post('roster/:month/publish')
  @HttpCode(200)
  publish(@Req() req: Request, @Param('month') month: string, @Query() query: unknown) {
    return wrap(this.svc.publish(req.user, parse(monthSchema, month), parse(q.pub, query).departmentId));
  }
  @Post('roster/:month/unpublish')
  @HttpCode(200)
  unpublish(@Req() req: Request, @Param('month') month: string, @Query() query: unknown) {
    return wrap(this.svc.unpublish(req.user, parse(monthSchema, month), parse(q.pub, query).departmentId));
  }
  @Get('changes')
  changes(@Req() req: Request, @Query() query: unknown) {
    return wrap(this.svc.changes(req.user, parse(q.month, query).month));
  }

  @Get('my-plan')
  myPlan(@Req() req: Request, @Query() query: unknown) {
    const p = parse(q.range, query);
    return wrap(this.svc.myPlan(req.user, p.from, p.to));
  }

  /** The month grid as an .xlsx template (named roster-export, not roster/export, which roster/:month would take). */
  @Get('roster-export')
  async exportRoster(@Req() req: Request, @Query() query: unknown, @Res({ passthrough: true }) res: Response) {
    const p = parse(q.month, query);
    const body = await wrap(this.svc.exportRoster(req.user, p.month, p.departmentId));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(body, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', disposition: `attachment; filename="roster-${p.month}.xlsx"` });
  }

  /** The body is the .xlsx file sent as application/octet-stream (capped). A file with errors answers 200 { applied: false, errors } and changes nothing. */
  @Post('roster-import')
  @HttpCode(200)
  importRoster(@Req() req: Request, @Query() query: unknown) {
    const p = parse(rosterImportQuery, query);
    return wrap(readCapped(req, MAX_ROSTER_FILE_BYTES, 'file').then((file) => this.svc.importRoster(req.user, p.month, p.departmentId, file)));
  }
}
