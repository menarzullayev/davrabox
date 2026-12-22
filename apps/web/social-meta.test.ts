import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SOCIAL_PREVIEW } from './src/landing/seo';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, 'index.html'), 'utf8');
const pub = (path: string) => join(here, 'public', path);

/** Width and height from a PNG's IHDR chunk. */
function pngSize(file: string): [number, number] {
  const b = readFileSync(file);
  expect(b.subarray(1, 4).toString('latin1')).toBe('PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

function metaContent(attr: 'property' | 'name', key: string): string | undefined {
  return new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`).exec(html)?.[1];
}

describe('social preview meta', () => {
  it('og:image and twitter:image point to an existing 1200x630 PNG', () => {
    for (const [attr, key] of [['property', 'og:image'], ['name', 'twitter:image']] as const) {
      const url = metaContent(attr, key);
      expect(url, key).toMatch(/^%DAVRA_PUBLIC_URL%\/brand\/[\w-]+\.png$/);
      const file = pub(url!.replace('%DAVRA_PUBLIC_URL%/', ''));
      expect(existsSync(file), `${key} → ${file}`).toBe(true);
      expect(pngSize(file)).toEqual([1200, 630]);
    }
    expect(metaContent('property', 'og:image:width')).toBe('1200');
    expect(metaContent('property', 'og:image:height')).toBe('630');
  });

  it('the default (Uzbek) image is the one index.html ships, and every language has its own existing image', () => {
    expect(metaContent('property', 'og:image')).toBe(`%DAVRA_PUBLIC_URL%${SOCIAL_PREVIEW.uz}`);
    for (const path of Object.values(SOCIAL_PREVIEW)) {
      expect(existsSync(pub(path.slice(1))), path).toBe(true);
      expect(pngSize(pub(path.slice(1)))).toEqual([1200, 630]);
    }
  });

  it('the social copy uses the current brand and hero line, not the old slogan', () => {
    expect(html).not.toMatch(/Korporativ videokonferensiya|DavraBox/);
    expect(metaContent('property', 'og:image:alt')).toContain('xodimlar davomati tizimi');
    const script = readFileSync(join(here, 'scripts', 'build-brand.mjs'), 'utf8');
    expect(script).not.toMatch(/Korporativ videokonferensiya|Sizning nazoratingizda/);
  });
});
