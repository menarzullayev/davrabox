import { beforeEach, describe, expect, it } from 'vitest';
import { register } from 'prom-client';
import { FaceClient } from '../src/attendance/face-client.js';
import { alerterFromConfig, DEFAULT_THRESHOLDS, evaluate, p95, TelegramNotifier, ThresholdAlerter, type Notifier } from '../src/monitoring/alerter.js';
import { CheckinProbe, greyPng } from '../src/monitoring/checkin-probe.js';
import { faceReasonCode, recordCheckin, recordFace, recordHttp, refusalCodeOf, signals, SignalWindow, trackLivekit } from '../src/monitoring/signals.js';

function clock(start = Date.UTC(2026, 11, 22, 9, 0, 0)) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

async function metric(name: string): Promise<string> {
  return (await register.getSingleMetricAsString(name)) ?? '';
}

class Sink implements Notifier {
  sent: string[] = [];
  async send(text: string) {
    this.sent.push(text);
  }
}

describe('signal window', () => {
  it('sums the last N minutes and forgets older buckets', () => {
    const c = clock();
    const w = new SignalWindow(60, c.now);
    w.inc('a', 2);
    c.advance(5 * 60_000);
    w.inc('a');
    expect(w.count('a', 1)).toBe(1);
    expect(w.count('a', 10)).toBe(3);
    c.advance(61 * 60_000);
    w.inc('b');
    expect(w.count('a', 120)).toBe(0); // dropped after keepMinutes
  });

  it('groups by prefix and caps samples per minute', () => {
    const w = new SignalWindow();
    w.inc('x:refused:a', 2);
    w.inc('x:refused:b');
    expect(Object.fromEntries(w.countsByPrefix('x:refused:', 5))).toEqual({ a: 2, b: 1 });
    for (let i = 0; i < 600; i++) w.sample('lat', i);
    expect(w.samples('lat', 1)).toHaveLength(500);
  });
});

describe('recorders', () => {
  it('maps face reasons to bounded codes', () => {
    expect(faceReasonCode('frame2:pose_mismatch:left')).toBe('pose_mismatch');
    expect(faceReasonCode('frame0_frame1:duplicate')).toBe('duplicate');
    expect(faceReasonCode('front:antispoof')).toBe('antispoof');
    expect(faceReasonCode('frame1:no_match')).toBe('no_match');
    expect(faceReasonCode('<script>alert(1)</script>')).toBe('other');
  });

  it('records check-ins with bounded labels and keeps rate limits out of the failure rate', async () => {
    const w = new SignalWindow();
    recordCheckin('app', null, w);
    recordCheckin('app', 'face_mismatch', w);
    recordCheckin('kiosk', 'rate_limited', w);
    recordCheckin('app', 'somebody@example.com', w); // never a label
    expect(w.count('checkin:attempt', 5)).toBe(3);
    expect(w.count('checkin:ok', 5)).toBe(1);
    expect(w.count('checkin:refused:other', 5)).toBe(1);
    const m = await metric('davra_checkin_attempts_total');
    expect(m).toContain('source="app",outcome="refused",reason="face_mismatch"');
    expect(m).toContain('reason="other"');
    expect(m).not.toContain('example.com');
  });

  it('reads the refusal code of an error, anything else is "error"', () => {
    expect(refusalCodeOf({ extra: { code: 'outside_zone' } })).toBe('outside_zone');
    expect(refusalCodeOf(new Error('boom'))).toBe('error');
    expect(refusalCodeOf(null)).toBe('error');
  });

  it('counts 5xx and media server failures', async () => {
    const w = new SignalWindow();
    recordHttp(200, w);
    recordHttp(502, w);
    expect([w.count('http:total', 1), w.count('http:5xx', 1)]).toEqual([2, 1]);
    await expect(trackLivekit('create_room', Promise.reject(new Error('lk down')), w)).rejects.toThrow('lk down');
    expect(await trackLivekit('create_room', Promise.resolve(7), w)).toBe(7);
    expect(w.count('livekit:error:create_room', 1)).toBe(1);
    expect(await metric('davra_livekit_api_errors_total')).toContain('op="create_room"');
  });

  it('FaceClient records outcome, latency and reasons of every call', async () => {
    signals.reset();
    const answer = { decision: 'reject', match: true, score: 0.8, liveness: { active: false, reasons: ['frame1:pose_mismatch:left'] }, reasons: [] };
    const ok = new FaceClient('http://face', 'token-123', (async () => new Response(JSON.stringify(answer), { status: 200 })) as typeof fetch);
    await ok.verify({ frames: ['a', 'b'], challenge: ['front', 'left'], references: [[1]] });
    const down = new FaceClient('http://face', 'token-123', (async () => new Response('', { status: 500 })) as typeof fetch);
    await expect(down.verify({ frames: ['a', 'b'], challenge: ['front', 'left'], references: [[1]] })).rejects.toThrow();
    expect(signals.count('face:call:verify', 1)).toBe(2);
    expect(signals.count('face:error:verify', 1)).toBe(1);
    expect(signals.count('face:reason:pose_mismatch', 1)).toBe(1);
    expect(await metric('davra_face_reject_reasons_total')).toContain('op="verify",reason="pose_mismatch"');
    expect(await metric('davra_face_request_duration_seconds')).toContain('outcome="error"');
    signals.reset();
  });
});

