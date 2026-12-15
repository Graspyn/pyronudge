import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import type { AgentRun, Asset, Effect, EffectVersion, FxGraph, Project } from '@fx/shared';
import { buildApp } from '../app';
import { judgeModelFile, openDeps } from '../boot';
import { createPythonEmbedder, type Embedder } from '../judge/embed';
import { createJudgePython, type JudgePython, type ScoreResult } from '../judge/python';
import { scoreSheet } from '../judge/sheet-score';
import { loadConfig, type Config } from '../config';
import { agentRuns } from '../db/schema';
import { createTools } from '../tools';
import { createAnthropic } from '../anthropic';
import type { AgentOptions } from './index';
import { createGodotRenderer, createStandInRenderer, fiveFrames } from './render';

export { fiveFrames } from './render';
import { createStandInClient, demoScript } from './standin';

// The test bench of the effect agent (spec 42): runs the agent on a fixed set of briefs against an API started
// in-process on a temporary data folder, and writes one report a person can judge in two minutes. It only measures;
// it changes nothing in the agent.

/** A file of a brief that is copied in at run time (a video too big to commit). */
export type RuntimeFile = { file: string; from: string; role: 'style' | 'motion' | 'keyframe'; note?: string; preview?: string };

export type Brief = {
  name: string;
  dir: string;
  description: string;
  /** The role of the committed reference pictures when they name none. */
  role: 'style' | 'motion' | 'keyframe';
  target: string;
  references: { file: string; role?: 'style' | 'motion' | 'keyframe'; note?: string }[];
  runtimeFiles: RuntimeFile[];
};

export const DEFAULT_BRIEFS_DIR = resolve(import.meta.dirname, '../../../../bench/briefs');

export async function loadBriefs(dir = DEFAULT_BRIEFS_DIR, only?: string): Promise<Brief[]> {
  const names = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name).sort();
  const briefs: Brief[] = [];
  for (const name of names) {
    if (only && !name.includes(only)) continue;
    const raw = JSON.parse(await readFile(join(dir, name, 'brief.json'), 'utf8')) as Partial<Brief>;
    if (!raw.description) throw new Error(`bench/briefs/${name}/brief.json has no description`);
    briefs.push({
      name,
      dir: join(dir, name),
      description: raw.description,
      role: raw.role ?? 'style',
      target: raw.target ?? 'mobile',
      references: raw.references ?? [],
      runtimeFiles: raw.runtimeFiles ?? [],
    });
  }
  if (only && briefs.length === 0) throw new Error(`No brief matches "${only}".`);
  return briefs;
}

export type BriefResult = {
  name: string;
  description: string;
  status: 'done' | 'failed' | 'cancelled' | 'skipped';
  /** Why a brief was skipped or failed. */
  reason: string | null;
  steps: string[];
  toolCalls: number;
  /** The distinct kinds of step, in order of first use, for a quick view of what the agent did. */
  stepKinds: string[];
  costUsd: number;
  tokenCostUsd: number;
  assetCostUsd: number;
  durationS: number;
  note: string | null;
  graph: FxGraph | null;
  /** Files next to the report, relative to its folder. */
  referenceFile: string | null;
  sheetFile: string | null;
  missingFiles: string[];
  /** The effect's style pack, for the judge's scores. */
  stylePack?: string;
  /** The judge's scores of the contact sheet (spec 60); null without a judge model or a sheet. */
  judge?: ScoreResult | null;
};

export type Report = {
  date: string;
  model: string;
  standIn: boolean;
  budgetUsd: number;
  budgetReached: boolean;
  renderer: string;
  totals: { finished: number; failed: number; skipped: number; costUsd: number; averageDurationS: number };
  results: BriefResult[];
  /** The judge model the scores come from, or why there are none. */
  judge?: { version: number | null; embedModel: string | null; note: string };
};

/** The judge for the bench: the current model file and the embedder that reads the sheets. */
export type BenchJudge = { modelFile: string; embedder: Embedder | null; python: JudgePython; tmpDir: string };

export type BenchOptions = {
  only?: string;
  model?: string;
  budgetUsd?: number;
  standIn?: boolean;
  outDir: string;
  briefsDir?: string;
  /** Tests: replace the agent's model client and renderer. */
  agent?: Partial<AgentOptions>;
  /** The judge's scores per brief; false turns them off. Default: the current model of DATA_DIR, when there is one. */
  judge?: BenchJudge | false;
  log?: (line: string) => void;
};

