import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Every page inside the app has the same head (owner request 2026-12-25): pages/PageHead.tsx, not a heading of its own.
const DIRS = ['admin', 'attendance', 'superadmin', 'pages', 'profile'];
const root = join(__dirname, '..');

describe('one page head', () => {
  it('no page writes its own top heading', () => {
    const own = DIRS.flatMap((d) => readdirSync(join(root, d)).filter((f) => /\.tsx$/.test(f) && !/\.test\.|Lab|^PageHead/.test(f)).map((f) => `${d}/${f}`)).filter((f) =>
      readFileSync(join(root, f), 'utf8')
        .split('\n')
        .some((l) => /<h1\b/.test(l) && !/adm-badge/.test(l)),
    );
    expect(own).toEqual([]);
  });
});