describe('rules', () => {
  const fill = (w: SignalWindow, ok: number, refusals: Record<string, number>) => {
    for (let i = 0; i < ok; i++) recordCheckin('app', null, w);
    for (const [code, n] of Object.entries(refusals)) for (let i = 0; i < n; i++) recordCheckin('app', code, w);
  };

  it('is quiet on normal traffic', () => {
    const w = new SignalWindow();
    fill(w, 40, { face_mismatch: 3, outside_zone: 2, rate_limited: 20 });
    for (let i = 0; i < 40; i++) recordFace('verify', 'accept', 1.2, [], w);
    for (let i = 0; i < 500; i++) recordHttp(200, w);
    recordHttp(500, w);
    expect(evaluate(w)).toEqual([]);
  });

  it('needs a minimum number of attempts', () => {
    const w = new SignalWindow();
    fill(w, 1, { face_mismatch: 5 });
    expect(evaluate(w)).toEqual([]);
  });

  it('fires on low success and on one dominating reason', () => {
    const w = new SignalWindow();
    fill(w, 4, { outside_zone: 12 });
    const keys = evaluate(w).map((f) => f.key);
    expect(keys).toContain('checkin_success_low');
    expect(keys).toContain('checkin_reason:outside_zone');
  });

  it('fires critical on a few system refusals even without volume', () => {
    const w = new SignalWindow();
    fill(w, 0, { face_unavailable: 3 });
    expect(evaluate(w)).toEqual([expect.objectContaining({ key: 'checkin_system:face_unavailable', severity: 'critical' })]);
  });

  it("catches a pose bug like 2026-12-22's (pose_mismatch on most verifies)", () => {
    const w = new SignalWindow();
    for (let i = 0; i < 14; i++) recordFace('verify', 'reject', 1.5, ['frame1:pose_mismatch:right', 'frame2:pose_mismatch:left'], w);
    for (let i = 0; i < 6; i++) recordFace('verify', 'accept', 1.5, [], w);
    const f = evaluate(w).find((x) => x.key === 'face_pose_mismatch');
    expect(f?.severity).toBe('critical');
    expect(f?.text).toContain('14');
    expect(f?.text).toContain('70%');
  });

  it('fires on a missing anti-spoof model, face errors and slowness', () => {
    const w = new SignalWindow();
    recordFace('verify', 'reject', 0.3, ['antispoof_unavailable'], w);
    for (let i = 0; i < 3; i++) recordFace('identify', 'error', 15, [], w);
    for (let i = 0; i < 6; i++) recordFace('verify', 'accept', 9.5, [], w);
    const keys = evaluate(w).map((f) => f.key);
    expect(keys).toEqual(expect.arrayContaining(['face_antispoof_missing', 'face_errors', 'face_slow']));
  });

  it('fires on 5xx share and media server errors', () => {
    const w = new SignalWindow();
    for (let i = 0; i < 100; i++) recordHttp(200, w);
    for (let i = 0; i < 12; i++) recordHttp(503, w);
    for (let i = 0; i < 3; i++) void trackLivekit('create_room', Promise.reject(new Error('x')), w).catch(() => undefined);
    return Promise.resolve().then(() => {
      const keys = evaluate(w).map((f) => f.key);
      expect(keys).toEqual(expect.arrayContaining(['http_5xx', 'livekit_errors']));
    });
  });

  it('p95 is the nearest-rank value', () => {
    expect(p95([])).toBe(0);
    expect(p95(Array.from({ length: 20 }, (_, i) => i + 1))).toBe(19);
  });

  it('thresholds can be changed', () => {
    const w = new SignalWindow();
    fill(w, 8, { outside_zone: 2 });
    expect(evaluate(w, { ...DEFAULT_THRESHOLDS, checkinReasonShare: 0.1 }).map((f) => f.key)).toContain('checkin_reason:outside_zone');
  });
});

