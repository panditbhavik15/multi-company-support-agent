// Verifies that every local file referenced from the HTML pages actually exists.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pages = ['index.html', 'login.html', 'dashboard.html'];
let totalRefs = 0;
const missing = [];

for (const page of pages) {
  const html = readFileSync(join(root, page), 'utf8');
  // Root-relative references are server routes or root assets, not files relative to the page.
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
    .map((match) => match[1])
    .filter((ref) => !/^(?:[a-z]+:|\/\/|\/|#)/i.test(ref));
  totalRefs += refs.length;
  for (const ref of refs) {
    if (!existsSync(join(root, ref.split('?')[0]))) {
      missing.push(`${page} -> ${ref}`);
    }
  }
}

if (missing.length > 0) {
  console.error(`Missing local asset reference(s): ${missing.join(', ')}`);
  process.exit(1);
}

console.log(`Checked ${totalRefs} local asset reference(s) across ${pages.length} HTML pages.`);
