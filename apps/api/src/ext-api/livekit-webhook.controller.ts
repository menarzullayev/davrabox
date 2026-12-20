import { SkipRateLimit } from '../rate-limit/guard.js';
import { Controller, Headers, HttpCode, HttpException, Inject, Optional, Post, Req } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { TokenVerifier, WebhookReceiver } from 'livekit-server-sdk';
import type { Config } from '../config.js';
import { EXT_ACTIVITY, EXT_CORE_CONFIG, EXT_WEBHOOKS } from './tokens.js';
import type { ActivityTracker } from '../meetings/activity.js';
import type { WebhooksService } from './webhooks.service.js';

const MAX_BODY_BYTES = 1_048_576;

/** Reads the exact bytes of the body (the media server signs a hash of them). Stops buffering one byte past the limit. */
function readRaw(req: IncomingMessage): Promise<{ text: string | null; tooLarge: boolean }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (c: Buffer) => {
      if (tooLarge) return;
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        resolve({ text: null, tooLarge }); // answer 413 now; the server discards the rest once the response is sent
      } else chunks.push(c);
    });
    req.on('end', () => resolve({ text: tooLarge ? null : Buffer.concat(chunks).toString('utf8'), tooLarge }));
    req.on('error', reject);
    req.on('close', () => resolve({ text: null, tooLarge: true }));
  });
}

/**
 * Receives LiveKit webhooks (configure the media server to post to /v1/livekit/webhook). The request is accepted only
 * when its Authorization token is signed with our LiveKit API secret and carries the SHA-256 of the exact body.
 * Verified events are turned into the customer-facing webhook events and queued in the delivery outbox.
 */
// Exempt from the global per-IP ceiling: every event comes from the media server's single address; the signature check is the gate.
@SkipRateLimit()
@Controller('v1/livekit')
export class LivekitWebhookController {
  private readonly receiver: WebhookReceiver;
  private readonly verifier: TokenVerifier;

  constructor(
    @Inject(EXT_WEBHOOKS) private readonly hooks: WebhooksService,
    @Inject(EXT_CORE_CONFIG) cfg: Config,
    @Optional() @Inject(EXT_ACTIVITY) private readonly activity?: ActivityTracker,
  ) {
    this.receiver = new WebhookReceiver(cfg.LIVEKIT_API_KEY, cfg.LIVEKIT_API_SECRET);
    this.verifier = new TokenVerifier(cfg.LIVEKIT_API_KEY, cfg.LIVEKIT_API_SECRET);
  }

  @Post('webhook')
  @HttpCode(200)
  async receive(@Req() req: IncomingMessage, @Headers('authorization') auth: string | undefined) {
    // Check the token before touching the body so an anonymous caller cannot make us read anything; the body hash is checked below.
    try {
      if (!auth) throw new Error('missing token');
      await this.verifier.verify(auth);
    } catch {
      throw new HttpException('invalid signature', 401);
    }
    // Only this content type reaches us unparsed; a JSON body would already have been consumed by the body parser.
    if (!/^application\/webhook\+json\b/i.test(String(req.headers['content-type'] ?? ''))) throw new HttpException('content type must be application/webhook+json', 415);
    if (Number(req.headers['content-length']) > MAX_BODY_BYTES) throw new HttpException('payload too large', 413);
    const raw = await readRaw(req);
    if (raw.tooLarge || raw.text === null) throw new HttpException('payload too large', 413);
    let ev;
    try {
      ev = await this.receiver.receive(raw.text, auth);
    } catch {
      throw new HttpException('invalid signature', 401); // also covers a missing token and an unparsable body
    }
    await this.hooks.ingestMediaEvent({
      name: ev.event,
      id: ev.id,
      room: ev.room?.name ?? '',
      identity: ev.participant?.identity,
      participantName: ev.participant?.name,
      occurredAt: ev.createdAt ? new Date(Number(ev.createdAt) * 1000) : undefined,
    });
    await this.activity?.onEvent({
      name: ev.event,
      room: ev.room?.name ?? '',
      roomSid: ev.room?.sid,
      identity: ev.participant?.identity,
      at: ev.createdAt ? new Date(Number(ev.createdAt) * 1000) : undefined,
    });
    return { received: true };
  }
}
