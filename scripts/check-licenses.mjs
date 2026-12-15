// npm run check:licenses     every npm package in package-lock.json must carry a licence that allows use and
//                            redistribution next to MIT code (see THIRD_PARTY.md). Exit 1 on anything else.
// --summary                  also print how many packages have each licence

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Licences that need nothing beyond keeping their notice (permissive) or that only bind changes to the library
 * itself (weak copyleft, used unmodified as separate files: LGPL libvips inside sharp, MPL lightningcss). */
const ALLOWED = new Set([
  'MIT', 'MIT-0', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'BlueOak-1.0.0', 'CC0-1.0', 'Unlicense',
  'Python-2.0', 'CC-BY-4.0', 'OFL-1.1', 'Zlib', 'LGPL-3.0-or-later', 'MPL-2.0',
]);

/** True when an SPDX expression is allowed: OR needs one allowed side, AND needs all. */
function allowed(expr) {
  const e = String(expr ?? '').replace(/[()]/g, ' ').trim();
  if (!e) return false;
  return e.split(/\s+OR\s+/).some((side) => side.split(/\s+AND\s+/).every((l) => ALLOWED.has(l.trim())));
}

function licenceOf(path, entry) {
  if (entry.license) return typeof entry.license === 'object' ? entry.license.type : entry.license;
  const pj = join(root, path, 'package.json');
  if (!existsSync(pj)) return null;
  const j = JSON.parse(readFileSync(pj, 'utf8'));
  if (j.license) return typeof j.license === 'object' ? j.license.type : j.license;
  if (Array.isArray(j.licenses)) return j.licenses.map((l) => l.type ?? l).join(' OR ');
  return null;
}

const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const bad = [];
const count = {};
for (const [path, entry] of Object.entries(lock.packages)) {
  if (!path.includes('node_modules/')) continue; // the workspaces themselves: this repository's own MIT code
  if (entry.link) continue;
  const name = path.slice(path.lastIndexOf('node_modules/') + 13);
  const lic = licenceOf(path, entry);
  count[lic ?? 'none'] = (count[lic ?? 'none'] ?? 0) + 1;
  if (!allowed(lic)) bad.push(`${name}@${entry.version ?? '?'}: ${lic ?? 'no licence field'}${entry.dev ? ' (dev)' : ''}`);
}
if (process.argv.includes('--summary')) {
  for (const [l, n] of Object.entries(count).sort((a, b) => b[1] - a[1])) console.log(`${String(n).padStart(5)}  ${l}`);
}
if (bad.length) {
  console.error(bad.join('\n'));
  console.error(`\n${bad.length} package(s) with a licence that is not on the list in scripts/check-licenses.mjs. Check it, then add it there and to THIRD_PARTY.md, or replace the package.`);
  process.exit(1);
}
console.log(`check:licenses ok (${Object.values(count).reduce((a, b) => a + b, 0)} packages)`);
