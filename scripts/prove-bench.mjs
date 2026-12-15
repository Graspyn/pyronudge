// Proving the bar (spec 93d): eighteen new prompts, six per look, none an exemplar's kind, each built by the AI path
// through the MCP tools only (at most 8 rounds), first with the tools as they were (before) and again after the gaps
// that repeated were fixed in the tools, the playbook, the recipes and the critic (after).
// For every brief in bench/prove/briefs.json it reads bench/prove/<look>/<id>/: before.json (rounds, the bar per
// criterion and the eye verdict of the first run; its sheet is in docs/prove-93d/before/), after.fx.json (the graph the
// second run saved) and after.json (rounds and the eye verdict of the second run). It scores the after graph by its
// look's rubric, renders it next to the look's north stars and as a strip from the look's main camera and a second
// view, and writes docs/prove-93d/results.json and the report docs/prove-93d/README.md.
//   npm run prove-bench                     every brief whose after graph changed since the last run
//   npm run prove-bench -- --all            every brief
//   npm run prove-bench -- --only <id>      the briefs whose id contains this
//   npm run prove-bench -- --notes          renders nothing: writes the report again from results.json
// Needs Godot 4.7 and xvfb-run. Free: nothing is generated.
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

if (existsSync('.env')) process.loadEnvFile('.env');
const { values } = parseArgs({ options: { all: { type: 'boolean' }, only: { type: 'string' }, notes: { type: 'boolean' } } });

const root = resolve(import.meta.dirname, '..');
const benchDir = join(root, 'bench/prove');
const outDir = join(root, 'docs/prove-93d');
const tmpDir = join(root, 'app/.data/tmp');
await mkdir(join(outDir, 'after'), { recursive: true });
await mkdir(tmpDir, { recursive: true });

const { parseGraph } = await import('@fx/shared');
const { CRITERIA } = await import('../app/api/src/agent/bar.ts');

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const briefs = read(join(benchDir, 'briefs.json')).map((b) => {
  const dir = join(benchDir, b.id);
  const graphFile = join(dir, 'after.fx.json');
  let graph = null;
  if (existsSync(graphFile)) {
    const p = parseGraph(read(graphFile));
    if (!p.ok) throw new Error(`${b.id}/after.fx.json: ${p.issues.join('; ')}`);
    graph = p.graph;
  }
  return { ...b, before: read(join(dir, 'before.json')), afterRun: existsSync(join(dir, 'after.json')) ? read(join(dir, 'after.json')) : null, graph };
});

const resultsFile = join(outDir, 'results.json');
const old = existsSync(resultsFile) ? read(resultsFile) : [];
const fresh = [];

