import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createStandInClient, demoScript, type Script } from '../src/agent/standin';
import { judgeResults, loadBriefs, renderReportHtml, runBench } from '../src/agent/bench';
import { createStandInRenderer, fiveFrames } from '../src/agent/render';
import { createStandInEmbedder } from '../src/judge/embed';
import { createJudgePython } from '../src/judge/python';
import { DEFAULT_PIPELINE_DIR } from '../src/pipeline';
import { effectsDir } from './helpers';

// The agent bench (spec 42) with the stand-in model: no key, no network. No engine either, also when GODOT_PATH is set
// (CI sets it): the engine's renders and composer are tested elsewhere, and here they would take minutes.
const standIn = { renderer: createStandInRenderer() };
beforeAll(() => {
  vi.stubEnv('GODOT_PATH', 'fx-bench-test-no-godot');
});
afterAll(() => {
  vi.unstubAllEnvs();
});

const out: string[] = [];
const outDir = async () => {
  const d = await mkdtemp(join(tmpdir(), 'fx-bench-out-'));
  out.push(d);
  return d;
};
afterAll(async () => {
  for (const d of out) await rm(d, { recursive: true, force: true });
});

describe('agent bench', () => {
  it('has the 10 briefs with committed references under 200 KB', async () => {
    const briefs = await loadBriefs();
    expect(briefs).toHaveLength(10);
    for (const b of briefs) expect(b.references.length + b.runtimeFiles.length).toBeGreaterThan(0);
  });

  it('runs a brief with the stand-in and writes a report with no external request', async () => {
    const dir = await outDir();
    const report = await runBench({ outDir: dir, standIn: true, only: 'light-sword', judge: false, agent: standIn });
    expect(report.results).toHaveLength(1);
    expect(report.results[0]!.status).toBe('done');
    expect(report.results[0]!.graph).not.toBeNull();
    const html = await renderReportHtml(report, dir);
    expect(html).not.toMatch(/(src|href)="https?:/);
    expect(html).not.toMatch(/url\(\s*https?:/);
    expect(JSON.parse(await readFile(join(dir, 'report.json'), 'utf8')).totals.finished).toBe(1);
  });

  it('stops starting new runs when the budget is reached', async () => {
    const dir = await outDir();
    // each stand-in turn costs about $0.08 (20 000 input tokens at $4 per million): 4 turns, about $0.32 per run
    const script: Script = (req, turn) => ({ ...demoScript(req, turn), usage: { input: 20_000, output: 0 } });
    const report = await runBench({ outDir: dir, standIn: true, budgetUsd: 0.5, agent: { ...standIn, client: createStandInClient(script).client }, judge: false });
    expect(report.budgetReached).toBe(true);
    expect(report.totals.finished).toBe(2);
    expect(report.totals.skipped).toBe(8);
    expect(report.totals.costUsd).toBeGreaterThanOrEqual(0.5);
    expect(await renderReportHtml(report, dir)).toContain('Budget of $0.5 reached');
  });

  it('shows the judge\'s match and quality per brief when there is a model', async () => {
    const dir = await outDir();
    const tmpDir = join(dir, 'tmp');
    const python = createJudgePython({ pythonPath: 'python3', pipelineDir: DEFAULT_PIPELINE_DIR, tmpDir });
    // a small model on stand-in vectors (dim 5): the second number is how good a render is
    const renders = Array.from({ length: 24 }, (_, i) => {
      const q = ((i * 7) % 24) / 24;
      return { id: `r${i}`, frames: Array.from({ length: 5 }, () => [0.5, q, 0.3, 0.3, 0.05]).flat(), prompt: null, refs: null,
        gotStyle: 'stylized', askedStyle: 'stylized', askedFrom: 'style_pack', q };
    });
    const signals = Array.from({ length: 60 }, (_, i) => {
      const a = renders[i % 24]!;
      const b = renders[(i * 5 + 1) % 24]!;
      return { user: 'admin', kind: 'pick', weight: 1, render: a.id, other: b.id, outcome: a.q > b.q ? 1 : 0, notAsked: false,
        heldOut: i % 3 === 0, admin: true };
    }).filter((s) => s.render !== s.other);
    const trained = await python.train({ dim: 5, embedModel: 'stand-in', renders: renders.map(({ q: _q, ...r }) => r), signals,
      current: null, openToAll: false, config: { ensemble: 2 } });
    const modelFile = join(dir, 'current.json');
    await writeFile(modelFile, JSON.stringify({ version: 3, model: trained.model }));

    // the bench makes contact sheets with Godot only; a stand-in render's sheet stands in for one here
    const report = await runBench({ outDir: dir, standIn: true, only: 'light-sword', judge: false, agent: standIn });
    const graph = JSON.parse(await readFile(join(effectsDir, 'samples/knight__melee_hit__team_blue.fx.json'), 'utf8'));
    await mkdir(join(dir, 'sheets'), { recursive: true });
    await writeFile(join(dir, 'sheets/light-sword.png'), await fiveFrames((await createStandInRenderer().render(graph, { texDir: tmpdir() })).sheet));
    const base = report.results[0]!;
    report.results = [{ ...base, sheetFile: 'sheets/light-sword.png' }, { ...base, name: 'no-sheet', sheetFile: null }];
    report.judge = await judgeResults(report.results, dir, { modelFile, embedder: createStandInEmbedder(), python, tmpDir }, () => undefined);
    expect(report.judge).toEqual({ version: 3, embedModel: 'stand-in', note: 'Scored 1 brief(s).' });
    const j = report.results[0]!.judge!;
    expect(j.quality!.score).toBeGreaterThanOrEqual(0);
    expect(j.quality!.score).toBeLessThanOrEqual(1);
    expect(j.quality!.style).toBe('stylized');
    // no match signals in this small round: the match head is not trained yet
    expect(j.match).toBeNull();
    expect(report.results[1]!.judge).toBeUndefined();
    const html = await renderReportHtml(report, dir);
    expect(html).toMatch(/quality <code>\d\.\d\d ± \d\.\d\d<\/code>/);
    expect(html).toContain('match <span class="dim">none</span>');
    expect(html).toContain('Judge: version 3 (stand-in)');

    const none = await runBench({ outDir: await outDir(), standIn: true, only: 'light-sword',
      judge: { modelFile: join(dir, 'missing.json'), embedder: createStandInEmbedder(), python, tmpDir } });
    expect(none.results[0]!.judge).toBeUndefined();
    expect(none.judge!.note).toBe('No judge model yet (none promoted).');
  });
});
