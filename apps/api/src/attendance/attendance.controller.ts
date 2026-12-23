import { Body, Controller, Delete, Get, HttpCode, HttpException, Inject, Param, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthGuard, type AuthedUser } from '../auth/auth.guard.js';
import { AdminGuard } from '../admin/admin.controller.js';
import { AttendanceError, AttendanceService, MAX_PHOTO_BYTES } from './attendance.service.js';
import { absenceTypeSchema, consentSchema, departmentScheduleSchema, employeeCreateSchema, employeeUpdateSchema, kioskCreateSchema, scheduleSchema, settingsSchema, zoneSchema } from './schemas.js';

export const ATTENDANCE = Symbol('ATTENDANCE');

type Request = IncomingMessage & { user: AuthedUser };

function parse<T>(schema: z.ZodType<T>, v: unknown): T {
  const r = schema.safeParse(v);
  if (!r.success) throw new HttpException('invalid input', 400);
  return r.data;
}

function wrap<T>(p: Promise<T>): Promise<T> {
  return p.catch((e) => {
    if (e instanceof AttendanceError) throw new HttpException(e.extra ? { statusCode: e.status, message: e.message, ...e.extra } : e.message, e.status);
    throw e;
  });
}

/** Reads the raw body, refusing as soon as it exceeds the cap. */
export function readCapped(req: IncomingMessage, max: number, what = 'photo'): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > max) return reject(new AttendanceError(413, `${what} too large`));
    const parts: Buffer[] = [];
    let size = 0;
    req.on('data', (d: Buffer) => {
      size += d.length;
      if (size > max) {
        reject(new AttendanceError(413, `${what} too large`));
        req.destroy();
        return;
      }
      parts.push(d);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', reject);
  });
}

/** Admin side of employee attendance. Org admins only; every change is audited as attendance.*. */
@Controller('v1/admin/attendance')
@UseGuards(AuthGuard, AdminGuard)
export class AttendanceController {
  constructor(@Inject(ATTENDANCE) private readonly svc: AttendanceService) {}

  @Get('employees')
  listEmployees(@Req() req: Request) {
    return wrap(this.svc.listEmployees(req.user));
  }
  @Post('employees')
  createEmployee(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.createEmployee(req.user, parse(employeeCreateSchema, body)));
  }
  @Put('employees/:id')
  updateEmployee(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return wrap(this.svc.updateEmployee(req.user, id, parse(employeeUpdateSchema, body)));
  }
  @Delete('employees/:id')
  @HttpCode(200)
  deleteEmployee(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.deleteEmployee(req.user, id));
  }

  @Get('employees/:id/photos')
  listPhotos(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.listPhotos(req.user, id));
  }

  /** PUT /employees/:id/photos?consent=true&consentVersion=v1 with the JPEG/PNG bytes as the body. Consent is required. */
  @Put('employees/:id/photos')
  async addPhoto(@Req() req: Request, @Param('id') id: string, @Query('consent') consent: string, @Query('consentVersion') version: string) {
    if (consent !== 'true') throw new HttpException('the employee consent is required', 400);
    const v = parse(consentSchema, { consentVersion: version }).consentVersion;
    return wrap(
      (async () => {
        // Cheap refusals (service config, cap by Content-Length) come before the body is buffered.
        const declared = Number(req.headers['content-length']);
        if (Number.isFinite(declared) && declared > MAX_PHOTO_BYTES) throw new AttendanceError(413, 'photo too large');
        if (!this.svc.faceConfigured) throw new AttendanceError(503, 'face service not configured');
        return this.svc.addPhoto(req.user, id, await readCapped(req, MAX_PHOTO_BYTES + 1), v);
      })(),
    );
  }

  @Get('employees/:id/photos/:photoId')
  async viewPhoto(@Req() req: Request, @Param('id') id: string, @Param('photoId') photoId: string, @Res() res: Response) {
    const p = await wrap(this.svc.viewPhoto(req.user, id, photoId));
    res.setHeader('Content-Type', p.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(p.data);
  }

  @Delete('employees/:id/photos/:photoId')
  @HttpCode(200)
  deletePhoto(@Req() req: Request, @Param('id') id: string, @Param('photoId') photoId: string) {
    return wrap(this.svc.deletePhoto(req.user, id, photoId));
  }

  @Post('employees/:id/consent')
  @HttpCode(200)
  recordConsent(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return wrap(this.svc.recordConsent(req.user, id, parse(consentSchema, body).consentVersion));
  }

  @Get('zones')
  listZones(@Req() req: Request) {
    return wrap(this.svc.listZones(req.user));
  }
  @Post('zones')
  createZone(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.createZone(req.user, parse(zoneSchema, body)));
  }
  @Put('zones/:id')
  updateZone(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return wrap(this.svc.updateZone(req.user, id, parse(zoneSchema, body)));
  }
  @Delete('zones/:id')
  @HttpCode(200)
  deleteZone(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.deleteZone(req.user, id));
  }

  @Get('schedules')
  listSchedules(@Req() req: Request) {
    return wrap(this.svc.listSchedules(req.user));
  }
  @Post('schedules')
  createSchedule(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.createSchedule(req.user, parse(scheduleSchema, body)));
  }
  @Put('schedules/:id')
  updateSchedule(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return wrap(this.svc.updateSchedule(req.user, id, parse(scheduleSchema, body)));
  }
  @Delete('schedules/:id')
  @HttpCode(200)
  deleteSchedule(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.deleteSchedule(req.user, id));
  }
  @Put('default-schedule')
  setDefaultSchedule(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.setDefaultSchedule(req.user, parse(departmentScheduleSchema, body).scheduleId));
  }
  @Put('department-schedules/:departmentId')
  assignDepartment(@Req() req: Request, @Param('departmentId') departmentId: string, @Body() body: unknown) {
    return wrap(this.svc.assignDepartmentSchedule(req.user, departmentId, parse(departmentScheduleSchema, body).scheduleId));
  }

  @Get('absence-types')
  listAbsenceTypes(@Req() req: Request) {
    return wrap(this.svc.listAbsenceTypes(req.user));
  }
  @Post('absence-types')
  createAbsenceType(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.createAbsenceType(req.user, parse(absenceTypeSchema, body)));
  }
  @Put('absence-types/:id')
  updateAbsenceType(@Req() req: Request, @Param('id') id: string, @Body() body: unknown) {
    return wrap(this.svc.updateAbsenceType(req.user, id, parse(absenceTypeSchema, body)));
  }
  @Delete('absence-types/:id')
  @HttpCode(200)
  deleteAbsenceType(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.deleteAbsenceType(req.user, id));
  }

  @Get('kiosks')
  listKiosks(@Req() req: Request) {
    return wrap(this.svc.listKiosks(req.user));
  }
  @Post('kiosks')
  createKiosk(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.createKiosk(req.user, parse(kioskCreateSchema, body)));
  }
  @Post('kiosks/:id/revoke')
  @HttpCode(200)
  revokeKiosk(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.revokeKiosk(req.user, id));
  }
  @Delete('kiosks/:id')
  @HttpCode(200)
  deleteKiosk(@Req() req: Request, @Param('id') id: string) {
    return wrap(this.svc.deleteKiosk(req.user, id));
  }

  @Get('settings')
  getSettings(@Req() req: Request) {
    return wrap(this.svc.getSettings(req.user));
  }
  @Put('settings')
  putSettings(@Req() req: Request, @Body() body: unknown) {
    return wrap(this.svc.putSettings(req.user, parse(settingsSchema, body)));
  }
}
