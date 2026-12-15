// The bar's bench (spec 92e): briefs per look and the stress set, each built by the AI path twice: before (with the
// critic as it was: timing, two views, perf) and after (with check_bar, the rubric and the north stars side by side).
// For every brief in bench/bar/<group>/<name>/ (brief.json, before.fx.json, after.fx.json) it scores both versions by
// their look's rubric, measures their cost, and renders a strip from the look's main camera and a second view for
// each, plus the side-by-side sheet of the after version with its look's north stars. Writes docs/the-bar/<group>/,
// docs/the-bar/results.json and the report docs/the-bar/README.md.
//   npm run bar-bench                       every brief whose graphs changed since the last run
//   npm run bar-bench -- --all              every brief
//   npm run bar-bench -- --only <name>      the briefs whose name contains this
//   npm run bar-bench -- --notes            renders nothing: writes the report again from results.json and brief.json
// Needs Godot 4.7 and xvfb-run. Free: nothing is generated.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

if (existsSync('.env')) process.loadEnvFile('.env');
const { values } = parseArgs({ options: { all: { type: 'boolean' }, only: { type: 'string' }, notes: { type: 'boolean' } } });

const sharp = (await import('sharp')).default;
const { parseGraph } = await import('@fx/shared');
const { createGodotRenderer, liftViews, viewGrid, stripTimes, CLIP_TAIL_S } = await import('../app/api/src/agent/render.ts');
const { createGodotPerfMeter, perfReport } = await import('../app/api/src/agent/perf.ts');
const { checkBar } = await import('../app/api/src/agent/check-bar.ts');
const { lookOf, MAIN_VIEW, SECOND_VIEW, CRITERIA } = await import('../app/api/src/agent/bar.ts');
const { probeGraph } = await import('../app/api/src/agent/timing.ts');
const { graphHash } = await import('../app/api/src/exemplar-clips.ts');

const root = resolve(import.meta.dirname, '..');
const benchDir = join(root, 'bench/bar');
const outDir = join(root, 'docs/the-bar');
const tmpDir = join(root, 'app/.data/tmp');
await mkdir(tmpDir, { recursive: true });

