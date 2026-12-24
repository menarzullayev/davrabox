import { Body, Controller, Delete, Get, HttpCode, HttpException, Inject, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { AuthGuard, type AuthedUser } from '../auth/auth.guard.js';
import { noControl } from '../common/text.js';
import { ACTIVITY_EVENTS, MeetingError, MeetingsService } from './meetings.service.js';

export const MEETINGS = Symbol('MEETINGS');

const createSchema = z.object({
  title: z.string().trim().min(1).max(200).refine(noControl),
  passcode: z.string().min(6).max(64).refine(noControl).optional(),
  scheduledAt: z.string().datetime().optional(),
  waitingRoom: z.boolean().optional(),
  e2ee: z.boolean().optional(),
  guests: z.enum(['off', 'waiting_room', 'open']).optional(),
}).strict(); // strict: a client that ever sent an E2EE meeting key here fails loudly instead of the server silently dropping it
const editSchema = z
  .object({
    title: z.string().trim().min(1).max(200).refine(noControl).optional(),
    scheduledAt: z.string().datetime().nullable().optional(),
    waitingRoom: z.boolean().optional(),
    passcode: z.string().min(6).max(64).refine(noControl).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0);
const joinSchema = z.object({ passcode: z.string().max(64).refine(noControl).optional(), acceptDisclaimer: z.literal(true).optional() }).strict();
const renameSchema = z.object({ name: z.string().trim().min(1).max(60).refine(noControl) }).strict();
const lockSchema = z.object({ locked: z.boolean() }).strict();
const spotlightSchema = z.object({ identity: z.string().max(80).nullable() }).strict();
const muteSchema = z.object({ kind: z.enum(['audio', 'video', 'screen']).optional() }).strict();
const meetingPermsSchema = z
  .object({ share: z.enum(['host', 'all']).optional(), unmute: z.boolean().optional() })
  .strict()
  .refine((v) => v.share !== undefined || v.unmute !== undefined);
const participantPermsSchema = z
  .object({ mic: z.boolean().optional(), screen: z.boolean().optional(), record: z.boolean().optional() })
  .strict()
  .refine((v) => v.mic !== undefined || v.screen !== undefined || v.record !== undefined);
const localRecordingSchema = z.object({ state: z.enum(['recording', 'paused', 'off']) }).strict();
const activitySchema = z.object({ event: z.enum(ACTIVITY_EVENTS) }).strict();

type Req = { user: AuthedUser; headers: Record<string, string | string[] | undefined> };

function wrap<T>(p: Promise<T>): Promise<T> {
  return p.catch((e) => {
    if (e instanceof MeetingError) throw new HttpException(e.extra ? { statusCode: e.status, message: e.message, ...e.extra } : e.message, e.status);
    throw e;
  });
}

/** Cloudflare's country of the client (CF-IPCountry), for the organization's country rule. */
export function countryOf(req: { headers: Record<string, string | string[] | undefined> }): string | undefined {
  const v = req.headers['cf-ipcountry'];
  const c = (Array.isArray(v) ? v[0] : v)?.toUpperCase();
  return c && /^[A-Z0-9]{2}$/.test(c) ? c : undefined;
}

function hostOf(req: Req): string | undefined {
  const fwd = req.headers['x-forwarded-host'];
  return (Array.isArray(fwd) ? fwd[0] : fwd) ?? (req.headers['host'] as string | undefined);
}

@Controller('v1/meetings')
@UseGuards(AuthGuard)
export class MeetingsController {
  constructor(@Inject(MEETINGS) private readonly svc: MeetingsService) {}

  @Get()
  list(@Req() req: Req) {
    return this.svc.list(req.user);
  }

  @Get('settings')
  settings(@Req() req: Req) {
    return this.svc.settings(req.user);
  }

  @Post()
  create(@Req() req: Req, @Body() body: unknown) {
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) throw new HttpException('invalid input', 400);
    // Every meeting is end-to-end encrypted unless the client says otherwise (owner decision 2026-12-24).
    return wrap(this.svc.create(req.user, { ...parsed.data, e2ee: parsed.data.e2ee ?? 'auto' }));
  }

  /** Only the guest setting (`guests`) can change after creation, within the organization's limit; `e2ee` is an explicit 409. */
  @Patch(':code')
  update(@Req() req: Req, @Param('code') code: string, @Body() body: unknown) {
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpException('invalid input', 400);
    return wrap(this.svc.update(req.user, code, body as Record<string, unknown>));
  }

  /** "Edit meeting" (host or organization admin): title, start time, passcode, waiting room. */
  @Patch(':code/details')
  edit(@Req() req: Req, @Param('code') code: string, @Body() body: unknown) {
    const parsed = editSchema.safeParse(body);
    if (!parsed.success) throw new HttpException('invalid input', 400);
    return wrap(this.svc.edit(req.user, code, parsed.data));
  }

  /** Cancels a meeting (host or organization admin): it can no longer be joined. */
  @Delete(':code')
  cancel(@Req() req: Req, @Param('code') code: string) {
    return wrap(this.svc.cancel(req.user, code));
  }

  /** Renames oneself in the call when the host allows it ("My settings"). */
  @Post(':code/rename')
  @HttpCode(200)
  rename(@Req() req: Req, @Param('code') code: string, @Body() body: unknown) {
    const parsed = renameSchema.safeParse(body);
    if (!parsed.success) throw new HttpException('invalid input', 400);
    return wrap(this.svc.rename(req.user, code, parsed.data.name));
  }

  @Post(':code/join')
  @HttpCode(200)
  join(@Req() req: Req, @Param('code') code: string, @Body() body: unknown) {
    const parsed = joinSchema.safeParse(body ?? {});
    if (!parsed.success) throw new HttpException('invalid input', 400);
    return wrap(this.svc.join(req.user, code, parsed.data.passcode, hostOf(req), { country: countryOf(req), acceptDisclaimer: parsed.data.acceptDisclaimer === true }));
  }

  /** The people removed from this meeting, and letting one of them back (host side). */
  @Get(':code/bans')
  bans(@Req() req: Req, @Param('code') code: string) {
    return wrap(this.svc.listBans(req.user, code));
  }

  @Delete(':code/bans/:identity')
  unban(@Req() req: Req, @Param('code') code: string, @Param('identity') identity: string) {
    return wrap(this.svc.unban(req.user, code, identity));
  }

  /** Waiting participants poll this; an admission answers with the join token. */
  @Get(':code/requests/:id')
  requestStatus(@Req() req: Req, @Param('code') code: string, @Param('id') id: string) {
    return wrap(this.svc.requestStatus(req.user, code, id, hostOf(req)));
  }

  /** The waiting person cancels their own request. */
  @Delete(':code/requests/:id')
  withdrawRequest(@Req() req: Req, @Param('code') code: string, @Param('id') id: string) {
    return wrap(this.svc.withdrawRequest(req.user, code, id));
  }

  @Get(':code/requests')
  listRequests(@Req() req: Req, @Param('code') code: string) {
    return wrap(this.svc.listRequests(req.user, code));
  }

  @Post(':code/requests/:id/admit')
  @HttpCode(200)
  admit(@Req() req: Req, @Param('code') code: string, @Param('id') id: string) {
    return wrap(this.svc.decide(req.user, code, id, true));
  }

  @Post(':code/requests/:id/deny')
  @HttpCode(200)
  deny(@Req() req: Req, @Param('code') code: string, @Param('id') id: string) {
    return wrap(this.svc.decide(req.user, code, id, false));
  }

  /** Host side: closes the meeting's room for everyone. */
  @Post(':code/end')
  @HttpCode(200)
  end(@Req() req: Req, @Param('code') code: string) {
    return wrap(this.svc.end(req.user, code));
  }

  @Post(':code/lock')
  @HttpCode(200)
  lock(@Req() req: Req, @Param('code') code: string, @Body() body: unknown) {
    const parsed = lockSchema.safeParse(body);
    if (!parsed.success) throw new HttpException('invalid input', 400);
    return wrap(this.svc.setLocked(req.user, code, parsed.data.locked));
  }

  @Post(':code/participants/:identity/mute')
  @HttpCode(200)
  mute(@Req() req: Req, @Param('code') code: string, @Param('identity') identity: string, @Body() body: unknown) {
    const parsed = muteSchema.safeParse(body ?? {});
    if (!parsed.success) throw new HttpException('invalid input', 400);
    return wrap(this.svc.muteParticipant(req.user, code, identity, parsed.data.kind));
  }

  @Post(':code/permissions')
  @HttpCode(200)
  permissions(@Req() req: Req, @Param('code') code: string, @Body() body: unknown) {
    const parsed = meetingPermsSchema.safeParse(body);
    if (!parsed.success) throw new HttpException('invalid input', 400);
    return wrap(this.svc.setMeetingPermissions(req.user, code, parsed.data));
  }

  @Post(':code/participants/:identity/permissions')
  @HttpCode(200)
  participantPermissions(@Req() req: Req, @Param('code') code: string, @Param('identity') identity: string, @Body() body: unknown) {
    const parsed = participantPermsSchema.safeParse(body);
    if (!parsed.success) throw new HttpException('invalid input', 400);
    return wrap(this.svc.setParticipantPermissions(req.user, code, identity, parsed.data));
  }

  /** Local recording: only the consent flag (who records, paused or not); the file itself never reaches the server. */
  @Post(':code/recording/local')
  @HttpCode(200)
  localRecording(@Req() req: Req, @Param('code') code: string, @Body() body: unknown) {
    const parsed = localRecordingSchema.safeParse(body);
    if (!parsed.success) throw new HttpException('invalid input', 400);
    return wrap(this.svc.setLocalRecording(req.user, code, parsed.data.state));
  }

  @Post(':code/mute-all')
  @HttpCode(200)
  muteAll(@Req() req: Req, @Param('code') code: string) {
    return wrap(this.svc.muteAll(req.user, code));
  }

  @Post(':code/spotlight')
  @HttpCode(200)
  spotlight(@Req() req: Req, @Param('code') code: string, @Body() body: unknown) {
    const parsed = spotlightSchema.safeParse(body);
    if (!parsed.success) throw new HttpException('invalid input', 400);
    return wrap(this.svc.setSpotlight(req.user, code, parsed.data.identity));
  }

  @Post(':code/activity')
  @HttpCode(200)
  activity(@Req() req: Req, @Param('code') code: string, @Body() body: unknown) {
    const parsed = activitySchema.safeParse(body);
    if (!parsed.success) throw new HttpException('invalid input', 400);
    return wrap(this.svc.recordActivity(req.user, code, parsed.data.event));
  }

  @Post(':code/participants/:identity/remove')
  @HttpCode(200)
  remove(@Req() req: Req, @Param('code') code: string, @Param('identity') identity: string) {
    return wrap(this.svc.removeParticipant(req.user, code, identity));
  }

  @Get(':code/me')
  me(@Req() req: Req, @Param('code') code: string) {
    return wrap(this.svc.myRole(req.user, code));
  }

  @Get(':code/cohosts')
  cohosts(@Req() req: Req, @Param('code') code: string) {
    return wrap(this.svc.listCohosts(req.user, code));
  }

  @Post(':code/cohosts/:identity/grant')
  @HttpCode(200)
  grantCohost(@Req() req: Req, @Param('code') code: string, @Param('identity') identity: string) {
    return wrap(this.svc.setCohost(req.user, code, identity, true));
  }

  @Post(':code/cohosts/:identity/revoke')
  @HttpCode(200)
  revokeCohost(@Req() req: Req, @Param('code') code: string, @Param('identity') identity: string) {
    return wrap(this.svc.setCohost(req.user, code, identity, false));
  }
}
