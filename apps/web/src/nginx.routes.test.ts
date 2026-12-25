import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isKnownPath } from './routes';

// nginx.conf lists the addresses that get the application; everything else is a real 404. The list must not fall behind routes.ts.
const conf = readFileSync(resolve(__dirname, '../nginx.conf'), 'utf8');
const rules = [...conf.matchAll(/location ~ (\S+) \{ rewrite \S+ \/(?:index|\$1\$lang_ext)\.html last; \}/g)].map((m) => new RegExp(m[1]!));
const served = (p: string) => p === '/' || rules.some((r) => r.test(p));

describe('nginx.conf knows the addresses of the application', () => {
  it('has the public pages and the two lists', () => expect(rules).toHaveLength(3));

  it.each(['/', '/app', '/app/meetings', '/j/12345678901', '/m/12345678901', '/m/12345678901/call', '/admin', '/admin/settings/security', '/hr', '/hr/people', '/attendance', '/platform', '/help', '/help/', '/kiosk', '/privacy', '/terms', '/meetings', '/recordings', '/whiteboards', '/settings', '/devices', '/profile', '/appearance', '/signup', '/join-org'])('%s', (p) => {
    expect(isKnownPath(p)).toBe(true);
    expect(served(p)).toBe(true);
  });

  it.each(['/no-such-page', '/meetingsx', '/wp-login.php', '/helpdesk'])('%s is not served', (p) => {
    expect(isKnownPath(p)).toBe(false);
    expect(served(p)).toBe(false);
  });
});
