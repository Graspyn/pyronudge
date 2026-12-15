// Renders the exemplar gallery's clips into effects/exemplars/clips/ (a webm and a JPEG still per exemplar, and
// clips.json with the hash of the graph each shows). Only exemplars whose graph changed since are rendered again.
//   GODOT_PATH=/path/to/godot npm run exemplar-clips                    every exemplar that is missing or out of date
//   GODOT_PATH=/path/to/godot npm run exemplar-clips -- --all           every exemplar
//   GODOT_PATH=/path/to/godot npm run exemplar-clips -- stylized__dash  only these
// Needs Godot 4.7, xvfb-run and ffmpeg. About half a minute per exemplar.
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

if (existsSync('.env')) process.loadEnvFile('.env');
const { createGodotRenderer } = await import('../app/api/src/agent/render.ts');
const { DEFAULT_EXEMPLARS_DIR, loadExemplars } = await import('../app/api/src/tools/exemplars.ts');
const { clipFile, graphHash, makeExemplarClip, readClipIndex } = await import('../app/api/src/exemplar-clips.ts');

const args = process.argv.slice(2);
const all = args.includes('--all');
const only = args.filter((a) => !a.startsWith('--'));
const godot = process.env.GODOT_PATH;
if (!godot) {
  console.error('Set GODOT_PATH to a Godot 4.7 binary.');
  process.exit(1);
}
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const engineDir = resolve(import.meta.dirname, '../engine');
const tmpDir = resolve(import.meta.dirname, '../app/.data/tmp');
await mkdir(tmpDir, { recursive: true });
const dir = join(DEFAULT_EXEMPLARS_DIR, 'clips');
await mkdir(dir, { recursive: true });

const renderer = createGodotRenderer({ godotPath: godot, engineDir, pythonPath: process.env.PYTHON_PATH || 'python3', workDir: tmpDir, timeoutMs: 300_000 });
const index = readClipIndex(dir);
const exemplars = loadExemplars();
const unknown = only.filter((n) => !exemplars.some((e) => e.name === n));
if (unknown.length) {
  console.error(`Unknown exemplars: ${unknown.join(', ')}`);
  process.exit(1);
}
let made = 0;
for (const e of exemplars) {
  const hash = graphHash(e.graph);
  const fresh = index[e.name]?.hash === hash && existsSync(join(dir, clipFile(e.name, 'clip'))) && existsSync(join(dir, clipFile(e.name, 'poster')));
  if (only.length ? !only.includes(e.name) : !all && fresh) continue;
  const t0 = Date.now();
  const { clip, poster, action } = await makeExemplarClip(e.graph, { renderer, ffmpeg, tmpDir });
  await writeFile(join(dir, clipFile(e.name, 'clip')), clip);
  await writeFile(join(dir, clipFile(e.name, 'poster')), poster);
  index[e.name] = { hash };
  made += 1;
  const crop = action.crop ? `crop ${action.crop.width}x${action.crop.height}+${action.crop.left}+${action.crop.top}` : 'whole shot';
  console.log(`${e.name}: ${(clip.length / 1000).toFixed(0)} kB clip, ${(poster.length / 1000).toFixed(0)} kB still (frame ${action.peak}), ${crop}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const sorted = Object.fromEntries(Object.entries(index).filter(([n]) => exemplars.some((e) => e.name === n)).sort(([a], [b]) => a.localeCompare(b)));
await writeFile(join(dir, 'clips.json'), `${JSON.stringify(sorted, null, 2)}\n`);
console.log(made ? `${made} clip${made === 1 ? '' : 's'} made.` : 'Every clip is up to date.');
