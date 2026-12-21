import { Body, Controller, Get, HttpException, Inject, Param, Patch, Post, Req, UploadedFiles, UseGuards, UseInterceptors } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { z } from 'zod';
import { AuthGuard, type AuthedUser } from '../auth/auth.guard.js';
import { AttendanceError, MAX_PHOTO_BYTES } from '../attendance/attendance.service.js';
import { AdminGuard } from './admin.controller.js';
import { AdminError } from './admin.service.js';
import { EmployeesService, MAX_EMPLOYEE_PHOTOS, employeeCreateFields, employeeUpdateFields } from './employees.js';

export const EMPLOYEES = Symbol('EMPLOYEES');

type Request = { user: AuthedUser };
type Upload = { buffer: Buffer };

// multipart/form-data: text fields plus up to five `photos` (JPEG/PNG, 5 MB each). Guards run before the interceptor, so only an
// organization admin's request is ever buffered. Nothing about the password is logged: the request log writes no bodies.
const uploads = () =>
  FilesInterceptor('photos', MAX_EMPLOYEE_PHOTOS, {
    // No `dest`/`storage`: multer keeps the files in memory (never on disk).
    limits: { fileSize: MAX_PHOTO_BYTES, files: MAX_EMPLOYEE_PHOTOS, fields: 20, fieldSize: 4096, parts: 30 },
  });

function parse<T>(schema: z.ZodType<T>, v: unknown): T {
  const r = schema.safeParse(v ?? {});
  if (!r.success) {
    // Which fields are wrong (names only, never values); the form checks the same rules before sending.
    const fields = [...new Set(r.error.issues.map((i) => String(i.path[0] ?? '')))].filter(Boolean);
    throw new HttpException({ statusCode: 400, code: 'invalid_input', message: `invalid input: ${fields.join(', ')}` }, 400);
  }
  return r.data;
}

function wrap<T>(p: Promise<T>): Promise<T> {
  return p.catch((e) => {
    if (e instanceof AdminError) throw new HttpException(e.code ? { statusCode: e.status, code: e.code, message: e.message } : e.message, e.status);
    if (e instanceof AttendanceError) throw new HttpException(e.message, e.status);
    throw e;
  });
}

/** The admin console's employee form: one person with a login, a password and photos, created or changed in one request. */
@Controller('v1/admin/employees')
@UseGuards(AuthGuard, AdminGuard)
export class EmployeesController {
  constructor(@Inject(EMPLOYEES) private readonly svc: EmployeesService) {}

  @Post()
  @UseInterceptors(uploads())
  create(@Req() req: Request, @Body() body: unknown, @UploadedFiles() files: Upload[] | undefined) {
    return wrap(this.svc.create(req.user, parse(employeeCreateFields, body), (files ?? []).map((f) => f.buffer)));
  }

  @Get(':userId')
  get(@Req() req: Request, @Param('userId') userId: string) {
    return wrap(this.svc.get(req.user, userId));
  }

  @Patch(':userId')
  @UseInterceptors(uploads())
  update(@Req() req: Request, @Param('userId') userId: string, @Body() body: unknown, @UploadedFiles() files: Upload[] | undefined) {
    return wrap(this.svc.update(req.user, userId, parse(employeeUpdateFields, body), (files ?? []).map((f) => f.buffer)));
  }
}