if (!values.notes) {
  const godot = process.env.GODOT_PATH;
  if (!godot) {
    console.error('Set GODOT_PATH to a Godot 4.7 binary.');
    process.exit(1);
  }
  const sharp = (await import('sharp')).default;
  const { createGodotRenderer, liftViews, viewGrid, stripTimes, CLIP_TAIL_S } = await import('../app/api/src/agent/render.ts');
  const { createGodotPerfMeter, perfReport } = await import('../app/api/src/agent/perf.ts');
  const { checkBar } = await import('../app/api/src/agent/check-bar.ts');
  const { lookOf, MAIN_VIEW, SECOND_VIEW } = await import('../app/api/src/agent/bar.ts');
  const { probeGraph } = await import('../app/api/src/agent/timing.ts');
  const { graphHash } = await import('../app/api/src/exemplar-clips.ts');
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
    if (!b.graph) continue;
    if (values.only && !b.id.includes(values.only)) continue;
    const hash = graphHash(b.graph);
    const prev = old.find((r) => r.id === b.id);
    if (!values.all && !values.only && prev?.hash === hash) continue;
    console.log(`${b.id}: ${b.brief}`);
    const t0 = Date.now();
    const file = b.id.replace('/', '_');
    const r = await checkBar(deps, b.graph, { compare: true, label: `${b.id.split('/')[1]} (after)` });
    if (r.sheet) await sharp(r.sheet).jpeg({ quality: 72 }).toFile(join(outDir, 'after', `${file}_north_stars.jpg`));
    // spec 95b: what the rubric read, so the rubric can be held to the eye's verdicts without rendering (bar.test.ts)
    await writeFile(join(benchDir, b.id, 'after.measure.json'), `${JSON.stringify({ hash, ...r.measure }, null, 1)}\n`);
    // the 2-view strip: the look's main camera and its second view, six moments over the effect and its tail
    const look = lookOf(b.graph.style_pack);
    const length = typeof b.graph.length === 'number' ? b.graph.length : 1;
    const clip = await renderer.clip(probeGraph(b.graph), {
      texDir,
      times: stripTimes(6, 0, length + CLIP_TAIL_S),
      view: { camera: 'wide', width: 480, height: 360, settle: 2 },
      views: [MAIN_VIEW[look], SECOND_VIEW[look]],
    });
    const grid = await viewGrid(await liftViews(clip.views), clip.times, 300);
    await sharp(grid).jpeg({ quality: 72 }).toFile(join(outDir, 'after', `${file}.jpg`));
    fresh.push({
      id: b.id,
      hash,
      score: r.report.score,
      verdict: r.report.verdict,
      criteria: Object.fromEntries(r.report.criteria.map((c) => [c.criterion, c.score])),
      fix: r.report.fix,
      gap: r.answer.vsNorthStars.score.gap,
      layers: b.graph.layers.length,
      strip: `after/${file}.jpg`,
      sheet: r.sheet ? `after/${file}_north_stars.jpg` : null,
    });
    console.log(`  ${b.before.score} -> ${r.report.score} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  }
}

const results = briefs.map((b) => {
  const after = fresh.find((r) => r.id === b.id) ?? old.find((r) => r.id === b.id)?.after ?? null;
  return {
    id: b.id,
    look: b.look,
    brief: b.brief,
    before: { ...b.before, sheet: `before/${b.id.replace('/', '_')}.jpg` },
    after: after && { ...after, rounds: b.afterRun?.rounds ?? null, forced: b.afterRun?.forced ?? false, eye: b.afterRun?.eye ?? null, note: b.afterRun?.note ?? '' },
  };
});
await writeFile(resultsFile, `${JSON.stringify(results, null, 1)}\n`);
await writeFile(join(outDir, 'README.md'), report(results, existsSync(join(benchDir, 'notes.json')) ? read(join(benchDir, 'notes.json')) : {}));
console.log(`Wrote docs/prove-93d (${results.length} briefs).`);

function report(results, notes) {
  const f1 = (x) => (typeof x === 'number' ? x.toFixed(1) : '-');
  const mean = (xs) => (xs.length ? xs.reduce((a, c) => a + c, 0) / xs.length : null);
  const count = (rs, which, eye) => rs.filter((r) => r[which]?.eye === eye).length;
  const eyes = (rs, which) => `${count(rs, which, 'at')} / ${count(rs, which, 'near')} / ${count(rs, which, 'below')}`;
  const looks = [...new Set(results.map((r) => r.look))];
  const summary = [...looks, 'all'].map((look) => {
    const rs = look === 'all' ? results : results.filter((r) => r.look === look);
    const per = CRITERIA.map((c) => `${f1(mean(rs.map((r) => r.before.criteria?.[c]).filter((x) => typeof x === 'number')))} → ${f1(mean(rs.map((r) => r.after?.criteria?.[c]).filter((x) => typeof x === 'number')))}`);
    return `| ${look} | ${eyes(rs, 'before')} → **${eyes(rs, 'after')}** | ${f1(mean(rs.map((r) => r.before.score)))} → ${f1(mean(rs.map((r) => r.after?.score).filter((x) => typeof x === 'number')))} | ${per.join(' | ')} |`;
  });
  const rows = results.map(
    (r) => `| [${r.id}](#${r.id.replace('/', '')}) | ${r.brief} | ${r.before.rounds} · ${f1(r.before.score)} · ${r.before.eye} | ${r.after?.rounds ?? '-'}${r.after?.forced ? ' (forced)' : ''} · ${f1(r.after?.score)} · **${r.after?.eye ?? '-'}** |`,
  );
  const details = results.map((r) => {
    const crit = CRITERIA.map((c) => `${c} ${f1(r.before.criteria?.[c])} → ${f1(r.after?.criteria?.[c])}`).join(', ');
    return `### ${r.id}

<a id="${r.id.replace('/', '')}"></a>${r.brief}

Before: ${r.before.rounds} rounds, bar ${f1(r.before.score)}, by eye **${r.before.eye}**. ${r.before.note[0].toUpperCase()}${r.before.note.slice(1)}. [Sheet](${r.before.sheet}).

After: ${r.after?.rounds ?? '-'} rounds${r.after?.forced ? ' (saved with force past a timing check)' : ''}, bar ${f1(r.after?.score)}, by eye **${r.after?.eye ?? '-'}**. ${r.after?.note ?? ''}

Per criterion: ${crit}.

![${r.id}: after, the main camera and a second view](${r.after?.strip})

${r.after?.sheet ? `[After next to the north stars](${r.after.sheet}).` : ''}${r.after?.fix?.length ? ` The bar still asks for: ${r.after.fix.map((x) => x.split(':')[0]).join('; ')}.` : ''}`;
  });
  const list = (xs) => (xs ?? []).map((x) => `- ${x}`).join('\n');
  const at = results.filter((r) => r.after?.eye === 'at').length;
  const below = results.filter((r) => r.after?.eye === 'below').length;
  return `# Proving the bar on eighteen new prompts (spec 93d)

Eighteen prompts that none of the exemplars covers, six per look, each built by the AI path through the MCP tools only
(at most 8 rounds; a round is one edit call, check_bar and render calls do not count). **Before**: the tools as they
were after spec 93c. **After**: the same prompts in a fresh project once the gaps that repeated were fixed. Every
verdict is by eye, next to the look's north stars and from the look's main camera and a second view; the rubric
score is beside it because it is too lenient to stand alone (${results.filter((r) => r.before.verdict === 'at the bar').length} of the eighteen first runs scored at the bar
while the eye put none there; ${results.filter((r) => r.after?.verdict === 'at the bar').length} of the second while the eye put ${results.filter((r) => r.after?.eye === 'at').length} there). No paid generation: every texture is a stock or library one, every mesh procedural.

**Result: ${at} of 18 at the bar and ${below} below, against the target of 12 at the bar and none below. The target is not met.**

| look | by eye at / near / below | bar score | ${CRITERIA.join(' | ')} |
|---|---|---|${CRITERIA.map(() => '---').join('|')}|
${summary.join('\n')}

| prompt | brief | before: rounds · bar · eye | after: rounds · bar · eye |
|---|---|---|---|
${rows.join('\n')}

## What was fixed

${list(notes.fixes)}

## Gaps that remain

${list(notes.gaps)}

## Stylized impact frames

${notes.impactFrames ?? ''}

## Each prompt

${details.join('\n\n')}

Run again with \`npm run prove-bench\` (needs Godot); the graphs are in \`bench/prove/<look>/<id>/\`.
`;
}