/** The judge of the app's own data folder: the model file the API writes when a version is promoted. */
export function defaultBenchJudge(cfg: Config = loadConfig()): BenchJudge {
  const pythonPath = process.env.JUDGE_PYTHON_PATH || cfg.pipeline.pythonPath;
  const tmpDir = join(cfg.dataDir, 'tmp');
  const { embedder, modelDir } = cfg.judge;
  return {
    modelFile: judgeModelFile(cfg),
    tmpDir,
    python: createJudgePython({ pythonPath, pipelineDir: cfg.pipeline.pipelineDir, tmpDir }),
    embedder: embedder === 'off' ? null : createPythonEmbedder({ pythonPath, pipelineDir: cfg.pipeline.pipelineDir, backend: embedder, modelDir }),
  };
}

/** Adds the judge's quality and match to each brief with a contact sheet. Never fails the bench. */
export async function judgeResults(results: BriefResult[], outDir: string, judge: BenchJudge | false, log: (l: string) => void) {
  if (!judge) return { version: null, embedModel: null, note: 'Judge scores are turned off.' };
  if (!existsSync(judge.modelFile)) return { version: null, embedModel: null, note: 'No judge model yet (none promoted).' };
  if (!judge.embedder) return { version: null, embedModel: null, note: 'The judge embedder is off (JUDGE_EMBEDDER=off).' };
  let file: { version?: number; model?: Record<string, unknown> };
  try {
    file = JSON.parse(await readFile(judge.modelFile, 'utf8')) as typeof file;
  } catch {
    return { version: null, embedModel: null, note: 'The judge model file could not be read.' };
  }
  const model = file.model;
  if (!model) return { version: null, embedModel: null, note: 'The judge model file is from an older version; train once.' };
  const info = { version: file.version ?? null, embedModel: typeof model.embedModel === 'string' ? model.embedModel : null };
  let scored = 0;
  for (const r of results) {
    if (!r.sheetFile) continue;
    try {
      r.judge = await scoreSheet({
        sheet: await readFile(join(outDir, r.sheetFile)),
        text: r.description,
        stylePack: r.stylePack ?? 'stylized-mobile',
        model,
        embedder: judge.embedder,
        python: judge.python,
        tmpDir: judge.tmpDir,
      });
      if (r.judge) scored++;
    } catch (err) {
      log(`${r.name}: no judge score (${err instanceof Error ? err.message : String(err)})`);
      r.judge = null;
    }
  }
  const note = scored
    ? `Scored ${scored} brief(s).`
    : 'No brief was scored (no contact sheets, or the model reads another embedder\'s vectors).';
  return { ...info, note };
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const round4 = (n: number) => Math.round(n * 1e4) / 1e4;

function multipartBody(fileName: string, content: Buffer) {
  const boundary = `----bench${Math.random().toString(16).slice(2)}`;
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: application/octet-stream\r\n\r\n`);
  return {
    payload: Buffer.concat([head, content, Buffer.from(`\r\n--${boundary}--\r\n`)]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  };
}

export async function runBench(opts: BenchOptions): Promise<Report> {
  const log = opts.log ?? (() => undefined);
  const budgetUsd = opts.budgetUsd ?? 5;
  const briefs = await loadBriefs(opts.briefsDir, opts.only);
  const date = new Date().toISOString().slice(0, 10);
  await mkdir(opts.outDir, { recursive: true });
  const dataDir = await mkdtemp(join(tmpdir(), 'fx-bench-'));
  const env: NodeJS.ProcessEnv = { ...process.env, DATA_DIR: dataDir, STORAGE_DRIVER: 'local', DATABASE_URL: '' };
  if (opts.model) env.AGENT_MODEL = opts.model;
  // the bench builds its own agent options; keep the API from being set to a stand-in by the environment
  delete env.AGENT_STANDIN;
  const cfg = loadConfig(env);
  const opened = await openDeps(cfg);
  const agent: AgentOptions = {
    ...createAgentOptions(cfg, { standIn: opts.standIn ?? false, model: opts.model ?? cfg.agent.model }),
    ...opts.agent,
  };
  const app = await buildApp({ ...opened.deps, devUser: opened.devUser, agent });
  const tools = createTools(opened.deps);
  const user = opened.devUser;
  const results: BriefResult[] = [];
  let spent = 0;
  let budgetReached = false;
  try {
    const projectRes = await app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Agent bench' } });
    const project = projectRes.json() as Project;
    for (const brief of briefs) {
      if (spent >= budgetUsd) {
        budgetReached = true;
        log(`${brief.name}: skipped, budget of $${budgetUsd} reached`);
        results.push(skipped(brief, `Budget of $${budgetUsd} reached before this brief.`));
        continue;
      }
      log(`${brief.name}: running`);
      const result = await runOne({ brief, app, project, tools, user, agent, outDir: opts.outDir, db: opened.deps.db, dataDir });
      spent += result.costUsd;
      log(`${brief.name}: ${result.status}, $${result.costUsd.toFixed(4)}, ${result.durationS.toFixed(1)} s`);
      results.push(result);
    }
  } finally {
    await app.close();
    await opened.close();
    await rm(dataDir, { recursive: true, force: true });
  }
  const ran = results.filter((r) => r.status !== 'skipped');
  const report: Report = {
    date,
    model: agent.model,
    standIn: opts.standIn ?? false,
    budgetUsd,
    budgetReached,
    renderer: agent.renderer?.label ?? 'none',
    totals: {
      finished: results.filter((r) => r.status === 'done').length,
      failed: results.filter((r) => r.status === 'failed' || r.status === 'cancelled').length,
      skipped: results.filter((r) => r.status === 'skipped').length,
      costUsd: round4(spent),
      averageDurationS: ran.length ? Math.round((sum(ran.map((r) => r.durationS)) / ran.length) * 10) / 10 : 0,
    },
    results,
    judge: await judgeResults(results, opts.outDir, opts.judge ?? defaultBenchJudge(), log),
  };
  await writeFile(join(opts.outDir, 'report.json'), JSON.stringify(report, null, 2));
  return report;
}

function skipped(brief: Brief, reason: string): BriefResult {
  return {
    name: brief.name,
    description: brief.description,
    status: 'skipped',
    reason,
    steps: [],
    toolCalls: 0,
    stepKinds: [],
    costUsd: 0,
    tokenCostUsd: 0,
    assetCostUsd: 0,
    durationS: 0,
    note: null,
    graph: null,
    referenceFile: null,
    sheetFile: null,
    missingFiles: [],
  };
}

type RunCtx = {
  brief: Brief;
  app: Awaited<ReturnType<typeof buildApp>>;
  project: Project;
  tools: ReturnType<typeof createTools>;
  user: Awaited<ReturnType<typeof openDeps>>['devUser'];
  agent: AgentOptions;
  outDir: string;
  db: Awaited<ReturnType<typeof openDeps>>['deps']['db'];
  dataDir: string;
};

async function runOne(c: RunCtx): Promise<BriefResult> {
  const { brief, app, project } = c;
  const missingFiles: string[] = [];
  const started = Date.now();
  const files: { path: string; role: 'style' | 'motion' | 'keyframe'; note?: string }[] = [];
  for (const r of brief.references) files.push({ path: join(brief.dir, r.file), role: r.role ?? brief.role, ...(r.note ? { note: r.note } : {}) });
  let previewSource: string | null = null;
  for (const rf of brief.runtimeFiles) {
    const dest = join(brief.dir, rf.file);
    // a relative path is relative to the brief's folder (bench/reference/ holds clips that are not in the repository)
    const at = (p: string) => (isAbsolute(p) ? p : join(brief.dir, p));
    if (existsSync(at(rf.from))) {
      await copyFile(at(rf.from), dest);
      files.push({ path: dest, role: rf.role, ...(rf.note ? { note: rf.note } : {}) });
      if (rf.preview && existsSync(at(rf.preview))) previewSource = at(rf.preview);
    } else {
      missingFiles.push(`${rf.file} (not found at ${at(rf.from)})`);
    }
  }
  const refImage = previewSource ?? join(brief.dir, brief.references.find((r) => /\.(png|jpe?g|webp)$/i.test(r.file))?.file ?? 'none');
  let referenceFile: string | null = null;
  if (existsSync(refImage)) {
    referenceFile = `refs/${brief.name}.png`;
    await mkdir(join(c.outDir, 'refs'), { recursive: true });
    await writeFile(join(c.outDir, referenceFile), await sharp(refImage).resize(480, 480, { fit: 'inside' }).png().toBuffer());
  }
  const base = skipped(brief, '');
  try {
    const effect = await createBriefEffect(app, project, brief, files);
    const genRes = await app.inject({ method: 'POST', url: `/api/effects/${effect.id}/generate`, payload: {} });
    if (genRes.statusCode >= 300) throw new Error(`Starting the run failed: ${genRes.body}`);
    const started0 = genRes.json() as AgentRun;
    await app.agent.settle(started0.id);
    const run = (await app.inject({ method: 'GET', url: `/api/jobs/${started0.id}` })).json() as AgentRun;
    const [row] = await c.db.select().from(agentRuns).where(eq(agentRuns.id, run.id));
    const tokenCost = row?.tokenCostUsd ?? run.costUsd;
    const assetCost = row?.generationCostUsd ?? 0;
    let graph: FxGraph | null = null;
    let sheetFile: string | null = null;
    if (run.version) {
      const v: EffectVersion = await c.tools.getVersion(c.user, { effectId: effect.id, number: run.version });
      graph = v.graph as FxGraph;
      sheetFile = await contactSheetOf(c, graph, brief.name);
    }
    const steps = run.steps.map((s) => s.text);
    return {
      ...base,
      status: run.state === 'running' ? 'failed' : run.state,
      reason: run.error,
      steps,
      toolCalls: run.toolCalls,
      stepKinds: [...new Set(steps.map((s) => s.replace(/\d+/g, 'N')))],
      costUsd: round4(run.costUsd),
      tokenCostUsd: round4(tokenCost),
      assetCostUsd: round4(assetCost),
      durationS: Math.round(((Date.now() - started) / 1000) * 10) / 10,
      note: run.note,
      graph,
      referenceFile,
      sheetFile,
      missingFiles,
      stylePack: effect.stylePack,
    };
  } catch (err) {
    return { ...base, status: 'failed', reason: err instanceof Error ? err.message : String(err), durationS: (Date.now() - started) / 1000, referenceFile, missingFiles };
  } finally {
    for (const rf of brief.runtimeFiles) await rm(join(brief.dir, rf.file), { force: true });
  }
}

/**
 * The user's side of a brief: uploads its reference files into the project, makes the effect with the brief's
 * description and target and attaches the references. Used by the bench and by the MCP tuning setup (spec 70).
 */
export async function createBriefEffect(
  app: Awaited<ReturnType<typeof buildApp>>,
  project: Project,
  brief: Brief,
  files: { path: string; role: 'style' | 'motion' | 'keyframe'; note?: string }[],
): Promise<Effect> {
  const assetIds: { assetId: string; role: string; note?: string }[] = [];
  for (const f of files) {
    const mp = multipartBody(basename(f.path), await readFile(f.path));
    const res = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/assets`, ...mp });
    if (res.statusCode >= 300) throw new Error(`Upload of ${basename(f.path)} failed: ${res.body}`);
    const asset = res.json() as Asset;
    assetIds.push({ assetId: asset.id, role: f.role, ...(f.note ? { note: f.note } : {}) });
  }
  const effectRes = await app.inject({
    method: 'POST',
    url: `/api/projects/${project.id}/effects`,
    payload: { name: brief.name, description: brief.description, target: brief.target },
  });
  if (effectRes.statusCode >= 300) throw new Error(`Creating the effect failed: ${effectRes.body}`);
  const created = effectRes.json() as { effect?: Effect } & Partial<Effect>;
  const effect = (created.effect ?? created) as Effect;
  const refRes = await app.inject({
    method: 'PUT',
    url: `/api/effects/${effect.id}/references`,
    payload: { description: brief.description, references: assetIds },
  });
  if (refRes.statusCode >= 300) throw new Error(`Attaching references failed: ${refRes.body}`);
  return effect;
}

