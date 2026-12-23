// @vitest-environment node
// Static guard: "/" is the public landing page, so every e2e suite that signs in must open the application at /app.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const e2eDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'e2e');
// These open the landing page on purpose: a new visitor has no account yet (signup), a guest types a code into the landing
// page's join form (meetings). They still sign in at /app.
const LANDING_ON_PURPOSE = new Set(['signup.e2e.mjs', 'meetings.e2e.mjs']);
const all = readdirSync(e2eDir).filter((f) => f.endsWith('.e2e.mjs'));
const suites = all.filter((f) => !LANDING_ON_PURPOSE.has(f));

describe('e2e suites open the application at /app', () => {
  it('finds the core suites', () => expect(all.sort()).toEqual(['admin.e2e.mjs', 'attendance.e2e.mjs', 'call-host.e2e.mjs', 'call-recovery.e2e.mjs', 'call.e2e.mjs', 'e2ee.e2e.mjs', 'guest.e2e.mjs', 'kiosk.e2e.mjs', 'meetings.e2e.mjs', 'platform.e2e.mjs']));
  it.each(suites)('%s never signs in through the landing page', (f) => {
    const text = readFileSync(join(e2eDir, f), 'utf8');
    expect(text).not.toMatch(/goto\(\s*BASE\s*\+\s*'\/'\s*\)/);
    expect(text).not.toMatch(/goto\(\s*BASE\s*\)/);
  });
});
