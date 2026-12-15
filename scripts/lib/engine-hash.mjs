// Hash of the engine's sources: what decides whether engine/build/web is older than engine/.
// export_web.sh writes it into engine/build/web/build-info.json (node scripts/engine-hash.mjs), setup and doctor compare.
// Left out: build/, editor and import leftovers (.godot/, *.import, *.uid), captures and job lists (all git-ignored).

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const TEXT = /\.(gd|gdshader|tscn|tres|godot|cfg|json|md|html|sh|py|js|txt)$/i;
const SKIP_DIR = new Set(['build', '.godot']);

/** True for a path (relative to engine/, with /) that does not count. */
export function skipped(rel) {
  const parts = rel.split('/');
  const name = parts[parts.length - 1];
  if (parts.length > 1 && SKIP_DIR.has(parts[0])) return true;
  if (parts.some((p) => p === '.godot')) return true;
  if (/\.(import|uid)$/.test(name)) return true;
  if (/^cap_/.test(parts[0]) && parts.length > 1) return true;
  if (parts.length === 1 && /^jobs_graph.*\.json$/.test(name)) return true;
  return false;
}

/** Every counted file under dir, relative with /, sorted. */
export function listFiles(dir, rel = '') {
  const out = [];
  for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${entry.name}` : entry.name;
    if (skipped(r)) continue;
    if (entry.isDirectory()) out.push(...listFiles(dir, r));
    else if (entry.isFile()) out.push(r);
  }
  return out.sort();
}

/** sha256 over the sorted relative paths and file contents; line endings of text files do not matter (Windows checkouts). */
export function engineHash(engineDir) {
  const h = createHash('sha256');
  for (const rel of listFiles(engineDir)) {
    let data = readFileSync(join(engineDir, rel));
    if (TEXT.test(rel)) data = Buffer.from(data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
    h.update(rel).update('\0').update(String(data.length)).update('\0').update(data);
  }
  return h.digest('hex');
}