function readBriefs() {
  const out = [];
  for (const group of readdirSync(benchDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
    for (const name of readdirSync(join(benchDir, group), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
      const dir = join(benchDir, group, name);
      if (!existsSync(join(dir, 'brief.json'))) continue;
      const brief = JSON.parse(readFileSync(join(dir, 'brief.json'), 'utf8'));
      const graph = (file) => {
        if (!existsSync(join(dir, file))) return null;
        const p = parseGraph(JSON.parse(readFileSync(join(dir, file), 'utf8')));
        if (!p.ok) throw new Error(`${group}/${name}/${file}: ${p.issues.join('; ')}`);
        return p.graph;
      };
      out.push({ group, name, brief, before: graph('before.fx.json'), after: graph('after.fx.json') });
    }
  }
  return out;
}

const resultsFile = join(outDir, 'results.json');
const old = existsSync(resultsFile) ? JSON.parse(readFileSync(resultsFile, 'utf8')) : [];
const briefs = readBriefs();
const fresh = [];

if (!values.notes) {
  const godot = process.env.GODOT_PATH;
  if (!godot) {
    console.error('Set GODOT_PATH to a Godot 4.7 binary.');
    process.exit(1);
  }
  const engineDir = join(root, 'engine');
  const renderer = createGodotRenderer({ godotPath: godot, engineDir, pythonPath: process.env.PYTHON_PATH || 'python3', workDir: tmpDir, timeoutMs: 600_000 });
  const meter = createGodotPerfMeter({ godotPath: godot, engineDir, workDir: tmpDir });
  const texDir = join(tmpDir, 'bar-tex');
  await mkdir(texDir, { recursive: true });
  const deps = {
    renderer,
    tmpDir,
    writeTextures: async () => undefined, // the bench graphs use stock and library textures only
    measurePerf: async (g) => perfReport((await meter.measure(g, { texDir })).engine, { graph: g }),
    barFile: null,
  };
  /** Rows of the look's main view and second view at six moments. */
  const strip = async (g, label) => {
    const look = lookOf(g.style_pack);
    const views = [MAIN_VIEW[look], SECOND_VIEW[look]];
    const length = typeof g.length === 'number' ? g.length : 1;
    const clip = await renderer.clip(probeGraph(g), { texDir, times: stripTimes(6, 0, length + CLIP_TAIL_S), view: { camera: 'wide', width: 480, height: 360, settle: 2 }, views });
    const rows = await liftViews(clip.views);
    return { rows: rows.map((r) => ({ view: `${label} · ${r.view}`, frames: r.frames })), times: clip.times };
  };
  for (const b of briefs) {
    const id = `${b.group}/${b.name}`;
    if (values.only && !id.includes(values.only)) continue;
    const hash = [b.before, b.after].map((g) => (g ? graphHash(g) : '-')).join(':');
    const prev = old.find((r) => r.id === id);
    if (!values.all && !values.only && prev?.hash === hash) continue;
    console.log(`${id}: ${b.brief.brief}`);
    const t0 = Date.now();
    const versions = {};
    const grids = [];
    for (const [which, g] of [['before', b.before], ['after', b.after]]) {
      if (!g) continue;
      const r = await checkBar(deps, g, { compare: which === 'after', label: `${b.name} (after)` });
      versions[which] = {
        layers: g.layers.length,
        score: r.report.score,
        verdict: r.report.verdict,
        criteria: Object.fromEntries(r.report.criteria.map((c) => [c.criterion, c.score])),
        fix: r.report.fix,
        perf: r.answer.criteria.perf === 'not measured' ? null : r.report.criteria.find((c) => c.criterion === 'perf')?.parts[0]?.value ?? null,
        gap: r.answer.vsNorthStars.score.gap,
      };
      const s = await strip(g, which);
      grids.push(s);
      if (r.sheet) {
        await mkdir(join(outDir, b.group), { recursive: true });
        await writeFile(join(outDir, b.group, `${b.name}_north_stars.jpg`), r.sheet);
        versions[which].sheet = `${b.group}/${b.name}_north_stars.jpg`;
      }
    }
    await mkdir(join(outDir, b.group), { recursive: true });
    const grid = await viewGrid(grids.flatMap((x) => x.rows), grids[0].times, 300);
    await sharp(grid).jpeg({ quality: 76 }).toFile(join(outDir, b.group, `${b.name}.jpg`));
    fresh.push({ id, group: b.group, name: b.name, look: lookOf((b.after ?? b.before).style_pack), hash, grid: `${b.group}/${b.name}.jpg`, ...versions });
    console.log(`  before ${versions.before?.score ?? '-'} -> after ${versions.after?.score ?? '-'} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  }
}

const results = [...old.filter((r) => !fresh.some((f) => f.id === r.id) && briefs.some((b) => `${b.group}/${b.name}` === r.id)), ...fresh].sort((a, b) => a.id.localeCompare(b.id));
for (const r of results) {
  const b = briefs.find((x) => `${x.group}/${x.name}` === r.id);
  Object.assign(r, { brief: b.brief.brief, verdict: b.brief.verdict ?? null, note: b.brief.note ?? '', changes: b.brief.changes ?? [] });
}
await mkdir(outDir, { recursive: true });
await writeFile(resultsFile, `${JSON.stringify(results, null, 1)}\n`);
await writeFile(join(outDir, 'README.md'), report(results));
console.log(`Wrote docs/the-bar (${results.length} briefs).`);

function report(results) {
  const f1 = (x) => (typeof x === 'number' ? x.toFixed(1) : '-');
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const groups = [...new Set(results.map((r) => r.group))];
  const at = (rs, which) => rs.filter((r) => r[which]?.verdict === 'at the bar').length;
  const summary = groups.map((g) => {
    const rs = results.filter((r) => r.group === g);
    const per = CRITERIA.map((c) => `${f1(mean(rs.map((r) => r.before?.criteria[c]).filter((x) => typeof x === 'number')))} → ${f1(mean(rs.map((r) => r.after?.criteria[c]).filter((x) => typeof x === 'number')))}`);
    return `| ${g} | ${rs.length} | ${f1(mean(rs.map((r) => r.before?.score).filter((x) => typeof x === 'number')))} → **${f1(mean(rs.map((r) => r.after?.score).filter((x) => typeof x === 'number')))}** | ${at(rs, 'before')} → ${at(rs, 'after')} | ${per.join(' | ')} |`;
  });
  const rows = results.map(
    (r) =>
      `| [${r.name}](${r.grid}) | ${r.look} | ${r.brief} | ${f1(r.before?.score)} (${r.before?.verdict ?? '-'}) | **${f1(r.after?.score)}** (${r.after?.verdict ?? '-'}) | ${r.before?.perf ?? '-'} → ${r.after?.perf ?? '-'} |`,
  );
  const details = results.map((r) => {
    const crit = CRITERIA.map((c) => `${c} ${f1(r.before?.criteria[c])} → ${f1(r.after?.criteria[c])}`).join(', ');
    return `### ${r.group}/${r.name}

${r.brief}

![${r.name}: before and after, two views](${r.grid})

Rows: before from the ${r.look} look's main camera and a second view, then after from the same two.${r.after?.sheet ? ` [After next to the north stars](${r.after.sheet}).` : ''}

Bar ${f1(r.before?.score)} → ${f1(r.after?.score)} (${crit}). Perf: ${r.before?.perf ?? '-'} → ${r.after?.perf ?? '-'}.

${r.changes.length ? `What the bar asked for and what changed:\n\n${r.changes.map((c) => `- ${c}`).join('\n')}\n\n` : ''}${r.after?.fix?.length ? `Still short of the bar:\n\n${r.after.fix.map((c) => `- ${c}`).join('\n')}\n\n` : ''}Verdict: **${r.verdict ?? 'unjudged'}**. ${r.note}`;
  });
  return `# The bar: before and after (spec 92e)

Each brief was built by the AI path twice. **Before**: the critic as it was (timing checks, a look from two views,
the perf budget). **After**: the same path plus \`check_bar\`, which scores the effect by its look's rubric and shows it
next to that look's three north stars from the look's main camera; the AI closed the gaps it named. Scores are the
rubric's (0 to 10; at the bar is 7.5 or more with no criterion under 5). The graphs are in \`bench/bar/<group>/<name>/\`,
the verdicts in each \`brief.json\`. Run again with \`npm run bar-bench\` (needs Godot).

| group | briefs | bar score | at the bar | ${CRITERIA.join(' | ')} |
|---|---|---|---|${CRITERIA.map(() => '---').join('|')}|
${summary.join('\n')}

| effect | look | brief | before | after | perf before → after |
|---|---|---|---|---|---|
${rows.join('\n')}

## Each effect

${details.join('\n\n')}
`;
}
