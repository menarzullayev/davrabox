import 'reflect-metadata';
import type net from 'node:net';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db/pool.js';
import { CHECKIN_PROBE, CheckinProbe } from '../src/monitoring/checkin-probe.js';
import { CheckinProbeController } from '../src/monitoring/checkin-probe.controller.js';

// GET /health/checkin over HTTP against the real database (migrated schema, row-level security): the probe's read-only
// transaction must work there and must not write anything.
const cfg = loadConfig();
const pool = createPool(cfg.DATABASE_URL, 2);
const TOKEN = 'synthetic-probe-token-for-tests-0123456789';
const noFace = { decision: 'reject' as const, match: false, score: 0, liveness: { active: false, reasons: [] }, reasons: ['frame0:no_face', 'frame1:no_face'] };
let faceUp = true;
const faces = { configured: true, verify: async () => (faceUp ? noFace : Promise.reject(new Error('down'))) };

let app: INestApplication;
let base = '';
beforeAll(async () => {
  @Module({ controllers: [CheckinProbeController], providers: [{ provide: CHECKIN_PROBE, useValue: new CheckinProbe(pool as never, faces, true, TOKEN, 0) }] })
  class M {}
  app = await NestFactory.create(M, { logger: false });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as net.AddressInfo).port}`;
});
afterAll(async () => {
  await app?.close();
  await pool.end();
});

describe('GET /health/checkin', () => {
  it('is 404 without the token or with a wrong one', async () => {
    expect((await fetch(`${base}/health/checkin`)).status).toBe(404);
    expect((await fetch(`${base}/health/checkin`, { headers: { Authorization: 'Bearer nope' } })).status).toBe(404);
  });

  it('answers 200 with booleans only against the real database, and writes nothing', async () => {
    const before = (await pool.query('SELECT (SELECT count(*) FROM attendance_checkins) + (SELECT count(*) FROM audit_log) AS n')).rows[0].n;
    const r = await fetch(`${base}/health/checkin`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(await r.json()).toMatchObject({ status: 'ok', db: true, face: true, faceState: 'detects', storage: true });
    const after = (await pool.query('SELECT (SELECT count(*) FROM attendance_checkins) + (SELECT count(*) FROM audit_log) AS n')).rows[0].n;
    expect(after).toBe(before);
  });

  it('answers 503 when the face service is down', async () => {
    faceUp = false;
    const r = await fetch(`${base}/health/checkin`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(r.status).toBe(503);
    expect(await r.json()).toMatchObject({ status: 'fail', db: true, face: false, faceState: 'error' });
    faceUp = true;
  });
});
