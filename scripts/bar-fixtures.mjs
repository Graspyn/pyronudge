// The rubric's fixtures (spec 95b): for every brief of the prove bench (bench/prove/briefs.json) that has an after graph
// and an eye verdict, measure what the rubric reads (the timing probe, the look's main camera and its second view, the
// perf report and the north stars' size) and keep it next to the graph as after.measure.json. bar.test.ts scores the
// fixtures with the rubric and holds it to the eye: it must agree on at least 15 of 18 and never put an effect the eye
// called below at the bar. Measures nothing that is up to date unless --all.
//   npm run bar-fixtures                     every brief whose graph changed since its measure
//   npm run bar-fixtures -- --all            every brief
//   npm run bar-fixtures -- --only <id>      the briefs whose id contains this
//   npm run bar-fixtures -- --scores         measures nothing: prints the rubric's verdict next to the eye's
// Needs Godot 4.7 and xvfb-run. Free: nothing is generated.
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

if (existsSync('.env')) process.loadEnvFile('.env');
const { values } = parseArgs({ options: { all: { type: 'boolean' }, only: { type: 'string' }, scores: { type: 'boolean' } } });

const root = resolve(import.meta.dirname, '..');
const benchDir = join(root, 'bench/prove');
const tmpDir = join(root, 'app/.data/tmp');
await mkdir(tmpDir, { recursive: true });

const { parseGraph } = await import('@fx/shared');
const { graphHash } = await import('../app/api/src/exemplar-clips.ts');
const { scoreBar } = await import('../app/api/src/agent/bar.ts');
const { proveFixtures } = await import('../app/api/src/agent/bar-fixtures.ts');

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const briefs = read(join(benchDir, 'briefs.json'));

if (!values.scores) {
  const godot = process.env.GODOT_PATH;
  if (!godot) {
    console.error('Set GODOT_PATH to a Godot 4.7 binary.');
    process.exit(1);
  }
  const { createGodotRenderer } = await import('../app/api/src/agent/render.ts');
  const { createGodotPerfMeter, perfReport } = await import('../app/api/src/agent/perf.ts');
  const { checkBar } = await import('../app/api/src/agent/check-bar.ts');
  const engineDir = join(root, 'engine');
  const renderer = createGodotRenderer({ godotPath: godot, engineDir, pythonPath: process.env.PYTHON_PATH || 'python3', workDir: tmpDir, timeoutMs: 600_000 });
  const meter = createGodotPerfMeter({ godotPath: godot, engineDir, workDir: tmpDir });
  const texDir = join(tmpDir, 'prove-tex');
  await mkdir(texDir, { recursive: true });
  const deps = {
    renderer,
    tmpDir,
    writeTextures: async () => undefined, // the bench graphs use stock, library and procedural mesh assets only
    measurePerf: async (g) => perfReport((await meter.measure(g, { texDir })).engine, { graph: g }),
    barFile: null,
  };
  for (const b of briefs) {
    if (values.only && !b.id.includes(values.only)) continue;
    const dir = join(benchDir, b.id);
    const graphFile = join(dir, 'after.fx.json');
    if (!existsSync(graphFile)) continue;
    const p = parseGraph(read(graphFile));
    if (!p.ok) throw new Error(`${b.id}/after.fx.json: ${p.issues.join('; ')}`);
    const hash = graphHash(p.graph);
    const file = join(dir, 'after.measure.json');
    if (!values.all && !values.only && existsSync(file) && read(file).hash === hash) continue;
    const t0 = Date.now();
    const r = await checkBar(deps, p.graph, { compare: false });
    await writeFile(file, `${JSON.stringify({ hash, ...r.measure }, null, 1)}\n`);
    console.log(`${b.id}: ${r.report.score} ${r.report.verdict} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  }
}

let agree = 0;
const rows = proveFixtures(benchDir).map((f) => {
  const r = scoreBar(f.inputs);
  const bar = r.verdict.split(' ')[0];
  if (bar === f.eye) agree += 1;
  const crit = r.criteria.map((c) => `${c.criterion} ${c.score ?? '-'}`).join(', ');
  return `${f.id.padEnd(30)} eye ${f.eye.padEnd(6)} bar ${String(r.score).padEnd(4)} ${bar.padEnd(6)} ${bar === f.eye ? '  ' : '≠ '}${crit}`;
});
console.log(rows.join('\n'));
console.log(`agree on ${agree} of ${rows.length}`);
