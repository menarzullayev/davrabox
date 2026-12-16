import type { AuthedUser } from '../src/auth/auth.guard.js';
import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { AuthGuard, POOL, VERIFIER } from '../src/auth/auth.guard.js';
import { RECORDING, RecordingController } from '../src/recording/recording.controller.js';
import { RecordingService } from '../src/recording/recording.service.js';
import { platformWrapper } from '../src/files/crypto.js';
import { MemStore, seedRecording } from './legacy-recording.js';
import { loadConfig } from '../src/config.js';
import { MeetingsService } from '../src/meetings/meetings.service.js';

// The HTTP layer: routes, status codes, the download stream and headers. Auth is a fake verifier (tokens "tok-<sub>").
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL!;
const pool = new Pool({ connectionString: cfg.DATABASE_URL, max: 4 });
const admin = new Pool({ connectionString: adminUrl, max: 2 });
const sfx = Math.random().toString(36).slice(2, 8);
const slug = `rech-${sfx}`;
const PLAIN = Buffer.concat([Buffer.from('HTTP-MP4-'), randomBytes(2000)]);

const master = randomBytes(32);
const store = new MemStore();
const svc = new RecordingService(pool, { store, master });

const subs: Record<string, { email: string; role: 'org_admin' | 'member' }> = {
  [`host-${sfx}`]: { email: `host-${sfx}@t.local`, role: 'member' },
  [`mem-${sfx}`]: { email: `mem-${sfx}@t.local`, role: 'member' },
};

@Module({
  controllers: [RecordingController],
  providers: [
    { provide: POOL, useValue: pool },
    {
      provide: VERIFIER,
      useValue: async (t: string) => {
        const sub = t.replace(/^tok-/, '');
        const s = subs[sub];
        if (!s) throw new Error('bad token');
        return { sub, email: s.email, name: sub, orgSlug: slug, role: s.role };
      },
    },
    { provide: RECORDING, useValue: svc },
    AuthGuard,
  ],
})
class TestModule {}

let app: INestApplication;
let base = '';
const call = (path: string, who: string | null, method = 'GET') =>
  fetch(base + path, { method, headers: who ? { authorization: `Bearer tok-${who}-${sfx}` } : {} });

let code = '';
let meetingId = '';
let hostUser: AuthedUser;
beforeAll(async () => {
  app = await NestFactory.create(TestModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const host = await pool.query('SELECT org_id, user_id FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, `host-${sfx}`, `host-${sfx}@t.local`, 'host', 'member']);
  await pool.query('SELECT 1 FROM provision_user($1,$2,$3,$4,$5,$6)', [slug, slug, `mem-${sfx}`, `mem-${sfx}@t.local`, 'mem', 'member']);
  hostUser = { sub: 'h', email: 'h', name: 'h', orgSlug: slug, role: 'member', orgId: host.rows[0].org_id, userId: host.rows[0].user_id };
  const m = await new MeetingsService(pool, cfg).create(hostUser, { title: 'HTTP' });
  code = m.code;
  meetingId = m.id;
});
afterAll(async () => {
  await app.close();
  await admin.query('DELETE FROM organizations WHERE slug = $1', [slug]);
  await pool.end();
  await admin.end();
});

describe('recording HTTP', () => {
  it('every route needs a bearer token', async () => {
    for (const [path, method] of [[`/v1/meetings/${code}/recording/start`, 'POST'], [`/v1/meetings/${code}/recording/stop`, 'POST'], [`/v1/meetings/${code}/recordings`, 'GET'], ['/v1/recordings/00000000-0000-0000-0000-000000000000/download', 'GET']] as const) {
      expect((await call(path, null, method)).status).toBe(401);
    }
  });

  it('a member gets 403 on the list; the body leaks no stack', async () => {
    const list = await call(`/v1/meetings/${code}/recordings`, 'mem');
    expect(list.status).toBe(403);
    expect(await list.text()).not.toMatch(/at .*\.ts|node_modules/);
  });

  it('server recording is gone: start and stop answer 410 with a clear code for everyone', async () => {
    for (const who of ['host', 'mem']) {
      for (const op of ['start', 'stop']) {
        const r = await call(`/v1/meetings/${code}/recording/${op}`, who, 'POST');
        expect(r.status).toBe(410);
        expect(((await r.json()) as { code: string }).code).toBe('server_recording_removed');
      }
    }
    expect((await call(`/v1/meetings/${code}/recording`, 'host')).status).toBe(404); // the old status route is gone
  });

  it('a recording stored before the switch downloads as an attachment with the original bytes, and can be deleted', async () => {
    const { id } = await seedRecording(admin, store, platformWrapper(master), { orgId: hostUser.orgId, meetingId, startedBy: hostUser.userId, plain: PLAIN });
    expect((await call('/v1/recordings', 'host')).status).toBe(200);
    const dl = await call(`/v1/recordings/${id}/download`, 'host');
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-disposition')).toMatch(/^attachment; filename=".*\.mp4"/);
    expect(dl.headers.get('x-content-type-options')).toBe('nosniff');
    expect(dl.headers.get('cache-control')).toMatch(/no-store/);
    expect(Buffer.from(await dl.arrayBuffer()).equals(PLAIN)).toBe(true);
    expect((await call(`/v1/recordings/${id}/download`, 'mem')).status).toBe(403);
    expect((await call(`/v1/recordings/${id}`, 'mem', 'DELETE')).status).toBe(403);
    expect((await call(`/v1/recordings/${id}`, 'host', 'DELETE')).status).toBe(200);
    expect((await call(`/v1/recordings/${id}/download`, 'host')).status).toBe(404);
  });
});
