import { Body, Controller, Get, Inject, Put, Req, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import { AuthGuard, type AuthedUser } from '../auth/auth.guard.js';
import { AdminGuard } from '../admin/admin.controller.js';
import { noControl } from '../common/text.js';
import { DOC_KINDS, HrSettingsService } from './hr-settings.service.js';
import { parse } from './orders.controller.js';

export const HR_SETTINGS = Symbol('HR_SETTINGS');
type Request = IncomingMessage & { user: AuthedUser };

const line = (max: number) => z.string().trim().max(max).refine(noControl);
export const hrSettingsBody = z
  .object({
    fullName: line(300),
    city: line(100),
    address: line(300),
    tin: line(20),
    headName: line(200),
    headPosition: line(200),
    requiredDocs: z.array(z.enum(DOC_KINDS)).max(DOC_KINDS.length).refine((d) => new Set(d).size === d.length, 'twice'),
  })
  .strict();

/** The letterhead of HR orders and the list of required documents (administrators). */
@Controller('v1/admin/attendance/hr-settings')
@UseGuards(AuthGuard, AdminGuard)
export class HrSettingsController {
  constructor(@Inject(HR_SETTINGS) private readonly svc: HrSettingsService) {}

  @Get()
  get(@Req() req: Request) {
    return this.svc.get(req.user);
  }

  @Put()
  save(@Req() req: Request, @Body() body: unknown) {
    return this.svc.save(req.user, parse(hrSettingsBody, body));
  }
}
