// Runs deploy/prod/monitoring/watchdog.sh (the host watchdog, docs/monitoring.md) with a fake `docker`, a fake /proc and a
// temporary state folder, in DRY_RUN mode (messages are printed instead of sent), and checks what it would send.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const script = resolve(here, '../deploy/prod/monitoring/watchdog.sh');
const isWin = process.platform === 'win32' && !process.env.FORCE_BASH_TESTS;

let dir;
let state;
let bin;
let proc;
const T0 = 1_766_400_000; // fixed clock

function setDocker(ps, restarts = {}) {
  writeFileSync(join(dir, 'ps.txt'), ps.join('\n') + '\n');
  writeFileSync(join(dir, 'restarts.txt'), Object.entries(restarts).map(([n, c]) => `${n} ${c}`).join('\n') + '\n');
}

function setProc({ totalKb = 4_000_000, availKb = 2_000_000, load = '0.50', cpus = 2 } = {}) {
  writeFileSync(join(proc, 'meminfo'), `MemTotal:       ${totalKb} kB\nMemFree:        1000 kB\nMemAvailable:   ${availKb} kB\n`);
  writeFileSync(join(proc, 'loadavg'), `${load} 0.40 0.30 1/200 12345\n`);
  writeFileSync(join(proc, 'cpuinfo'), Array.from({ length: cpus }, (_, i) => `processor\t: ${i}\n`).join('\n'));
}

function run(env = {}, args = []) {
  const r = spawnSync('bash', [script, ...args], {
    encoding: 'utf8',
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      CONFIG_FILE: '/nonexistent',
      DRY_RUN: '1',
      STATE_DIR: state,
      PROC_DIR: proc,
      FAKE_DIR: dir,
      EXPECTED_SERVICES: 'api face postgres',
      CHECKS: 'containers memory cpu',
      NOW: String(T0),
      ...env,
    },
  });
  if (r.status !== 0) throw new Error(`exit ${r.status}: ${r.stderr}`);
  return r.stdout;
}

const up = (svc, status = 'Up 3 hours (healthy)') => `${svc}|running|${status}|davrabox-${svc}-1`;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'watchdog-'));
  state = join(dir, 'state');
  bin = join(dir, 'bin');
  proc = join(dir, 'proc');
  for (const d of [state, bin, proc]) mkdirSync(d);
  // Fake docker: `docker ps ...` prints ps.txt, `docker inspect -f ... NAME` prints that container's restart count.
  writeFileSync(
    join(bin, 'docker'),
    `#!/usr/bin/env bash
case "$1" in
  ps) [ -f "$FAKE_DIR/docker-down" ] && exit 1; cat "$FAKE_DIR/ps.txt" ;;
  exec) cat "$FAKE_DIR/virusdb.txt" 2>/dev/null ;;
  inspect) n="\${@: -1}"; awk -v n="$n" '$1 == n { print $2; found=1 } END { if (!found) print 0 }' "$FAKE_DIR/restarts.txt" ;;
esac
`,
  );
  chmodSync(join(bin, 'docker'), 0o755);
  setProc();
  setDocker([up('api'), up('face'), up('postgres')]);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// Git Bash on Windows starts processes slowly: generous timeout.
