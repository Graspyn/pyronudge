// Measures the timing facts of every hero exemplar (plan workstream F) into effects/exemplars/clips/timing.json, the
// reference render_clip and the effect agent's critic check an effect's timing against. Each entry carries the hash of
// the graph it was measured on; only exemplars whose graph changed since are measured again.
//   GODOT_PATH=/path/to/godot npm run exemplar-timing                    every exemplar that is missing or out of date
//   GODOT_PATH=/path/to/godot npm run exemplar-timing -- --all           every exemplar
//   GODOT_PATH=/path/to/godot npm run exemplar-timing -- stylized__dash  only these
// Needs Godot 4.7 and xvfb-run. About 20 seconds per exemplar.
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

if (existsSync('.env')) process.loadEnvFile('.env');
const { createGodotRenderer } = await import('../app/api/src/agent/render.ts');
const { measureMotion, readExemplarTimings } = await import('../app/api/src/agent/timing.ts');
const { DEFAULT_EXEMPLARS_DIR, loadExemplars } = await import('../app/api/src/tools/exemplars.ts');
const { graphHash } = await import('../app/api/src/exemplar-clips.ts');

const args = process.argv.slice(2);
const all = args.includes('--all');
const only = args.filter((a) => !a.startsWith('--'));
const godot = process.env.GODOT_PATH;
if (!godot) {
  console.error('Set GODOT_PATH to a Godot 4.7 binary.');
  process.exit(1);
}
const engineDir = resolve(import.meta.dirname, '../engine');
const tmpDir = resolve(import.meta.dirname, '../app/.data/tmp');
await mkdir(tmpDir, { recursive: true });
const dir = join(DEFAULT_EXEMPLARS_DIR, 'clips');
await mkdir(dir, { recursive: true });

const renderer = createGodotRenderer({ godotPath: godot, engineDir, pythonPath: process.env.PYTHON_PATH || 'python3', workDir: tmpDir, timeoutMs: 300_000 });
const index = readExemplarTimings(dir);
const exemplars = loadExemplars();
const unknown = only.filter((n) => !exemplars.some((e) => e.name === n));
if (unknown.length) {
  console.error(`Unknown exemplars: ${unknown.join(', ')}`);
  process.exit(1);
}
const texDir = join(tmpDir, 'exemplar-tex');
await mkdir(texDir, { recursive: true });
let made = 0;
for (const e of exemplars) {
  const hash = graphHash(e.graph);
  const fresh = index[e.name]?.hash === hash;
  if (only.length ? !only.includes(e.name) : !all && fresh) continue;
  const t0 = Date.now();
  const { facts } = await measureMotion(renderer, e.graph, { texDir });
  index[e.name] = { hash, facts };
  made += 1;
  const f = facts;
  console.log(
    `${e.name}: hit ${f.impactFrame ?? '-'} (impact ${f.impact ?? '-'}), anticipation ${f.anticipation.present ? `${f.anticipation.seconds} s` : 'no'}, ` +
      `hold ${f.holdS} s, fade ${f.fadeS} s ${f.fadeShape}, peak coverage ${f.peak.coverage}, ${((Date.now() - t0) / 1000).toFixed(0)} s`,
  );
}
const sorted = Object.fromEntries(Object.entries(index).filter(([n]) => exemplars.some((e) => e.name === n)).sort(([a], [b]) => a.localeCompare(b)));
await writeFile(join(dir, 'timing.json'), `${JSON.stringify(sorted, null, 2)}\n`);
console.log(made ? `${made} exemplar${made === 1 ? '' : 's'} measured.` : 'Every exemplar is up to date.');
