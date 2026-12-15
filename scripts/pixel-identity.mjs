// The regression check of the stylized set: the 115 effects of effects/stylized-mobile/ must render byte-identical
// stage shots (at 0.1 s, at their impact and at 0.6 s; 345 pictures) with the engine of a change and with the engine
// of main. Both engines render the same effect files (main's), so a renamed or edited sample does not count here:
// changes to the graphs themselves are checked by tools/check_graph.gd (stored check).
//
// usage: node scripts/pixel-identity.mjs --base <engine dir of main> [--head <engine dir>] [--effects <dir>]
//                                        [--out <dir>] [--godot <program>]
// Needs Linux with xvfb-run (the shots use the GL Compatibility renderer, as the web player does). Exit 1 when any
// picture differs or is missing; the differing names are printed.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { markKeep } from './lib/export-web.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: o } = parseArgs({
  options: {
    base: { type: 'string' },
    head: { type: 'string', default: join(root, 'engine') },
    effects: { type: 'string' },
    out: { type: 'string', default: join(root, 'engine', 'build', 'pixel-identity') },
    godot: { type: 'string', default: process.env.GODOT_PATH || 'godot' },
  },
});
if (!o.base) {
  console.error('usage: node scripts/pixel-identity.mjs --base <engine dir of main> [--head <engine dir>] [--effects <dir>]');
  process.exit(2);
}
const effectsDir = resolve(o.effects ?? join(o.base, '..', 'effects', 'stylized-mobile'));
const files = readdirSync(effectsDir).filter((f) => f.endsWith('.fx.json')).sort().map((f) => join(effectsDir, f));
if (!files.length) {
  console.error(`no effects in ${effectsDir}`);
  process.exit(2);
}

function shots(engine, out) {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  // a fresh checkout has no script class cache: without an import, the shots stop at a script error and Godot waits
  markKeep(engine);
  const imp = spawnSync(o.godot, ['--headless', '--path', engine, '--import'], { encoding: 'utf8', maxBuffer: 256 << 20, timeout: 15 * 60e3 });
  if (imp.status !== 0) {
    console.error(`${imp.stdout}\n${imp.stderr}`.trim().split('\n').slice(-20).join('\n'));
    throw new Error(`import failed for ${engine}`);
  }
  for (const times of ['0.1,0.6', 'impact']) {
    const r = spawnSync('xvfb-run', ['-a', '-s', '-screen 0 1280x720x24', o.godot, '--rendering-driver', 'opengl3', '--path', engine, '-s', 'tools/stage_shots.gd', '--', out, times, ...files], {
      encoding: 'utf8',
      maxBuffer: 256 << 20,
      timeout: 40 * 60e3, // a script error leaves Godot running: fail instead of waiting for ever
    });
    if (r.status !== 0) {
      console.error(`${r.stdout}\n${r.stderr}`.trim().split('\n').slice(-20).join('\n'));
      throw new Error(`stage_shots failed for ${engine}`);
    }
  }
  const hashes = {};
  for (const f of readdirSync(out)) hashes[f] = createHash('sha256').update(readFileSync(join(out, f))).digest('hex');
  return hashes;
}

for (const e of [o.base, o.head]) {
  if (!existsSync(join(e, 'project.godot'))) {
    console.error(`not an engine folder: ${e}`);
    process.exit(2);
  }
}
console.log(`${files.length} effects from ${effectsDir}`);
const base = shots(resolve(o.base), join(o.out, 'base'));
const head = shots(resolve(o.head), join(o.out, 'head'));
const names = [...new Set([...Object.keys(base), ...Object.keys(head)])].sort();
const differ = names.filter((n) => base[n] !== head[n]);
console.log(`PIXEL IDENTITY ${names.length} stage shots of ${files.length} effects, ${differ.length} differ`);
if (differ.length) {
  for (const n of differ.slice(0, 50)) console.log(`  ${n}${!base[n] ? ' (only with the change)' : !head[n] ? ' (missing with the change)' : ''}`);
  console.log(`pictures: ${o.out}/base and ${o.out}/head`);
  process.exit(1);
}
