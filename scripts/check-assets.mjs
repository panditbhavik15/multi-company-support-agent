// Verifies that every local file referenced from index.html actually exists.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');

const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
  .map((match) => match[1])
  .filter((ref) => !/^(?:[a-z]+:|\/\/|#)/i.test(ref));

const missing = refs.filter((ref) => !existsSync(join(root, ref.split('?')[0])));

if (missing.length > 0) {
  console.error(`index.html references missing file(s): ${missing.join(', ')}`);
  process.exit(1);
}

console.log(`Checked ${refs.length} local asset reference(s) in index.html.`);
