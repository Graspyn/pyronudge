// Measures what the bar's rubric reads (spec 92e) on the exemplars of the three looks into
// effects/exemplars/clips/bar.json: the main camera's screen numbers, the timing facts (from clips/timing.json when
// they are fresh, else measured) and the perf report. Each entry carries the hash of the graph it was measured on;
// only exemplars whose graph changed since are measured again. Then prints every exemplar's bar score per look.
//   GODOT_PATH=/path/to/godot npm run exemplar-bar                     every exemplar that is missing or out of date
//   GODOT_PATH=/path/to/godot npm run exemplar-bar -- --all            every exemplar
//   GODOT_PATH=/path/to/godot npm run exemplar-bar -- --scores         measures nothing, prints the scores
//   GODOT_PATH=/path/to/godot npm run exemplar-bar -- anime__dash      only these
// Needs Godot 4.7 and xvfb-run. About 40 seconds per exemplar. Free: nothing is generated.
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

if (existsSync('.env')) process.loadEnvFile('.env');
const { createGodotRenderer } = await import('../app/api/src/agent/render.ts');
const { createGodotPerfMeter, perfReport } = await import('../app/api/src/agent/perf.ts');
const { readExemplarTimings } = await import('../app/api/src/agent/timing.ts');
const { lookOf, scoreBar } = await import('../app/api/src/agent/bar.ts');
const { measureBar, readExemplarBars, northStars } = await import('../app/api/src/agent/north-star.ts');
const { DEFAULT_EXEMPLARS_DIR, loadExemplars } = await import('../app/api/src/tools/exemplars.ts');
const { graphHash } = await import('../app/api/src/exemplar-clips.ts');

/** The style packs whose exemplars the bar is calibrated on: the three looks and their variants. */
const PACKS = ['anime', 'anime_manga', 'realistic', 'dark_fantasy', 'stylized'];

const args = process.argv.slice(2);
const all = args.includes('--all');
const scoresOnly = args.includes('--scores');
const only = args.filter((a) => !a.startsWith('--'));
const godot = process.env.GODOT_PATH;
if (!godot && !scoresOnly) {
  console.error('Set GODOT_PATH to a Godot 4.7 binary.');
  process.exit(1);
}
const engineDir = resolve(import.meta.dirname, '../engine');
const tmpDir = resolve(import.meta.dirname, '../app/.data/tmp');
await mkdir(tmpDir, { recursive: true });
const dir = join(DEFAULT_EXEMPLARS_DIR, 'clips');
const timings = readExemplarTimings(dir);
const index = readExemplarBars(dir);
const exemplars = loadExemplars().filter((e) => PACKS.includes(e.style));
const unknown = only.filter((n) => !exemplars.some((e) => e.name === n));
if (unknown.length) {
  console.error(`Unknown exemplars: ${unknown.join(', ')}`);
  process.exit(1);
}

if (!scoresOnly) {
  const renderer = createGodotRenderer({ godotPath: godot, engineDir, pythonPath: process.env.PYTHON_PATH || 'python3', workDir: tmpDir, timeoutMs: 300_000 });
  const meter = createGodotPerfMeter({ godotPath: godot, engineDir, workDir: tmpDir });
  const texDir = join(tmpDir, 'exemplar-tex');
  await mkdir(texDir, { recursive: true });
  const todo = exemplars.filter((e) => (only.length ? only.includes(e.name) : all || index[e.name]?.hash !== graphHash(e.graph)));
  let made = 0;
  const work = async (e) => {
    const t0 = Date.now();
    const hash = graphHash(e.graph);
    const t = timings[e.name]?.hash === hash ? timings[e.name].facts : null;
    const m = await measureBar(renderer, e.graph, {
      texDir,
      timing: t,
      measurePerf: async () => perfReport((await meter.measure(e.graph, { texDir })).engine, { graph: e.graph }),
    });
    index[e.name] = { hash, look: lookOf(e.graph.style_pack), ...m };
    made += 1;
    const r = scoreBar({ graph: e.graph, ...m });
    console.log(`${e.name}: ${r.summary} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  };
  // two at a time: each run is one engine process
  const queue = [...todo];
  await Promise.all([0, 1].map(async () => {
    for (let e = queue.shift(); e; e = queue.shift()) await work(e).catch((err) => console.error(`${e.name}: ${err.message}`));
  }));
  const sorted = Object.fromEntries(Object.entries(index).filter(([n]) => exemplars.some((e) => e.name === n)).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(join(dir, 'bar.json'), `${JSON.stringify(sorted, null, 1)}\n`);
  console.log(made ? `${made} exemplar${made === 1 ? '' : 's'} measured.` : 'Every exemplar is up to date.');
}

// the scores per look, best first, with the north stars marked
const rows = exemplars
  .filter((e) => index[e.name])
  .map((e) => ({ e, r: scoreBar({ graph: e.graph, ...index[e.name] }) }))
  .sort((a, b) => a.r.look.localeCompare(b.r.look) || b.r.score - a.r.score);
for (const look of ['anime', 'semi_real', 'stylized']) {
  const stars = new Set(northStars(look).map((s) => s.name));
  console.log(`\n${look}:`);
  for (const { e, r } of rows.filter((x) => x.r.look === look)) {
    const c = Object.fromEntries(r.criteria.map((k) => [k.criterion, k.score === null ? '-' : k.score.toFixed(1)]));
    console.log(`  ${stars.has(e.name) ? '*' : ' '} ${r.score.toFixed(1)} ${e.name.padEnd(34)} shape ${c.shape} pal ${c.palette} time ${c.timing} dens ${c.density} read ${c.readability} perf ${c.perf}`);
  }
}
