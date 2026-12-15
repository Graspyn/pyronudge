// The judge model's data side (spec 60, part a): signals from everyone's use, the renders they are about, the
// embeddings job and the rating page. Training and scoring come in part b.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, like, lt, or, sql } from 'drizzle-orm';
import sharp from 'sharp';
import {
  askedStyleOf,
  judgePickInput,
  judgeRollbackInput,
  scoreRenderInput,
  type JudgeModelVersion,
  type JudgeScore,
  judgeSettingsInput,
  parseGraph,
  rateEffectInput,
  SIGNAL_WEIGHTS,
  STRONG_SIGNALS,
  styleFamily,
  type FxGraph,
  type JudgePair,
  type JudgeRenderInfo,
  type JudgeSettings,
  type JudgeStatus,
  type SignalKind,
} from '@fx/shared';
import { fiveFrames } from '../agent/render';
import type { Renderer } from '../agent/render';
import { agentRuns, effects, effectVersions, effectReferences, assets, generationJobs, judgeModels, judgeRenders, judgeSignals, users } from '../db/schema';
import { ApiError, notFound } from '../errors';
import { isId, newId } from '../ids';
import { parseInput } from '../tools/input';
import type { CurrentUser, ToolDeps } from '../tools/context';
import type { Tools } from '../tools';
import type { Embedder } from './embed';
import type { JudgePython, RenderInput, ScoreResult } from './python';

export type { Embedder } from './embed';
export type { JudgePython } from './python';
export { darkFrames } from './frames';
import { darkFrames } from './frames';
import { encodeClip, evenly, MOTION_FRAMES, temporalFeatures } from './clip';
import { barVector, LOOKS, lookOf, scoreBar, type Look } from '../agent/bar';
import { northStars, readBarOverride, readExemplarBars, type BarOverride } from '../agent/north-star';
import { loadExemplars } from '../tools/exemplars';
import { calibrateBar as calibrateBarFromPicks, exemplarOfKey, type BarPick } from './bar';

export type JudgeOptions = {
  /** Who may open the rating page. Empty: the local development user (there are no accounts yet). */
  adminEmails: string[];
  /** Null: no embeddings job (JUDGE_EMBEDDER=off). */
  embedder: Embedder | null;
  /** Renders effect versions for the embeddings job. Null: only renders that already have a picture are embedded. */
  renderer: Renderer | null;
  /** Deleting an effect this soon after the AI made it counts against it. Default 30 minutes. */
  deleteWindowMs?: number;
  /** Where bench reports are (`<dir>/<run>/report.json`). Default: bench/out at the repository root. */
  benchOutDir?: string;
  /** The bundled effect graphs "Import effects" adds (every `*.fx.json` but the schema). Default: effects/ at the root. */
  samplesDir?: string;
  /** Renders per embeddings job. Default 8. */
  batch?: number;
  /** Renders rendered and embedded at once (JUDGE_CONCURRENCY). Default: 2 on 4 or more cores, else 1. */
  concurrency?: number;
  /** Training and scoring (python -m fxjudge). Null: no training, score_render answers available: false. */
  python?: JudgePython | null;
  /** A training round starts after this many new strong signals (default 300), or nightly when there are new ones. */
  retrainEvery?: number;
  /** Settings of the training round (pipeline/fxjudge/model.py DEFAULTS), e.g. { user_cap: 0.05 }. */
  trainConfig?: Record<string, unknown>;
  /** Where the current model is written on every promotion and rollback (DATA_DIR/judge/current.json), for the bench. */
  modelFile?: string;
  /** Where the bar's calibration from the admin's picks is written (DATA_DIR/judge/bar.json, spec 92e). */
  barFile?: string;
  /**
   * Hears every signal as it happens, whether or not the user lets it train the judge (spec 94c: the contribution
   * queue has its own consent and checks it). Errors are swallowed: a listener never breaks what the user did.
   */
  onSignal?: (user: CurrentUser, s: JudgeSignalEvent) => Promise<unknown> | unknown;
};

/** A signal as the judge saw it, for listeners (onSignal). */
export type JudgeSignalEvent = {
  kind: SignalKind;
  render: typeof judgeRenders.$inferSelect;
  other: typeof judgeRenders.$inferSelect | null;
  outcome: number;
  source: 'judge_page' | 'studio' | 'use';
};

export const DEFAULT_BENCH_OUT = resolve(import.meta.dirname, '../../../../bench/out');
/** Two renders at once on a machine with 4 or more cores, one on smaller ones. */
export function defaultJudgeConcurrency(cores = availableParallelism()): number {
  return cores >= 4 ? 2 : 1;
}

export const DEFAULT_SAMPLES_DIR = resolve(import.meta.dirname, '../../../../effects');
/** Renders of bundled graphs are keyed `sample:<path under the samples folder>` in bench_key. */
const SAMPLE = 'sample:';
const DELETE_WINDOW_MS = 30 * 60_000;
const MAX_ATTEMPTS = 3;
/** A third of the admin's picks on the rating page are held out (fixed by the pair, so the set never moves). */
const HELD_OUT_EVERY = 3;
export const JUDGE_JOB_KINDS = ['judge_embed', 'judge_clip', 'judge_train'] as const;

type RenderRow = typeof judgeRenders.$inferSelect;
type ModelRow = typeof judgeModels.$inferSelect;
/** The scores of score_render without the ids. */
export type JudgeScoreValues = Pick<Extract<JudgeScore, { available: true }>, 'quality' | 'match' | 'gotStyle' | 'rules'>;
type PickChoice = '1' | '2' | '0' | 'S';

/** A user id as the signals store it: not reversible, the same every time. */
export const userHash = (userId: string) => createHash('sha256').update(`fx-judge:${userId}`).digest('hex').slice(0, 32);

/** JSON with sorted keys, so two graphs compare equal however their keys were stored. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

/** Whether a pair of renders is in the held-out set: decided by the pair alone, so it is the same every time. */
export function heldOutPair(a: string, b: string): boolean {
  const key = [a, b].sort().join(':');
  return createHash('sha256').update(key).digest()[0]! % HELD_OUT_EVERY === 0;
}

const ratingOutcome = (r: 'up' | 'down' | number) => (r === 'up' ? 1 : r === 'down' ? 0 : (r - 1) / 4);

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.from(c as Uint8Array));
  return Buffer.concat(chunks);
}

