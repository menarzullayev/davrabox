import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { designMdFiles } from './design-md.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const files = Object.entries(designMdFiles());
for (const [rel, text] of files) {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}
console.log(`wrote ${files.length} files to docs/design-md/`);
