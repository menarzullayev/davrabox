import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// SEC-001: only LiveKit signalling (/rtc) may be published. LiveKit's server API (/twirp/livekit.RoomService/...) answers to
// any token with admin rights, so it must never be reachable through a public proxy.
const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

/** Every `handle_path /livekit/* { ... }` block of a Caddyfile, as text. */
function livekitBlocks(caddyfile) {
  const blocks = [];
  let at = caddyfile.indexOf('handle_path /livekit/*');
  while (at !== -1) {
    const open = caddyfile.indexOf('{', at);
    let depth = 0;
    let end = open;
    for (; end < caddyfile.length; end++) {
      if (caddyfile[end] === '{') depth++;
      if (caddyfile[end] === '}' && --depth === 0) break;
    }
    blocks.push(caddyfile.slice(open, end + 1));
    at = caddyfile.indexOf('handle_path /livekit/*', end);
  }
  return blocks;
}

describe('LiveKit is published for signalling only', () => {
  for (const file of ['deploy/prod/Caddyfile', 'deploy/compose/Caddyfile']) {
    it(`${file}: every /livekit/* block answers 404 for anything but /rtc`, () => {
      const blocks = livekitBlocks(read(file));
      expect(blocks.length).toBeGreaterThan(0);
      for (const b of blocks) {
        expect(b).toMatch(/@not_signalling\s+not\s+path\s+\/rtc\s+\/rtc\/\*/);
        expect(b).toMatch(/respond\s+@not_signalling\s+404/);
      }
    });
  }

  it('the Helm ingress routes only /livekit/rtc to LiveKit', () => {
    const ingress = read('deploy/helm/davrabox/templates/ingress.yaml');
    const routes = [...ingress.matchAll(/path:\s*(\S+?),.*name:\s*livekit/g)].map((m) => m[1]);
    expect(routes).toEqual(['/livekit/rtc']);
  });
});
