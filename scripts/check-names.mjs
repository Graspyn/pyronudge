// npm run check:names       every file git tracks (its path and, for text files, its content) against the list of names of
//                           other games, studios, films and brands (scripts/names/denylist.json). Exit 1 on a hit.
// node scripts/check-names.mjs --hash "a name"     prints the hashes to add to the list for a new name
// node scripts/check-names.mjs <file>...           checks only these files

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findNames, hashesFor } from './lib/name-guard.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

if (args[0] === '--hash') {
  const h = hashesFor(args.slice(1).join(' '));
  console.log(JSON.stringify({ phrases: [h.phrase, h.joined].filter(Boolean), heads: [h.head, h.joined].filter(Boolean) }, null, 1));
  process.exit(0);
}

// Generated files whose text is not ours to word (lock file integrity hashes are random base64).
const SKIP = [/(^|\/)package-lock\.json$/, /^scripts\/names\/denylist\.json$/];

const files = args.length
  ? args.map((f) => relative(root, f).split('\\').join('/'))
  : execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 }).split('\0').filter(Boolean);

const cache = new Map();
const hits = [];
let scanned = 0;
for (const f of files) {
  if (SKIP.some((re) => re.test(f))) continue;
  for (const name of findNames(f, cache)) hits.push(`${f}: file name contains "${name}"`);
  let buf;
  try {
    buf = readFileSync(join(root, f));
  } catch {
    continue; // deleted in the working tree
  }
  if (buf.subarray(0, 8000).includes(0)) continue; // binary
  scanned++;
  const lines = buf.toString('utf8').split('\n');
  for (let i = 0; i < lines.length; i++) {
    for (const name of findNames(lines[i], cache)) hits.push(`${f}:${i + 1}: "${name}"`);
  }
}

if (hits.length) {
  console.error(hits.join('\n'));
  console.error(`\n${hits.length} name(s) of other games, studios, films or brands found. Describe the look or the technique instead.`);
  process.exit(1);
}
console.log(`check:names ok (${scanned} text files, ${files.length} paths)`);