describe.skipIf(isWin)('host watchdog', { timeout: 60_000 }, () => {
  it('keeps an open container alert while Docker does not answer', () => {
    setDocker([up('api'), up('face', 'Up 3 hours (unhealthy)'), up('postgres')]);
    expect(run()).toContain('face');
    writeFileSync(join(dir, 'docker-down'), '');
    const out = run({ NOW: String(T0 + 60) });
    expect(out).toContain('Docker javob bermayapti');
    expect(out).not.toContain('Tiklandi');
  });

  it('is silent when everything is fine', () => {
    expect(run()).toBe('');
  });

  it('reports a stopped, a missing and an unhealthy container once, then resolves', () => {
    setDocker([`api|exited|Exited (1) 2 minutes ago|davrabox-api-1`, up('face', 'Up 5 minutes (unhealthy)')]);
    const out = run();
    expect(out).toContain('SamMeet — server');
    expect(out).toContain('"api" ishlamayapti (holati: exited)');
    expect(out).toContain('"face" ishlayapti, lekin');
    expect(out).toContain('"postgres" topilmadi');
    expect(run({ NOW: String(T0 + 60) })).toBe(''); // no repeat a minute later
    expect(run({ NOW: String(T0 + 6 * 3600 + 60) })).toContain('Hali ham davom etyapti'); // reminder after REMIND_MIN
    setDocker([up('api'), up('face'), up('postgres')]);
    const fixed = run({ NOW: String(T0 + 7 * 3600) });
    expect(fixed.match(/✅ Tiklandi/g)).toHaveLength(3);
    expect(readdirSync(state).filter((f) => f.startsWith('alert.'))).toEqual([]);
  });

  it('detects a restart loop', () => {
    setDocker([up('api'), up('face'), up('postgres')], { 'davrabox-api-1': 5 });
    expect(run()).toBe('');
    setDocker([up('api'), up('face'), up('postgres')], { 'davrabox-api-1': 6 });
    expect(run({ NOW: String(T0 + 120) })).toBe(''); // one restart is not a loop
    setDocker([up('api'), up('face'), up('postgres')], { 'davrabox-api-1': 9 });
    expect(run({ NOW: String(T0 + 300) })).toContain('"api" qayta-qayta ishga tushyapti');
  });

  it('says when docker itself does not answer', () => {
    writeFileSync(join(dir, 'docker-down'), '');
    expect(run()).toContain('Docker javob bermayapti');
  });

  it('needs several bad minutes for memory and CPU', () => {
    setProc({ totalKb: 4_000_000, availKb: 200_000, load: '9.00', cpus: 2 });
    expect(run({ NOW: String(T0) })).toBe('');
    expect(run({ NOW: String(T0 + 60) })).toBe('');
    const third = run({ NOW: String(T0 + 120) });
    expect(third).toContain('RAM');
    expect(third).toContain('95% band');
    expect(run({ NOW: String(T0 + 180) })).toBe('');
    expect(run({ NOW: String(T0 + 240) })).toContain('CPU');
  });

  it('checks disk use against the threshold', () => {
    const out = run({ CHECKS: 'disk', DISK_PATHS: '/', DISK_PCT: '0' });
    expect(out).toMatch(/Disk to‘lyapti: \/ \d+% band/);
  });

  it('reports an old or missing backup', () => {
    const b = join(dir, 'backups');
    mkdirSync(b);
    const env = { CHECKS: 'backup', BACKUP_DIR: b, BACKUP_METRICS_FILE: join(dir, 'none.prom') };
    expect(run(env)).toContain("papkasi bo‘sh");
    const f = join(b, 'davrabox-2026-12-20.tar');
    writeFileSync(f, 'x');
    const old = T0 - 30 * 3600;
    utimesSync(f, old, old);
    const stale = run({ ...env, NOW: String(T0 + 60) });
    expect(stale).toContain('Oxirgi zaxira nusxa (backup) 30 soat oldin');
    expect(stale).toContain('✅ Tiklandi'); // "empty" is over
    utimesSync(f, T0, T0);
    const fresh = run({ ...env, NOW: String(T0 + 120) });
    expect(fresh.match(/✅ Tiklandi/g)).toHaveLength(1); // the "empty" alert was resolved by the first file
    expect(run({ ...env, NOW: String(T0 + 180) })).toBe('');
  });

  it("reads the backup's metrics file (failed run, last success age, never succeeded)", () => {
    const m = join(dir, 'davrabox_backup.prom');
    const env = { CHECKS: 'backup', BACKUP_METRICS_FILE: m, BACKUP_DIR: join(dir, 'nowhere') };
    writeFileSync(m, `# HELP x\ndavrabox_backup_last_status 1\ndavrabox_backup_last_success_timestamp_seconds ${T0 - 3600}\n`);
    expect(run(env)).toBe('');
    writeFileSync(m, `davrabox_backup_last_status 0\ndavrabox_backup_last_success_timestamp_seconds ${T0 - 30 * 3600}.5\n`);
    const out = run({ ...env, NOW: String(T0 + 60) });
    expect(out).toContain('xato bilan tugadi');
    expect(out).toContain('30 soat oldin');
    writeFileSync(m, 'davrabox_backup_last_status 1\ndavrabox_backup_last_success_timestamp_seconds 0\n');
    expect(run({ ...env, NOW: String(T0 + 120) })).toContain('Hali bitta ham muvaffaqiyatli');
  });

  it('reports a host service (the tunnel) that is not active', () => {
    writeFileSync(join(bin, 'systemctl'), `#!/usr/bin/env bash\n[ -f "$FAKE_DIR/tunnel-up" ] && echo active || echo failed\n`);
    chmodSync(join(bin, 'systemctl'), 0o755);
    expect(run({ CHECKS: 'units', SYSTEMD_UNITS: 'cloudflared-sammeet.service' })).toContain('"cloudflared-sammeet.service" ishlamayapti (holati: failed)');
    writeFileSync(join(dir, 'tunnel-up'), '');
    expect(run({ CHECKS: 'units', SYSTEMD_UNITS: 'cloudflared-sammeet.service', NOW: String(T0 + 60) })).toContain('✅ Tiklandi');
  });

  it('reports virus definitions that stopped updating, and is silent while they are fresh', () => {
    writeFileSync(join(dir, 'virusdb.txt'), `${T0 - 40 * 86_400}\n${T0 - 86_400}\n`);
    expect(run({ CHECKS: 'antivirus' })).toBe('');
    writeFileSync(join(dir, 'virusdb.txt'), `${T0 - 5 * 86_400}\n`);
    expect(run({ CHECKS: 'antivirus' })).toContain('Antivirus bazasi 5 kundan beri yangilanmagan');
  });

  it('has notify, backup-failed and test commands', () => {
    expect(run({}, ['notify', 'Zaxira nusxa xato'])).toContain('Zaxira nusxa xato');
    expect(run({ BACKUP_STAGE: 'offsite', BACKUP_MESSAGE: 'restic: repository not found' }, ['backup-failed'])).toMatch(/Bosqich: offsite\. restic: repository not found/);
    expect(run({}, ['test'])).toContain('Sinov xabari');
  });

  // Fake curl: the site answers $FAKE_DIR/site (default 200), Telegram answers $FAKE_DIR/tg (default 200); pings and texts are logged.
  const fakeCurl = () => {
    writeFileSync(
      join(bin, 'curl'),
      `#!/usr/bin/env bash
case "$*" in
  *'-K -'*) cfg=$(cat); case "$cfg" in
    *api.telegram.org*) printf '%s\\n' "$*" >>"$FAKE_DIR/sent.log"; cat "$FAKE_DIR/tg" 2>/dev/null || printf 200 ;;
    *) printf '%s\\n' "$cfg" >>"$FAKE_DIR/pings.log" ;;
  esac ;;
  *) cat "$FAKE_DIR/site" 2>/dev/null || printf 200 ;;
esac
`,
    );
    chmodSync(join(bin, 'curl'), 0o755);
  };
  const log = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '');

  it('reports a site that does not open from the internet after three bad minutes, then the recovery', () => {
    fakeCurl();
    const at = (min) => run({ CHECKS: 'site', SITE_URLS: 'https://site.test/', NOW: String(T0 + min * 60) });
    expect(at(0)).toBe('');
    writeFileSync(join(dir, 'site'), '502');
    expect(at(1) + at(2)).toBe('');
    expect(at(3)).toContain('Sayt internet orqali ochilmayapti, 3+ daqiqa: https://site.test/ (HTTP 502)');
    expect(at(4)).toBe('');
    writeFileSync(join(dir, 'site'), '200');
    expect(at(5)).toContain('✅ Tiklandi');
    writeFileSync(join(dir, 'site'), '000');
    expect(at(6) + at(7)).toBe(''); // the count starts again
    expect(at(8)).toContain('javob yo‘q');
  });

  it('keeps an undelivered message, holds the heartbeat meanwhile, and delivers it once later', () => {
    fakeCurl();
    const at = (min) => run({ CHECKS: 'containers', DRY_RUN: '0', TELEGRAM_BOT_TOKEN: '1:T', TELEGRAM_CHAT_ID: '5', HEARTBEAT_URL: 'https://hc.test/ping', NOW: String(T0 + min * 60) });
    at(0);
    expect(log('pings.log')).toContain('https://hc.test/ping');
    rmSync(join(dir, 'pings.log'));
    writeFileSync(join(dir, 'tg'), '000');
    setDocker(['api|exited|Exited (1)|davrabox-api-1', up('face'), up('postgres')]);
    at(1);
    expect(log('pings.log')).toBe('');
    rmSync(join(dir, 'tg'));
    rmSync(join(dir, 'sent.log'));
    at(2);
    expect(log('sent.log')).toContain('"api" ishlamayapti');
    expect(log('pings.log')).toContain('https://hc.test/ping');
    rmSync(join(dir, 'sent.log'));
    at(3);
    expect(log('sent.log')).toBe('');
  });

  it('does not repeat a message Telegram refuses for good', () => {
    fakeCurl();
    writeFileSync(join(dir, 'tg'), '400');
    setDocker(['api|exited|Exited (1)|davrabox-api-1', up('face'), up('postgres')]);
    run({ DRY_RUN: '0', TELEGRAM_BOT_TOKEN: '1:T', TELEGRAM_CHAT_ID: '5' });
    expect(existsSync(join(state, 'outbox'))).toBe(false);
  });

  it('sends through the Telegram API with the token kept off the command line', () => {
    // Fake curl: record its arguments and stdin (where the URL with the token must be).
    writeFileSync(join(bin, 'curl'), `#!/usr/bin/env bash\nprintf '%s\\n' "$@" > "$FAKE_DIR/curl.args"\ncat > "$FAKE_DIR/curl.stdin"\nprintf 200\n`);
    chmodSync(join(bin, 'curl'), 0o755);
    run({ DRY_RUN: '0', TELEGRAM_BOT_TOKEN: '123456:SECRET_TOKEN_VALUE', TELEGRAM_CHAT_ID: '-100555' }, ['test']);
    const args = spawnSync('cat', [join(dir, 'curl.args')], { encoding: 'utf8' }).stdout;
    const stdin = spawnSync('cat', [join(dir, 'curl.stdin')], { encoding: 'utf8' }).stdout;
    expect(stdin).toContain('url = "https://api.telegram.org/bot123456:SECRET_TOKEN_VALUE/sendMessage"');
    expect(args).not.toContain('SECRET_TOKEN_VALUE');
    expect(args).toContain('chat_id=-100555');
  });
});