/** Renders the saved graph with the engine and keeps 5 frames; null without a Godot renderer. */
async function contactSheetOf(c: RunCtx, graph: FxGraph, name: string): Promise<string | null> {
  if (!process.env.GODOT_PATH || !c.agent.renderer || c.agent.renderer.label !== 'godot') return null;
  const texDir = await mkdtemp(join(tmpdir(), 'fx-bench-tex-'));
  try {
    await c.tools.writeEffectTextures(c.user, { graph, dir: texDir });
    const out = await c.agent.renderer.render(graph, { texDir });
    const file = `sheets/${name}.png`;
    await mkdir(join(c.outDir, 'sheets'), { recursive: true });
    await writeFile(join(c.outDir, file), await fiveFrames(out.sheet));
    return file;
  } catch {
    return null;
  } finally {
    await rm(texDir, { recursive: true, force: true });
  }
}

/** The agent the bench runs: the stand-in model, or the Claude API (key from the environment). Same renderer rule as the server. */
export function createAgentOptions(cfg: Config, o: { standIn: boolean; model: string }): AgentOptions {
  const common = { model: o.model, effort: cfg.agent.effort, limitUsdPerRun: cfg.agent.limitUsdPerRun, engineDir: cfg.compose.engineDir };
  const godot = process.env.GODOT_PATH
    ? createGodotRenderer({ godotPath: cfg.compose.godotPath, engineDir: cfg.compose.engineDir, pythonPath: cfg.pipeline.pythonPath })
    : null;
  if (o.standIn) return { ...common, client: createStandInClient(demoScript).client, renderer: godot ?? createStandInRenderer() };
  return { ...common, client: createAnthropic(), renderer: godot };
}

