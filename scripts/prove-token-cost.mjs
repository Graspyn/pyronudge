// The quality check of the token-cost change: the eighteen prompts of spec 93d built again by the AI path through the MCP
// tools only (at most 8 rounds each), after the shape recipes' layers left the prompt and the playbook (they now come
// from plan_parts) and get_layer_schema without a type returns only the type names. It shows whether effects kept their
// quality and variety.
// For every brief in bench/prove/briefs.json it reads bench/prove/<look>/<id>/runtc.fx.json (the graph the rerun saved),
// runtc.json (rounds, the eye verdict, the note, the exemplar, the recipes and the MCP calls) and the make_mesh props the
// graph names (asset_<id>.glb beside it). It scores the graph by its look's rubric next to the north stars, renders the
// 2-view strip and a short motion clip, stacks the strip under the 96c result (the "before": docs/prove-96c/after/) and
// writes docs/token-cost-rerun/results.json and docs/token-cost-rerun/README.md.
//   npm run prove-token-cost                     every brief whose graph changed since the last run
//   npm run prove-token-cost -- --all            every brief
//   npm run prove-token-cost -- --only <id>      the briefs whose id contains this
//   npm run prove-token-cost -- --notes          renders nothing: writes the report again from results.json
// Needs Godot 4.7. Free: nothing is generated.
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

if (existsSync('.env')) process.loadEnvFile('.env');
const { values } = parseArgs({ options: { all: { type: 'boolean' }, only: { type: 'string' }, notes: { type: 'boolean' } } });

const root = resolve(import.meta.dirname, '..');
const benchDir = join(root, 'bench/prove');
const beforeDir = join(root, 'docs/prove-96c');
const outDir = join(root, 'docs/token-cost-rerun');
const tmpDir = join(root, 'app/.data/tmp');
for (const d of ['after', 'compare', 'motion']) await mkdir(join(outDir, d), { recursive: true });
await mkdir(tmpDir, { recursive: true });