describe('alerter', () => {
  let c: ReturnType<typeof clock>;
  let w: SignalWindow;
  let sink: Sink;
  let a: ThresholdAlerter;
  beforeEach(() => {
    c = clock();
    w = new SignalWindow(60, c.now);
    sink = new Sink();
    a = new ThresholdAlerter(sink, w, { now: c.now, repeatMs: 60 * 60_000, log: () => undefined });
  });

  it('sends once when a rule starts, reminds hourly, and says when it is resolved', async () => {
    for (let i = 0; i < 3; i++) recordFace('verify', 'error', 15, [], w);
    expect(await a.tick()).toContain('🔴');
    expect(await a.tick()).toBeNull(); // no repeat within the hour
    for (let i = 0; i < 3; i++) recordFace('verify', 'error', 15, [], w);
    c.advance(5 * 60_000);
    expect(await a.tick()).toBeNull();
    // keep it firing past the repeat interval
    for (let m = 0; m < 12; m++) {
      c.advance(5 * 60_000);
      for (let i = 0; i < 3; i++) recordFace('verify', 'error', 15, [], w);
      await a.tick();
    }
    expect(sink.sent.some((s) => s.includes('Hali ham davom etyapti'))).toBe(true);
    c.advance(30 * 60_000);
    const resolved = await a.tick();
    expect(resolved).toContain('✅ Tiklandi');
    expect(sink.sent[0]).toMatch(/^SamMeet — ogohlantirish/);
  });

  it('works without a notifier (log only)', async () => {
    const lines: string[] = [];
    const quiet = new ThresholdAlerter(null, w, { now: c.now, log: (l) => lines.push(l) });
    for (let i = 0; i < 3; i++) recordCheckin('app', 'storage_unavailable', w);
    expect(await quiet.tick()).toContain('MinIO');
    expect(JSON.parse(lines[0]!)).toMatchObject({ msg: 'alert', state: 'firing', key: 'checkin_system:storage_unavailable' });
  });
});

describe('telegram', () => {
  it('posts sendMessage with the chat id and never logs the token', async () => {
    const calls: Array<{ url: string; body: any }> = [];
    const logs: string[] = [];
    const ok = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response('{"ok":true}', { status: 200 });
    }) as unknown as typeof fetch;
    await new TelegramNotifier('123456:secret-token-value', '-100777', ok, (l) => logs.push(l)).send('salom');
    expect(calls[0]!.url).toBe('https://api.telegram.org/bot123456:secret-token-value/sendMessage');
    expect(calls[0]!.body).toMatchObject({ chat_id: '-100777', text: 'salom' });

    const bad = (async () => new Response('{"ok":false}', { status: 401 })) as unknown as typeof fetch;
    await new TelegramNotifier('123456:secret-token-value', '-100777', bad, (l) => logs.push(l)).send('x');
    const boom = (async () => {
      throw new Error('network 123456:secret-token-value');
    }) as unknown as typeof fetch;
    await new TelegramNotifier('123456:secret-token-value', '-100777', boom, (l) => logs.push(l)).send('x');
    expect(logs).toHaveLength(2);
    expect(logs.join('\n')).not.toContain('secret-token-value');
  });

  it('config: both values and a well-formed token are needed; a bad value never throws', () => {
    const logs: string[] = [];
    const token = `123456789:${'A'.repeat(35)}`;
    expect(alerterFromConfig({}, fetch, (l) => logs.push(l)).telegram).toBe(false);
    expect(logs).toHaveLength(0);
    expect(alerterFromConfig({ TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: '-1001234' }, fetch, (l) => logs.push(l)).telegram).toBe(true);
    expect(alerterFromConfig({ TELEGRAM_BOT_TOKEN: 'nonsense', TELEGRAM_CHAT_ID: '-1001234' }, fetch, (l) => logs.push(l)).telegram).toBe(false);
    expect(logs.join('')).toContain('alert_telegram_config_invalid');
    expect(logs.join('')).not.toContain('nonsense');
  });
});

