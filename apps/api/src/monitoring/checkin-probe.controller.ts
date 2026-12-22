import { Controller, Get, Inject, NotFoundException, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { SkipRateLimit } from '../rate-limit/guard.js';
import { CHECKIN_PROBE, type CheckinProbe } from './checkin-probe.js';

/**
 * GET /health/checkin (public: /api/health/checkin). Bearer SYNTHETIC_PROBE_TOKEN. 404 while the token is not configured or
 * does not match, so the endpoint does not even reveal that it exists. 200 when a check-in could work, 503 when not.
 * The probe itself is cached for 30 s, which is why the global rate limit is not needed.
 */
@Controller('health')
@SkipRateLimit()
export class CheckinProbeController {
  constructor(@Inject(CHECKIN_PROBE) private readonly probe: CheckinProbe) {}

  @Get('checkin')
  async checkin(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (!this.probe.authorized(req.headers.authorization)) throw new NotFoundException();
    const r = await this.probe.run();
    res.setHeader('Cache-Control', 'no-store');
    if (r.status !== 'ok') res.status(503);
    return r;
  }
}