const { parseGraph } = await import('@fx/shared');
const { CRITERIA } = await import('../app/api/src/agent/bar.ts');

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const before96 = Object.fromEntries(read(join(beforeDir, 'results.json')).map((r) => [r.id, r.after]));
const briefs = read(join(benchDir, 'briefs.json')).map((b) => {
  const dir = join(benchDir, b.id);
  const graphFile = join(dir, 'runtc.fx.json');
  let graph = null;
  if (existsSync(graphFile)) {
    const p = parseGraph(read(graphFile));
    if (!p.ok) throw new Error(`${b.id}/runtc.fx.json: ${p.issues.join('; ')}`);
    graph = p.graph;
  }
  return { ...b, before: before96[b.id], run: existsSync(join(dir, 'runtc.json')) ? read(join(dir, 'runtc.json')) : null, graph };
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
  // every brief's props in one folder: the asset ids are unique
  const copyProps = async (dir) => {
    await mkdir(dir, { recursive: true });
    for (const b of briefs)
      for (const f of await readdir(join(benchDir, b.id)))
        if (/^asset_[0-9a-f-]+\.glb$/.test(f)) await copyFile(join(benchDir, b.id, f), join(dir, f));
  };
  await copyProps(texDir);
  const deps = {
    renderer,
    tmpDir,
    // the bench graphs use stock and library textures; their make_mesh props are kept beside them as asset_<id>.glb
    writeTextures: async (_g, dir) => copyProps(dir),
    measurePerf: async (g) => perfReport((await meter.measure(g, { texDir })).engine, { graph: g }),
    barFile: null,
  };
  for (const b of briefs) {
    if (!b.graph) continue;
    if (values.only && !b.id.includes(values.only)) continue;
    const hash = graphHash(b.graph);
    const prev = old.find((r) => r.id === b.id)?.after;
    if (!values.all && !values.only && prev?.hash === hash) continue;
    console.log(`${b.id}: ${b.brief}`);
    const t0 = Date.now();
    const file = b.id.replace('/', '_');
    const r = await checkBar(deps, b.graph, { compare: true, label: `${b.id.split('/')[1]} (rerun)` });
    if (r.sheet) await sharp(r.sheet).jpeg({ quality: 72 }).toFile(join(outDir, 'after', `${file}_north_stars.jpg`));
    await writeFile(join(benchDir, b.id, 'runtc.measure.json'), `${JSON.stringify({ hash, ...r.measure }, null, 1)}\n`);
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
    // before over after: the 96c strip on top, the rerun below, at the same width
    const beforeStrip = join(beforeDir, 'after', `${file}.jpg`);
    if (existsSync(beforeStrip)) {
      const w = (await sharp(grid).metadata()).width;
      const top = await sharp(beforeStrip).resize({ width: w }).toBuffer();
      const bottom = await sharp(grid).toBuffer();
      const [ht, hb] = [(await sharp(top).metadata()).height, (await sharp(bottom).metadata()).height];
      await sharp({ create: { width: w, height: ht + hb + 8, channels: 3, background: '#111' } })
        .composite([{ input: top, top: 0, left: 0 }, { input: bottom, top: ht + 8, left: 0 }])
        .jpeg({ quality: 72 })
        .toFile(join(outDir, 'compare', `${file}.jpg`));
    }
    // motion: the main camera at 8 frames per second, small over the effect and its tail, as an animated GIF
    const n = Math.min(32, Math.max(8, Math.round((length + CLIP_TAIL_S) * 8)));
    const motion = await renderer.clip(probeGraph(b.graph), {
      texDir,
      times: stripTimes(n, 0, length + CLIP_TAIL_S),
      view: { camera: MAIN_VIEW[look], width: 240, height: 180, settle: 2 },
    });
    const frames = await Promise.all(motion.frames.map((f) => sharp(f).resize(240, 180).png().toBuffer()));
    await sharp(frames, { join: { animated: true } })
      .gif({ delay: frames.map(() => 125), loop: 0, effort: 4 })
      .toFile(join(outDir, 'motion', `${file}.gif`));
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
      compare: existsSync(beforeStrip) ? `compare/${file}.jpg` : null,
      motion: `motion/${file}.gif`,
      sheet: r.sheet ? `after/${file}_north_stars.jpg` : null,
    });
    console.log(`  ${b.before?.score} -> ${r.report.score} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  }
}

const results = briefs.map((b) => {
  const after = fresh.find((r) => r.id === b.id) ?? old.find((r) => r.id === b.id)?.after ?? null;
  const { sheet: _s, strip, ...before } = b.before ?? {};
  return {
    id: b.id,
    look: b.look,
    brief: b.brief,
    before: { ...before, strip: strip ? `../prove-96c/${strip}` : null },
    after: after && { ...after, rounds: b.run?.rounds ?? null, forced: b.run?.forced ?? false, eye: b.run?.eye ?? null, note: b.run?.note ?? '', exemplar: b.run?.exemplar ?? null, recipesReturned: b.run?.recipesReturned ?? [], recipesUsed: b.run?.recipesUsed ?? [], calls: b.run?.calls ?? null },
  };
});
await writeFile(resultsFile, `${JSON.stringify(results, null, 1)}\n`);
const notesFile = join(benchDir, 'notestc.json');
await writeFile(join(outDir, 'README.md'), report(results, existsSync(notesFile) ? read(notesFile) : {}));
console.log(`Wrote docs/token-cost-rerun (${results.length} briefs).`);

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
  const names = (xs) => (xs?.length ? xs.join(', ') : 'none');
  const rows = results.map(
    (r) =>
      `| [${r.id}](#${r.id.replace('/', '')}) | ${r.before.rounds ?? '-'} · ${f1(r.before.score)} · ${r.before.eye ?? '-'} | ${r.after?.rounds ?? '-'} · ${f1(r.after?.score)} (${r.after?.verdict ?? '-'}) · **${r.after?.eye ?? '-'}** | ${r.after?.exemplar ?? '-'} | ${names(r.after?.recipesReturned)} | ${names(r.after?.recipesUsed)} |`,
  );
  const callRows = results.map((r) => {
    const c = r.after?.calls ?? {};
    return `| ${r.id} | ${c.total ?? '-'} | ${c.get_layer_schema ?? 0} | ${c.plan_parts ?? 0} | ${c.get_effect_catalogue ?? 0} | ${c.edits ?? 0} | ${c.render_clip ?? 0} | ${c.check_bar ?? 0} | ${c.make_mesh ?? 0} | ${c.refused ?? 0} |`;
  });
  const sum = (k) => results.reduce((a, r) => a + (r.after?.calls?.[k] ?? 0), 0);
  const details = results.map((r) => {
    const crit = CRITERIA.map((c) => `${c} ${f1(r.before.criteria?.[c])} → ${f1(r.after?.criteria?.[c])}`).join(', ');
    return `### ${r.id}

<a id="${r.id.replace('/', '')}"></a>${r.brief}

96c: ${r.before.rounds ?? '-'} rounds, bar ${f1(r.before.score)}, by eye **${r.before.eye ?? '-'}**. ${r.before.note ?? ''}

Rerun: ${r.after?.rounds ?? '-'} rounds${r.after?.forced ? ' (saved over budget)' : ''}, bar ${f1(r.after?.score)} (${r.after?.verdict ?? '-'}), by eye **${r.after?.eye ?? '-'}**. ${r.after?.note ?? ''}

Per criterion (96c → rerun): ${crit}.

![${r.id}: the 96c result on top, the rerun below; the main camera and a second view](${r.after?.compare ?? r.after?.strip})

[Motion, main camera](${r.after?.motion})${r.after?.sheet ? ` · [Next to the north stars](${r.after.sheet})` : ''}${r.after?.fix?.length ? `. The bar still asks for: ${r.after.fix.map((x) => x.split(':')[0]).join('; ')}.` : '.'}`;
  });
  const list = (xs) => (xs ?? []).map((x) => `- ${x}`).join('\n');
  const total = (which) => eyes(results, which);
  return `# The eighteen prompts after the token-cost change

The eighteen prompts of [spec 93d](../prove-93d/README.md), six per look, built again by the AI path through the MCP
tools only, in a fresh project, the way [spec 96c](../prove-96c/README.md) did it: at most 8 rounds each, a round being
one edit call (update_effect_layers, use_exemplar or set_stage); reads, renders, check_bar, plan_parts, look_check and
finish_effect do not count. The server ran from this branch, where the layers of the shape recipes are no longer in the
prompt or the playbook (plan_parts returns them) and get_layer_schema without a type returns only the type names.
**Before** is the 96c result, **after** is this rerun. Every verdict is by eye, from the look's main camera and a second
view and next to the north stars; the rubric score is beside it. No paid generation: stock and library textures and
procedural meshes only.

**Result, at / near / below by eye: 96c ${total('before')}, rerun ${total('after')}.** ${notes.result ?? ''}

| look | by eye at / near / below | bar score | ${CRITERIA.join(' | ')} |
|---|---|---|${CRITERIA.map(() => '---').join('|')}|
${summary.join('\n')}

| prompt | 96c: rounds · bar · eye | rerun: rounds · bar (rubric) · eye | exemplar | recipes plan_parts returned | recipes used |
|---|---|---|---|---|---|
${rows.join('\n')}

## What got worse, and why

${list(notes.worse)}

## Were recipes missed?

${list(notes.recipes)}

## MCP calls

${notes.callsIntro ?? ''}

| prompt | calls | get_layer_schema | plan_parts | catalogue | edit calls | render_clip | check_bar | make_mesh | refused |
|---|---|---|---|---|---|---|---|---|---|
${callRows.join('\n')}
| **sum** | ${['total', 'get_layer_schema', 'plan_parts', 'get_effect_catalogue', 'edits', 'render_clip', 'check_bar', 'make_mesh', 'refused'].map(sum).join(' | ')} |

${list(notes.calls)}

## How far this can be trusted

${list(notes.limits)}

## Each prompt

${details.join('\n\n')}

Run again with \`npm run prove-token-cost\` (needs Godot); the graphs are in \`bench/prove/<look>/<id>/runtc.fx.json\`.
`;
}