describe('synthetic check-in probe', () => {
  const fakePool = (fail = false) => {
    const queries: string[] = [];
    const client = {
      query: async (q: string) => {
        queries.push(q);
        if (fail && q.startsWith('SELECT count')) throw new Error('db down');
        return { rows: [] };
      },
      release: () => undefined,
    };
    return { pool: { connect: async () => client } as any, queries };
  };
  const face = (answer: (i?: any) => Promise<any>) => ({ configured: true, verify: answer });
  const noFace = { decision: 'reject', match: false, score: 0, liveness: { active: false, reasons: [] }, reasons: ['frame0:no_face', 'frame1:no_face'] };
  const TOKEN = 'p'.repeat(32);

  it('builds a valid PNG', () => {
    const png = greyPng(16, 128);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(16);
  });

  it('is off without a token and checks the bearer token', () => {
    const { pool } = fakePool();
    expect(new CheckinProbe(pool, face(async () => noFace), true, undefined).authorized(`Bearer ${TOKEN}`)).toBe(false);
    expect(new CheckinProbe(pool, face(async () => noFace), true, 'short').enabled).toBe(false);
    const p = new CheckinProbe(pool, face(async () => noFace), true, TOKEN);
    expect(p.authorized(`Bearer ${TOKEN}`)).toBe(true);
    expect(p.authorized(`Bearer ${TOKEN}x`)).toBe(false);
    expect(p.authorized(undefined)).toBe(false);
  });

  it('ok when the database answers read-only and the face service detects (no face in a grey picture)', async () => {
    const { pool, queries } = fakePool();
    let sent: any;
    const p = new CheckinProbe(pool, face(async (i: any) => ((sent = i), noFace)), true, TOKEN);
    const r = await p.run();
    expect(r).toMatchObject({ status: 'ok', db: true, face: true, faceState: 'detects', storage: true });
    expect(queries).toContain('SET TRANSACTION READ ONLY');
    expect(queries.some((q) => /insert|update|delete/i.test(q))).toBe(false);
    expect(sent.challenge).toEqual(['front', 'left']);
    expect(sent.frames).toHaveLength(2);
  });

  it('fails on a missing anti-spoof model, a face error, a database error or no storage', async () => {
    const spoof = await new CheckinProbe(fakePool().pool, face(async () => ({ ...noFace, reasons: ['antispoof_unavailable'] })), true, TOKEN).run();
    expect(spoof).toMatchObject({ status: 'fail', face: false, faceState: 'antispoof_missing' });
    const err = await new CheckinProbe(fakePool().pool, face(async () => Promise.reject(new Error('x'))), true, TOKEN).run();
    expect(err).toMatchObject({ status: 'fail', faceState: 'error' });
    const db = await new CheckinProbe(fakePool(true).pool, face(async () => noFace), true, TOKEN).run();
    expect(db).toMatchObject({ status: 'fail', db: false, face: true });
    const st = await new CheckinProbe(fakePool().pool, face(async () => noFace), false, TOKEN).run();
    expect(st).toMatchObject({ status: 'fail', storage: false });
  });

  it('runs at most once per cache period', async () => {
    let n = 0;
    const c = clock();
    const p = new CheckinProbe(fakePool().pool, face(async () => (n++, noFace)), true, TOKEN, 30_000, c.now);
    await p.run();
    await p.run();
    c.advance(31_000);
    await p.run();
    expect(n).toBe(2);
  });
});