// ---- the report ----

// The bench report as one static HTML file: pictures embedded, the app's design tokens, no external request.

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function dataUri(dir: string, file: string | null): Promise<string | null> {
  if (!file) return null;
  try {
    return `data:image/png;base64,${(await readFile(join(dir, file))).toString('base64')}`;
  } catch {
    return null;
  }
}

const CSS = `
:root{--bg:#141517;--panel:#1b1d20;--raised:#23262a;--line:#2b2e33;--text:#e7e5e0;--text-dim:#9a9a96;--accent:#e9a23b;--danger:#e0685a;--good:#8fd3a8;--warn:#e9c46a;--stage:#0c0d0f;
--font-sans:'IBM Plex Sans',system-ui,sans-serif;--font-mono:'IBM Plex Mono',ui-monospace,monospace;--radius:3px}
*{box-sizing:border-box}body{margin:0 auto;background:var(--bg);color:var(--text);font:13px/1.5 var(--font-sans);padding:24px;max-width:1280px}
h1{font-size:18px;margin:0 0 4px}h2{font-size:14px;margin:0}small,.dim{color:var(--text-dim)}
.totals{display:flex;gap:12px;flex-wrap:wrap;margin:16px 0}.tot{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:8px 14px}
.tot b{display:block;font:600 18px var(--font-mono)}
.banner{background:var(--raised);border:1px solid var(--warn);color:var(--warn);border-radius:var(--radius);padding:8px 12px;margin:12px 0}
.brief{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:14px;margin:14px 0}
.head{display:flex;gap:12px;align-items:baseline;justify-content:space-between}
.pill{font:11px var(--font-mono);padding:1px 8px;border-radius:99px;border:1px solid var(--line)}
.done{color:var(--good);border-color:var(--good)}.failed,.cancelled{color:var(--danger);border-color:var(--danger)}.skipped{color:var(--warn);border-color:var(--warn)}
.pics{display:flex;gap:12px;flex-wrap:wrap;margin:10px 0;align-items:flex-start}
figure{margin:0}figure img{display:block;background:var(--stage);border:1px solid var(--line);border-radius:var(--radius);max-width:100%;height:auto}
figcaption{font-size:11px;color:var(--text-dim);margin-top:2px}.ref img{max-height:200px}.sheet img{max-height:260px}
.empty{background:var(--stage);border:1px dashed var(--line);color:var(--text-dim);padding:40px 16px;font-size:11px;border-radius:var(--radius)}
dl{display:grid;grid-template-columns:110px 1fr;gap:4px 12px;margin:8px 0 0}dt{color:var(--text-dim)}dd{margin:0}
code{font-family:var(--font-mono);font-size:12px}
`;

