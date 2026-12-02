import { Body, Controller, HttpCode, NotFoundException, Post, ForbiddenException, BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { SkipRateLimit } from '../rate-limit/guard.js';
import { rawLog } from './rawlog.js';

/** POST /v1/rawlog: device step batches (docs/rawlog.md). 404 unless RAWLOG_TOKEN is set; the token is in the body because sendBeacon cannot set headers. */
@Controller('v1/rawlog')
@SkipRateLimit()
export class RawLogController {
  @Post()
  @HttpCode(204)
  ingest(@Body() body: unknown): void {
    const r = rawLog.ingest(body);
    if (r.status === 'disabled') throw new NotFoundException();
    if (r.status === 'forbidden') throw new ForbiddenException();
    if (r.status === 'bad') throw new BadRequestException();
    if (r.status === 'full') throw new PayloadTooLargeException();
  }
}
