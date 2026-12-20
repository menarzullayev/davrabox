import { Controller, Get, HttpException, Inject, Query, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import type { Response } from 'express';
import type { Pool } from 'pg';
import { AuthGuard, POOL, type AuthedUser } from '../auth/auth.guard.js';
import { AdminGuard } from '../admin/admin.controller.js';
import { AttendanceError } from './attendance.service.js';
import { parseTimesheetQuery, toCsv, toPdf, toXlsx, TimesheetService } from './timesheet.service.js';

type Request = IncomingMessage & { user: AuthedUser };

const CONTENT_TYPE = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
} as const;

/** Monthly timesheet export (org admins only). Every download is audited without personal data. */
@Controller('v1/admin/attendance/timesheet')
@UseGuards(AuthGuard, AdminGuard)
export class TimesheetController {
  private readonly svc: TimesheetService;
  constructor(@Inject(POOL) pool: Pool) {
    this.svc = new TimesheetService(pool);
  }

  @Get()
  async download(
    @Req() req: Request,
    @Query('month') month: unknown,
    @Query('format') format: unknown,
    @Query('departmentId') departmentId: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    let q;
    try {
      q = parseTimesheetQuery(month, format, departmentId);
    } catch (e) {
      if (e instanceof AttendanceError) throw new HttpException(e.message, e.status);
      throw e;
    }
    const sheet = await this.svc.export(req.user, q);
    const body = q.format === 'csv' ? Buffer.from(toCsv(sheet), 'utf8') : q.format === 'pdf' ? await toPdf(sheet) : await toXlsx(sheet);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(body, { type: CONTENT_TYPE[q.format], disposition: `attachment; filename="timesheet-${q.month}.${q.format}"` });
  }
}
