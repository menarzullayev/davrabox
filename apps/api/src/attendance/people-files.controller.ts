import { Body, Controller, Delete, Get, HttpException, Inject, Param, Patch, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthGuard, type AuthedUser } from '../auth/auth.guard.js';
import { AdminGuard } from '../admin/admin.controller.js';
import { readCapped } from './attendance.controller.js';
import { DOC_KINDS } from './hr-settings.service.js';
import { parse, wrap } from './orders.controller.js';
import { documentPatchSchema, saveDetailsSchema } from './people-files.schema.js';
import { MAX_DOCUMENT_BYTES, PeopleFilesService } from './people-files.service.js';

export const PEOPLE_FILES = Symbol('PEOPLE_FILES');
type Request = IncomingMessage & { user: AuthedUser };

const uuid = z.string().uuid();
const uploadQuery = z.object({ kind: z.enum(DOC_KINDS) }).strict();

/** The file name travels in a header, not in the address: addresses are logged. */
function fileName(req: IncomingMessage): string {
  const h = req.headers['x-file-name'];
  try {
    const name = decodeURIComponent(typeof h === 'string' ? h : '');
    if (name && name.length <= 400) return name;
  } catch {
    /* not encoded by encodeURIComponent */
  }
  throw new HttpException({ statusCode: 400, message: 'bad_name', code: 'bad_name' }, 400);
}

/** The employees' personal details and documents (administrators). */
@Controller('v1/admin/attendance/people-files')
@UseGuards(AuthGuard, AdminGuard)
export class PeopleFilesController {
  constructor(@Inject(PEOPLE_FILES) private readonly svc: PeopleFilesService) {}

  @Get()
  list(@Req() req: Request) {
    return wrap(this.svc.list(req.user));
  }

  @Get(':employeeId')
  async person(@Req() req: Request, @Param('employeeId') employeeId: string, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'private, no-store');
    return wrap(this.svc.person(req.user, parse(uuid, employeeId)));
  }

  @Put(':employeeId/details')
  async saveDetails(@Req() req: Request, @Param('employeeId') employeeId: string, @Body() body: unknown) {
    const b = parse(saveDetailsSchema, body);
    return wrap(this.svc.saveDetails(req.user, parse(uuid, employeeId), b.version, b.details));
  }

  /** PUT .../documents?kind=passport with the file bytes as the body and X-File-Name: encodeURIComponent(name). */
  @Put(':employeeId/documents')
  async upload(@Req() req: Request, @Param('employeeId') employeeId: string, @Query() q: unknown) {
    const id = parse(uuid, employeeId);
    const { kind } = parse(uploadQuery, q);
    const raw = fileName(req);
    return wrap(
      (async () => {
        const name = await this.svc.prepare(req.user, id, raw, Number(req.headers['content-length']) || 0);
        return this.svc.addDocument(req.user, id, kind, name, await readCapped(req, MAX_DOCUMENT_BYTES + 1, 'file'));
      })(),
    );
  }

  @Patch(':employeeId/documents/:id')
  async update(@Req() req: Request, @Param('employeeId') employeeId: string, @Param('id') id: string, @Body() body: unknown) {
    return wrap(this.svc.updateDocument(req.user, parse(uuid, employeeId), parse(uuid, id), parse(documentPatchSchema, body)));
  }

  @Get(':employeeId/documents/:id')
  async download(@Req() req: Request, @Param('employeeId') employeeId: string, @Param('id') id: string, @Res() res: Response) {
    const f = await wrap(this.svc.readDocument(req.user, parse(uuid, employeeId), parse(uuid, id)));
    const ascii = f.name.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
    res.setHeader('Content-Type', f.mime); // one of the types found in the bytes at upload
    res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(f.data);
  }

  @Delete(':employeeId/documents/:id')
  async remove(@Req() req: Request, @Param('employeeId') employeeId: string, @Param('id') id: string) {
    return wrap(this.svc.deleteDocument(req.user, parse(uuid, employeeId), parse(uuid, id)));
  }
}
