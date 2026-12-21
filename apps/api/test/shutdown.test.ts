import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
import { Controller, Get, Inject, Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Pool } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { createPool, ManagedPool } from '../src/db/pool.js';
import { loadConfig } from '../src/config.js';
import { installGracefulShutdown } from '../src/shutdown.js';
import { AppModule } from '../src/app.module.js';

// What a SIGTERM does is: Nest's shutdown hook calls app.close(). That must (1) let the request that is already being
// served finish, (2) refuse new connections, (3) close every pool so Postgres sees the connections go. The real SIGTERM
// on the real container image is checked by scripts/check-graceful-shutdown.sh (Windows cannot deliver SIGTERM to a
// node process, so it cannot be done in this suite).
const cfg = loadConfig();
const adminUrl = process.env.MIGRATE_DATABASE_URL;
if (!adminUrl) throw new Error('MIGRATE_DATABASE_URL is required for tests');
const owner = new Pool({ connectionString: adminUrl, max: 1 });
afterAll(() => owner.end());

const connectionsOf = async (appName: string): Promise<number> =>
  Number((await owner.query('SELECT count(*) AS n FROM pg_stat_activity WHERE application_name = $1', [appName])).rows[0].n);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('graceful shutdown', () => {
  it('app.close() lets an in-flight request finish, refuses new ones and closes the pool', async () => {
    const appName = `shutdown-${randomBytes(4).toString('hex')}`;
    process.env['PGAPPNAME'] = appName;
    const pool = createPool(cfg.DATABASE_URL, 3);
    delete process.env['PGAPPNAME'];
    const started: { at: number }[] = [];

    @Controller()
    class SlowController {
      constructor(@Inject('POOL') private readonly p: Pool) {}
      @Get('slow')
      async slow() {
        started.push({ at: Date.now() });
        await this.p.query('SELECT pg_sleep(1.0)'); // a request that is mid-query when the signal arrives
        return { done: true };
      }
    }
    @Module({ controllers: [SlowController], providers: [{ provide: 'POOL', useValue: pool }] })
    class M {}

    const app: INestApplication = await NestFactory.create(M, { logger: false });
    await app.listen(0, '127.0.0.1');
    const port = (app.getHttpServer().address() as { port: number }).port;

    const inflight = fetch(`http://127.0.0.1:${port}/slow`).then(async (r) => ({ status: r.status, body: await r.json() }));
    while (started.length === 0) await sleep(10);
    // The handler starts before its pool connection is open: wait (bounded) until Postgres sees the request's connection.
    for (let i = 0; i < 50 && (await connectionsOf(appName)) === 0; i++) await sleep(20);
    expect(await connectionsOf(appName)).toBeGreaterThan(0);

    const closing = app.close(); // the SIGTERM path
    await sleep(100);
    // new connections are refused while the old request is still running
    await expect(fetch(`http://127.0.0.1:${port}/slow`, { signal: AbortSignal.timeout(1000) })).rejects.toBeDefined();

    expect(await inflight).toEqual({ status: 200, body: { done: true } }); // drained, not cut off
    await closing;
    expect(pool.ended).toBe(true);
    await sleep(200);
    expect(await connectionsOf(appName)).toBe(0); // Postgres no longer sees the connections
  }, 20_000);

  it('the real AppModule closes all of its pools (app, external API, sign-up) on shutdown', async () => {
    const appName = `shutdown-app-${randomBytes(4).toString('hex')}`;
    process.env['PGAPPNAME'] = appName;
    process.env['SIGNUP_BACKGROUND_JOBS'] = '0';
    const app = await NestFactory.create(AppModule, { logger: false });
    await app.listen(0, '127.0.0.1');
    const port = (app.getHttpServer().address() as { port: number }).port;
    // touch each pool so a connection really exists: readiness uses the main pool; the trial status and sign-up use theirs
    const rr = await fetch(`http://127.0.0.1:${port}/readyz`);
    expect([200, 503]).toContain(rr.status);
    expect(await connectionsOf(appName)).toBeGreaterThan(0);

    await app.close();
    await sleep(300);
    expect(await connectionsOf(appName)).toBe(0);
    delete process.env['PGAPPNAME'];
    delete process.env['SIGNUP_BACKGROUND_JOBS'];
  }, 30_000);

  it('ManagedPool ends once and tolerates a second end', async () => {
    const pool = createPool(cfg.DATABASE_URL, 1);
    expect(pool).toBeInstanceOf(ManagedPool);
    await pool.query('SELECT 1');
    await pool.onApplicationShutdown();
    await pool.onApplicationShutdown(); // idempotent: does not throw "end called more than once"
    expect(pool.ended).toBe(true);
  });
});

describe('installGracefulShutdown', () => {
  const setup = (close: () => Promise<void>, limitMs = 150) => {
    const handlers = new Map<string, () => void>();
    const exits: number[] = [];
    const logs: string[] = [];
    const proc = { once: (sig: string, fn: () => void) => void handlers.set(sig, fn), exit: (c: number) => void exits.push(c) };
    let closes = 0;
    installGracefulShutdown({ close: () => { closes++; return close(); } }, proc as never, limitMs, (m) => logs.push(m));
    return { handlers, exits, logs, closes: () => closes };
  };

  it('does nothing until a signal; then closes the app once and exits 0 (explicitly: PID 1 ignores a re-raised signal)', async () => {
    const t = setup(async () => { await sleep(20); });
    await sleep(50);
    expect(t.exits).toEqual([]);
    t.handlers.get('SIGTERM')!();
    t.handlers.get('SIGINT')!(); // a second signal during the drain does not start a second close
    await sleep(80);
    expect(t.closes()).toBe(1);
    expect(t.exits).toEqual([0]);
  });

  it('exits 1 when close() fails', async () => {
    const t = setup(async () => { throw new Error('pool.end failed'); });
    t.handlers.get('SIGTERM')!();
    await sleep(50);
    expect(t.exits).toEqual([1]);
    expect(t.logs.join(' ')).toMatch(/pool\.end failed/);
  });

  it('force-exits with code 1 when the drain takes longer than the limit', async () => {
    const t = setup(() => new Promise(() => undefined), 120);
    t.handlers.get('SIGTERM')!();
    await sleep(60);
    expect(t.exits).toEqual([]);
    await sleep(120);
    expect(t.exits).toEqual([1]);
    expect(t.logs.join(' ')).toMatch(/forcing exit/);
  });
});
