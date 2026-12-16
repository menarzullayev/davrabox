import { Controller, Delete, Get, HttpCode, HttpException, HttpStatus, Inject, Param, Post, Req, Res, UseGuards } from '@nestjs/common';
import { pipeline } from 'node:stream';
import type { Response } from 'express';
import { AuthGuard, type AuthedUser } from '../auth/auth.guard.js';
import { MeetingError } from '../meetings/meetings.service.js';
import { RecordingService } from './recording.service.js';

export const RECORDING = Symbol('RECORDING');

type Req = { user: AuthedUser };

function wrap<T>(p: Promise<T>): Promise<T> {
  return p.catch((e) => {
    if (e instanceof MeetingError) throw new HttpException(e.extra ? { statusCode: e.status, message: e.message, ...e.extra } : e.message, e.status);
    throw e;
  });
}

/** Stored (legacy) recordings: host, co-host or org admin only (enforced in the service, with an audit row for every refusal). */
@Controller('v1')
@UseGuards(AuthGuard)
export class RecordingController {
  constructor(@Inject(RECORDING) private readonly svc: RecordingService) {}

  /**
   * Server recording is gone (owner decision 2026-12-15: the server must not fill up with recordings). Recordings are made
   * in the recorder's browser and saved on their computer; see POST meetings/:code/recording/local for the consent flag.
   * Recordings stored before that stay listable, downloadable and deletable until retention removes them. Both old routes
   * answer 410 so an outdated app says something clear instead of a bare 404.
   */
  @Post(['meetings/:code/recording/start', 'meetings/:code/recording/stop'])
  @HttpCode(410)
  start(): never {
    throw new HttpException(
      { statusCode: HttpStatus.GONE, code: 'server_recording_removed', message: 'server recording was removed: record the meeting locally in the browser instead' },
      HttpStatus.GONE,
    );
  }

  /** The app's "Recordings" section: finished (legacy) recordings of the meetings the caller manages, plus whether they can be fetched. */
  @Get('recordings')
  mine(@Req() req: Req) {
    return wrap(this.svc.mine(req.user));
  }

  @Get('meetings/:code/recordings')
  list(@Req() req: Req, @Param('code') code: string) {
    return wrap(this.svc.list(req.user, code));
  }

  /** Removes one stored (legacy) recording: the host side of its meeting or an org admin. Audited. */
  @Delete('recordings/:id')
  remove(@Req() req: Req, @Param('id') id: string) {
    return wrap(this.svc.remove(req.user, id));
  }

  @Get('recordings/:id/download')
  async download(@Req() req: Req, @Param('id') id: string, @Res() res: Response) {
    const file = await wrap(this.svc.download(req.user, id));
    const ascii = file.name.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    // An integrity failure mid-stream aborts the response instead of delivering a silently damaged file.
    pipeline(file.stream, res, () => undefined);
  }
}