export function createJudge(deps: ToolDeps, tools: Tools, opts: JudgeOptions) {
  const { db, storage } = deps;
  const deleteWindow = opts.deleteWindowMs ?? DELETE_WINDOW_MS;
  const benchOut = opts.benchOutDir ?? DEFAULT_BENCH_OUT;
  const samplesDir = resolve(opts.samplesDir ?? DEFAULT_SAMPLES_DIR);

  /** The bundled graphs, as paths under the samples folder (the schema folder holds no effects). */
  async function sampleFiles(): Promise<string[]> {
    if (!existsSync(samplesDir)) return [];
    const out: string[] = [];
    const walk = async (rel: string) => {
      for (const d of await readdir(join(samplesDir, rel), { withFileTypes: true })) {
        const path = rel ? `${rel}/${d.name}` : d.name;
        if (d.isDirectory() && d.name !== 'schema') await walk(path);
        else if (d.isFile() && d.name.endsWith('.fx.json')) out.push(path);
      }
    };
    await walk('');
    return out.sort();
  }

  async function sampleGraph(key: string): Promise<unknown> {
    const file = resolve(samplesDir, key.slice(SAMPLE.length));
    if (!file.startsWith(samplesDir + '/')) throw new Error('not a sample path');
    return JSON.parse(await readFile(file, 'utf8'));
  }
  const concurrency = Math.max(1, Math.floor(opts.concurrency ?? defaultJudgeConcurrency()));
  const batchSize = Math.max(opts.batch ?? 8, concurrency);
  let working = false;
  /** Renders being made now, and how long the latest ones took (for the time left on the rating page). */
  let running = 0;
  const took: number[] = [];

  const isAdmin = (user: CurrentUser) =>
    opts.adminEmails.length ? opts.adminEmails.includes(user.email.toLowerCase()) : user.email === 'dev@local';

  function requireAdmin(user: CurrentUser) {
    if (!isAdmin(user)) throw new ApiError(403, 'admin_only', 'The rating page is for admins (JUDGE_ADMIN_EMAILS).');
  }

  async function contributes(userId: string): Promise<boolean> {
    return (await settingsOf(userId)).contribute;
  }

  async function settingsOf(userId: string): Promise<JudgeSettings> {
    const [row] = await db.select({ contribute: users.judgeContribute, pairs: users.judgePairs }).from(users).where(eq(users.id, userId));
    return { contribute: row?.contribute ?? false, pairs: row?.pairs ?? false };
  }

  async function userRow(id: string): Promise<CurrentUser> {
    const [row] = await db.select().from(users).where(eq(users.id, id));
    if (!row) throw new Error('the owner of this render no longer exists');
    return { id: row.id, email: row.email, name: row.name };
  }

  /** The effect of the user, also a deleted one (a delete is a signal too). */
  async function effectRow(user: CurrentUser, effectId: string) {
    if (!isId(effectId)) throw notFound('Effect');
    const [row] = await db.select().from(effects).where(and(eq(effects.id, effectId), eq(effects.ownerId, user.id)));
    if (!row) throw notFound('Effect');
    return row;
  }

  async function versionRow(effectId: string, number: number | 'latest') {
    const [row] = await db
      .select()
      .from(effectVersions)
      .where(number === 'latest' ? eq(effectVersions.effectId, effectId) : and(eq(effectVersions.effectId, effectId), eq(effectVersions.number, number)))
      .orderBy(desc(effectVersions.number))
      .limit(1);
    return row ?? null;
  }

  /** The latest finished agent run of an effect that saved a version. */
  async function lastAgentVersion(effectId: string) {
    const [run] = await db
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.effectId, effectId), isNotNull(agentRuns.versionNumber)))
      .orderBy(desc(agentRuns.versionNumber))
      .limit(1);
    return run ?? null;
  }

  /** The render row of an effect version, made on first use (state pending until the embeddings job has run). */
  async function ensureVersionRender(effect: typeof effects.$inferSelect, version: typeof effectVersions.$inferSelect): Promise<RenderRow> {
    const [have] = await db.select().from(judgeRenders).where(eq(judgeRenders.effectVersionId, version.id));
    if (have) return have;
    const [run] = await db
      .select()
      .from(agentRuns)
      .where(and(eq(agentRuns.effectId, effect.id), eq(agentRuns.versionNumber, version.number)))
      .limit(1);
    const graph = version.graph as Partial<FxGraph>;
    const stylePack = (typeof graph.style_pack === 'string' && graph.style_pack) || effect.stylePack;
    const asked = run?.askedStyle
      ? { style: run.askedStyle, from: run.askedStyleFrom ?? 'task' }
      : askedStyleOf({ description: effect.description, stylePack: effect.stylePack });
    await db
      .insert(judgeRenders)
      .values({
        id: newId(),
        ownerId: effect.ownerId,
        effectId: effect.id,
        effectVersionId: version.id,
        agentRunId: run?.id ?? null,
        stylePack,
        gotStyle: styleFamily(stylePack),
        askedStyle: asked.style,
        askedStyleFrom: asked.from,
      })
      .onConflictDoNothing();
    const [row] = await db.select().from(judgeRenders).where(eq(judgeRenders.effectVersionId, version.id));
    return row!;
  }

  /** Stores one signal, unless the user opted out. Answers whether it was stored. */
  async function log(
    user: CurrentUser,
    s: {
      kind: SignalKind;
      render: RenderRow;
      other?: RenderRow | null;
      outcome: number;
      notAsked?: boolean;
      source: 'judge_page' | 'studio' | 'use';
      heldOut?: boolean;
    },
  ): Promise<boolean> {
    if (opts.onSignal) {
      try {
        await opts.onSignal(user, { kind: s.kind, render: s.render, other: s.other ?? null, outcome: s.outcome, source: s.source });
      } catch {
        // a listener never breaks the signal
      }
    }
    if (!(await contributes(user.id))) return false;
    await db.insert(judgeSignals).values({
      id: newId(),
      userHash: userHash(user.id),
      kind: s.kind,
      weight: SIGNAL_WEIGHTS[s.kind],
      renderId: s.render.id,
      otherId: s.other?.id ?? null,
      outcome: Math.max(0, Math.min(1, s.outcome)),
      notAsked: s.notAsked ?? false,
      askedStyle: s.render.askedStyle,
      gotStyle: s.render.gotStyle,
      otherStyle: s.other?.gotStyle ?? null,
      byOwner: s.render.ownerId === user.id && (!s.other || s.other.ownerId === user.id),
      source: s.source,
      heldOut: s.heldOut ?? false,
    });
    return true;
  }

  /** What the rating page shows of a render. Only for admins; the request text never leaves the server otherwise. */
  async function renderInfo(r: RenderRow): Promise<JudgeRenderInfo> {
    const sample = r.benchKey?.startsWith(SAMPLE) ?? false;
    let label = sample ? `Sample ${r.benchKey!.slice(SAMPLE.length).replace(/\.fx\.json$/, '')}` : r.benchKey ? `Bench ${r.benchKey}` : 'Effect';
    let request = '';
    if (r.effectId) {
      const [e] = await db.select().from(effects).where(eq(effects.id, r.effectId));
      const [v] = r.effectVersionId ? await db.select().from(effectVersions).where(eq(effectVersions.id, r.effectVersionId)) : [];
      const [run] = r.agentRunId ? await db.select().from(agentRuns).where(eq(agentRuns.id, r.agentRunId)) : [];
      label = `${e?.name ?? 'Effect'} v${v?.number ?? '?'}`;
      request = run?.task ?? e?.description ?? '';
    } else if (r.benchKey && !sample) {
      request = (await benchDescription(r.benchKey)) ?? '';
    }
    return {
      id: r.id,
      label,
      stylePack: r.stylePack,
      gotStyle: r.gotStyle,
      askedStyle: r.askedStyle,
      request,
      sheetUrl: `/api/judge/renders/${r.id}/sheet`,
      clipUrl: r.clipKey ? `/api/judge/renders/${r.id}/clip` : null,
    };
  }

  async function benchReport(run: string): Promise<{ results: { name: string; description: string; sheetFile: string | null; graph: FxGraph | null }[] } | null> {
    try {
      return JSON.parse(await readFile(join(benchOut, run, 'report.json'), 'utf8'));
    } catch {
      return null;
    }
  }

  async function benchDescription(key: string): Promise<string | null> {
    const [run, brief] = key.split('/');
    const report = await benchReport(run!);
    return report?.results.find((r) => r.name === brief)?.description ?? null;
  }

  // ------------------------------------------------------------------------------------------ embeddings job

  /** The request of a render in words (task or description) and the picture references of its effect. */
  async function requestOf(r: RenderRow): Promise<{ text: string; refKeys: string[] }> {
    // a bundled graph was asked for by nobody: no request text
    if (r.benchKey?.startsWith(SAMPLE)) return { text: '', refKeys: [] };
    if (r.benchKey) return { text: (await benchDescription(r.benchKey)) ?? '', refKeys: [] };
    if (!r.effectId) return { text: '', refKeys: [] };
    const [e] = await db.select().from(effects).where(eq(effects.id, r.effectId));
    const [run] = r.agentRunId ? await db.select().from(agentRuns).where(eq(agentRuns.id, r.agentRunId)) : [];
    const refs = await db
      .select({ key: assets.storageKey, kind: assets.kind })
      .from(effectReferences)
      .innerJoin(assets, eq(assets.id, effectReferences.assetId))
      .where(and(eq(effectReferences.effectId, r.effectId), inArray(effectReferences.role, ['style', 'keyframe'])));
    const text = [run?.task, e?.description].filter((t): t is string => Boolean(t && t.trim())).join('\n');
    return { text, refKeys: refs.filter((x) => x.kind === 'picture' || x.kind === 'keyframe' || x.kind === 'generated').map((x) => x.key).slice(0, 6) };
  }

  /** A render the job can make again from its graph: an effect version or a bundled graph (bench sheets cannot). */
  const renderable = (r: RenderRow) => Boolean(r.effectVersionId) || (r.benchKey?.startsWith(SAMPLE) ?? false);

  async function graphOf(r: RenderRow) {
    const graph = r.benchKey?.startsWith(SAMPLE)
      ? await sampleGraph(r.benchKey)
      : (await db.select().from(effectVersions).where(eq(effectVersions.id, r.effectVersionId!)))[0]?.graph;
    const parsed = parseGraph(graph);
    if (!parsed.ok) throw new Error('the version is not a valid effect graph');
    return parsed;
  }

  /** Why clips cannot be made here, or null: they need a renderer that records them and ffmpeg. */
  const clipsBlocked = (): string | null =>
    !opts.renderer?.clip
      ? 'This renderer makes no clips: set GODOT_PATH to Godot 4 and restart.'
      : !deps.media.ffmpeg
        ? 'ffmpeg was not found: install it or set FFMPEG_PATH, and restart.'
        : null;

  /**
   * The looping clip of a made render (judge in motion): every frame on the stage view, kept as a webm next to the
   * sheet; 16 evenly spaced frames embedded with the render's embedder, and the clip's temporal numbers.
   */
  async function clipOne(r: RenderRow, embedder: Embedder): Promise<void> {
    const parsed = await graphOf(r);
    const owner = await userRow(r.ownerId);
    await mkdir(deps.tmpDir, { recursive: true });
    const texDir = await mkdtemp(join(deps.tmpDir, 'judge-tex-'));
    const dir = await mkdtemp(join(deps.tmpDir, 'judge-motion-'));
    try {
      await tools.writeEffectTextures(owner, { graph: parsed.graph, dir: texDir });
      const clip = await opts.renderer!.clip!(parsed.graph, { texDir });
      const webm = await encodeClip({ frames: clip.frames, fps: clip.fps, ffmpeg: deps.media.ffmpeg!, tmpDir: deps.tmpDir });
      const clipKey = `judge/${r.id}.webm`;
      await storage.put(clipKey, Readable.from(webm), { contentType: 'video/webm', bytes: webm.length });
      const files: string[] = [];
      for (const [i, f] of evenly(clip.frames, MOTION_FRAMES).entries()) {
        files.push(join(dir, `m${i}.png`));
        await writeFile(files[i]!, f);
      }
      const out = await embedder.embed({ images: files, texts: [] });
      // motion only beside frame vectors of the same model, so a round never mixes two embedders
      const same = out.model === r.embedModel && out.dim === r.dim;
      const length = typeof parsed.graph.length === 'number' ? parsed.graph.length : 1;
      const impact = typeof parsed.graph.impact === 'number' ? parsed.graph.impact : 0;
      await db
        .update(judgeRenders)
        .set({
          clipKey,
          motion: same ? out.images.flat() : null,
          temporal: same ? await temporalFeatures(clip.frames, clip.times, impact, length) : null,
          clipError: null,
        })
        .where(eq(judgeRenders.id, r.id));
    } finally {
      await rm(texDir, { recursive: true, force: true });
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** Renders the version (when it has no picture yet) and embeds its five frames, the request and the references. */
  async function embedOne(r: RenderRow, embedder: Embedder): Promise<void> {
    let sheetKey = r.sheetKey;
    if (!sheetKey) {
      if (!opts.renderer || !renderable(r)) throw new Error('nothing to render with');
      const parsed = await graphOf(r);
      const owner = await userRow(r.ownerId);
      await mkdir(deps.tmpDir, { recursive: true });
      const texDir = await mkdtemp(join(deps.tmpDir, 'judge-tex-'));
      try {
        await tools.writeEffectTextures(owner, { graph: parsed.graph, dir: texDir });
        const out = await opts.renderer.render(parsed.graph, { texDir });
        const sheet = await fiveFrames(out.sheet);
        sheetKey = `judge/${r.id}.png`;
        await storage.put(sheetKey, Readable.from(sheet), { contentType: 'image/png', bytes: sheet.length });
        const ruleScore = out.score ? { total: out.score.total, grade: out.score.grade, notes: out.score.notes } : null;
        await db.update(judgeRenders).set({ sheetKey, ruleScore }).where(eq(judgeRenders.id, r.id));
      } finally {
        await rm(texDir, { recursive: true, force: true });
      }
    }
    const sheet = await readAll(await storage.get(sheetKey));
    const v = await vectorsFor(sheet, await requestOf(r), embedder);
    await db
      .update(judgeRenders)
      .set({ state: 'done', error: null, ...v, embeddedAt: new Date() })
      .where(eq(judgeRenders.id, r.id));
  }

  /** The vectors of a five-frame sheet, its request text and its reference pictures, from one embedder. */
  async function vectorsFor(sheet: Buffer, req: { text: string; refKeys: string[] }, embedder: Embedder) {
    await mkdir(deps.tmpDir, { recursive: true });
    const dir = await mkdtemp(join(deps.tmpDir, 'judge-'));
    try {
      const frames = await darkFrames(sheet);
      const files: string[] = [];
      for (const [i, f] of frames.entries()) {
        files.push(join(dir, `f${i}.png`));
        await writeFile(files[i]!, f);
      }
      const refFiles: string[] = [];
      for (const [i, key] of req.refKeys.entries()) {
        const p = join(dir, `r${i}.png`);
        // a reference may be any picture format: one PNG for the embedder
        await writeFile(p, await sharp(await readAll(await storage.get(key))).png().toBuffer());
        refFiles.push(p);
      }
      const out = await embedder.embed({ images: [...files, ...refFiles], texts: req.text ? [req.text] : [] });
      const frameVecs = out.images.slice(0, 5);
      const refVecs = out.images.slice(5);
      const mean = refVecs.length ? refVecs[0]!.map((_, k) => refVecs.reduce((a, x) => a + x[k]!, 0) / refVecs.length) : null;
      return { embedModel: out.model, dim: out.dim, frames: frameVecs.flat(), promptVec: out.texts?.[0] ?? null, refsVec: mean };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /**
   * One embeddings job (kind judge_embed on generation_jobs): up to `batch` pending renders of one owner. At most one
   * runs at a time per server. Answers how many renders it embedded.
   */
  const wantsClip = and(
    eq(judgeRenders.state, 'done'),
    isNull(judgeRenders.clipKey),
    lt(judgeRenders.clipAttempts, MAX_ATTEMPTS),
    or(isNotNull(judgeRenders.effectVersionId), like(judgeRenders.benchKey, `${SAMPLE}%`)),
  );

  /** Runs `work` on each item, `concurrency` at a time. */
  async function pool<T>(items: T[], work: (item: T) => Promise<void>) {
    const queue = [...items];
    const worker = async () => {
      for (let it = queue.shift(); it !== undefined; it = queue.shift()) await work(it);
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  }

  /** One clip job (kind judge_clip): up to `batch` made renders without a clip. Answers how many got one. */
  async function clipPending(embedder: Embedder): Promise<number> {
    if (clipsBlocked()) return 0;
    const batch = await db.select().from(judgeRenders).where(wantsClip).orderBy(asc(judgeRenders.createdAt)).limit(batchSize);
    if (batch.length === 0) return 0;
    const jobId = newId();
    await db.insert(generationJobs).values({
      id: jobId,
      ownerId: batch[0]!.ownerId,
      projectId: null,
      kind: 'judge_clip',
      model: embedder.label,
      provider: 'judge',
      prompt: `${batch.length} clip${batch.length === 1 ? '' : 's'} for the judge`,
      state: 'running',
      costAmount: 0,
      costCurrency: 'USD',
    });
    let done = 0;
    const errors: string[] = [];
    await pool(batch, async (r) => {
      running += 1;
      try {
        await clipOne(r, embedder);
        done += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message.slice(0, 300) : 'the clip failed';
        errors.push(msg);
        await db
          .update(judgeRenders)
          .set({ clipAttempts: r.clipAttempts + 1, clipError: msg })
          .where(eq(judgeRenders.id, r.id));
      } finally {
        running -= 1;
      }
    });
    await db
      .update(generationJobs)
      .set({
        state: done > 0 || errors.length === 0 ? 'done' : 'failed',
        error: errors.length ? `${errors.length} of ${batch.length} failed: ${errors[0]}` : null,
        updatedAt: new Date(),
      })
      .where(eq(generationJobs.id, jobId));
    return done;
  }

  async function embedPending(): Promise<number> {
    const embedder = opts.embedder;
    if (!embedder || working) return 0;
    working = true;
    try {
      // an embedder that cannot run would only use up every render's tries: the queue waits instead (the rating
      // page says why and what to install)
      if (!(await embedder.describe()).available) return 0;
      const canRender = opts.renderer !== null;
      const ready = and(
        eq(judgeRenders.state, 'pending'),
        lt(judgeRenders.attempts, MAX_ATTEMPTS),
        canRender
          ? or(isNotNull(judgeRenders.sheetKey), isNotNull(judgeRenders.effectVersionId), like(judgeRenders.benchKey, `${SAMPLE}%`))
          : isNotNull(judgeRenders.sheetKey),
      );
      const [first] = await db.select().from(judgeRenders).where(ready).orderBy(asc(judgeRenders.createdAt)).limit(1);
      // no render waits: the made ones get their clip, older renders included
      if (!first) return await clipPending(embedder);
      const batch = await db
        .select()
        .from(judgeRenders)
        .where(and(ready, eq(judgeRenders.ownerId, first.ownerId)))
        .orderBy(asc(judgeRenders.createdAt))
        .limit(batchSize);
      const jobId = newId();
      await db.insert(generationJobs).values({
        id: jobId,
        ownerId: first.ownerId,
        projectId: null,
        kind: 'judge_embed',
        model: embedder.label,
        provider: 'judge',
        prompt: `${batch.length} render${batch.length === 1 ? '' : 's'} for the judge`,
        state: 'running',
        costAmount: 0,
        costCurrency: 'USD',
      });
      let done = 0;
      const errors: string[] = [];
      const queue = [...batch];
      const worker = async () => {
        for (let r = queue.shift(); r; r = queue.shift()) {
          const started = Date.now();
          running += 1;
          try {
            await embedOne(r, embedder);
            done += 1;
            took.push((Date.now() - started) / 1000);
            if (took.length > 20) took.shift();
          } catch (err) {
            const msg = err instanceof Error ? err.message.slice(0, 300) : 'embedding failed';
            errors.push(msg);
            const attempts = r.attempts + 1;
            await db
              .update(judgeRenders)
              .set({ attempts, error: msg, state: attempts >= MAX_ATTEMPTS ? 'failed' : 'pending' })
              .where(eq(judgeRenders.id, r.id));
          } finally {
            running -= 1;
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, batch.length) }, worker));
      await db
        .update(generationJobs)
        .set({
          state: done > 0 || errors.length === 0 ? 'done' : 'failed',
          error: errors.length ? `${errors.length} of ${batch.length} failed: ${errors[0]}` : null,
          updatedAt: new Date(),
        })
        .where(eq(generationJobs.id, jobId));
      return done;
    } finally {
      working = false;
    }
  }


  // ------------------------------------------------------------------------------------------ training (part b)

  const retrainEvery = opts.retrainEvery ?? 300;
  const DAY_MS = 24 * 3_600_000;
  let trainingNow = false;

  const toVersion = (m: ModelRow): JudgeModelVersion => ({
    version: m.version,
    createdAt: m.createdAt.toISOString(),
    promoted: m.promoted,
    current: m.current,
    openToAll: m.openToAll,
    embedModel: m.embedModel,
    heldOutAccuracy: m.heldOutAccuracy,
    perStyle: (m.perStyle as Record<string, number | null>) ?? {},
    signals: m.signals,
    note: m.note,
  });

  async function currentModel(): Promise<ModelRow | null> {
    const [m] = await db.select().from(judgeModels).where(eq(judgeModels.current, true)).limit(1);
    return m ?? null;
  }

  async function lastModel(): Promise<ModelRow | null> {
    const [m] = await db.select().from(judgeModels).orderBy(desc(judgeModels.version)).limit(1);
    return m ?? null;
  }

  /** Whether everyone's signals train yet: once a round opened the judge, it stays open. */
  async function isOpen(): Promise<boolean> {
    const [m] = await db.select({ v: judgeModels.version }).from(judgeModels).where(eq(judgeModels.openToAll, true)).limit(1);
    return Boolean(m);
  }

  /** The hashed ids of the admins: their signals train from the start (cold start) and their held-out picks judge. */
  async function adminHashes(): Promise<Set<string>> {
    const rows = await db.select({ id: users.id, email: users.email, name: users.name }).from(users);
    return new Set(rows.filter((u) => isAdmin(u)).map((u) => userHash(u.id)));
  }

  /** Strong signals since the last round. */
  async function strongSinceLast(): Promise<number> {
    const last = await lastModel();
    const [r] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(judgeSignals)
      .where(and(inArray(judgeSignals.kind, STRONG_SIGNALS), last ? gte(judgeSignals.createdAt, last.createdAt) : undefined));
    return r?.n ?? 0;
  }

  const renderInput = (r: RenderRow): RenderInput => ({
    id: r.id,
    frames: r.frames ?? [],
    prompt: r.promptVec ?? null,
    refs: r.refsVec ?? null,
    gotStyle: r.gotStyle,
    askedStyle: r.askedStyle,
    askedFrom: r.askedStyleFrom,
    motion: r.motion && r.dim && r.motion.length === MOTION_FRAMES * r.dim ? r.motion : null,
    temporal: r.temporal ?? null,
  });

  /** The embedding model most renders were embedded with: a round trains on one model's vectors only. */
  async function mainEmbedModel(): Promise<{ model: string; dim: number } | null> {
    const rows = await db
      .select({ model: judgeRenders.embedModel, dim: judgeRenders.dim, n: sql<number>`count(*)::int` })
      .from(judgeRenders)
      .where(eq(judgeRenders.state, 'done'))
      .groupBy(judgeRenders.embedModel, judgeRenders.dim)
      .orderBy(desc(sql`3`))
      .limit(1);
    const r = rows[0];
    return r?.model && r.dim ? { model: r.model, dim: r.dim } : null;
  }

  /**
   * One training round (a judge_train job): the renders of one embedding model, every signal on them, the current
   * model for the gate. A new version is always kept; it becomes current only when the gate promotes it.
   */
  async function trainRound(by: string | null): Promise<JudgeModelVersion> {
    if (!opts.python) throw new ApiError(503, 'judge_unavailable', 'Training needs Python with numpy (pipeline/requirements.txt).');
    if (trainingNow) throw new ApiError(409, 'judge_busy', 'A training round is running. Wait for it.');
    trainingNow = true;
    let jobId: string | null = null;
    try {
      const em = await mainEmbedModel();
      if (!em) throw new ApiError(409, 'judge_no_data', 'No render has an embedding yet. Rate some effects or pairs first.');
      const renders = await db
        .select()
        .from(judgeRenders)
        .where(and(eq(judgeRenders.state, 'done'), eq(judgeRenders.embedModel, em.model), eq(judgeRenders.dim, em.dim)));
      const ids = new Set(renders.map((r) => r.id));
      const admins = await adminHashes();
      const rows = await db.select().from(judgeSignals);
      const signals = rows
        .filter((s) => ids.has(s.renderId) && (!s.otherId || ids.has(s.otherId)))
        .map((s) => ({
          user: s.userHash,
          kind: s.kind,
          weight: s.weight,
          render: s.renderId,
          other: s.otherId,
          outcome: s.outcome,
          notAsked: s.notAsked,
          heldOut: s.heldOut,
          admin: admins.has(s.userHash),
        }));
      const current = await currentModel();
      const open = await isOpen();
      const owner = by ?? (await db.select({ id: users.id }).from(users).limit(1))[0]?.id;
      if (owner) {
        jobId = newId();
        await db.insert(generationJobs).values({
          id: jobId,
          ownerId: owner,
          projectId: null,
          kind: 'judge_train',
          model: em.model,
          provider: 'judge',
          prompt: `training round on ${signals.length} signals`,
          state: 'running',
          costAmount: 0,
          costCurrency: 'USD',
        });
      }
      const out = await opts.python.train({
        dim: em.dim,
        embedModel: em.model,
        renders: renders.map(renderInput),
        signals,
        current: current && current.embedModel === em.model ? current.weights : null,
        openToAll: open,
        config: opts.trainConfig ?? {},
      });
      const version = ((await lastModel())?.version ?? 0) + 1;
      await db.transaction(async (tx) => {
        if (out.promote) await tx.update(judgeModels).set({ current: false }).where(eq(judgeModels.current, true));
        await tx.insert(judgeModels).values({
          version,
          embedModel: em.model,
          dim: em.dim,
          promoted: out.promote,
          current: out.promote,
          heldOutAccuracy: out.heldOut.accuracy,
          perStyle: out.heldOut.perStyle,
          againstCurrent: out.current,
          signals: out.signalsUsed,
          openToAll: out.openToAll,
          note: out.reason,
          report: { ...out.report, counts: out.counts, matchCount: out.matchCount, heldOutPairs: out.heldOut.pairs },
          weights: out.model,
          seconds: out.seconds,
        });
      });
      if (jobId) await db.update(generationJobs).set({ state: 'done', updatedAt: new Date() }).where(eq(generationJobs.id, jobId));
      if (out.promote) await writeModelFile(version, out.model);
      const [row] = await db.select().from(judgeModels).where(eq(judgeModels.version, version));
      return toVersion(row!);
    } catch (err) {
      if (jobId) {
        await db
          .update(generationJobs)
          .set({ state: 'failed', error: err instanceof Error ? err.message.slice(0, 300) : 'training failed', updatedAt: new Date() })
          .where(eq(generationJobs.id, jobId));
      }
      throw err;
    } finally {
      trainingNow = false;
    }
  }

  /** The current model as a file (JUDGE model file), for the bench, which runs on a data folder of its own. */
  async function writeModelFile(version: number, weights: unknown) {
    if (!opts.modelFile) return;
    try {
      await mkdir(dirname(opts.modelFile), { recursive: true });
      await writeFile(opts.modelFile, JSON.stringify({ version, model: weights }));
    } catch {
      // the bench then shows no judge scores; nothing else depends on the file
    }
  }

  /** A round when enough strong signals came in, or nightly when there are any new ones. */
  async function maybeTrain(): Promise<JudgeModelVersion | null> {
    if (!opts.python || trainingNow) return null;
    const fresh = await strongSinceLast();
    const last = await lastModel();
    const due = fresh >= retrainEvery || (fresh > 0 && last !== null && Date.now() - last.createdAt.getTime() > DAY_MS);
    if (!due || !(await mainEmbedModel())) return null;
    return trainRound(null);
  }

  /** Scores renders with the current model; null when there is none or Python is missing. */
  async function scoreRows(rows: RenderRow[]): Promise<{ model: ModelRow; scores: ScoreResult[] } | null> {
    const model = await currentModel();
    if (!model || !opts.python) return null;
    const ok = rows.filter((r) => r.state === 'done' && r.embedModel === model.embedModel && r.dim === model.dim);
    if (ok.length !== rows.length) return null;
    return { model, scores: await opts.python.score(model.weights as Record<string, unknown>, rows.map(renderInput)) };
  }

  // ------------------------------------------------------------------------------------------ the rating page

  /** The pairs this user has already rated, as "a:b" with sorted ids. */
  // ---------------------------------------------------------------------------------------------- the bar (92e)

  /** The exemplars of the three looks the bar knows (anime with its manga variant, realistic, dark fantasy, stylized). */
  const barExemplars = () => loadExemplars(deps.exemplarsDir).filter((e) => ['anime', 'anime_manga', 'realistic', 'dark_fantasy', 'stylized'].includes(e.style));

  /** Renders of exemplars that have pictures, per look: the candidates of the bar pairs. */
  async function barRenders(): Promise<Map<Look, { r: RenderRow; name: string }[]>> {
    const rows = await db
      .select()
      .from(judgeRenders)
      .where(and(isNotNull(judgeRenders.sheetKey), like(judgeRenders.benchKey, `${SAMPLE}exemplars/%`)));
    const known = new Map(barExemplars().map((e) => [e.name, lookOf(e.graph.style_pack)]));
    const out = new Map<Look, { r: RenderRow; name: string }[]>();
    for (const r of rows) {
      const name = exemplarOfKey(r.benchKey);
      const look = name ? known.get(name) : undefined;
      if (!name || !look) continue;
      out.set(look, [...(out.get(look) ?? []), { r, name }]);
    }
    return out;
  }

  /** The admins' rating-page picks between two exemplar renders, by exemplar name. */
  async function barPicks(): Promise<BarPick[]> {
    const admins = await adminHashes();
    if (!admins.size) return [];
    const rows = await db
      .select({ a: judgeSignals.renderId, b: judgeSignals.otherId, outcome: judgeSignals.outcome })
      .from(judgeSignals)
      .where(and(eq(judgeSignals.kind, 'pick'), eq(judgeSignals.source, 'judge_page'), inArray(judgeSignals.userHash, [...admins]), isNotNull(judgeSignals.otherId)));
    if (!rows.length) return [];
    const ids = [...new Set(rows.flatMap((x) => [x.a, x.b!]))];
    const renders = await db.select({ id: judgeRenders.id, key: judgeRenders.benchKey }).from(judgeRenders).where(inArray(judgeRenders.id, ids));
    const nameOf = new Map(renders.map((x) => [x.id, exemplarOfKey(x.key)]));
    return rows
      .map((x) => ({ a: nameOf.get(x.a) ?? null, b: nameOf.get(x.b!) ?? null, outcome: x.outcome }))
      .filter((x): x is BarPick => Boolean(x.a && x.b));
  }

  /** The bar's part of the rating page's status: per look the picks and the north stars. */
  async function barStatusOf(): Promise<NonNullable<JudgeStatus['bar']>> {
    const override = readBarOverride(opts.barFile);
    const picks = await barPicks().catch(() => [] as BarPick[]);
    const renders = await barRenders().catch(() => new Map<Look, unknown[]>());
    const lookOfName = new Map(barExemplars().map((e) => [e.name, lookOf(e.graph.style_pack)]));
    return {
      calibratedAt: override?.at ?? null,
      looks: LOOKS.map((look) => {
        const stars = northStars(look, { override, ...(deps.exemplarsDir ? { dir: deps.exemplarsDir } : {}) });
        return {
          look,
          picks: picks.filter((p) => lookOfName.get(p.a) === look && lookOfName.get(p.b) === look).length,
          northStars: stars.map((s) => s.name),
          from: stars[0]?.from ?? 'curated',
          renders: renders.get(look)?.length ?? 0,
        };
      }),
      report: [],
    };
  }

  async function ratedPairs(user: CurrentUser): Promise<Set<string>> {
    const rows = await db
      .select({ a: judgeSignals.renderId, b: judgeSignals.otherId })
      .from(judgeSignals)
      .where(and(eq(judgeSignals.userHash, userHash(user.id)), inArray(judgeSignals.kind, ['pick', 'skip_style'])));
    return new Set(rows.filter((r) => r.b).map((r) => [r.a, r.b!].sort().join(':')));
  }

  return {
    isAdmin,

    /** GET /api/me/judge. */
    async settings(user: CurrentUser): Promise<JudgeSettings> {
      return settingsOf(user.id);
    },

    /** PATCH /api/me/judge: opting out stops new signals; what was stored stays until the user is deleted. */
    async setSettings(user: CurrentUser, input: unknown): Promise<JudgeSettings> {
      const s = parseInput(judgeSettingsInput, input);
      const patch = {
        ...(s.contribute !== undefined ? { judgeContribute: s.contribute } : {}),
        ...(s.pairs !== undefined ? { judgePairs: s.pairs } : {}),
      };
      if (Object.keys(patch).length) await db.update(users).set(patch).where(eq(users.id, user.id));
      return settingsOf(user.id);
    },

    /** POST /api/effects/:id/rating: thumbs or 1 to 5 on a version (default the latest), plus "not what I asked for". */
    async rateEffect(user: CurrentUser, input: { effectId: string } & Record<string, unknown>) {
      const { effectId, ...rest } = input;
      const r = parseInput(rateEffectInput, rest);
      const effect = await effectRow(user, effectId);
      if (effect.deletedAt) throw notFound('Effect');
      const version = await versionRow(effect.id, r.version ?? 'latest');
      if (!version) throw notFound('Version');
      const render = await ensureVersionRender(effect, version);
      const stored = await log(user, { kind: 'rating', render, outcome: ratingOutcome(r.rating), notAsked: r.notAsked, source: 'studio' });
      return { version: version.number, stored };
    },

    /** GET /api/effects/:id/export: the graph file of a version, which counts as a weak "good". */
    async exportEffect(user: CurrentUser, input: { effectId: string; version?: string | undefined }) {
      const effect = await effectRow(user, input.effectId);
      if (effect.deletedAt) throw notFound('Effect');
      const n = input.version && input.version !== 'latest' ? Number(input.version) : 'latest';
      if (n !== 'latest' && !Number.isInteger(n)) throw notFound('Version');
      const version = await versionRow(effect.id, n);
      if (!version) throw notFound('Version');
      await log(user, { kind: 'exported', render: await ensureVersionRender(effect, version), outcome: 1, source: 'use' });
      const fileName = `${effect.name.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'effect'}.fx.json`;
      return { fileName, graph: version.graph };
    },

    /**
     * After the user saved a version (studio save, layer edits, stage): the first save after an AI version tells
     * whether the AI's work was kept (weak good; for a change, also new over old) or undone (the graph went back to
     * the one before the AI's version: weak bad).
     */
    async afterUserVersion(user: CurrentUser, effectId: string, saved: { number: number; graph: unknown }) {
      const effect = await effectRow(user, effectId);
      const run = await lastAgentVersion(effect.id);
      if (!run || run.versionNumber === null || saved.number !== run.versionNumber + 1) return;
      const ai = await versionRow(effect.id, run.versionNumber);
      if (!ai) return;
      const before = run.versionNumber > 1 ? await versionRow(effect.id, run.versionNumber - 1) : null;
      const aiRender = await ensureVersionRender(effect, ai);
      if (before && canonical(before.graph) === canonical(saved.graph)) {
        await log(user, { kind: 'undone', render: aiRender, outcome: 0, source: 'use' });
        return;
      }
      await log(user, { kind: 'kept', render: aiRender, outcome: 1, source: 'use' });
      if (run.task && before) {
        await log(user, { kind: 'applied', render: aiRender, other: await ensureVersionRender(effect, before), outcome: 1, source: 'use' });
      }
    },

    /** After the user deleted an effect: soon after the AI made its latest version, that counts against the version. */
    async afterDelete(user: CurrentUser, effectId: string) {
      const effect = await effectRow(user, effectId);
      const latest = await versionRow(effect.id, 'latest');
      const run = await lastAgentVersion(effect.id);
      if (!latest || !run || run.versionNumber !== latest.number) return;
      if (Date.now() - latest.createdAt.getTime() > deleteWindow) return;
      await log(user, { kind: 'deleted', render: await ensureVersionRender(effect, latest), outcome: 0, source: 'use' });
    },

    /** GET /api/judge/status (admins). */
    async status(user: CurrentUser): Promise<JudgeStatus> {
      requireAdmin(user);
      const info = opts.embedder
        ? await opts.embedder.describe()
        : { name: 'off', available: false, note: 'JUDGE_EMBEDDER=off: no embeddings are made', fix: 'Set JUDGE_EMBEDDER=auto and restart.' };
      const states = await db.select({ state: judgeRenders.state, n: sql<number>`count(*)::int` }).from(judgeRenders).groupBy(judgeRenders.state);
      const count = (s: string) => states.find((x) => x.state === s)?.n ?? 0;
      const pending = count('pending');
      const [unrenderable] = opts.renderer
        ? [{ n: 0 }]
        : await db
            .select({ n: sql<number>`count(*)::int` })
            .from(judgeRenders)
            .where(and(eq(judgeRenders.state, 'pending'), isNull(judgeRenders.sheetKey)));
      const paused = !info.available
        ? `The embedder cannot run: ${info.note}`
        : (unrenderable?.n ?? 0) > 0
          ? `${unrenderable!.n} render${unrenderable!.n === 1 ? '' : 's'} wait for a renderer: set GODOT_PATH to Godot 4 and restart.`
          : null;
      const [last] = await db
        .select({ error: judgeRenders.error })
        .from(judgeRenders)
        .where(and(isNotNull(judgeRenders.error), inArray(judgeRenders.state, ['pending', 'failed'])))
        .orderBy(desc(judgeRenders.createdAt))
        .limit(1);
      const perRender = took.length ? took.reduce((a, b) => a + b, 0) / took.length : null;
      const [clipCounts] = await db
        .select({
          done: sql<number>`count(*) filter (where ${judgeRenders.clipKey} is not null)::int`,
          failed: sql<number>`count(*) filter (where ${judgeRenders.clipKey} is null and ${judgeRenders.clipAttempts} >= ${MAX_ATTEMPTS})::int`,
        })
        .from(judgeRenders);
      const [clipWaiting] = await db.select({ n: sql<number>`count(*)::int` }).from(judgeRenders).where(wantsClip);
      const per = await db
        .select({ style: judgeSignals.gotStyle, kind: judgeSignals.kind, n: sql<number>`count(*)::int` })
        .from(judgeSignals)
        .groupBy(judgeSignals.gotStyle, judgeSignals.kind);
      const styles = new Map<string, { strong: number; weak: number }>();
      for (const r of per) {
        const s = styles.get(r.style ?? '?') ?? { strong: 0, weak: 0 };
        if (STRONG_SIGNALS.includes(r.kind as SignalKind)) s.strong += r.n;
        else if (r.kind !== 'skip_style') s.weak += r.n;
        styles.set(r.style ?? '?', s);
      }
      const [held] = await db.select({ n: sql<number>`count(*)::int` }).from(judgeSignals).where(eq(judgeSignals.heldOut, true));
      const since = new Date();
      since.setUTCHours(0, 0, 0, 0);
      const [today] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(judgeSignals)
        .where(and(eq(judgeSignals.userHash, userHash(user.id)), eq(judgeSignals.source, 'judge_page'), gte(judgeSignals.createdAt, since)));
      return {
        admin: true,
        embedder: { name: info.name, available: info.available, note: info.note, fix: ('fix' in info ? info.fix : null) ?? null },
        renders: {
          pending,
          done: count('done'),
          failed: count('failed'),
          running,
          concurrency,
          secondsPerRender: perRender === null ? null : Math.round(perRender * 10) / 10,
          secondsLeft: perRender === null || paused || pending === 0 ? null : Math.round(Math.ceil(pending / concurrency) * perRender),
          paused,
          lastError: last?.error ?? null,
          clips: {
            done: clipCounts?.done ?? 0,
            waiting: clipWaiting?.n ?? 0,
            failed: clipCounts?.failed ?? 0,
            paused: (clipWaiting?.n ?? 0) > 0 ? clipsBlocked() : null,
          },
        },
        signals: [...styles.entries()].map(([style, s]) => ({ style, ...s })).sort((a, b) => a.style.localeCompare(b.style)),
        heldOut: held?.n ?? 0,
        picksToday: today?.n ?? 0,
        current: (await currentModel().then((m) => (m ? toVersion(m) : null))) ?? null,
        history: (await db.select().from(judgeModels).orderBy(desc(judgeModels.version)).limit(20)).map(toVersion),
        open: await isOpen(),
        untilNextRound: Math.max(0, retrainEvery - (await strongSinceLast())),
        training: trainingNow,
        bar: await barStatusOf(),
      };
    },

    /**
     * GET /api/judge/pair (admins): two renders with pictures that the admin has not compared yet. Both of the same
     * style family (a question about quality); the least compared renders first, so every render gets seen.
     */
    async nextPair(user: CurrentUser, input: { exclude?: string[] } = {}): Promise<JudgePair> {
      requireAdmin(user);
      const seenExpr = sql<number>`(select count(*) from ${judgeSignals} s where s.render_id = ${judgeRenders.id} or s.other_id = ${judgeRenders.id})::int`;
      const rows = await db
        .select({ r: judgeRenders, seen: seenExpr })
        .from(judgeRenders)
        .where(isNotNull(judgeRenders.sheetKey))
        // the least compared first, in random order among equals (ordering by the expression, not a column number)
        .orderBy(asc(seenExpr), sql`random()`)
        .limit(400);
      const done = await ratedPairs(user);
      const skip = new Set(input.exclude ?? []);
      // the pairs the page has on screen or just picked count as seen too: their picks may not be stored yet when the
      // page prefetches, and the next pair should not show the same render again
      const recent = new Map<string, number>();
      for (const key of skip) for (const id of key.split(':')) recent.set(id, (recent.get(id) ?? 0) + 1);
      const load = (row: { r: RenderRow; seen: number }) => row.seen + (recent.get(row.r.id) ?? 0);
      const order = rows.map((row, i) => ({ ...row, load: load(row), i })).sort((x, y) => x.load - y.load || x.i - y.i);
      const byStyle = new Map<string, typeof order>();
      for (const row of order) byStyle.set(row.r.gotStyle, [...(byStyle.get(row.r.gotStyle) ?? []), row]);
      // a: the least seen render that still has a pair; b: the least seen of its style it was not compared with yet
      for (const { r: a } of order) {
        for (const { r: b } of byStyle.get(a.gotStyle) ?? []) {
          if (b.id === a.id) continue;
          const key = [a.id, b.id].sort().join(':');
          if (done.has(key) || skip.has(key)) continue;
          // a random side, so position does not teach anything
          const [x, y] = Math.random() < 0.5 ? [a, b] : [b, a];
          return { a: await renderInfo(x), b: await renderInfo(y), question: 'quality' };
        }
      }
      return null;
    },

    /**
     * GET /api/judge/pair?bar=<look> (admins, spec 92e): two exemplars of one look to compare, so the admin's picks
     * rank them and calibrate the bar. The current north stars are asked about first (against the least compared
     * challengers), then the least compared pairs. Null when fewer than two exemplars of the look have pictures (import
     * the effects first) or every pair was picked.
     */
    async barPair(user: CurrentUser, input: { look: string; exclude?: string[] }): Promise<JudgePair> {
      requireAdmin(user);
      if (!(LOOKS as readonly string[]).includes(input.look)) throw new ApiError(400, 'bad_request', `bar takes one of ${LOOKS.join(', ')}.`);
      const look = input.look as Look;
      const cands = (await barRenders()).get(look) ?? [];
      if (cands.length < 2) return null;
      const done = await ratedPairs(user);
      const skip = new Set(input.exclude ?? []);
      const stars = new Set(northStars(look, { override: readBarOverride(opts.barFile), ...(deps.exemplarsDir ? { dir: deps.exemplarsDir } : {}) }).map((s) => s.name));
      const seen = new Map<string, number>();
      for (const key of [...done, ...skip]) for (const id of key.split(':')) seen.set(id, (seen.get(id) ?? 0) + 1);
      const load = (x: { r: RenderRow }) => seen.get(x.r.id) ?? 0;
      // the same exemplar can have several renders (its graph changed): keep the newest per name
      const newest = new Map<string, { r: RenderRow; name: string }>();
      for (const c of cands) if (!newest.get(c.name) || newest.get(c.name)!.r.createdAt < c.r.createdAt) newest.set(c.name, c);
      const pool = [...newest.values()].sort((x, y) => load(x) - load(y) || Math.random() - 0.5);
      const pairs: [typeof pool[number], typeof pool[number]][] = [];
      for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) pairs.push([pool[i]!, pool[j]!]);
      const open = pairs.filter(([a, b]) => {
        const key = [a.r.id, b.r.id].sort().join(':');
        return !done.has(key) && !skip.has(key);
      });
      if (!open.length) return null;
      // a star against a challenger first, then the least compared
      const rank = ([a, b]: [typeof pool[number], typeof pool[number]]) => (stars.has(a.name) !== stars.has(b.name) ? 0 : 1) * 1000 + load(a) + load(b);
      const best = open.reduce((m, p) => (rank(p) < rank(m) ? p : m), open[0]!);
      const [x, y] = Math.random() < 0.5 ? best : ([best[1], best[0]] as typeof best);
      return { a: await renderInfo(x.r), b: await renderInfo(y.r), question: 'quality', bar: look };
    },

    /**
     * POST /api/judge/calibrate-bar (admins; also `npm run judge -- calibrate`): the bar from the admins' picks between
     * exemplars of the same look. Writes DATA_DIR/judge/bar.json (the north stars and the weights per look), which
     * check_bar and finish read from then on.
     */
    async calibrateBar(user: CurrentUser | null): Promise<BarOverride & { report: string[] }> {
      if (user) requireAdmin(user);
      if (!opts.barFile) throw new ApiError(503, 'bar_unavailable', 'This server keeps no bar calibration (no data folder).');
      const bars = readExemplarBars(deps.exemplarsDir ? join(deps.exemplarsDir, 'clips') : undefined);
      const exemplars = barExemplars().map((e) => {
        const m = bars[e.name];
        return { name: e.name, look: lookOf(e.graph.style_pack), vector: m ? barVector(scoreBar({ graph: e.graph, timing: m.timing, screen: m.screen, perf: m.perf })) : null };
      });
      const current = Object.fromEntries(LOOKS.map((l) => [l, northStars(l, deps.exemplarsDir ? { dir: deps.exemplarsDir } : {}).map(({ name, why }) => ({ name, why }))])) as Record<Look, { name: string; why: string }[]>;
      const out = calibrateBarFromPicks({ picks: await barPicks(), exemplars, current });
      await mkdir(dirname(opts.barFile), { recursive: true });
      const { report: _report, ...file } = out;
      await writeFile(opts.barFile, `${JSON.stringify(file, null, 1)}\n`);
      return out;
    },

    /** The bar's part of the rating page's status. */
    barStatus: () => barStatusOf(),

    /** POST /api/judge/picks (admins): 1 or 2 better, 0 equal, S different style (no quality signal). */
    async pick(user: CurrentUser, input: unknown) {
      const p = parseInput(judgePickInput, input);
      if (p.a === p.b) throw new ApiError(400, 'bad_request', 'Pick between two different renders.');
      const rows = await db.select().from(judgeRenders).where(inArray(judgeRenders.id, [p.a, p.b]));
      const a = rows.find((r) => r.id === p.a);
      const b = rows.find((r) => r.id === p.b);
      if (!a || !b) throw notFound('Render');
      // admins pick on the rating page; anyone, admins too, between renders of their own effects (studio questions)
      const own = a.ownerId === user.id && b.ownerId === user.id;
      const page = isAdmin(user) && p.from !== 'studio';
      if (!page && !own) throw notFound('Render');
      const choice = p.choice as PickChoice;
      const stored = await log(user, {
        kind: choice === 'S' ? 'skip_style' : 'pick',
        render: a,
        other: b,
        outcome: choice === '1' ? 1 : choice === '2' ? 0 : 0.5,
        source: page ? 'judge_page' : 'studio',
        // only rating-page picks can be held out, so the held-out set stays the admin's careful picks
        heldOut: page && choice !== 'S' && heldOutPair(a.id, b.id),
      });
      return { stored };
    },

    /**
     * GET /api/effects/:id/judge-pair (active learning): two versions of the user's own effect to compare, the pair
     * the judge is least sure about. Null when the user turned questions off, while an agent run works on the effect,
     * or when fewer than two versions have pictures yet (asking for them starts their render). Pairs mix styles only
     * as a match question. The studio asks at most once per effect session.
     */
    async studioPair(user: CurrentUser, input: { effectId: string }): Promise<JudgePair> {
      const effect = await effectRow(user, input.effectId);
      if (effect.deletedAt) throw notFound('Effect');
      if (!(await settingsOf(user.id)).pairs || !(await contributes(user.id))) return null;
      const [running] = await db
        .select({ id: agentRuns.id })
        .from(agentRuns)
        .where(and(eq(agentRuns.effectId, effect.id), eq(agentRuns.state, 'running')))
        .limit(1);
      if (running) return null;
      const versions = await db
        .select()
        .from(effectVersions)
        .where(eq(effectVersions.effectId, effect.id))
        .orderBy(desc(effectVersions.number))
        .limit(6);
      const renders: RenderRow[] = [];
      for (const v of versions) renders.push(await ensureVersionRender(effect, v));
      const ready = renders.filter((r) => r.state === 'done' && r.sheetKey);
      if (ready.length < 2) return null;
      const done = await ratedPairs(user);
      const pairs: [RenderRow, RenderRow][] = [];
      for (let i = 0; i < ready.length; i++) {
        for (let j = i + 1; j < ready.length; j++) {
          const a = ready[i]!;
          const b = ready[j]!;
          if (done.has([a.id, b.id].sort().join(':'))) continue;
          // the same picture twice teaches nothing
          if (canonical(a.frames) === canonical(b.frames)) continue;
          pairs.push([a, b]);
        }
      }
      if (pairs.length === 0) return null;
      let best = pairs[0]!;
      const scored = await scoreRows(ready).catch(() => null);
      if (scored) {
        const by = new Map(ready.map((r, i) => [r.id, scored.scores[i]!]));
        // the judge is least sure where the two scores are close and its ensemble disagrees most
        const doubt = ([a, b]: [RenderRow, RenderRow]) => {
          const sa = by.get(a.id)!;
          const sb = by.get(b.id)!;
          const head = a.gotStyle === b.gotStyle ? 'quality' : 'match';
          const x = sa[head];
          const y = sb[head];
          if (!x || !y) return 0;
          return 1 - Math.abs(x.score - y.score) + x.uncertainty + y.uncertainty;
        };
        best = pairs.reduce((m, p) => (doubt(p) > doubt(m) ? p : m), best);
      }
      const [x, y] = Math.random() < 0.5 ? best : ([best[1], best[0]] as [RenderRow, RenderRow]);
      return { a: await renderInfo(x), b: await renderInfo(y), question: x.gotStyle === y.gotStyle ? 'quality' : 'match' };
    },

    /**
     * The judge's scores of a graph that is not saved (the agent's variants): renders it, embeds it with the effect's
     * request (description, the run's task, the references) and scores it. Null without a model.
     */
    async scoreGraph(
      user: CurrentUser,
      input: { effectId: string; graph: FxGraph; task?: string | null; signal?: AbortSignal },
    ): Promise<(JudgeScoreValues & { sheet: Buffer }) | null> {
      const model = await currentModel();
      if (!model || !opts.python || !opts.embedder || !opts.renderer) return null;
      const effect = await effectRow(user, input.effectId);
      await mkdir(deps.tmpDir, { recursive: true });
      const texDir = await mkdtemp(join(deps.tmpDir, 'judge-tex-'));
      let out;
      try {
        await tools.writeEffectTextures(user, { graph: input.graph, dir: texDir });
        out = await opts.renderer.render(input.graph, { texDir, signal: input.signal });
      } finally {
        await rm(texDir, { recursive: true, force: true });
      }
      const sheet = await fiveFrames(out.sheet);
      const refs = await db
        .select({ key: assets.storageKey, kind: assets.kind })
        .from(effectReferences)
        .innerJoin(assets, eq(assets.id, effectReferences.assetId))
        .where(and(eq(effectReferences.effectId, effect.id), inArray(effectReferences.role, ['style', 'keyframe'])));
      const text = [input.task, effect.description].filter((t): t is string => Boolean(t && t.trim())).join('\n');
      const refKeys = refs.filter((x) => x.kind === 'picture' || x.kind === 'keyframe' || x.kind === 'generated').map((x) => x.key).slice(0, 6);
      const v = await vectorsFor(sheet, { text, refKeys }, opts.embedder);
      if (v.embedModel !== model.embedModel || v.dim !== model.dim) return null;
      const stylePack = (typeof input.graph.style_pack === 'string' && input.graph.style_pack) || effect.stylePack;
      const asked = askedStyleOf({ task: input.task ?? null, description: effect.description, stylePack: effect.stylePack });
      const [s] = await opts.python.score(model.weights as Record<string, unknown>, [
        { id: 'graph', frames: v.frames, prompt: v.promptVec, refs: v.refsVec, gotStyle: styleFamily(stylePack), askedStyle: asked.style, askedFrom: asked.from },
      ]);
      return {
        quality: s!.quality,
        match: s!.match,
        gotStyle: { pack: styleFamily(stylePack), detected: s!.detected, confidence: s!.confidence },
        rules: out.score ? { total: out.score.total, grade: out.score.grade, notes: out.score.notes } : null,
        sheet,
      };
    },

    /** GET /api/judge/renders/:id/sheet (admins): the five frames as PNG. */
    async sheet(user: CurrentUser, input: { id: string }): Promise<Buffer> {
      if (!isId(input.id)) throw notFound('Render');
      const [r] = await db.select().from(judgeRenders).where(eq(judgeRenders.id, input.id));
      // admins see every render; a user only the renders of their own effects
      if (!r?.sheetKey || (!isAdmin(user) && r.ownerId !== user.id)) throw notFound('Render');
      return readAll(await storage.get(r.sheetKey));
    },

    /** GET /api/judge/renders/:id/clip: the looping webm, for the same people as the sheet. */
    async clip(user: CurrentUser, input: { id: string }): Promise<Buffer> {
      if (!isId(input.id)) throw notFound('Clip');
      const [r] = await db.select().from(judgeRenders).where(eq(judgeRenders.id, input.id));
      if (!r?.clipKey || (!isAdmin(user) && r.ownerId !== user.id)) throw notFound('Clip');
      return readAll(await storage.get(r.clipKey));
    },

    /**
     * POST /api/judge/import-bench (admins): every brief with a contact sheet in the bench reports under bench/out
     * becomes a render (once). Answers how many were new.
     */
    async importBench(user: CurrentUser): Promise<{ imported: number; reports: number }> {
      requireAdmin(user);
      if (!existsSync(benchOut)) return { imported: 0, reports: 0 };
      const runs = (await readdir(benchOut, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
      let imported = 0;
      let reports = 0;
      for (const run of runs) {
        const report = await benchReport(run);
        if (!report) continue;
        reports += 1;
        for (const r of report.results) {
          if (!r.sheetFile) continue;
          const key = `${run}/${r.name}`;
          const [have] = await db.select({ id: judgeRenders.id }).from(judgeRenders).where(eq(judgeRenders.benchKey, key));
          if (have) continue;
          const file = resolve(benchOut, run, r.sheetFile);
          if (!file.startsWith(resolve(benchOut, run)) || !existsSync(file)) continue;
          const id = newId();
          const sheetKey = `judge/${id}.png`;
          const png = await sharp(await readFile(file)).png().toBuffer();
          await storage.put(sheetKey, Readable.from(png), { contentType: 'image/png', bytes: png.length });
          const stylePack = (r.graph?.style_pack as string | undefined) || 'stylized-mobile';
          await db
            .insert(judgeRenders)
            .values({
              id,
              ownerId: user.id,
              benchKey: key,
              stylePack,
              gotStyle: styleFamily(stylePack),
              askedStyle: askedStyleOf({ description: r.description, stylePack }).style,
              askedStyleFrom: askedStyleOf({ description: r.description, stylePack }).from,
              sheetKey,
            })
            .onConflictDoNothing();
          imported += 1;
        }
      }
      return { imported, reports };
    },

    /**
     * POST /api/judge/import-effects: queues a render of the latest version of every effect the admin owns and of every
     * bundled graph (stylized and realistic), so the rating page has pairs on a fresh install. Their style family comes
     * from the style pack. The embeddings job renders and embeds them; nothing counts as a signal. Running it again adds
     * only what is new.
     */
    async importEffects(user: CurrentUser): Promise<{ effects: number; samples: number; queued: number }> {
      requireAdmin(user);
      let queued = 0;
      const own = await db
        .select()
        .from(effects)
        .where(and(eq(effects.ownerId, user.id), isNull(effects.deletedAt)));
      let effectCount = 0;
      for (const e of own) {
        const [v] = await db
          .select()
          .from(effectVersions)
          .where(eq(effectVersions.effectId, e.id))
          .orderBy(desc(effectVersions.number))
          .limit(1);
        if (!v) continue;
        effectCount += 1;
        const [have] = await db.select({ id: judgeRenders.id }).from(judgeRenders).where(eq(judgeRenders.effectVersionId, v.id));
        if (have) continue;
        await ensureVersionRender(e, v);
        queued += 1;
      }
      const files = await sampleFiles();
      for (const path of files) {
        const key = `${SAMPLE}${path}`;
        const [have] = await db.select({ id: judgeRenders.id }).from(judgeRenders).where(eq(judgeRenders.benchKey, key));
        if (have) continue;
        let stylePack = 'stylized-mobile';
        try {
          const g = (await sampleGraph(key)) as { style_pack?: unknown };
          if (typeof g.style_pack === 'string' && g.style_pack) stylePack = g.style_pack;
        } catch {
          continue;
        }
        const inserted = await db
          .insert(judgeRenders)
          .values({
            id: newId(),
            ownerId: user.id,
            benchKey: key,
            stylePack,
            gotStyle: styleFamily(stylePack),
            askedStyle: styleFamily(stylePack),
            askedStyleFrom: 'style_pack',
          })
          .onConflictDoNothing()
          .returning({ id: judgeRenders.id });
        queued += inserted.length;
      }
      return { effects: effectCount, samples: files.length, queued };
    },

    /** Deleting a user (package 15) calls this: their signals and the renders of their effects go; training forgets them. */
    async forgetUser(userId: string): Promise<{ signals: number; renders: number }> {
      const gone = await db.delete(judgeSignals).where(eq(judgeSignals.userHash, userHash(userId))).returning({ id: judgeSignals.id });
      const renders = await db.delete(judgeRenders).where(eq(judgeRenders.ownerId, userId)).returning({ key: judgeRenders.sheetKey });
      for (const r of renders) if (r.key) await storage.delete(r.key).catch(() => undefined);
      return { signals: gone.length, renders: renders.length };
    },

    /**
     * One step of the background work: an embeddings job when renders wait, then a training round when one is due.
     * The server calls this every few seconds.
     */
    async tick(): Promise<number> {
      const n = await embedPending();
      if (n === 0) await maybeTrain();
      return n;
    },

    /** Embeddings only (tests). */
    embedPending,

    /** POST /api/judge/train (admins) and `npm run judge -- train`: a round now, whatever the counts. */
    async train(user: CurrentUser | null): Promise<JudgeModelVersion> {
      if (user) requireAdmin(user);
      return trainRound(user?.id ?? null);
    },

    /**
     * POST /api/judge/rollback (admins) and `npm run judge -- rollback [version]`: makes a kept version current again;
     * without a version, the promoted one before the current.
     */
    async rollback(user: CurrentUser | null, input: unknown): Promise<JudgeModelVersion> {
      if (user) requireAdmin(user);
      const { version } = parseInput(judgeRollbackInput, input ?? {});
      const cur = await currentModel();
      let target: ModelRow | undefined;
      if (version !== undefined) {
        [target] = await db.select().from(judgeModels).where(eq(judgeModels.version, version));
        if (!target) throw notFound('Model version');
      } else {
        [target] = await db
          .select()
          .from(judgeModels)
          .where(and(eq(judgeModels.promoted, true), cur ? lt(judgeModels.version, cur.version) : undefined))
          .orderBy(desc(judgeModels.version))
          .limit(1);
        if (!target) throw new ApiError(409, 'judge_no_earlier', 'There is no earlier promoted version to go back to.');
      }
      await db.transaction(async (tx) => {
        await tx.update(judgeModels).set({ current: false }).where(eq(judgeModels.current, true));
        await tx.update(judgeModels).set({ current: true }).where(eq(judgeModels.version, target.version));
      });
      await writeModelFile(target.version, target.weights);
      return toVersion({ ...target, current: true });
    },

    /**
     * score_render (spec 60): both scores with their uncertainty, the got style (pack and detector) and the rule
     * scorer's result. A version that has no embedding yet is rendered and embedded now. Without a trained model:
     * `{ available: false }`, and everything else works as before.
     */
    async scoreRender(user: CurrentUser, input: unknown): Promise<JudgeScore> {
      const { effectId, versionId } = parseInput(scoreRenderInput, input);
      const effect = await effectRow(user, effectId);
      if (effect.deletedAt) throw notFound('Effect');
      let version: typeof effectVersions.$inferSelect | null;
      if (typeof versionId === 'string' && isId(versionId)) {
        const [v] = await db.select().from(effectVersions).where(and(eq(effectVersions.id, versionId), eq(effectVersions.effectId, effect.id)));
        version = v ?? null;
      } else {
        const n = versionId === undefined || String(versionId) === 'latest' ? 'latest' : Number(versionId);
        version = n === 'latest' || Number.isInteger(n) ? await versionRow(effect.id, n) : null;
      }
      if (!version) throw notFound('Version');
      const model = await currentModel();
      if (!model || !opts.python) return { available: false, reason: 'The judge has no trained model yet.' };
      let render = await ensureVersionRender(effect, version);
      if (render.state !== 'done') {
        if (!opts.embedder) return { available: false, reason: 'Embeddings are off on this server (JUDGE_EMBEDDER=off).' };
        try {
          await embedOne(render, opts.embedder);
        } catch (err) {
          return { available: false, reason: `The render could not be embedded: ${err instanceof Error ? err.message : 'unknown error'}` };
        }
        [render] = await db.select().from(judgeRenders).where(eq(judgeRenders.id, render.id)) as [RenderRow];
      }
      const scored = await scoreRows([render]);
      if (!scored) {
        return { available: false, reason: `The current model reads ${model.embedModel} vectors; this render has ${render.embedModel ?? 'none'}.` };
      }
      const s = scored.scores[0]!;
      const rule = render.ruleScore as { total: number; grade: string; notes: string[] } | null;
      return {
        available: true,
        effectId: effect.id,
        version: version.number,
        modelVersion: scored.model.version,
        quality: s.quality ? { score: s.quality.score, uncertainty: s.quality.uncertainty, style: s.quality.style } : null,
        match: s.match ? { score: s.match.score, uncertainty: s.match.uncertainty, askedStyle: s.match.askedStyle } : null,
        gotStyle: { pack: render.gotStyle, detected: s.detected, confidence: s.confidence },
        rules: rule,
      };
    },

    /** Judge jobs a restarted server cannot continue: marked failed (their renders stay pending and are tried again). */
    async recover(): Promise<number> {
      const rows = await db
        .update(generationJobs)
        .set({ state: 'failed', error: 'The server restarted during this job.', updatedAt: new Date() })
        .where(and(inArray(generationJobs.kind, [...JUDGE_JOB_KINDS]), inArray(generationJobs.state, ['queued', 'running'])))
        .returning({ id: generationJobs.id });
      return rows.length;
    },

    /** Renders still waiting for an embedding (tests). */
    async pendingCount(): Promise<number> {
      const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(judgeRenders).where(and(eq(judgeRenders.state, 'pending'), isNull(judgeRenders.embeddedAt)));
      return r?.n ?? 0;
    },
  };
}

export type Judge = ReturnType<typeof createJudge>;
