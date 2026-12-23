// Runs deploy/prod/monitoring/setup-telegram.sh with a fake `curl`, `docker` and `id` and temporary config files.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const script = resolve(here, '../deploy/prod/monitoring/setup-telegram.sh');
const isWin = process.platform === 'win32' && !process.env.FORCE_BASH_TESTS;
const TOKEN = `1234567890:${'A'.repeat(35)}`;

let dir;
const read = (f) => readFileSync(join(dir, f), 'utf8');
const exe = (name, body) => {
  writeFileSync(join(dir, 'bin', name), `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(join(dir, 'bin', name), 0o755);
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'tg-setup-'));
  for (const d of ['bin', 'prod', 'state']) mkdirSync(join(dir, d));
  writeFileSync(join(dir, 'prod/.env'), 'DAVRA_TAG=sha-abc\nTELEGRAM_BOT_TOKEN=   # from BotFather\nLAST=1\n');
  writeFileSync(join(dir, 'monitor.env'), 'TELEGRAM_BOT_TOKEN=          # x\nTELEGRAM_CHAT_ID=            # y\nSITE=SamMeet\n');
  writeFileSync(join(dir, 'backup.env'), 'OFFSITE_ENABLED=false\nALERT_COMMAND=\n');
  writeFileSync(join(dir, 'install.sh'), 'touch "$FAKE_DIR/installed"\n');
  exe('id', 'echo 0');
  exe('docker', 'echo "$*" >>"$FAKE_DIR/docker.log"');
  // Records its arguments (the token must not be among them) and answers like the bot API.
  exe('curl', `cfg=$(cat); echo "$*" >>"$FAKE_DIR/curl-args.log"
case "$cfg" in
  *getMe*) echo '{"ok":true,"result":{"id":1,"username":"sammeet_test_bot"}}' ;;
  *getUpdates*) [ -n "\${NO_CHAT:-}" ] && echo '{"ok":true,"result":[]}' || echo '{"ok":true,"result":[{"message":{"chat":{"id":111,"type":"private"}}},{"message":{"chat":{"id":-100222,"title":"G"}}}]}' ;;
  *sendMessage*) case "$*" in *http_code*) printf 200 ;; *) echo '{"ok":true}' ;; esac ;;
esac`);
  exe('od', 'echo " 4321"');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(input, env = {}) {
  return spawnSync('bash', [script], {
    encoding: 'utf8',
    input,
    env: {
      ...process.env,
      PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}`,
      FAKE_DIR: dir,
      PROD_DIR: join(dir, 'prod'),
      CONFIG_FILE: join(dir, 'monitor.env'),
      BACKUP_ENV: join(dir, 'backup.env'),
      STATE_DIR: join(dir, 'state'),
      INSTALLER: join(dir, 'install.sh'),
      WAIT_TRIES: '2',
      WAIT_SECONDS: '0',
      ...env,
    },
  });
}

describe.skipIf(isWin)('setup-telegram.sh', { timeout: 60_000 }, () => {
  it('saves both values, keeps the other settings, and never shows the token', () => {
    const r = run(`${TOKEN}\n04321\n`);
    expect(r.status, r.stderr).toBe(0);
    expect(read('prod/.env')).toBe(`DAVRA_TAG=sha-abc\nTELEGRAM_BOT_TOKEN=${TOKEN}\nLAST=1\nTELEGRAM_CHAT_ID=-100222\n`);
    expect(read('monitor.env')).toBe(`TELEGRAM_BOT_TOKEN=${TOKEN}\nTELEGRAM_CHAT_ID=-100222\nSITE=SamMeet\n`);
    expect(read('backup.env')).toBe("OFFSITE_ENABLED=false\nALERT_COMMAND='/usr/local/sbin/sammeet-watchdog backup-failed'\n");
    expect(existsSync(join(dir, 'installed'))).toBe(true);
    expect(readdirSync(join(dir, 'prod')).filter((f) => f.includes('before-telegram'))).toHaveLength(1);
    expect(read('docker.log')).toMatch(/up -d --no-deps api/);
    for (const text of [r.stdout, r.stderr, read('curl-args.log'), read('docker.log')]) expect(text).not.toContain(TOKEN);
  });

  it.each([
    ['a wrong code', `${TOKEN}\n11111\n`, {}],
    ['a malformed token', 'hello\n', {}],
    ['no message to the bot', `${TOKEN}\n`, { NO_CHAT: '1' }],
  ])('changes nothing after %s', (_, input, env) => {
    const before = [read('prod/.env'), read('monitor.env'), read('backup.env')];
    expect(run(input, env).status).toBe(1);
    expect([read('prod/.env'), read('monitor.env'), read('backup.env')]).toEqual(before);
    expect(existsSync(join(dir, 'installed'))).toBe(false);
    expect(existsSync(join(dir, 'docker.log'))).toBe(false);
  });
});
