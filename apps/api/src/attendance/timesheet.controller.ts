import { Controller, Delete, Get, HttpCode, HttpException, Inject, Param, Post, Query, Req, Res, StreamableFile, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import type { Response } from 'express';
import type { Pool } from 'pg';
import { AuthGuard, POOL, type AuthedUser } from '../auth/auth.guard.js';
import { AdminGuard } from '../admin/admin.controller.js';
import { AttendanceError } from './attendance.service.js';
import { parseTimesheetQuery, toCsv, toPdf, toXlsx, TimesheetService } from './timesheet.service.js';

type Request = IncomingMessage & { user: AuthedUser };

const CONTENT_TYPE: Record<'csv' | 'xlsx' | 'pdf', string> = {
  csv: 'text/csv; charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

/** Monthly timesheet: the on-screen grid (format=json) and the export files, in the requester's language (lang=uz|en|ru). Org admins only. Every download is audited without personal data. */
@Controller('v1/admin/attendance/timesheet')
@UseGuards(AuthGuard, AdminGuard)
export class TimesheetController {
  private readonly svc: TimesheetService;
  constructor(@Inject(POOL) pool: Pool) {
    this.svc = new TimesheetService(pool);
  }

  private async wrap<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      if (e instanceof AttendanceError) throw new HttpException(e.extra ? { message: e.message, ...e.extra } : e.message, e.status);
      throw e;
    }
  }

  @Post(':month/close')
  @HttpCode(200)
  close(@Req() req: Request, @Param('month') month: string) {
    return this.wrap(async () => this.svc.close(req.user, month));
  }

  @Delete(':month/close')
  reopen(@Req() req: Request, @Param('month') month: string) {
    return this.wrap(async () => this.svc.reopen(req.user, month));
  }

  @Get()
  async download(
    @Req() req: Request,
    @Query('month') month: unknown,
    @Query('format') format: unknown,
    @Query('departmentId') departmentId: unknown,
    @Query('lang') lang: unknown,
    @Res({ passthrough: true }) res: Response,
  ) {
    let q;
    try {
      q = parseTimesheetQuery(month, format, departmentId, lang);
    } catch (e) {
      if (e instanceof AttendanceError) throw new HttpException(e.message, e.status);
      throw e;
    }
    const sheet = await this.svc.export(req.user, q);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    // The on-screen month grid of the HR page: the same sheet as the files, as JSON.
    if (q.format === 'json') return sheet;
    const body = q.format === 'csv' ? Buffer.from(toCsv(sheet, q.lang), 'utf8') : q.format === 'pdf' ? await toPdf(sheet, q.lang) : await toXlsx(sheet, q.lang);
    return new StreamableFile(body, { type: CONTENT_TYPE[q.format], disposition: `attachment; filename="timesheet-${q.month}.${q.format}"` });
  }
}
