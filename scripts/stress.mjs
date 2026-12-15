// The stress set of docs/any-shape-any-motion.md (step 3): npm run stress -- [--only name] [--notes]. Renders every effect in
// bench/stress from four views with the timing critic and writes docs/stress (grids, results.json, README.md).
// --notes renders nothing: it only writes README.md again from the last results and the notes in brief.json.
// Needs Godot (GODOT_PATH, default godot on the PATH) and xvfb-run. Free: nothing is generated.
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

if (existsSync('.env')) process.loadEnvFile('.env');
const { values } = parseArgs({ options: { only: { type: 'string' }, notes: { type: 'boolean' } } });

const { createGodotRenderer } = await import('../app/api/src/agent/render.ts');
const { runStress, stressPlan, stressReadme } = await import('../app/api/src/agent/stress.ts');

const outDir = resolve('docs/stress');
const renderer = createGodotRenderer({
  godotPath: process.env.GODOT_PATH || 'godot',
  engineDir: resolve(process.env.ENGINE_DIR || 'engine'),
  pythonPath: process.env.PYTHON_PATH || 'python3',
  timeoutMs: 600_000,
});
const fresh = values.notes ? [] : await runStress({ dir: resolve('bench/stress'), outDir, renderer, ...(values.only ? { only: values.only } : {}), log: (s) => console.log(s) });
// with --only, keep the other effects' last results
const file = resolve(outDir, 'results.json');
const old = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
const results = [...old.filter((r) => !fresh.some((f) => f.name === r.name)), ...fresh].sort((a, b) => a.name.localeCompare(b.name));
// the plan, verdicts and notes are always read again (plan_parts and brief.json), so a change shows without a new render
for (const r of results) {
  const b = JSON.parse(readFileSync(resolve('bench/stress', r.name, 'brief.json'), 'utf8'));
  Object.assign(r, stressPlan(b.brief), { verdict: b.verdict ?? null, note: b.note ?? '', weak: b.weak ?? [] });
}
await writeFile(file, JSON.stringify(results, null, 1) + '\n');
const webFile = resolve('bench/stress/web.json');
const web = existsSync(webFile) ? JSON.parse(readFileSync(webFile, 'utf8')) : null;
await writeFile(resolve(outDir, 'README.md'), stressReadme(results, web));
console.log(`Wrote docs/stress (${results.length} effects).`);