function figure(cls: string, uri: string | null, caption: string, emptyText: string): string {
  return uri
    ? `<figure class="${cls}"><img src="${uri}" alt="${esc(caption)}"><figcaption>${esc(caption)}</figcaption></figure>`
    : `<figure class="${cls}"><div class="empty">${esc(emptyText)}</div><figcaption>${esc(caption)}</figcaption></figure>`;
}

export type Older = { report: Report; dir: string };

const pm = (s: { score: number; uncertainty: number }) => `<code>${s.score.toFixed(2)} ± ${s.uncertainty.toFixed(2)}</code>`;

function judgeLine(j: ScoreResult): string {
  const parts = [
    j.match ? `match ${pm(j.match)}${j.match.askedStyle ? ` <small>(asked ${esc(j.match.askedStyle)})</small>` : ''}` : 'match <span class="dim">none</span>',
    j.quality ? `quality ${pm(j.quality)} <small>(${esc(j.quality.style)})</small>` : 'quality <span class="dim">none</span>',
  ];
  if (j.detected && j.detected !== j.gotStyle) parts.push(`<small>looks ${esc(j.detected)}</small>`);
  return parts.join(' · ');
}

export async function renderReportHtml(report: Report, dir: string, older?: Older): Promise<string> {
  const t = report.totals;
  const blocks: string[] = [];
  for (const r of report.results) {
    const ref = await dataUri(dir, r.referenceFile);
    const sheet = await dataUri(dir, r.sheetFile);
    const before = older?.report.results.find((o) => o.name === r.name);
    const beforeSheet = older && before ? await dataUri(older.dir, before.sheetFile) : null;
    blocks.push(`<section class="brief" id="${esc(r.name)}">
<div class="head"><h2>${esc(r.name)}</h2><span class="pill ${r.status}">${r.status}</span></div>
<p>${esc(r.description)}</p>
<div class="pics">
${figure('ref', ref, 'Reference', 'no reference picture')}
${older ? figure('sheet', beforeSheet, `Before (${older.report.date})`, before ? 'no contact sheet in the older report' : 'brief not in the older report') : ''}
${figure('sheet', sheet, 'Contact sheet, 5 frames (dark plate above, bright plate below)', r.status === 'skipped' ? 'skipped' : 'no engine render (GODOT_PATH is not set)')}
</div>
<dl>
<dt>Agent's note</dt><dd>${r.note ? esc(r.note) : '<span class="dim">none</span>'}</dd>
${r.reason ? `<dt>Reason</dt><dd>${esc(r.reason)}</dd>` : ''}
${r.missingFiles.length ? `<dt>Missing files</dt><dd>${r.missingFiles.map(esc).join(', ')}</dd>` : ''}
<dt>Tools / steps</dt><dd>${r.toolCalls} tool calls: ${r.stepKinds.length ? r.stepKinds.map((s) => `<code>${esc(s)}</code>`).join(' · ') : '<span class="dim">none</span>'}</dd>
<dt>Cost</dt><dd><code>$${r.costUsd.toFixed(4)}</code> <small>(model $${r.tokenCostUsd.toFixed(4)}, assets $${r.assetCostUsd.toFixed(4)})</small></dd>
<dt>Duration</dt><dd><code>${r.durationS.toFixed(1)} s</code></dd>
${r.judge ? `<dt>Judge</dt><dd>${judgeLine(r.judge)}</dd>` : ''}
${r.graph ? `<dt>Saved graph</dt><dd>${r.graph.layers.length} layers, ${r.graph.length} s long <small>(full graph in report.json)</small></dd>` : ''}
</dl></section>`);
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Agent bench ${esc(report.date)}</title><style>${CSS}</style></head><body>
<h1>Effect agent bench</h1>
<small>${esc(report.date)} · model ${esc(report.model)}${report.standIn ? ' (stand-in, scripted)' : ''} · renderer ${esc(report.renderer)} · budget $${report.budgetUsd}</small>
<div class="totals">
<div class="tot"><b>${t.finished}</b>finished</div><div class="tot"><b>${t.failed}</b>failed</div>
${t.skipped ? `<div class="tot"><b>${t.skipped}</b>skipped</div>` : ''}
<div class="tot"><b>$${t.costUsd.toFixed(4)}</b>total cost</div><div class="tot"><b>${t.averageDurationS.toFixed(1)} s</b>average duration</div>
</div>
${report.judge ? `<small>Judge: ${report.judge.version ? `version ${report.judge.version} (${esc(report.judge.embedModel ?? '?')}), ` : ''}${esc(report.judge.note)}</small>` : ''}
${report.budgetReached ? `<div class="banner">Budget of $${report.budgetUsd} reached: the bench stopped starting new runs, ${t.skipped} brief(s) were skipped.</div>` : ''}
${blocks.join('\n')}
</body></html>`;
}

/** Writes report.html next to report.json; `compare` is the path of an older report.json. */
export async function writeReportHtml(report: Report, dir: string, compare?: string): Promise<string> {
  let older: Older | undefined;
  if (compare) older = { report: JSON.parse(await readFile(compare, 'utf8')) as Report, dir: resolve(compare, '..') };
  const file = join(dir, 'report.html');
  await writeFile(file, await renderReportHtml(report, dir, older));
  return file;
}
