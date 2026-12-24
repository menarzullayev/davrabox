// Runs deploy/prod/monitoring/setup-heartbeat.sh with a fake `curl` and `id` and a temporary config file.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const script = resolve(here, '../deploy/prod/monitoring/setup-heartbeat.sh');
const isWin = process.platform === 'win32' && !process.env.FORCE_BASH_TESTS;
const URL_OK = 'https://hc-ping.com/11111111-2222-3333-4444-555555555555';
const BEFORE = 'TELEGRAM_CHAT_ID=5\nHEARTBEAT_URL=\nREMIND_MIN=360\n';

let dir;
const read = (f) => readFileSync(join(dir, f), 'utf8');
const exe = (name, body) => {
  writeFileSync(join(dir, 'bin', name), `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(join(dir, 'bin', name), 0o755);
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hb-setup-'));
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'monitor.env'), BEFORE);
  writeFileSync(join(dir, 'install.sh'), 'touch "$FAKE_DIR/installed"\n');
  exe('id', 'echo 0');
  exe('curl', 'cat >/dev/null; echo "$*" >>"$FAKE_DIR/curl-args.log"; [ -z "${DEAD:-}" ]');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = (input, env = {}) =>
  spawnSync('bash', [script], {
    encoding: 'utf8',
    input,
    env: { ...process.env, PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH}`, FAKE_DIR: dir, CONFIG_FILE: join(dir, 'monitor.env'), INSTALLER: join(dir, 'install.sh'), START: 'true', ...env },
  });

describe.skipIf(isWin)('setup-heartbeat.sh', { timeout: 60_000 }, () => {
  it('saves the address, keeps the other settings, and never shows it', () => {
    const r = run(`${URL_OK}\n`);
    expect(r.status, r.stderr).toBe(0);
    expect(read('monitor.env')).toBe(`TELEGRAM_CHAT_ID=5\nHEARTBEAT_URL=${URL_OK}\nREMIND_MIN=360\n`);
    expect(existsSync(join(dir, 'installed'))).toBe(true);
    for (const text of [r.stdout, r.stderr, read('curl-args.log')]) expect(text).not.toContain(URL_OK);
  });

  it.each([
    ['a word', 'hello', {}],
    ['an address with shell characters', 'https://hc-ping.com/$(reboot)-aaaaaaaa', {}],
    ['an address that does not answer', URL_OK, { DEAD: '1' }],
  ])('changes nothing after %s', (_, input, env) => {
    expect(run(`${input}\n`, env).status).toBe(1);
    expect(read('monitor.env')).toBe(BEFORE);
    expect(existsSync(join(dir, 'installed'))).toBe(false);
  });
});
