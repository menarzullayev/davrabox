import 'reflect-metadata';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { createRawLog, MAX_EVENTS } from '../src/observability/rawlog.js';

const TOKEN = 'T'.repeat(32);
const dirs: string[] = [];
function fresh(env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'rawlog-'));
  dirs.push(dir);
  return { dir, log: createRawLog({ RAWLOG_TOKEN: TOKEN, RAWLOG_DIR: dir, ...env } as NodeJS.ProcessEnv, () => new Date('2026-12-02T10:00:00Z')) };
}
const lines = (dir: string) => readdirSync(dir).flatMap((f) => readFileSync(join(dir, f), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>));
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('rawlog (service)', () => {
  it('is disabled without a token or with a short one, and writes nothing', () => {
    for (const env of [{ RAWLOG_TOKEN: '' }, { RAWLOG_TOKEN: 'short' }]) {
      const { dir, log } = fresh(env);
      expect(log.enabled).toBe(false);
      expect(log.ingest({ token: 'short', events: [{ k: 'tap' }] }).status).toBe('disabled');
      log.api('{"msg":"request"}');
      expect(readdirSync(dir)).toEqual([]);
    }
  });

  it('rejects a wrong or missing token and a malformed batch (negative tests)', () => {
    const { dir, log } = fresh();
    expect(log.ingest({ token: 'x'.repeat(32), events: [{ k: 'tap' }] }).status).toBe('forbidden');
    expect(log.ingest({ events: [{ k: 'tap' }] }).status).toBe('forbidden');
    expect(log.ingest(null).status).toBe('bad');
    expect(log.ingest({ token: TOKEN, events: [] }).status).toBe('bad');
    expect(log.ingest({ token: TOKEN, events: 'x' }).status).toBe('bad');
    expect(log.ingest({ token: TOKEN, events: Array.from({ length: MAX_EVENTS + 1 }, () => ({ k: 'tap' })) }).status).toBe('bad');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('writes device events and api lines to one JSONL file with the device label, and keeps only objects', () => {
    const { dir, log } = fresh();
    const r = log.ingest({ token: TOKEN, dev: 'iphone 15!', sid: 'ab12', events: [{ k: 'net', rid: 'ab12-1', status: 200 }, 'junk', null, { k: 'tap', tag: 'button' }] });
    expect(r).toEqual({ status: 'ok', written: 2 });
    log.api('{"msg":"request","requestId":"ab12-1","status":200}');
    const out = lines(dir);
    expect(out).toHaveLength(3);
    expect(out[0]).toMatchObject({ src: 'device', dev: 'iphone15', sid: 'ab12', k: 'net', rid: 'ab12-1' });
    expect(out[2]).toMatchObject({ src: 'api', requestId: 'ab12-1' });
    expect(readdirSync(dir)).toEqual(['rawlog-2026-12-02.jsonl']);
  });

  it('redacts secrets and truncates long strings inside events', () => {
    const { dir, log } = fresh();
    log.ingest({ token: TOKEN, events: [{ k: 'console', msg: 'Bearer abc.def.ghi password=hunter2 eyJhbGciOi.eyJzdWIiOi.sig', big: 'z'.repeat(5000) }] });
    const e = lines(dir)[0]!;
    const text = JSON.stringify(e);
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('abc.def.ghi');
    expect(text).not.toContain('eyJhbGciOi');
    expect(String(e.big).length).toBeLessThan(1100);
    expect(JSON.stringify(e)).not.toContain(TOKEN);
  });
});

describe('rawlog (HTTP)', () => {
  let app: INestApplication;
  let url: string;
  const dir = mkdtempSync(join(tmpdir(), 'rawlog-http-'));
  dirs.push(dir);

  beforeAll(async () => {
    vi.resetModules();
    process.env.RAWLOG_TOKEN = TOKEN;
    process.env.RAWLOG_DIR = dir;
    const { RawLogController } = await import('../src/observability/rawlog.controller.js');
    @Module({ controllers: [RawLogController] })
    class M {}
    app = await NestFactory.create(M, { logger: false });
    await app.listen(0);
    url = `${await app.getUrl()}/v1/rawlog`;
  });
  afterAll(async () => {
    await app.close();
    delete process.env.RAWLOG_TOKEN;
    delete process.env.RAWLOG_DIR;
  });
  const post = (b: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });

  it('204 for a valid batch, 403 wrong token, 400 empty batch', async () => {
    expect((await post({ token: TOKEN, dev: 'pc', events: [{ k: 'tap' }] })).status).toBe(204);
    expect((await post({ token: 'x'.repeat(32), events: [{ k: 'tap' }] })).status).toBe(403);
    expect((await post({ token: TOKEN, events: [] })).status).toBe(400);
    expect(lines(dir)).toHaveLength(1);
  });
});
