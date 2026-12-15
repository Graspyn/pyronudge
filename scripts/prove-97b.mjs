// The last look gaps, the rerun (spec 97b): the prompts the gaps of docs/prove-96c touched, built again by the AI path
// through the MCP tools only (look_check on), once charred marks, the dark distortion core, the pillar seen from above and
// cel shading on instances were in.
// For every brief in bench/prove/briefs.json with a bench/prove/<look>/<id>/run97.fx.json (the graph the rerun saved) and
// run97.json (rounds, the eye verdict and a note) it scores the graph by its look's rubric with the north stars beside
// it, renders the 2-view strip (the look's main camera and its second view) and a short motion clip from the main
// camera, stacks the strip under the 96c result (the "before": docs/prove-96c/after/) and writes
// docs/prove-97b/results.json and docs/prove-97b/README.md. It also renders close-ups of the four gaps (materials/).
//   npm run prove-97b                     every brief whose graph changed since the last run
//   npm run prove-97b -- --all            every brief
//   npm run prove-97b -- --only <id>      the briefs whose id contains this
//   npm run prove-97b -- --notes          renders nothing: writes the report again from results.json
//   npm run prove-97b -- --materials      renders the close-ups again
// Needs Godot 4.7. Free: nothing is generated.
import { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

if (existsSync('.env')) process.loadEnvFile('.env');
const { values } = parseArgs({ options: { all: { type: 'boolean' }, only: { type: 'string' }, notes: { type: 'boolean' }, materials: { type: 'boolean' } } });

const root = resolve(import.meta.dirname, '..');
const benchDir = join(root, 'bench/prove');
const beforeDir = join(root, 'docs/prove-96c');
const outDir = join(root, 'docs/prove-97b');
const tmpDir = join(root, 'app/.data/tmp');
for (const d of ['after', 'compare', 'motion', 'materials']) await mkdir(join(outDir, d), { recursive: true });
await mkdir(tmpDir, { recursive: true });

const { parseGraph } = await import('@fx/shared');
const { CRITERIA } = await import('../app/api/src/agent/bar.ts');

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const before96 = Object.fromEntries(read(join(beforeDir, 'results.json')).map((r) => [r.id, r.after]));
const briefs = read(join(benchDir, 'briefs.json')).map((b) => {
  const dir = join(benchDir, b.id);
  const graphFile = join(dir, 'run97.fx.json');
  let graph = null;
  if (existsSync(graphFile)) {
    const p = parseGraph(read(graphFile));
    if (!p.ok) throw new Error(`${b.id}/run97.fx.json: ${p.issues.join('; ')}`);
    graph = p.graph;
  }
  return { ...b, before: before96[b.id], run: existsSync(join(dir, 'run97.json')) ? read(join(dir, 'run97.json')) : null, graph };
});

/**
 * The close-ups of the materials of spec 96a: which rerun shows each, at which moments, and the middle of each view to
 * crop (left, top, width, height as shares of the frame; one per view, the look's main camera first).
 */
const MATERIALS = [
  { name: 'char', title: 'Charred marks (molten with charred 1 and embers 0.4)', id: 'semi_real/01-meteor-shower', times: [1.6, 2.6, 3.4], crop: [[0.2, 0.2, 0.6, 0.6]] },
  { name: 'pillar_from_above', title: 'The pillar from above (fire_column with its core disc and rising streaks)', id: 'semi_real/06-holy-fire-pillar', times: [0.8, 1.2, 1.6], crop: [[0.2, 0.15, 0.6, 0.6], [0.4, 0.15, 0.6, 0.6]] },
  { name: 'dark_core', title: 'A dark distortion core (distort ring with dark 0.95)', id: 'semi_real/04-gravity-well', times: [0.6, 0.9, 1.2], crop: [[0.2, 0.15, 0.6, 0.6], [0.4, 0.1, 0.6, 0.6]] },
  { name: 'cel_instances', title: 'Cel shading on instances (spikes with material cel)', id: 'anime/06-earth-spikes', times: [0.8, 1.0, 1.3], crop: [[0.3, 0.2, 0.6, 0.6], [0.35, 0.2, 0.6, 0.6]] },
];

const ran = briefs.filter((b) => b.graph);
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
  for (const b of ran) {
    if (values.only && !b.id.includes(values.only)) continue;
    const hash = graphHash(b.graph);
    const prev = old.find((r) => r.id === b.id)?.after;
    if (!values.all && !values.only && prev?.hash === hash) continue;
    console.log(`${b.id}: ${b.brief}`);
    const t0 = Date.now();
    const file = b.id.replace('/', '_');
    const r = await checkBar(deps, b.graph, { compare: true, label: `${b.id.split('/')[1]} (97b)` });
    if (r.sheet) await sharp(r.sheet).jpeg({ quality: 72 }).toFile(join(outDir, 'after', `${file}_north_stars.jpg`));
    await writeFile(join(benchDir, b.id, 'run97.measure.json'), `${JSON.stringify({ hash, ...r.measure }, null, 1)}\n`);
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
  if (values.materials || values.all || !existsSync(join(outDir, 'materials', 'char.jpg'))) {
    // the three materials of 96a, close: the middle of each view cropped from a large frame at three moments of the body
    for (const m of MATERIALS) {
      const b = briefs.find((x) => x.id === m.id);
      if (!b?.graph) continue;
      console.log(`material ${m.name}: ${m.id}`);
      const look = lookOf(b.graph.style_pack);
      const views = [MAIN_VIEW[look], SECOND_VIEW[look]];
      const clip = await renderer.clip(probeGraph(b.graph), { texDir, times: m.times, view: { camera: 'wide', width: 1280, height: 960, settle: 2 }, views });
      const rows = await liftViews(clip.views);
      const tiles = [];
      const [tw, th, gap, lh] = [420, 315, 4, 24];
      for (const [vi, row] of rows.entries())
        for (const [ti, f] of row.frames.entries()) {
          const c = m.crop[vi] ?? m.crop[0];
          const crop = { left: Math.round(c[0] * 1280), top: Math.round(c[1] * 960), width: Math.round(c[2] * 1280), height: Math.round(c[3] * 960) };
          const left = ti * (tw + gap);
          const top = vi * (th + lh + gap);
          tiles.push({ input: await sharp(f).extract(crop).resize(tw, th).toBuffer(), left, top: top + lh });
          const label = `<svg width="${tw}" height="${lh}"><text x="4" y="17" font-family="sans-serif" font-size="14" fill="#ddd">${row.view} · ${clip.times[ti].toFixed(2)} s</text></svg>`;
          tiles.push({ input: Buffer.from(label), left, top });
        }
      await sharp({ create: { width: m.times.length * (tw + gap) - gap, height: rows.length * (th + lh + gap) - gap, channels: 3, background: '#111' } })
        .composite(tiles)
        .jpeg({ quality: 80 })
        .toFile(join(outDir, 'materials', `${m.name}.jpg`));
    }
  }
}

const results = ran.map((b) => {
  const after = fresh.find((r) => r.id === b.id) ?? old.find((r) => r.id === b.id)?.after ?? null;
  const { sheet: _s, strip, ...before } = b.before ?? {};
  return {
    id: b.id,
    look: b.look,
    brief: b.brief,
    before: { ...before, strip: strip ? `../prove-96c/${strip}` : null },
    after: after && { ...after, rounds: b.run?.rounds ?? null, forced: b.run?.forced ?? false, eye: b.run?.eye ?? null, note: b.run?.note ?? '' },
  };
});
await writeFile(resultsFile, `${JSON.stringify(results, null, 1)}\n`);
const notesFile = join(benchDir, 'notes97.json');
await writeFile(join(outDir, 'README.md'), report(results, existsSync(notesFile) ? read(notesFile) : {}));
console.log(`Wrote docs/prove-97b (${results.length} briefs).`);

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
    (r) =>
      `| [${r.id}](#${r.id.replace('/', '')}) | ${r.brief} | ${r.before.rounds ?? '-'} · ${f1(r.before.score)} · ${r.before.eye ?? '-'} | ${r.after?.rounds ?? '-'}${r.after?.forced ? ' (forced)' : ''} · ${f1(r.after?.score)} (${r.after?.verdict ?? '-'}) · **${r.after?.eye ?? '-'}** |`,
  );
  const details = results.map((r) => {
    const crit = CRITERIA.map((c) => `${c} ${f1(r.before.criteria?.[c])} → ${f1(r.after?.criteria?.[c])}`).join(', ');
    return `### ${r.id}

<a id="${r.id.replace('/', '')}"></a>${r.brief}

96c: ${r.before.rounds ?? '-'} rounds, bar ${f1(r.before.score)}, by eye **${r.before.eye ?? '-'}**. ${r.before.note ?? ''}

97b: ${r.after?.rounds ?? '-'} rounds${r.after?.forced ? ' (saved with force past a timing check)' : ''}, bar ${f1(r.after?.score)} (${r.after?.verdict ?? '-'}), by eye **${r.after?.eye ?? '-'}**. ${r.after?.note ?? ''}

Per criterion (96c → 97b): ${crit}.

${r.after?.compare ? `![${r.id}: the 96c result on top, the rerun below; the main camera and a second view](${r.after.compare})` : `![${r.id}: the rerun, the main camera and a second view](${r.after?.strip})`}

[Motion, main camera](${r.after?.motion})${r.after?.sheet ? ` · [Next to the north stars](${r.after.sheet})` : ''}${r.after?.fix?.length ? `. The bar still asks for: ${r.after.fix.map((x) => x.split(':')[0]).join('; ')}.` : '.'}`;
  });
  const list = (xs) => (xs ?? []).map((x) => `- ${x}`).join('\n');
  const at = results.filter((r) => r.after?.eye === 'at').length;
  const below = results.filter((r) => r.after?.eye === 'below').length;
  const mats = MATERIALS.map((m) => `### ${m.title}\n\nFrom [${m.id}](#${m.id.replace('/', '')}), the middle of the look's main camera (top row) and its second view (bottom row), at three moments.\n\n![${m.title}](materials/${m.name}.jpg)`).join('\n\n');
  return `# The last look gaps: the affected prompts again (spec 97b)

The prompts that the gaps of [spec 96c](../prove-96c/README.md) touched, built again by the AI path through the MCP tools
only, in a fresh project, once the four fixes of this package were in: charred ground marks, a dark distortion core, a
fire column that reads from above and cel shading on instances. A round is one edit call (save_effect_version,
update_effect_layers, use_exemplar or set_stage; compose_effect only made the effect; render_clip, check_bar,
look_check and finish_effect do not count). finish_effect showed every effect next to the north stars of its look and
saved only after look_check was answered. Each rerun started from the 96c graph of its prompt (the layout that already
read) and changed what its gap was about, so the difference is the one this package makes. **Before** is the 96c
result; **after** is this rerun. Every verdict is by eye, from the look's main camera and a second view and next to the
north stars; the rubric score is beside it. No paid generation.

**Result: ${at} of ${results.length} at the bar by eye, ${below} below (96c: ${count(results, 'before', 'at')} of ${results.length}).**

| look | by eye at / near / below | bar score | ${CRITERIA.join(' | ')} |
|---|---|---|${CRITERIA.map(() => '---').join('|')}|
${summary.join('\n')}

| prompt | brief | 96c: rounds · bar · eye | 97b: rounds · bar (rubric) · eye |
|---|---|---|---|
${rows.join('\n')}

## The four gaps, close

${mats}

## What was fixed in this package

${list(notes.fixes)}

## Rubric and eye

${notes.rubric ?? ''}

## Gaps that remain

${list(notes.gaps)}

## Each prompt

${details.join('\n\n')}

Run again with \`npm run prove-97b\` (needs Godot); the graphs are in \`bench/prove/<look>/<id>/run97.fx.json\`.
`;
}
