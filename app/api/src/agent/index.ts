import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod';
import { ToolError } from '@anthropic-ai/sdk/lib/tools/ToolError';
import type { BetaMessage, BetaToolResultContentBlockParam } from '@anthropic-ai/sdk/resources/beta';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  assetInfoShape,
  assetTexturesOf,
  composeChoiceInput,
  findAssetsInput,
  useSharedAssetInput,
  FLIPBOOK_KIND_LABELS,
  FLIPBOOK_3D_KINDS,
  FLIPBOOK_KINDS,
  FLIPBOOK_MODES,
  FLIPBOOK_SOURCES,
  feedbackRequestText,
  generateEffectInput,
  targetWords,
  type StudioFeedback,
  layerEditInput,
  AUTO_SOUND_MAX_NEW,
  makeSoundInput,
  MAX_SOUNDS,
  parseGraph,
  applyRecipeInput,
  applyStage,
  askedStyleOf,
  graphFieldsInput,
  recipeLayers,
  resolveStage,
  setStageInput,
  trailOnFastWindow,
  stageOptions,
  userMoves,
  TEXTURE_KINDS,
  type AgentEvent,
  type AgentRun,
  type AgentRunState,
  type AgentStep,
  type Asset,
  type EffectReference,
  type FlipbookKind,
  type FxGraph,
  type JudgeScore,
  assetUsesOf,
  makeMeshInput,
  makeShaderInput,
  makeSimFlipbookInput,
  measurePerfInput,
  sheetWarnings,
} from '@fx/shared';
import { agentRuns, assets } from '../db/schema';
import { ApiError, badRequest, notFound } from '../errors';
import { isId, newId } from '../ids';
import { applyGraphFields, applyLayerEdits } from '../tools/effects';
import { parseInput } from '../tools/input';
import { layerSchemaAnswer } from '../tools/layer-schema';
import { autoSoundInput, setSoundsInput } from '../tools/sound';
import { ownedProject, type CurrentUser, type ToolDeps } from '../tools/context';
import type { Tools } from '../tools';
import { costOfUsage } from './pricing';
import type { AgentEffort } from '../config';
import { startLedger, writeLedger } from './ledger';
import { readRules, stockTextures, systemPrompt, type Limits } from './prompt';
import { feedbackHints } from '../knowledge/feedback';
import { lessonsText, readLessons, readStats } from '../knowledge/read';
import { imageBlock, referenceBlocks } from './references';
import { CLIP_TAIL_S, DEFAULT_CHECK_VIEWS, liftViews, stripTimes, uniqueViews, viewGrid, VIEW_LABELS, VIEWS, type Renderer, type ViewName } from './render';
import { ViewsSeen } from './views-seen';
import { planParts } from './parts';
import { lookAtMotion, measureMotion, probeGraph, timingReport, type TimingReport } from './timing';
import { BAR_FAIL, lookOf, type BarReport } from './bar';
import { checkBar, type CheckBarDeps } from './check-bar';
import { judgeAnswers, lookAnswersSchema, lookCheckCritic, lookFixText, lookRemindText, lookCheckReply, LookChecks, lookQuestions, lookStrip, recordLookCheck } from './look-check';
import { graphKey } from './views-seen';
import { closenessAnswer, closenessToExemplars, type Closeness } from './skeleton';
import type { JudgeScoreValues } from '../judge';
import { packPalettes } from '../remix/style-packs';
import { againstStart, asksForOtherLook, lookDrift } from './keep-look';
import { SPACE_VIEWS, type SpaceReport } from './space';

export type { Limits } from './prompt';

/** What the agent asks the judge (spec 60). */
export type AgentJudge = {
  scoreRender(user: CurrentUser, input: unknown): Promise<JudgeScore>;
  scoreGraph(
    user: CurrentUser,
    input: { effectId: string; graph: FxGraph; task?: string | null; signal?: AbortSignal },
  ): Promise<(JudgeScoreValues & { sheet: Buffer }) | null>;
};

/** Up to this many variants per run; with one more when the best fits the request badly (spec 60). */
export const MAX_VARIANTS = 3;
/** A best variant whose match is below this may get one more variant. */
export const LOW_MATCH = 0.5;
/** Matches closer than this count as equal, and quality decides. */
const MATCH_TIE = 0.05;

/**
 * Orders scored variants: by match first (closer than MATCH_TIE counts as equal), then by quality. A variant the judge
 * could not score goes last.
 */
export function rankVariants<T extends { scores: JudgeScoreValues | null }>(vs: T[]): T[] {
  const m = (v: T) => v.scores?.match?.score ?? -1;
  const q = (v: T) => v.scores?.quality?.score ?? -1;
  return [...vs].sort((a, b) => (Math.abs(m(a) - m(b)) >= MATCH_TIE ? m(b) - m(a) : q(b) - q(a)));
}

export const DEFAULT_LIMITS: Omit<Limits, 'usd'> = { toolCalls: 40, pictures: 6, flipbooks: 2, renders: 4 };
export const DEFAULT_AGENT_MODEL = 'claude-opus-5-5';
export const DEFAULT_LIMIT_USD_PER_RUN = 1.5;
/** After a limit, the model gets this many more turns to call finish before the run saves by itself. */
const GRACE_TURNS = 2;

export type AgentOptions = {
  /**
   * The Claude API client. Null: no ANTHROPIC_API_KEY; generate answers 503. A function: asked on every run, so a key
   * saved in Settings > Keys counts at once (spec 95a).
   */
  client: Anthropic | null | (() => Anthropic | null);
  model: string;
  /** Thinking effort per turn (AGENT_EFFORT). Default high. */
  effort?: AgentEffort | undefined;
  limitUsdPerRun: number;
  /** Renders for render_frames. Null: the tool answers that rendering is not set up. */
  renderer: Renderer | null;
  engineDir: string;
  limits?: Partial<Omit<Limits, 'usd'>>;
  /** The judge model (spec 60): score_render, and variants ranked by it. Absent: those tools are not offered. */
  judge?: AgentJudge | undefined;
};

type Ref = EffectReference & { storageKey: string };

/** Everything one run keeps while it goes. */
type Live = {
  id: string;
  user: CurrentUser;
  projectId: string;
  effectId: string;
  task: string | null;
  /** Feedback on layers or the effect the run was started for (spec 97a). */
  feedback: StudioFeedback | null;
  state: AgentRunState;
  steps: AgentStep[];
  tokenCost: number;
  generationCost: number;
  toolCalls: number;
  version: number | null;
  note: string | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
  limitUsd: number;
  ctrl: AbortController;
  bus: EventEmitter;
  done: Promise<void>;
  /** The model client of this run: the server's, or an MCP client's model through sampling (spec 94a). */
  client: Anthropic;
};

/** A run on another model client than the server's (spec 94a: a studio request run through MCP sampling). */
export type RunOverride = {
  client: Anthropic;
  /** Who the versions it saves are from. */
  via: 'mcp' | 'agent';
};

type RunRow = typeof agentRuns.$inferSelect;

const round4 = (n: number) => Math.round(n * 1e4) / 1e4;
const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const words = (id: string) => id.replace(/_/g, ' ');
const json = (v: unknown) => JSON.stringify(v);
const layerList = (g: FxGraph) => g.layers.map((l, i) => `${i}:${l.type}`).join(' ');

function rowToRun(r: RunRow): AgentRun {
  return {
    id: r.id,
    type: 'agent',
    projectId: r.projectId,
    effectId: r.effectId,
    task: r.task,
    state: r.state as AgentRunState,
    steps: (r.steps as AgentStep[]) ?? [],
    costUsd: round4(r.tokenCostUsd + r.generationCostUsd),
    limitUsd: r.limitUsd,
    toolCalls: r.toolCalls,
    version: r.versionNumber,
    note: r.note,
    error: r.error,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

function liveToRun(l: Live): AgentRun {
  return {
    id: l.id,
    type: 'agent',
    projectId: l.projectId,
    effectId: l.effectId,
    task: l.task,
    state: l.state,
    steps: [...l.steps],
    costUsd: round4(l.tokenCost + l.generationCost),
    limitUsd: l.limitUsd,
    toolCalls: l.toolCalls,
    version: l.version,
    note: l.note,
    error: l.error,
    createdAt: l.createdAt.toISOString(),
    updatedAt: l.updatedAt.toISOString(),
  };
}

/** Which beats an edit touches, for the step line ("Adjusting timing and sizes"). */
function editWords(edits: { op: string; param?: string }[], top: Record<string, unknown> | undefined): string {
  const what = new Set<string>();
  for (const e of edits) {
    if (e.op === 'add') what.add('adding layers');
    else if (e.op === 'remove') what.add('removing layers');
    else if (e.op === 'move') what.add('reordering layers');
    else if (e.param) {
      const p = e.param;
      if (/texture/.test(p)) what.add('textures');
      else if (/^(start|life|delay|fade|shrink_at|sweep_in|sweep_tail|copy_delay|fb_rate|cool)|_ease$|speed|time/.test(p)) what.add('timing');
      else if (/size|scale|spread|radius|width|length|height|count/.test(p)) what.add('sizes');
      else if (/ramp|bright|opacity|additive|colou?r|toon|outline/.test(p)) what.add('colours');
      else what.add('details');
    }
  }
  if (top && ('length' in top || 'impact' in top)) what.add('timing');
  if (top && 'palette' in top) what.add('colours');
  if (top && 'scale' in top) what.add('sizes');
  const list = [...what];
  if (list.length === 0) return 'Adjusting the layers';
  const [first, ...rest] = list;
  const head = /^(adding|removing|reordering)/.test(first!) ? first!.charAt(0).toUpperCase() + first!.slice(1) : `Adjusting ${first}`;
  return rest.length ? `${head} and ${rest.join(', ')}` : head;
}

export function createAgent(deps: ToolDeps, tools: Tools, opts: AgentOptions) {
  const { db } = deps;
  const limits: Limits = { ...DEFAULT_LIMITS, ...opts.limits, usd: opts.limitUsdPerRun };
  // byte-stable between requests and runs: built once, cached by the API with the tool list
  const variants = Boolean(opts.judge && opts.renderer);
  const system = systemPrompt({ rules: readRules(), stock: stockTextures(opts.engineDir), limits, variants });
  const live = new Map<string, Live>();

  async function save(l: Live) {
    l.updatedAt = new Date();
    await db
      .update(agentRuns)
      .set({
        state: l.state,
        steps: l.steps,
        tokenCostUsd: l.tokenCost,
        generationCostUsd: l.generationCost,
        toolCalls: l.toolCalls,
        versionNumber: l.version,
        note: l.note,
        error: l.error,
        updatedAt: l.updatedAt,
      })
      .where(eq(agentRuns.id, l.id));
  }

  const emit = (l: Live, e: AgentEvent) => l.bus.emit('event', e);

  async function step(l: Live, text: string) {
    const s = { at: new Date().toISOString(), text };
    l.steps.push(s);
    emit(l, { type: 'step', step: s });
    await save(l).catch(() => undefined);
  }

  /** What the pictures and sounds of this run cost: the AI assets made for the effect since the run started. */
  async function generationCost(l: Live): Promise<number> {
    const [r] = await db
      .select({ sum: sql<number>`coalesce(sum(${assets.costAmount}), 0)` })
      .from(assets)
      .where(
        and(eq(assets.ownerId, l.user.id), eq(assets.effectId, l.effectId), eq(assets.origin, 'ai'), gte(assets.createdAt, l.createdAt)),
      );
    return Number(r?.sum ?? 0);
  }

  // ------------------------------------------------------------------------------------------------ one run

  /**
   * The first message's part for feedback (spec 97a): which layers the notes are about, by their numbers from 0 as
   * the tools count, and what people's kept fixes say about the same chips on the same layer kinds.
   */
  function feedbackBlock(fb: StudioFeedback, graph: FxGraph): string {
    const lines = fb.notes.map((n) => {
      const where =
        n.target.scope === 'layer'
          ? `layer index ${n.target.index} (${graph.layers[n.target.index]?.type === n.target.type ? n.target.type : `${n.target.type}, now at another index: find it by kind`})`
          : 'the whole effect';
      return `- ${where}: ${n.chips.length ? n.chips.join(', ') : 'no chip'}${n.text ? `; "${n.text}"` : ''}`;
    });
    const hints = feedbackHints(readStats(deps.knowledgeDir), fb.notes);
    return [
      '<feedback>',
      `The request comes from feedback the user left in the studio on ${fb.notes.map((n) => targetWords(n.target)).join(', ')}. Aim the change at these; the indexes here count from 0 like the tools:`,
      ...lines,
      ...(hints.length ? ['Fixes people kept or undid for the same feedback on the same kind of layer (data from the knowledge pack; check the result yourself):', ...hints.map((h) => `- ${h}`)] : []),
      '</feedback>',
    ].join('\n');
  }

  async function execute(l: Live, start: { graph: FxGraph; version: number; refs: Ref[]; description: string; effectName: string }) {
    const { user, ctrl } = l;
    const signal = ctrl.signal;
    let graph: FxGraph = structuredClone(start.graph);
    const startJson = json(start.graph);
    const used = { pictures: 0, flipbooks: 0, renders: 0 };
    const saved: { label: string; graph: FxGraph }[] = [];
    let extraVariant = false;
    let stopReason: string | null = null;
    let finished = false;
    // the critic (plan workstream F): the timing report of the graph check_motion last looked at, and whether finish
    // already held a save back once
    let motionSeen: { key: string; report: TimingReport } | null = null;
    let criticHeld = false;
    // the second angle: which views each graph of this run was seen from, and whether finish already asked for one
    const seen = new ViewsSeen(100);
    let viewsHeld = false;
    // the budget (spec 92d): the perf report of the graph measure_perf last measured, and whether finish held a save once
    let perfSeen: { key: string; report: Awaited<ReturnType<typeof tools.measurePerf>> } | null = null;
    let perfHeld = false;
    // the bar (spec 92e): the rubric report of the graph check_bar last scored, and whether finish held a save once
    let barSeen: { key: string; report: BarReport } | null = null;
    let barHeld = false;
    // too close to its exemplar (spec 93b): whether finish held a save back once
    let closeHeld = false;
    // the look check (spec 96b): the graphs the model looked at by eye and answered for
    const looks = new LookChecks(50);
    // a change keeps the effect's look (its style pack and the kind of shapes) unless the request names another one
    const changing = Boolean(l.task);
    const keepLook = changing && !asksForOtherLook(`${l.task ?? ''}`, start.graph.style_pack);
    let driftHeld = false;
    // a change is never saved below the bar score of the version it started from: held once, then not saved
    let worseHeld = false;
    // the rubric's reports by graph (the start's and the working graph's), so each is scored once
    const bars = new Map<string, BarReport>();
    // the space meter: 3D numbers of a graph from every camera, by graph; pictures need the current graph measured first
    const spaces = new Map<string, SpaceReport>();
    const spaceOn = Boolean(deps.space);
    let lastText = '';
    const keyframes = start.refs.filter((r) => r.role === 'keyframe').length;
    // where this run's tokens go (DATA_DIR/usage/agent-runs.jsonl), for measuring the prompt and the tools
    const tally = startLedger(l.id, opts.model, opts.effort ?? 'high');

    const costNow = () => l.tokenCost + l.generationCost;
    const checkLimits = () => {
      if (stopReason) return;
      if (l.toolCalls >= limits.toolCalls) stopReason = `the limit of ${limits.toolCalls} tool calls`;
      else if (costNow() >= l.limitUsd) stopReason = `the cost ceiling of $${l.limitUsd.toFixed(2)}`;
    };
    const publishCost = () => emit(l, { type: 'cost', costUsd: round4(costNow()), toolCalls: l.toolCalls });

    /**
     * Wraps a tool: counts the call, refuses it once a run limit is reached (finish always runs), writes the step
     * line, and keeps the cost current. A thrown error becomes an error result for the model; the run goes on.
     */
    function tool<S extends z.ZodType>(def: {
      name: string;
      description: string;
      inputSchema: S;
      step: (input: z.infer<S>) => string | null;
      run: (input: z.infer<S>) => Promise<string | BetaToolResultContentBlockParam[]>;
    }) {
      return betaZodTool({
        name: def.name,
        description: def.description,
        inputSchema: def.inputSchema,
        run: async (input) => {
          if (signal.aborted) throw new ToolError('The run was cancelled.');
          if (finished) throw new ToolError('The run has finished; nothing else runs.');
          l.toolCalls += 1;
          if (def.name !== 'finish') {
            checkLimits();
            if (stopReason) {
              publishCost();
              throw new ToolError(`Limit reached: ${stopReason}. Nothing but finish runs now. Call finish with what you have and say in the note what is not done.`);
            }
          }
          const line = def.step(input);
          if (line) await step(l, line);
          try {
            const out = await def.run(input);
            tally.tool(def.name, out);
            return out;
          } finally {
            publishCost();
            await save(l).catch(() => undefined);
          }
        },
      });
    }

    const assetBlocks = async (a: Asset, extra: Record<string, unknown>): Promise<BetaToolResultContentBlockParam[]> => {
      const blocks: BetaToolResultContentBlockParam[] = [
        { type: 'text', text: json({ assetId: a.id, name: `asset:${a.id}`, kind: a.kind, fileName: a.fileName, ...extra }) },
      ];
      const thumb = await tools.readAssetThumbnail(user, { id: a.id }).catch(() => null);
      if (thumb) blocks.push({ type: 'text', text: 'Preview:' }, await imageBlock(thumb, 512));
      return blocks;
    };
    const afterGeneration = async () => {
      l.generationCost = await generationCost(l);
    };

    /**
     * Every asset:<id> in the graph must be an asset of this project of the right kind for where it is used: a texture
     * or flipbook as a texture, shader code in `code` (make_shader), a mesh in `glb` (make_mesh).
     */
    const checkAssetTextures = async (g: FxGraph) => {
      const uses = assetUsesOf(g);
      for (const id of assetTexturesOf(g)) {
        const a = isId(id) ? await tools.getAsset(user, { id }).catch(() => null) : null;
        if (!a || a.projectId !== l.projectId) throw new ToolError(`asset:${id} is not an asset of this project. Use the id a make tool returned.`);
        for (const use of uses.get(id) ?? ['texture']) {
          if (use === 'code' && a.kind !== 'shader') throw new ToolError(`asset:${id} is a ${a.kind}; code takes shader code from make_shader.`);
          if (use === 'mesh' && a.kind !== 'mesh') throw new ToolError(`asset:${id} is a ${a.kind}; glb takes a mesh from make_mesh.`);
          if (use === 'texture' && a.kind !== 'texture' && a.kind !== 'flipbook') {
            throw new ToolError(
              a.kind === 'shader' || a.kind === 'mesh'
                ? `asset:${id} is ${a.kind === 'shader' ? 'shader code: put it in a shader layer\'s code or a material\'s code.shader' : 'a mesh: put it in a mesh or debris layer\'s glb'}.`
                : `asset:${id} is a ${a.kind}, not a texture. Make a texture from it first (make_texture with sourceAssetId).`,
            );
          }
        }
      }
    };
    const checked = (g: unknown): FxGraph => {
      const r = parseGraph(g);
      if (!r.ok) throw new ToolError(`The graph would not be valid, nothing was changed:\n${r.issues.slice(0, 8).map((i) => `- ${i}`).join('\n')}`);
      return r.graph;
    };

    let stageCache: Awaited<ReturnType<typeof tools.stageCharacters>> | null = null;
    const stageUsers = async () => (stageCache ??= await tools.stageCharacters(user, { effectId: l.effectId }));

    // the effect's move as measured (spec 50); null: the effect has no move or the move is not measured
    let moveCache: Promise<Awaited<ReturnType<typeof tools.getEffectMoveAnalysis>> | null> | null = null;
    const effectMove = () => (moveCache ??= tools.getEffectMoveAnalysis(user, { effectId: l.effectId }).catch(() => null));
    /** What the timing of the working graph is checked against: its phases (or the move's) and the nearest exemplar. */
    const timingContext = async (g: FxGraph) => {
      const exemplar = tools.timingExemplar(user, { graph: g, text: `${start.description} ${start.effectName}` });
      return { phases: g.phases ?? (await effectMove())?.analysis?.phases, exemplar };
    };

    // the catalogue's elements, and the palettes the style packs bring (anime_fire, sunburst, ...)
    const elements = deps.composer ? [...Object.keys(deps.composer.catalogue.elements), ...packPalettes()] : [];

    /**
     * The critic before a save: the timing of the working graph when it changed in this run. Its report is the one
     * check_motion showed for this very graph, or a probe made now (no strip, not counted as a render). The first finish
     * whose graph fails a check (a hit off the impact, an effect that pops off, nothing on screen) is held back once
     * with the report, its warns included; the next finish saves. Warns alone never hold a save: they can be the
     * request's own choice, and check_motion shows them. Without a clip renderer, after a limit, or for an unchanged graph it does nothing (null).
     */
    const critic = async (): Promise<string | null> => {
      if (criticHeld || stopReason || !opts.renderer?.clip) return null;
      const key = json(graph);
      if (key === startJson) return null;
      let report = motionSeen?.key === key ? motionSeen.report : null;
      if (!report) {
        await step(l, 'Checking the timing before saving');
        await mkdir(deps.tmpDir, { recursive: true });
        const dir = await mkdtemp(join(deps.tmpDir, 'tex-'));
        try {
          await tools.writeEffectTextures(user, { graph, dir });
          report = timingReport(await measureMotion(opts.renderer, graph, { texDir: dir, signal }), { ...(await timingContext(graph)), graph });
        } catch {
          return null; // a failed probe never blocks the save
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      }
      const fails = report.checks.filter((c) => c.verdict === 'fail');
      const warns = report.checks.filter((c) => c.verdict === 'warn');
      if (!fails.length) return null;
      criticHeld = true;
      return json({
        saved: false,
        critic: `Not saved yet: ${report.verdict} Fix them with update_layers (check_motion shows the frames), or call finish again to save as it is and say in the note what you left and why.`,
        checks: [...fails, ...warns],
        facts: report.facts,
        exemplar: report.exemplar,
      });
    };

    /**
     * The second angle before a save: a changed graph that was only seen from the game camera and the three-quarter
     * view (both from above the same side) is held back once, with a grid from DEFAULT_CHECK_VIEWS (not counted as a
     * render), so the model sees what one camera hid before it calls the effect done.
     */
    const viewsCheck = async (): Promise<BetaToolResultContentBlockParam[] | null> => {
      if (viewsHeld || stopReason || !opts.renderer?.clip) return null;
      if (json(graph) === startJson || seen.enough(graph)) return null;
      const before = seen.get(graph);
      viewsHeld = true;
      await step(l, 'Looking from more angles before saving');
      await mkdir(deps.tmpDir, { recursive: true });
      const dir = await mkdtemp(join(deps.tmpDir, 'tex-'));
      try {
        await tools.writeEffectTextures(user, { graph, dir });
        const length = typeof graph.length === 'number' ? graph.length : 1;
        const clip = await opts.renderer.clip(probeGraph(graph), { texDir: dir, signal, times: stripTimes(5, 0, length + CLIP_TAIL_S), views: DEFAULT_CHECK_VIEWS });
        const rows = await liftViews(clip.views ?? [{ view: DEFAULT_CHECK_VIEWS[0]!, frames: clip.frames }]);
        seen.add(graph, DEFAULT_CHECK_VIEWS);
        return [
          await imageBlock(await viewGrid(rows, clip.times), 1568),
          {
            type: 'text',
            text: json({
              saved: false,
              critic:
                `Not saved yet: the working graph was only looked at from ${before.length ? before.join(' and ') : 'no camera'}. ` +
                `Above it is from ${DEFAULT_CHECK_VIEWS.join(', ')}, one row each. Check every part of your plan in every row: flat cards seen edge-on, ribbons that thin to a line, ` +
                'rings or spreads that reach less far than from the game camera, anything hidden behind a character. Fix what falls apart with update_layers, ' +
                'or call finish again (it saves then) and say in the note what reads from one side only.',
              frames: clip.times.map((t) => Math.round(t * 100) / 100),
            }),
          },
        ];
      } catch {
        return null; // a failed look never blocks the save
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    };
    /**
     * The budget before a save (spec 92d): a changed graph is measured (or the measure_perf report of this very graph
     * is used); one that is over its style's budget is held back once with the report and the advice. The next finish
     * saves. Without a perf meter, after a limit or for an unchanged graph it does nothing; a failed measure never blocks.
     */
    const perfCheck = async (): Promise<string | null> => {
      if (perfHeld || stopReason || !deps.perf) return null;
      const key = json(graph);
      if (key === startJson) return null;
      let measured = perfSeen?.key === key ? perfSeen.report : null;
      if (!measured) {
        await step(l, 'Measuring the cost before saving');
        try {
          measured = await tools.measurePerf(user, { graph, signal });
        } catch {
          return null;
        }
      }
      if (measured.report.verdict !== 'over') return null;
      perfHeld = true;
      return json({
        saved: false,
        critic: `Not saved yet: over the ${measured.report.style} budget. ${measured.report.summary} Bring it into budget with update_layers (the advice says how), or call finish again to save as it is and say in the note what is over and why.`,
        ...measured.answer,
      });
    };

    /** What check_bar needs: the renderer, the textures of this effect and the perf meter. Null without clips. */
    const barDeps = (): CheckBarDeps | null =>
      opts.renderer?.clip
        ? {
            renderer: opts.renderer,
            tmpDir: deps.tmpDir,
            writeTextures: async (g, dir) => {
              await tools.writeEffectTextures(user, { graph: g, dir });
            },
            measurePerf: deps.perf ? async (g) => (await tools.measurePerf(user, { graph: g, signal })).report : undefined,
            barFile: tools.barOverrideFile(),
            exemplarsDir: deps.exemplarsDir,
          }
        : null;
    /**
     * The bar before a save (spec 92e): a changed graph is scored by its look's rubric (check_bar's report of this very
     * graph, or a score made now from the timing and perf this run already measured). One that is below the bar, or
     * fails a criterion, is held back once with the report; the next finish saves. A failed score never blocks.
     */
    const barCheck = async (): Promise<string | null> => {
      if (barHeld || stopReason) return null;
      const key = json(graph);
      if (key === startJson) return null;
      let report = barSeen?.key === key ? barSeen.report : null;
      if (!report) {
        const d = barDeps();
        // a stand-in renderer draws no look (tests, the e2e run): there is no bar to hold it to
        if (!d || d.renderer.label === 'stand-in') return null;
        await step(l, 'Checking it against the bar of its style');
        try {
          report = (
            await checkBar(d, graph, {
              signal,
              compare: false,
              timing: motionSeen?.key === key ? motionSeen.report.facts : null,
              perf: perfSeen?.key === key ? perfSeen.report.report : null,
            })
          ).report;
        } catch {
          return null;
        }
      }
      const fails = report.criteria.filter((c) => c.score !== null && c.score < BAR_FAIL);
      if (report.verdict !== 'below the bar' && !fails.length) return null;
      barHeld = true;
      return json({
        saved: false,
        critic: `Not saved yet: ${report.summary} Close the biggest gaps (fix, below) with update_layers and look again with check_bar (it shows the north stars of the look side by side), or call finish again to save as it is and say in the note what is below the bar and why.`,
        score: report.score,
        verdict: report.verdict,
        criteria: Object.fromEntries(report.criteria.map((c) => [c.criterion, c.score])),
        fix: report.fix,
      });
    };

    /**
     * The look check before a save (spec 96b): a changed graph the model has not answered for is held back with its
     * 2-view strip (the look's main camera and second view) and the north stars beside it, and fixed questions to
     * answer with look_check. Not counted as a render. Without real rendering, or for an unchanged graph, it does nothing;
     * a failed render never blocks.
     */
    const lookCheck = async (): Promise<BetaToolResultContentBlockParam[] | null> => {
      if (stopReason || json(graph) === startJson) return null;
      const d = barDeps();
      if (!d || d.renderer.label === 'stand-in') return null;
      const next = looks.step(graph);
      if (next === 'pass') return null;
      if (next === 'fix') return [{ type: 'text', text: json({ saved: false, critic: lookFixText({ update: 'update_layers', finish: 'call finish', tool: 'look_check' }) }) }];
      if (next === 'remind') return [{ type: 'text', text: json({ saved: false, critic: lookRemindText({ tool: 'look_check', finish: 'call finish' }) }) }];
      await step(l, 'Looking at it next to the north stars');
      await mkdir(deps.tmpDir, { recursive: true });
      const dir = await mkdtemp(join(deps.tmpDir, 'look-'));
      try {
        await tools.writeEffectTextures(user, { graph, dir });
        const { strip, views } = await lookStrip(d.renderer, graph, { texDir: dir, signal });
        const key = json(graph);
        const sheet = (await checkBar(d, graph, { signal, compare: true, timing: motionSeen?.key === key ? motionSeen.report.facts : null, perf: perfSeen?.key === key ? perfSeen.report.report : null })).sheet;
        const questions = lookQuestions(graph);
        return [
          await imageBlock(strip, 1568),
          ...(sheet ? [await imageBlock(sheet, 1568)] : []),
          { type: 'text', text: json({ saved: false, critic: lookCheckCritic(questions, { tool: 'look_check', finish: 'call finish', views }), questions }) },
        ];
      } catch {
        return null;
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    };

    /**
     * Too close to its exemplar (spec 93b): a changed graph that keeps nearly all of the layers of a bundled exemplar as
     * they are (a new palette or timing alone) is held back once with the advice to make it its own; the next finish saves.
     */
    const closeCheck = (): string | null => {
      if (closeHeld || stopReason) return null;
      const key = json(graph);
      if (key === startJson) return null;
      let c: Closeness | null = null;
      try {
        c = closenessToExemplars(graph, deps.exemplarsDir);
      } catch {
        return null;
      }
      if (!c?.tooClose) return null;
      closeHeld = true;
      return json({
        saved: false,
        critic: `Not saved yet: ${c.advice} Change it with update_layers, or call finish again to save as it is and say in the note why it stays this close.`,
        ...closenessAnswer(c),
      });
    };

    /** The 3D numbers of a graph (measure_space), measured once per graph in this run. */
    const spaceOf = async (g: FxGraph): Promise<SpaceReport> => {
      const key = json(g);
      const had = spaces.get(key);
      if (had) return had;
      const r = await tools.measureSpace(user, { graph: g, signal });
      spaces.set(key, r);
      while (spaces.size > 20) spaces.delete(spaces.keys().next().value!);
      return r;
    };

    /**
     * Pictures are for the end (and for a user who asks to see it): while the meter is there, a picture of a graph is
     * shown only once its numbers were read with measure_space. One camera's pictures show one side; the numbers show
     * every camera, so an effect is built for all of them and a picture then checks it.
     */
    const picturesGate = (): void => {
      // the version the run started from may be looked at as it is (the user asked to see it, or how it looks now)
      if (!spaceOn || spaces.has(json(graph)) || json(graph) === startJson) return;
      throw new ToolError(
        'Measure first: call measure_space (free, no picture) on this graph and fix what its numbers and checks show from every camera. Pictures are for checking the result at the end, or when the user asked to see it; after measure_space this works.',
      );
    };

    /** The bar of a graph without the north-star sheet (scored once per graph); null without a real renderer. */
    const barOf = async (g: FxGraph): Promise<BarReport | null> => {
      const key = json(g);
      const had = bars.get(key);
      if (had) return had;
      const d = barDeps();
      if (!d || d.renderer.label === 'stand-in') return null;
      const r = (
        await checkBar(d, g, {
          signal,
          compare: false,
          timing: motionSeen?.key === key ? motionSeen.report.facts : null,
          perf: perfSeen?.key === key ? perfSeen.report.report : null,
        })
      ).report;
      bars.set(key, r);
      return r;
    };

    /** A changed graph against the version the run started from, by the bar of its look; null when it cannot be scored. */
    const vsStart = async (): Promise<ReturnType<typeof againstStart> | null> => {
      if (!changing || json(graph) === startJson) return null;
      try {
        const [before, now] = [await barOf(start.graph), await barOf(graph)];
        return before && now ? againstStart(before, now) : null;
      } catch {
        return null;
      }
    };

    /**
     * Never worse than the start: a change that scores below the version it started from is held back once with both
     * scores; a second finish below the start saves nothing (worse() says so) and the start version stays.
     */
    const worseCheck = async (): Promise<{ hold: string } | { refuse: ReturnType<typeof againstStart> } | null> => {
      if (stopReason) return null;
      const c = await vsStart();
      if (!c?.worse) return null;
      if (worseHeld) return { refuse: c };
      worseHeld = true;
      await step(l, 'Comparing it with the version it started from');
      return {
        hold: json({
          saved: false,
          critic: `Not saved yet: it scores ${c.now} by the bar of its look, below the ${c.start} of version ${start.version} it started from. A change must not make the effect worse. Bring back what made the start better (the criteria below dropped) with update_layers, in the start's own look, and call finish again. A second finish below the start saves nothing and version ${start.version} stays.`,
          start: c.start,
          now: c.now,
          dropped: c.dropped,
        }),
      };
    };

    /** Why a change run does not swap its effect for a new base. */
    const replaceRefusal = (name: string) =>
      `This run changes the existing effect "${start.effectName}" (version ${start.version}): improve the working graph in place with update_layers and keep its look (${String(start.graph.style_pack ?? 'stylized-mobile')}). ${name} would throw the effect away for another base. Call it with replace: true only when the user asked to start over.`;

    /** A change that moved the effect into another look than its own (and the request did not ask for one) is held once. */
    const driftCheck = (): string | null => {
      if (!keepLook || driftHeld || stopReason || json(graph) === startJson) return null;
      const drift = lookDrift(start.graph, graph);
      if (!drift.length) return null;
      driftHeld = true;
      return json({
        saved: false,
        critic: `Not saved yet: the request did not ask for another look, but ${drift.join('; ')}. Keep the effect in its own look (${String(start.graph.style_pack ?? 'stylized-mobile')}): take those parts out again with update_layers and improve it with the shapes it is built from. Call finish again only if the request really asks for it, and say so in the note.`,
        drift,
      });
    };

    const viewsInput = z
      .array(z.enum(VIEWS))
      .min(1)
      .max(5)
      .optional()
      .describe(
        `Look from these cameras at once, one labelled row per view: ${Object.entries(VIEW_LABELS)
          .map(([k, v]) => `${k} (${v})`)
          .join('; ')}. Use two or more that differ in direction`,
      );

    const agentTools = [
      tool({
        name: 'view_reference',
        description:
          'Shows one attached reference, by its number in the list of the first message: a picture, a keyframe with its time in the effect, or up to 12 frames of a video from the part the user marked, each with its time.',
        inputSchema: z.strictObject({ number: z.number().int().min(1).describe('The reference number, from 1') }),
        step: ({ number }) => {
          const r = start.refs[number - 1];
          if (!r) return null;
          const what = r.role === 'style' ? 'picture' : r.role === 'keyframe' ? 'keyframe' : 'video';
          const same = start.refs.filter((x) => x.role === r.role).length;
          return `Looking at ${what} ${r.position + 1}${same > 1 ? ` of ${same}` : ''}`;
        },
        run: async ({ number }) => {
          const r = start.refs[number - 1];
          if (!r) throw new ToolError(start.refs.length ? `There is no reference ${number}; they are numbered 1 to ${start.refs.length}.` : 'This effect has no references attached.');
          return referenceBlocks({ storage: deps.storage, media: deps.media, tmpDir: deps.tmpDir }, r, { keyframes });
        },
      }),
      tool({
        name: 'get_effect_catalogue',
        description:
          'What compose_base can build: the effect types (archetypes) with a sentence each, the colour families (elements, also the palettes), and the ranges of weight, power, weapon and size. Also the hero exemplars, and (nearest) the three closest to the effect\'s description with why and their cards.',
        inputSchema: z.strictObject({}),
        step: () => 'Reading the effect catalogue',
        run: async () => {
          const catalogue = (await tools.getComposeCatalogue(user)) as Record<string, unknown>;
          const text = `${start.description} ${l.task ?? ''} ${start.effectName}`;
          const nearest = tools.nearestExemplars(user, { text, stylePack: start.graph.style_pack, limit: 3 });
          const presets = tools.elementPresetsFor(user, { text, stylePack: start.graph.style_pack ?? undefined });
          return json({ ...catalogue, exemplars: tools.listExemplars(user), nearest, ...(presets ? { elementPresets: presets } : {}) });
        },
      }),
      tool({
        name: 'start_from_exemplar',
        description:
          'Makes a hero exemplar the working graph, replacing the one before: its layers, timing, stage and camera, with this effect\'s name and sounds. Without exemplar the nearest one to the description is taken. palette: a colour family instead of the one the words name. Returns why it was picked, its card and the whole graph. When changing an existing effect it is refused unless replace is true (the user asked to start over), and then only an exemplar of the effect\'s own style pack is taken unless the request names another style.',
        inputSchema: z.strictObject({
          exemplar: z.string().optional().describe('An exemplar name from get_effect_catalogue; default the nearest'),
          palette: z.string().optional().describe('A palette (catalogue element)'),
          replace: z.boolean().optional().describe('Changing an existing effect: true only when the user asked to start over from an exemplar'),
        }),
        step: (i) => (i.exemplar ? `Starting from the exemplar ${words(i.exemplar)}` : 'Starting from the nearest exemplar'),
        run: async ({ exemplar, palette, replace }) => {
          if (palette !== undefined && elements.length && !elements.includes(palette)) {
            throw new ToolError(`Unknown palette "${palette}". Palettes are the catalogue's elements: ${elements.join(', ')}.`);
          }
          if (changing && !replace) throw new ToolError(replaceRefusal('start_from_exemplar'));
          const text = `${start.description} ${l.task ?? ''} ${start.effectName}`;
          const ownPack = String(start.graph.style_pack ?? 'stylized-mobile');
          const near = tools
            .nearestExemplars(user, { text, stylePack: start.graph.style_pack, limit: 24 })
            .filter((n) => !keepLook || String(tools.getExemplar(n.name)?.graph.style_pack ?? '') === ownPack);
          if (keepLook && !near.length) throw new ToolError(`No exemplar is in this effect's own style pack (${ownPack}), and the request names no other style: improve the working graph in place with update_layers.`);
          const pick = exemplar ? near.find((n) => n.name === exemplar) : near[0];
          const e = pick && tools.getExemplar(pick.name);
          if (!pick || !e) throw new ToolError(`Unknown exemplar "${exemplar ?? ''}". Exemplars: ${near.map((n) => n.name).join(', ')}.`);
          const use = palette ?? pick.palette ?? e.palette;
          graph = checked({ ...structuredClone(e.graph), name: start.effectName, ...(use ? { palette: use } : {}), ...(graph.sounds ? { sounds: graph.sounds } : {}) });
          emit(l, { type: 'graph', graph, reason: 'compose' });
          return json({ exemplar: e.name, why: exemplar ? `asked for by name; ${pick.why}` : pick.why, palette: use, card: e.card, layers: layerList(graph), graph });
        },
      }),
      tool({
        name: 'get_layer_schema',
        description:
          'The parameters a layer type accepts, as layer type -> parameter -> [value type, default]. Pass layerType for one type, or several comma separated ("sprite,sparks"); without it, the list of layer types.',
        inputSchema: z.strictObject({ layerType: z.string().optional() }),
        step: () => 'Reading the layer parameters',
        run: async ({ layerType }) => {
          const r = layerSchemaAnswer(layerType);
          if (!r.ok) throw new ToolError(r.error);
          return json(r.answer);
        },
      }),
      tool({
        name: 'compose_base',
        description:
          'Builds a starting graph from catalogue choices (names from get_effect_catalogue) and makes it the working graph, replacing the one before. Returns the whole graph. When changing an existing effect it is refused unless replace is true (the user asked to start over); the effect keeps its own style pack unless the request names another style.',
        inputSchema: composeChoiceInput.extend({
          replace: z.boolean().optional().describe('Changing an existing effect: true only when the user asked to start over'),
        }),
        step: (c) => `Building a base: ${words(c.archetype)}, ${words(c.element)}`,
        run: async ({ replace, ...choice }) => {
          if (changing && !replace) throw new ToolError(replaceRefusal('compose_base'));
          const made = await tools.composeEffect(user, { projectId: l.projectId, choice, save: false });
          graph = keepLook ? { ...made.graph, style_pack: start.graph.style_pack } : made.graph;
          emit(l, { type: 'graph', graph, reason: 'compose' });
          return json({ notes: made.notes, layers: layerList(graph), graph });
        },
      }),
      tool({
        name: 'find_assets',
        description:
          'Finds the textures, flipbooks and sounds that were made for any effect of this project, newest first. query matches words and word beginnings in description, tags and prompt; tags keeps assets that have all of them. Each result has its texture name ("asset:<id>", usable on a layer as it is), size or length, description, tags and how many effects use it. After the project\'s own come entries of the bundled library (library: true, texture "lib_...", free, styles realistic or stylized): use the name as it is; a library flipbook on a sprite also needs its grid and frames. Costs nothing. Call it once per need before make_texture, make_flipbook or make_sound. After those come entries other users shared (global: true, id "global:<uuid>", with a similarity to your words; source "global" lists only those): look at one with view_asset, and when it fits copy it into this project with use_shared_asset, which gives you the "asset:<id>" to use. Free.',
        inputSchema: findAssetsInput,
        step: (i) => (i.kind ? `Looking for a ${i.kind} in the project` : 'Looking through what the project already has'),
        run: async (i) => {
          const found = await tools.findAssets(user, { projectId: l.projectId, ...i });
          if (found.length === 0) return json({ assets: [], note: 'Nothing in this project matches. Make one, or use a stock texture.' });
          return json({ assets: found.map(({ thumb: _thumb, hasPreview: _hasPreview, ...a }) => a) });
        },
      }),
      tool({
        name: 'view_asset',
        description:
          'Shows one asset from find_assets (a texture as its picture, a flipbook as a contact sheet of 8 frames, numbered) so you can judge whether it fits before you use it. Makes nothing and uses none of the run\'s pictures or flipbooks.',
        inputSchema: z.strictObject({ assetId: z.string().describe('The asset id from find_assets, or a library entry\'s name (lib_...)') }),
        step: () => 'Looking at an asset from the project',
        run: async ({ assetId }) => {
          const seen = await tools.viewAsset(user, { assetId }).catch((err: unknown) => {
            throw new ToolError(err instanceof Error ? err.message : 'That asset cannot be shown.');
          });
          const { thumb: _thumb, hasPreview: _hasPreview, ...facts } = seen.asset;
          const blocks: BetaToolResultContentBlockParam[] = [{ type: 'text', text: json({ ...facts, usedBy: seen.users.map((u) => u.effectName) }) }];
          if (seen.image) blocks.push(await imageBlock(seen.image, 1024));
          return blocks;
        },
      }),
      tool({
        name: 'use_shared_asset',
        description:
          'Copies an entry other users shared (find_assets, global: true, id "global:<uuid>") into this project for this effect and returns its asset id (use it as "asset:<id>" on a layer, flipbooks on a sprite\'s textures). Costs no picture and none of the run\'s limits. Look at it with view_asset first.',
        inputSchema: useSharedAssetInput,
        step: () => 'Taking a texture from the shared library',
        run: async ({ globalId }) => {
          const made = await tools
            .useSharedAsset(user, { projectId: l.projectId, effectId: l.effectId, globalId })
            .catch((err: unknown) => {
              throw new ToolError(err instanceof Error ? err.message : 'That shared asset cannot be used.');
            });
          return assetBlocks(made.asset, { reused: made.reuse });
        },
      }),
      tool({
        name: 'make_texture',
        description:
          'Makes a texture for this effect: from a prompt (a picture is generated in the form the kind needs and converted; costs one of the run\'s pictures) or from a reference picture by its asset id (sourceAssetId, free). Returns the asset id (use it as "asset:<id>") and a preview. Call find_assets first; make a new one only when nothing fits. description and tags are required: what it is, shape, motion, whether its colour is neutral, never this effect\'s name (for example "thick crescent slash, hard edge, fades at the tail", tags slash, arc, crescent, hard-edge).',
        inputSchema: z.strictObject({
          prompt: z.string().trim().min(3).max(2000).optional().describe('What the texture shows. Send this or sourceAssetId'),
          sourceAssetId: z.string().optional().describe('The asset id of a reference picture to convert'),
          kind: z.enum(TEXTURE_KINDS),
          fresh: z.boolean().optional().describe('true: paint a new one even if the shared library has a close match'),
          ...assetInfoShape,
        }),
        step: (i) => (i.prompt ? `Painting a ${i.kind} texture: ${short(i.prompt, 50)}` : `Making a ${i.kind} texture from a reference picture`),
        run: async (i) => {
          if (i.prompt === undefined && i.sourceAssetId === undefined) throw new ToolError('Send prompt or sourceAssetId.');
          if (i.prompt !== undefined) {
            if (used.pictures >= limits.pictures) {
              throw new ToolError(`No generated pictures left in this run (${limits.pictures} used). Use a stock texture, or convert a reference picture with sourceAssetId.`);
            }
            used.pictures += 1;
          }
          try {
            const a = await tools.makeTexture(user, { projectId: l.projectId, effectId: l.effectId, kind: i.kind, description: i.description, tags: i.tags, ...(i.fresh ? { fresh: true } : {}), ...(i.prompt !== undefined ? { prompt: i.prompt } : { sourceAssetId: i.sourceAssetId }) });
            // a copy from the shared library is no generated picture
            if (a.reuse) used.pictures -= 1;
            return assetBlocks(a, { picturesLeft: limits.pictures - used.pictures, ...(a.reuse ? { reused: a.reuse } : {}) });
          } finally {
            await afterGeneration();
          }
        },
      }),
      tool({
        name: 'make_flipbook',
        description:
          'Makes an animated 8 x 8 flipbook for this effect. source "render3d" renders animated 3D shapes (no picture, counts as one of the run\'s flipbooks); source "paint" (default) generates a picture from a prompt (costs one of the run\'s pictures and one of its flipbooks). Returns the asset id (use it as "asset:<id>" on a sprite\'s textures) and a preview. Call find_assets first; make a new one only when nothing fits. description and tags are required, as for make_texture: what it is, its motion and colour neutrality, never this effect\'s name.',
        inputSchema: z.strictObject({
          source: z.enum(FLIPBOOK_SOURCES).default('paint').describe('render3d: rendered 3D shapes; paint: drawn from a prompt'),
          prompt: z.string().trim().min(3).max(2000).optional().describe('paint only (required there): what happens in the animation'),
          kind: z.enum([...new Set([...FLIPBOOK_KINDS, ...FLIPBOOK_3D_KINDS])] as [string, ...string[]]).describe('A kind of the chosen source'),
          mode: z.enum(FLIPBOOK_MODES).default('sheet').describe('paint only'),
          seed: z.number().int().min(0).max(99999).default(1),
          params: z.record(z.string(), z.number()).optional().describe('render3d only: look parameters overriding the kind\'s defaults'),
          fresh: z.boolean().optional().describe('paint only: true to draw a new one even if the shared library has a close match'),
          ...assetInfoShape,
        }),
        step: (i) =>
          i.source === 'render3d'
            ? `Rendering a 3D ${i.kind} flipbook`
            : `Drawing a ${(FLIPBOOK_KIND_LABELS[i.kind as FlipbookKind] ?? i.kind).toLowerCase()} flipbook`,
        run: async (i) => {
          if (used.flipbooks >= limits.flipbooks) throw new ToolError(`No flipbooks left in this run (${limits.flipbooks} made). Use the ones you have or stock textures.`);
          if (i.source === 'render3d') {
            if (!(FLIPBOOK_3D_KINDS as readonly string[]).includes(i.kind)) throw new ToolError(`render3d kinds: ${FLIPBOOK_3D_KINDS.join(', ')}.`);
            used.flipbooks += 1;
            const made = await tools.makeFlipbook(
              user,
              { projectId: l.projectId, effectId: l.effectId, source: 'render3d', kind: i.kind, seed: i.seed, description: i.description, tags: i.tags, ...(i.params ? { params: i.params } : {}) },
              { wait: true },
            );
            const fb = made.asset!.meta?.flipbook;
            return assetBlocks(made.asset!, { flipbooksLeft: limits.flipbooks - used.flipbooks, anchor: fb?.anchor, ground: fb?.ground });
          }
          if (i.prompt === undefined) throw new ToolError('A paint flipbook needs a prompt.');
          if (!(FLIPBOOK_KINDS as readonly string[]).includes(i.kind)) throw new ToolError(`paint kinds: ${FLIPBOOK_KINDS.join(', ')}.`);
          if (used.pictures >= limits.pictures) throw new ToolError(`No generated pictures left in this run (${limits.pictures} used).`);
          used.flipbooks += 1;
          used.pictures += 1;
          try {
            const a = await tools.createFlipbook(user, { projectId: l.projectId, effectId: l.effectId, prompt: i.prompt, kind: i.kind, mode: i.mode, seed: i.seed, description: i.description, tags: i.tags, ...(i.fresh ? { fresh: true } : {}) });
            if (a.reuse) used.pictures -= 1;
            return assetBlocks(a, { flipbooksLeft: limits.flipbooks - used.flipbooks, picturesLeft: limits.pictures - used.pictures, ...(a.reuse ? { reused: a.reuse } : {}) });
          } finally {
            await afterGeneration();
          }
        },
      }),
      tool({
        name: 'make_shader',
        description:
          'Writes a custom shader snippet for this effect: any look a texture cannot give (glyph rings, energy swirls, caustics, cel fire, hex shields, scrolling patterns, anything procedural). It is checked (GLSL maths and the fx_ helpers only, loops with literal bounds up to 64), compiled in the engine and drawn at life 0.15, 0.5 and 0.85 (mix above, add below); you get the preview or the compile errors. Free. Use it as "asset:<id>" in a shader layer\'s code (a camera-facing quad by default, any mesh shape works) or a material\'s code.shader on a mesh, sprite-like or ribbon layer; the layer\'s a, b, c, d come in as p (key them with material keys "code.a" ...). Start from a library snippet when one is close (lib_code_glyph_ring, lib_code_energy_swirl, lib_code_caustics, lib_code_hex_shield, lib_code_cel_fire). Mind the cost: keep loops short on mobile. description and tags are required.',
        inputSchema: makeShaderInput.extend(assetInfoShape),
        step: (i) => `Writing shader code: ${short(i.description, 50)}`,
        run: async (i) => {
          try {
            const a = await tools.makeShader(user, { projectId: l.projectId, effectId: l.effectId, ...i, palette: i.palette ?? graph.palette });
            return assetBlocks(a, { cost: a.cost, use: 'shader layer code, or material code.shader' });
          } catch (err) {
            if (err instanceof ApiError && err.code === 'make_refused') throw new ToolError(`${err.message}\n${(err.details ?? []).map((d) => `- ${d}`).join('\n')}`);
            throw err;
          }
        },
      }),
      tool({
        name: 'make_mesh',
        description:
          'Builds a mesh for this effect from a recipe: parts (sphere, box, cylinder, cone, torus, capsule, rock, lathe of a [radius, y] profile, sweep of a section along a spine with radius_to and twist, extrude of an outline), each placed (at, rotate, scale) and joined by op union, subtract or intersect; deform steps (displace with noise, ridged or cells; twist; taper; bend; scale); fracture into Voronoi pieces; shading smooth or flat; size of the largest side. Returns the asset id and a preview from four sides. Free. Use it as "asset:<id>" in a mesh layer\'s glb (horns, blades, crystals, shells, tentacles, rune plates, any silhouette) or a debris layer\'s glb (a fractured recipe throws its pieces as the chunks). description and tags are required.',
        inputSchema: makeMeshInput.extend(assetInfoShape),
        step: (i) => `Building a mesh: ${short(i.description, 50)}`,
        run: async (i) => {
          try {
            const a = await tools.makeMesh(user, { projectId: l.projectId, effectId: l.effectId, ...i });
            return assetBlocks(a, { mesh: a.meta?.mesh ? { triangles: a.meta.mesh.triangles, pieces: a.meta.mesh.pieces, size: a.meta.mesh.size } : null });
          } catch (err) {
            if (err instanceof ApiError && err.code === 'make_refused') throw new ToolError(err.message);
            throw err;
          }
        },
      }),
      tool({
        name: 'make_sim_flipbook',
        description:
          'Simulates a flipbook on this server (free, seconds to a minute) with parameters you choose: kind fire_body, explosion, smoke_puff, dust, wisp or splash; style realistic (soft lit volume) or toon (banded tones, dark outline); params override the kind\'s defaults: steps (32-400, total), emit_steps (1-400: short a burst, long a stream), radius (0.02-0.3), lumpy (0-0.8), height (0-0.9), fuel (0-4, 0 = smoke only), smoke (0-4), burn (0.02-0.9), expand (0-6, the outward punch), speed (0-6), up (-2-4), buoyancy (-0.2-0.4, negative sinks), weight (0-0.2), vorticity (0-2, sharp curls), turbulence (0-2), cool (0-0.3), dissolve (0-0.2), drag (0-0.3), density (0.5-30, haze to thick), glow (0-4), orbit (0-3, wisps spiral), floor (0 or 1), start (0-0.5). The sheet comes with motion-vector and normal sheets: a sprite with motion > 0 plays it smooth, smoke with normal_map lights it. Counts as one of the run\'s flipbooks. Returns the asset id, its grid and frames (set both on the sprite) and a strip of frames. description and tags are required.',
        inputSchema: makeSimFlipbookInput.extend(assetInfoShape),
        step: (i) => `Simulating a ${i.style ?? 'realistic'} ${i.kind} flipbook`,
        run: async (i) => {
          if (used.flipbooks >= limits.flipbooks) throw new ToolError(`No flipbooks left in this run (${limits.flipbooks} made). Use the ones you have or stock textures.`);
          used.flipbooks += 1;
          try {
            const a = await tools.makeSimFlipbook(user, { projectId: l.projectId, effectId: l.effectId, ...i });
            const fb = a.meta?.flipbook;
            return assetBlocks(a, {
              flipbooksLeft: limits.flipbooks - used.flipbooks,
              grid: fb?.grid,
              frames: fb?.frames,
              companions: fb?.companions ?? [],
              use: `on a sprite: textures ["asset:${a.id}"], grid [${(fb?.grid ?? [8, 8]).join(', ')}], frames ${fb?.frames ?? 64}, motion 1`,
            });
          } catch (err) {
            used.flipbooks -= 1;
            throw new ToolError(err instanceof Error ? err.message : 'The simulation failed.');
          }
        },
      }),
      tool({
        name: 'measure_perf',
        description:
          'Measures what the working graph costs to play, frame by frame at 1280 x 720 in the engine: particles alive (CPU-posed and GPU), draw calls, overdraw and shader fill (in screens), script time per layer, lights; checked against the budget of its style and class (stylized mobile strict, anime medium, semi-real low per effect). Returns the verdict, what is over, advice per costly layer (for example gpu "on" for dense sparks) and the costliest layers. web: true also plays it in the web player (slow here). Free. finish measures too and holds a save that is over budget once.',
        inputSchema: measurePerfInput,
        step: () => 'Measuring the cost',
        run: async (i) => {
          try {
            const m = await tools.measurePerf(user, { graph, signal, web: i.web });
            perfSeen = { key: json(graph), report: m };
            return json(m.answer);
          } catch (err) {
            throw new ToolError(err instanceof Error ? err.message : 'The effect could not be measured.');
          }
        },
      }),
      tool({
        name: 'make_sound',
        description: 'Makes a sound effect for this effect from a description of the sound (material, attack, tail). With cue (from get_sound_cues) the prompt is built from the cue type, the element and your words. Call find_assets (kind sound) first; usually auto_sound does all of this. description and tags are required: what it sounds like, never this effect\'s name; tag it with the cue type. Place it with set_sounds.',
        inputSchema: makeSoundInput,
        step: () => 'Making a sound',
        run: async (i) => {
          try {
            const a = await tools.makeSound(user, { projectId: l.projectId, effectId: l.effectId, palette: graph.palette, ...i });
            return json({ assetId: a.id, fileName: a.fileName, durationS: a.durationS });
          } finally {
            await afterGeneration();
          }
        },
      }),
      tool({
        name: 'get_sound_cues',
        description:
          'The engine\'s sound cues for the working graph: when something in the picture wants a sound (t in seconds, type such as charge, swing, hit, boom, zap, shatter, s = strength 0 to 1, d = duration), and the sounds placed now. Free.',
        inputSchema: z.strictObject({}),
        step: () => 'Reading the sound cues',
        run: async () => {
          const sheet = await tools.cuesOf(graph).catch((err: unknown) => {
            throw new ToolError(err instanceof Error ? err.message : 'The cues cannot be read on this server.');
          });
          return json({ ...sheet, sounds: graph.sounds ?? null });
        },
      }),
      tool({
        name: 'set_sounds',
        description: `Places sounds in the working graph, replacing the list: asset ("asset:<id>" of a sound), start in seconds (start_at: an event such as impact or contact), gain in dB, pitch in semitones, bus. At most ${MAX_SOUNDS}; [] means silence. Use it only when the task asks for particular sounds or timing; otherwise auto_sound.`,
        inputSchema: setSoundsInput.pick({ sounds: true }),
        step: (i) => `Placing ${i.sounds.length} sound${i.sounds.length === 1 ? '' : 's'}`,
        run: async (i) => {
          const sounds = await tools.checkSounds(user, l.projectId, i.sounds).catch((err: unknown) => {
            throw new ToolError(err instanceof Error ? err.message : 'These sounds cannot be placed.');
          });
          graph = checked({ ...graph, sounds });
          emit(l, { type: 'graph', graph, reason: 'edit' });
          return json({ sounds });
        },
      }),
      tool({
        name: 'auto_sound',
        description: `Gives the working graph its sound in one call: reads the cues and places one sound per cue type: a project sound tagged with the type, else the free starter library's (lib:<type>), or with generate true a new one from the sound model (at most ${AUTO_SOUND_MAX_NEW}, inside budgetUsd). Returns the sounds, where each came from, what was left out, and the cost. Call it once near the end, before finish, unless the task says no sound.`,
        inputSchema: autoSoundInput.partial(),
        step: () => 'Adding sound',
        run: async (i) => {
          try {
            const plan = await tools.planAutoSound(user, { projectId: l.projectId, effectId: l.effectId, graph, budgetUsd: i.budgetUsd, generate: i.generate });
            graph = checked({ ...graph, sounds: plan.sounds });
            emit(l, { type: 'graph', graph, reason: 'edit' });
            const { cues: _cues, ...out } = plan;
            return json(out);
          } catch (err) {
            throw new ToolError(err instanceof Error ? err.message : 'Sound could not be added.');
          } finally {
            await afterGeneration();
          }
        },
      }),
      tool({
        name: 'update_layers',
        description:
          'Edits the working graph: layer edits in order (set, add, remove, move; layer numbers from 0, as the list is after the edits before) and/or graph fields (length, impact, palette, scale, name, class, finish, shift). shift moves the whole effect later in seconds (negative: earlier): impact, length and every layer start in plain seconds; layers with start_at follow their event. Nothing is saved until finish. Returns the layer list and the changed layers in full.',
        inputSchema: z.strictObject({
          edits: z.array(layerEditInput).max(100).default([]),
          graph: graphFieldsInput.optional().describe('Graph-level fields to change'),
        }),
        step: (i) => editWords(i.edits, i.graph),
        run: async (i) => {
          if (i.edits.length === 0 && !i.graph) throw new ToolError('Send at least one edit or a graph field.');
          if (i.graph?.palette && elements.length && !elements.includes(i.graph.palette)) {
            throw new ToolError(`Unknown palette "${i.graph.palette}". Palettes are the catalogue's elements: ${elements.join(', ')}.`);
          }
          // a trail added without its own times runs over the move's fast window
          const measure = i.edits.some((e) => e.op === 'add' && e.layer.type === 'trail') ? (await effectMove())?.analysis : null;
          const edits = measure
            ? i.edits.map((e) => (e.op === 'add' ? { ...e, layer: trailOnFastWindow(e.layer, measure) } : e))
            : i.edits;
          let next: FxGraph;
          try {
            next = applyLayerEdits(graph, edits);
          } catch (err) {
            throw new ToolError(err instanceof Error ? err.message : 'The edits do not fit.');
          }
          next = checked(applyGraphFields(next, i.graph));
          await checkAssetTextures(next);
          graph = next;
          emit(l, { type: 'graph', graph, reason: 'edit' });
          const touched = [...new Set(i.edits.flatMap((e) => (e.op === 'set' ? [e.layer] : [])))].filter((n) => n < graph.layers.length);
          return json({
            layers: layerList(graph),
            ...(i.graph ? { graph: { length: graph.length, impact: graph.impact, palette: graph.palette, scale: graph.scale } } : {}),
            changed: Object.fromEntries(touched.map((n) => [n, graph.layers[n]])),
            ...(sheetWarnings(graph).length ? { warnings: sheetWarnings(graph) } : {}),
          });
        },
      }),
      tool({
        name: 'list_recipes',
        description:
          'The recipes: small groups of layers that are right in most effects (a hit flash, a weapon trail, a shock ring, a charge-up, rising motes, a ground cloud, a lightning ring), each with what it looks like, when to use it and its layers. Free.',
        inputSchema: z.strictObject({}),
        step: () => 'Reading the recipes',
        run: async () => json(tools.listRecipes(user)),
      }),
      tool({
        name: 'apply_recipe',
        description:
          'Adds the layers of a recipe to the working graph: on an anchor (hand_r, weapon_tip, target:chest, ground, ...), from an event (impact, contact, release, windup, target:contact) with a delay in seconds, scaled by size, moved by offset [x, y, z], or at a layer position. Recipes start on their own event, so they land right whatever the impact is. Nothing is saved until finish. Returns the layer list and the added layers.',
        inputSchema: applyRecipeInput,
        step: (i) => `Adding ${words(i.recipe)}`,
        run: async (i) => {
          const recipe = tools.getRecipe(i.recipe);
          if (!recipe) throw new ToolError(`Unknown recipe "${i.recipe}". Call list_recipes for the names.`);
          const at = i.at ?? graph.layers.length;
          if (at > graph.layers.length) throw new ToolError(`at: the graph has ${graph.layers.length} layers, so the last position is ${graph.layers.length}.`);
          const layers = recipeLayers(recipe, i);
          let next: FxGraph;
          try {
            next = checked(applyLayerEdits(graph, layers.map((layer, n) => ({ op: 'add' as const, layer: layer as { type: string } & Record<string, unknown>, at: at + n }))));
          } catch (err) {
            if (err instanceof ToolError) throw err;
            throw new ToolError(err instanceof Error ? err.message : 'The recipe does not fit.');
          }
          graph = next;
          emit(l, { type: 'graph', graph, reason: 'edit' });
          const added = layers.map((_, n) => at + n);
          return json({ layers: layerList(graph), added: Object.fromEntries(added.map((n) => [n, graph.layers[n]])) });
        },
      }),
      tool({
        name: 'get_move_analysis',
        description:
          'The measured motion of the move this effect is made for: events (contact, release, windup, recover, step_l/step_r, land, turn) in seconds of effect time, phases (anticipation, action, follow_through, recovery), shape facts (fast window, swing anchor, peak speed, reach, the arc with its plane and direction) and slash sprite settings (spin_deg, polar, polar_span, polar_flip). from/to (seconds) add the anchors\' positions, velocities and speeds over that window at 30 per second. analysis null: the effect has no move.',
        inputSchema: z.strictObject({
          from: z.number().min(0).max(30).optional().describe('Start of a window of raw tracks, in seconds'),
          to: z.number().min(0).max(30).optional().describe('End of that window'),
        }),
        step: () => 'Reading the move',
        run: async (i) => {
          if (i.from === undefined && i.to === undefined) {
            const got = await effectMove();
            return json(got ?? { move: null, character: null, analysis: null });
          }
          try {
            return json(await tools.getEffectMoveAnalysis(user, { effectId: l.effectId, from: i.from, to: i.to }));
          } catch (err) {
            throw new ToolError(err instanceof Error ? err.message : 'The move cannot be read.');
          }
        },
      }),
      tool({
        name: 'get_stage_options',
        description:
          'The preview stage: the roles with what each shows, the characters with their animations and events, the backdrops, the anchors a layer can sit on, and what the working graph shows now.',
        inputSchema: z.strictObject({}),
        step: () => 'Reading the stage',
        run: async () => {
          const users = await stageUsers();
          const now = resolveStage(graph, userMoves(users));
          const slot = (s: typeof now.performer) => ({ character: s.character, animation: s.animation, start: s.start, events: s.events });
          return json({ ...stageOptions(users), current: { role: now.role, shows: now.why, performer: slot(now.performer), target: slot(now.target), warnings: now.warnings } });
        },
      }),
      tool({
        name: 'set_stage',
        description:
          'Sets the role and the stage of the working graph: role, performer and target {character, animation, start, speed, position, facing, pull, motions}, backdrop. motions: what the effect does to the body, in order, each {type, start, end, ...}: knockback, lift, spin, slam, freeze, scale, sink, drag (along a curve), shake (back = seconds to return after end). The role puts the target (strike, shot, area, hit) or the performer (cast, buff) at the centre of the game camera. Fields left out stay, null goes back to Automatic. The performer\'s contact or release lines up with impact by itself. Nothing is saved until finish.',
        inputSchema: setStageInput,
        step: (i) => (i.role ? `Setting the stage: ${i.role}` : 'Setting the stage'),
        run: async (i) => {
          const users = await stageUsers();
          let next: FxGraph;
          try {
            next = checked(applyStage(graph, i, users));
          } catch (err) {
            if (err instanceof ToolError) throw err;
            throw new ToolError(err instanceof Error ? err.message : 'The stage does not fit.');
          }
          graph = next;
          emit(l, { type: 'graph', graph, reason: 'edit' });
          const now = resolveStage(graph, userMoves(users));
          return json({ shows: now.why, performerStart: now.performer.start, warnings: now.warnings });
        },
      }),
      tool({
        name: 'measure_space',
        description:
          'The numbers to iterate on, free and without a picture: plays the working graph in the engine and measures it in 3D. For the whole effect: when it is on stage, its extent in metres, its box at the impact, and per named camera (game, three_quarter, side, front, top, iso) the most of the screen it covers and how much of it is inside the frame. Per layer: when it is on and biggest, its size and centre then (metres; y up, floor 0, x along the attack line), its height over its life, how far it travels, its distance from the target, whether it faces every camera or is a flat card, its screen share per camera, and the cameras it thins to a line from. Checks name what reads from one side only. In a change of an existing effect it also gives the same numbers for the version it started from (vsStart). Use it after every change instead of a picture; pictures are for the end.',
        inputSchema: z.strictObject({}),
        step: () => 'Measuring it in 3D from every camera',
        run: async () => {
          let now: SpaceReport;
          try {
            now = await spaceOf(graph);
          } catch (err) {
            throw new ToolError(err instanceof Error ? err.message : 'The effect could not be measured.');
          }
          seen.add(graph, [...SPACE_VIEWS]);
          const before = changing && json(graph) !== startJson ? await spaceOf(start.graph).catch(() => null) : null;
          return json(tools.spaceAnswer(now, before));
        },
      }),
      tool({
        name: 'plan_parts',
        description:
          'The planning step for a brief with more than one thing in it: splits it into parts and gives for each the layers and features that build it, how well (direct, approximate with what it lacks, or none: the engine cannot), the views that show whether it worked and the parts nothing names. The shape recipes it names come with their layers and stage motions (recipes); recipes: [names] gives any playbook recipe by name. Call it before you pick a base whenever the brief names more than one thing or anything unusual. Free; reads words only.',
        inputSchema: z.strictObject({
          text: z.string().trim().max(4000).optional().describe("The brief; default the effect's description and the user's task"),
          recipes: z.array(z.string().trim().max(40)).max(6).optional().describe("Shape recipes (the playbook's list) to get the layers of, by name"),
        }),
        step: () => 'Splitting the brief into parts',
        run: async ({ text, recipes }) =>
          json(planParts(text?.trim() || [start.effectName, start.description, l.task ?? ''].filter(Boolean).join('. '), { recipes: recipes ?? [] })),
      }),
      tool({
        name: 'render_frames',
        description:
          'Renders the working graph in the engine: one image with 8 frames spread over the effect, each with its time, in three rows: a dark plate, a bright plate, and the stage of the preview player with the performer and the target. The plates have no characters, so a layer on an anchor sits at the centre of the floor there: judge anchored layers in the stage row. Plus the quality scorer\'s total, grade, metrics and notes.',
        inputSchema: z.strictObject({ views: viewsInput }),
        step: () => 'Rendering',
        run: async ({ views }) => {
          if (!opts.renderer) throw new ToolError('Rendering is not set up on this server (no Godot). Finish without a render and say in the note that the effect was not checked in the engine.');
          picturesGate();
          if (used.renders >= limits.renders) throw new ToolError(`No renders left in this run (${limits.renders} done). Finish with what you have.`);
          used.renders += 1;
          await mkdir(deps.tmpDir, { recursive: true });
          const dir = await mkdtemp(join(deps.tmpDir, 'tex-'));
          try {
            await tools.writeEffectTextures(user, { graph, dir });
            const out = await opts.renderer.render(graph, { texDir: dir, signal, stage: true, ...(views?.length ? { views } : {}) });
            seen.add(graph, views?.length ? views : ['game']);
            emit(l, { type: 'graph', graph, reason: 'render' });
            return [
              await imageBlock(out.sheet, 1568),
              {
                type: 'text',
                text: json({ frames: out.times.map((t) => Math.round(t * 100) / 100), score: out.score, rendersLeft: limits.renders - used.renders }),
              },
            ];
          } finally {
            await rm(dir, { recursive: true, force: true });
          }
        },
      }),
      tool({
        name: 'check_motion',
        description:
          'The critic: plays the working graph in motion on the stage (every frame at 30 fps, against the same stage without the effect) and measures its timing: when it starts, the impact frame, frames to its peak, anticipation, hold, fade and its shape, screen coverage and added light over time, each checked against the impact, the move\'s anticipation phase, the timing rules and the nearest exemplar\'s measured timing (ok, warn, fail or info, with what to change). By default numbers only: free of the render limit, use it after each timing change. pictures true also shows 12 large frames from a three-quarter camera, and views shows 6 moments from each view instead, one labelled row per view (the timing is still measured from three_quarter); a picture counts as one render and is for checking the result at the end, after measure_space.',
        inputSchema: z.strictObject({
          views: viewsInput,
          pictures: z.boolean().optional().describe('Show the frames too (one render). Default: the timing numbers only'),
        }),
        step: ({ views, pictures }) => (views?.length ? `Checking the motion from ${uniqueViews(views).length} angles` : pictures ? 'Checking the timing in motion' : 'Measuring the timing'),
        run: async ({ views, pictures }) => {
          if (!opts.renderer?.clip) throw new ToolError('Rendering in motion is not set up on this server (no Godot). Judge the timing from the layer times and say in the note that it was not checked.');
          if (!views?.length && !pictures) {
            await mkdir(deps.tmpDir, { recursive: true });
            const dir = await mkdtemp(join(deps.tmpDir, 'tex-'));
            try {
              await tools.writeEffectTextures(user, { graph, dir });
              const ctx = await timingContext(graph);
              const look = await lookAtMotion(opts.renderer, graph, { texDir: dir, signal, context: ctx, strip: null });
              motionSeen = { key: json(graph), report: look.report };
              return json({ shake: look.shake, timing: { ...look.report, exemplar: ctx.exemplar ? { name: ctx.exemplar.name, why: ctx.exemplar.why } : null }, rendersLeft: limits.renders - used.renders });
            } finally {
              await rm(dir, { recursive: true, force: true });
            }
          }
          picturesGate();
          if (used.renders >= limits.renders) throw new ToolError(`No renders left in this run (${limits.renders} done). Finish with what you have.`);
          used.renders += 1;
          await mkdir(deps.tmpDir, { recursive: true });
          const dir = await mkdtemp(join(deps.tmpDir, 'tex-'));
          try {
            await tools.writeEffectTextures(user, { graph, dir });
            const ctx = await timingContext(graph);
            const length = typeof graph.length === 'number' ? graph.length : 1;
            const many = views?.length ? uniqueViews(views) : null;
            const look = await lookAtMotion(opts.renderer, graph, {
              texDir: dir,
              signal,
              context: ctx,
              strip: { times: stripTimes(many ? 6 : 12, 0, length + CLIP_TAIL_S), ...(many ? { views: many } : {}) },
            });
            motionSeen = { key: json(graph), report: look.report };
            seen.add(graph, many ?? (['three_quarter'] as ViewName[]));
            emit(l, { type: 'graph', graph, reason: 'render' });
            return [
              await imageBlock(look.strip!, 1568),
              {
                type: 'text',
                text: json({
                  frames: look.times.map((t) => Math.round(t * 100) / 100),
                  ...(look.views ? { views: look.views.map((v) => v.view) } : {}),
                  exposure: look.views
                    ? look.views.filter((v) => v.gamma).map((v) => `${v.view} lifted (gamma ${v.gamma})`).join(', ') || null
                    : look.gamma
                      ? `lifted (gamma ${look.gamma}, dark set)`
                      : null,
                  shake: look.shake,
                  timing: { ...look.report, exemplar: ctx.exemplar ? { name: ctx.exemplar.name, why: ctx.exemplar.why } : null },
                  rendersLeft: limits.renders - used.renders,
                }),
              },
            ];
          } finally {
            await rm(dir, { recursive: true, force: true });
          }
        },
      }),
      tool({
        name: 'check_bar',
        description:
          "The bar of the effect's style (spec 92e): scores the working graph by its look's rubric (anime: a polished cel-shaded fantasy action game; semi-real: a dark isometric action RPG; stylized: a bright mobile strategy game), each criterion 0 to 10 with what to change: shape language, palette, timing, density, readability from the look's main camera (three_quarter, iso or game) and the perf budget. Shows the effect side by side with the look's three north stars (the best effects of that style) at the same beats from the main camera, with the gap per criterion. Counts as one render. Use it once the effect stands and its timing passes, close the biggest gaps, and use it again; finish holds an effect below the bar back once. In a change of an existing effect it also gives the start version's score (vsStart): the change must not score below it. pictures true adds the side-by-side sheet with the north stars (for the end, after measure_space).",
        inputSchema: z.strictObject({ pictures: z.boolean().optional().describe('Add the side-by-side picture with the north stars. Default: numbers only') }),
        step: () => 'Checking it against the bar of its style',
        run: async ({ pictures }) => {
          const d = barDeps();
          if (!d) throw new ToolError('Rendering in motion is not set up on this server (no Godot). Judge the look from render_frames against the playbook\'s bar for the style.');
          if (pictures) picturesGate();
          if (used.renders >= limits.renders) throw new ToolError(`No renders left in this run (${limits.renders} done). Finish with what you have.`);
          used.renders += 1;
          const key = json(graph);
          try {
            const r = await checkBar(d, graph, {
              compare: Boolean(pictures),
              signal,
              timing: motionSeen?.key === key ? motionSeen.report.facts : null,
              perf: perfSeen?.key === key ? perfSeen.report.report : null,
            });
            barSeen = { key, report: r.report };
            bars.set(key, r.report);
            const blocks: BetaToolResultContentBlockParam[] = [];
            if (r.sheet) blocks.push(await imageBlock(r.sheet, 1568));
            const c = await vsStart();
            blocks.push({ type: 'text', text: json({ ...r.answer, ...(c ? { vsStart: { version: start.version, ...c } } : {}), rendersLeft: limits.renders - used.renders }) });
            return blocks;
          } catch (err) {
            throw new ToolError(err instanceof Error ? err.message : 'The effect could not be checked against the bar.');
          }
        },
      }),
      tool({
        name: 'look_check',
        description:
          'The look check (spec 96b): finish shows the working graph from the main camera and the second view of its look, next to the north stars, with fixed questions (does the main body read as its material from the main camera, is it at least as big as the north stars, does the prop do its action on screen). Answer each with yes or no and what you see; be honest, the answers are kept with the effect. A no sends it back for another round; after two rounds of no finish saves and the note says what does not read. Free.',
        inputSchema: z.strictObject({ answers: lookAnswersSchema }),
        step: () => 'Answering what it looks like',
        run: async ({ answers }) => {
          const questions = lookQuestions(graph);
          const r = judgeAnswers(questions, answers);
          const noSoFar = r.ok && r.no.length ? looks.countNo(l.effectId) : 0;
          const reply = lookCheckReply(r, { noSoFar, update: 'update_layers', finish: 'finish' });
          if (!r.ok) return json({ recorded: false, questions, answer: reply.text });
          looks.answer(graph, l.effectId, questions, answers, reply.passed);
          await recordLookCheck(tools.lookCheckDir(), {
            effectId: l.effectId,
            version: null,
            graph: graphKey(graph),
            look: lookOf(graph.style_pack),
            questions,
            answers,
            passed: !r.no.length,
            bar: barSeen?.key === json(graph) ? { score: barSeen.report.score, verdict: barSeen.report.verdict } : null,
            client: 'agent',
            at: new Date().toISOString(),
          }).catch(() => undefined);
          return json({ recorded: true, readsByEye: !r.no.length, canSave: reply.passed, answer: reply.text });
        },
      }),
      ...(opts.judge
        ? [
            tool({
              name: 'score_render',
              description:
                "The judge model's scores of a saved version of this effect (default the latest): quality within its own style and match to the request, each 0 to 1 with an uncertainty, the style it got and the rule scorer's result. available is false when the server has no trained judge.",
              inputSchema: z.strictObject({ version: z.number().int().min(1).optional().describe('A saved version number; default the latest') }),
              step: () => 'Asking the judge',
              run: async ({ version }) => json(await opts.judge!.scoreRender(user, { effectId: l.effectId, ...(version ? { versionId: version } : {}) })),
            }),
          ]
        : []),
      ...(variants
        ? [
            tool({
              name: 'save_variant',
              description: `Keeps a copy of the working graph as a variant (at most ${MAX_VARIANTS}, one more when rank_variants allows it). Build a different take afterwards and save it too; rank_variants then picks between them.`,
              inputSchema: z.strictObject({ label: z.string().trim().min(2).max(80).describe('A few words on what makes this variant different') }),
              step: () => `Keeping variant ${saved.length + 1}`,
              run: async ({ label }) => {
                const max = MAX_VARIANTS + (extraVariant ? 1 : 0);
                if (saved.length >= max) throw new ToolError(`There are ${saved.length} variants already. Call rank_variants.`);
                saved.push({ label, graph: structuredClone(graph) });
                return `Variant ${saved.length} kept: ${label}.`;
              },
            }),
            tool({
              name: 'rank_variants',
              description:
                "Renders every saved variant and asks the judge model: match (fits the request: asked style, description, references) first, then quality within its style. The best becomes the working graph and you see its frames. Each variant costs one render of this run's limit.",
              inputSchema: z.strictObject({}),
              step: () => `Comparing ${saved.length} variants`,
              run: async () => {
                if (saved.length < 2) throw new ToolError('Save at least two variants with save_variant first.');
                if (limits.renders - used.renders < saved.length) {
                  throw new ToolError(`Ranking ${saved.length} variants needs ${saved.length} renders; ${limits.renders - used.renders} are left. Pick one yourself.`);
                }
                const scored = [];
                for (const [i, v] of saved.entries()) {
                  await checkAssetTextures(v.graph);
                  used.renders += 1;
                  const s = await opts.judge!.scoreGraph(user, { effectId: l.effectId, graph: v.graph, task: l.task, signal });
                  scored.push({ n: i + 1, label: v.label, graph: v.graph, scores: s ? { quality: s.quality, match: s.match, gotStyle: s.gotStyle, rules: s.rules } : null, sheet: s?.sheet ?? null });
                }
                if (scored.every((v) => v.scores === null)) {
                  throw new ToolError('The judge has no trained model on this server. Look at the variants with render_frames and pick one yourself.');
                }
                const ranked = rankVariants(scored);
                const best = ranked[0]!;
                graph = structuredClone(best.graph);
                emit(l, { type: 'graph', graph, reason: 'edit' });
                const bestMatch = best.scores?.match?.score ?? null;
                const more = bestMatch !== null && bestMatch < LOW_MATCH && !extraVariant && limits.renders - used.renders >= 1;
                if (more) extraVariant = true;
                const rows = ranked.map((v) => ({
                  variant: v.n,
                  label: v.label,
                  match: v.scores?.match ?? null,
                  quality: v.scores?.quality ?? null,
                  style: v.scores?.gotStyle ?? null,
                  rules: v.scores?.rules ? { total: v.scores.rules.total, grade: v.scores.rules.grade } : null,
                }));
                const blocks: BetaToolResultContentBlockParam[] = [
                  {
                    type: 'text',
                    text: json({
                      ranking: rows,
                      working: `variant ${best.n} is now the working graph`,
                      ...(more ? { note: `The best fits the request only weakly (match ${bestMatch!.toFixed(2)}). You may make one more variant, save it and rank again.` } : {}),
                      rendersLeft: limits.renders - used.renders,
                    }),
                  },
                ];
                if (best.sheet) blocks.push({ type: 'text', text: `Frames of variant ${best.n}:` }, await imageBlock(best.sheet, 1568));
                return blocks;
              },
            }),
          ]
        : []),
      tool({
        name: 'finish',
        description:
          'Saves the working graph as a new version of the effect with your note to the user, and ends the run. The note: what you built, and what from the references you could not match.',
        inputSchema: z.strictObject({ note: z.string().trim().min(10).max(1500) }),
        step: () => 'Saving the effect',
        run: async ({ note }) => {
          await checkAssetTextures(graph);
          const copy = closeCheck();
          if (copy) return copy;
          const drift = driftCheck();
          if (drift) return drift;
          const held = await critic();
          if (held) return held;
          const angles = await viewsCheck();
          if (angles) return angles;
          const over = await perfCheck();
          if (over) return over;
          const below = await barCheck();
          if (below) return below;
          const worse = await worseCheck();
          if (worse && 'hold' in worse) return worse.hold;
          if (worse) {
            // still below the start after the hold: nothing is saved, the start version stays
            finished = true;
            l.note = `${note} (Not saved: the change scored ${worse.refuse.now} against ${worse.refuse.start} for version ${start.version}, so version ${start.version} stays as it was.)`.slice(0, 1500);
            await step(l, `Kept version ${start.version}: the change scored below it`);
            return `Not saved: it still scores ${worse.refuse.now}, below the ${worse.refuse.start} of version ${start.version}. Version ${start.version} stays as it was. The run ends here.`;
          }
          const look = await lookCheck();
          if (look) return look;
          const v = await tools.createVersion(user, { effectId: l.effectId, graph: checked(graph), note: `Effect agent: ${note}`.slice(0, 500) });
          const looked = looks.lastAnswers(graph);
          if (looked) {
            await recordLookCheck(tools.lookCheckDir(), {
              effectId: l.effectId,
              version: v.number,
              graph: graphKey(graph),
              look: lookOf(graph.style_pack),
              questions: looked.questions,
              answers: looked.answers,
              passed: looked.answers.every((a) => a.yes),
              bar: barSeen?.key === json(graph) ? { score: barSeen.report.score, verdict: barSeen.report.verdict } : null,
              client: 'agent',
              at: new Date().toISOString(),
            }).catch(() => undefined);
          }
          finished = true;
          l.version = v.number;
          l.note = note;
          return `Saved as version ${v.number}. The run ends here.`;
        },
      }),
    ];

    // ---- the first message: the task, the description and what is attached (as material, not instructions)
    const refLines = start.refs.map((r, i) => {
      const a = r.asset;
      const note = r.note ? `, the user's note: "${r.note}"` : '';
      if (r.role === 'style') return `${i + 1}. style picture "${a.fileName}"${note}`;
      if (r.role === 'keyframe') return `${i + 1}. keyframe ${r.position + 1} of ${keyframes}${r.time !== null ? ` at time ${r.time.toFixed(2)} of the effect` : ''}, "${a.fileName}"${note}`;
      const span = r.startS !== null || r.endS !== null ? `, the part from ${(r.startS ?? 0).toFixed(1)} s to ${r.endS !== null ? `${r.endS.toFixed(1)} s` : 'the end'}` : '';
      return `${i + 1}. motion video "${a.fileName}"${a.durationS ? `, ${a.durationS.toFixed(1)} s` : ''}${span}${note}`;
    });
    const intro = [
      l.task
        ? `Change the effect "${start.effectName}" as the user asks below. Start from the working graph (its current version ${start.version}, below) and keep what the request does not touch.${
            keepLook
              ? ` Keep its look: it stays in its style pack (${String(start.graph.style_pack ?? 'stylized-mobile')}) and keeps the kind of shapes, palette and timing it is built from; "better" means the same effect done better, never another style (no anime, manga or comic parts in an effect that is not in that look). Improve it in place with update_layers; start_from_exemplar and compose_base are only for a request to start over.`
              : ''
          } The result must not score below version ${start.version} by the bar of its look: finish compares the two and keeps version ${start.version} when the change is worse.\n\n<user_request>\n${l.task}\n</user_request>`
        : `Make the effect "${start.effectName}" from its description and references. Its current version ${start.version} has ${start.graph.layers.length} layers; build your own base with compose_base.`,
      `<description>\n${start.description.trim() || '(no description written)'}\n</description>`,
      `References attached: ${start.refs.length}${refLines.length ? `\n${refLines.join('\n')}` : ''}`,
      ...(l.task ? [`Working graph (version ${start.version}):\n${json(start.graph)}`] : []),
      ...(l.feedback ? [feedbackBlock(l.feedback, start.graph)] : []),
      `Target: mobile. Limits of this run: ${limits.toolCalls} tool calls, ${limits.pictures} pictures, ${limits.flipbooks} flipbooks, ${limits.renders} renders, $${l.limitUsd.toFixed(2)}.`,
      // what people's fixes taught (spec 94c): data from the knowledge pack, in the message so the system prompt stays cached
      ...(() => {
        const lessons = lessonsText(readLessons(deps.knowledgeDir));
        return lessons ? [lessons] : [];
      })(),
    ].join('\n\n');

    await step(l, start.refs.length ? `Reading the task and ${start.refs.length} reference${start.refs.length === 1 ? '' : 's'}` : 'Reading the task');

    let refused: string | null = null;
    let failure: string | null = null;
    try {
      const runner = l.client.beta.messages.toolRunner(
        {
          model: opts.model,
          max_tokens: 64000,
          thinking: { type: 'adaptive' },
          output_config: { effort: opts.effort ?? 'high' },
          system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
          tools: agentTools,
          messages: [{ role: 'user', content: intro }],
          // the conversation grows by tool results; cache up to the newest block on every turn
          cache_control: { type: 'ephemeral' },
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          max_iterations: limits.toolCalls + GRACE_TURNS + 6,
          thread: false,
          stream: true,
        },
        { signal },
      );
      let graceTurns = 0;
      for await (const stream of runner) {
        const msg: BetaMessage = await stream.finalMessage();
        l.tokenCost += costOfUsage(msg.model, msg.usage);
        tally.request(msg.model, msg.usage);
        const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim();
        if (text) lastText = text;
        publishCost();
        if (msg.stop_reason === 'refusal') {
          refused = msg.stop_details?.category ?? 'unknown';
          break;
        }
        if (msg.stop_reason === 'max_tokens') {
          failure = 'The model ran out of room for its answer.';
          break;
        }
        // run this turn's tools now (the runner reuses the results), so a finish ends the loop without another request
        await runner.generateToolResponse(signal);
        if (finished) break;
        checkLimits();
        if (stopReason && ++graceTurns > GRACE_TURNS) break;
      }
    } catch (err) {
      if (signal.aborted || err instanceof Anthropic.APIUserAbortError) {
        failure = null;
      } else if (err instanceof Anthropic.AuthenticationError) {
        failure = 'The model key was rejected. Check ANTHROPIC_API_KEY.';
      } else if (err instanceof Anthropic.RateLimitError) {
        failure = 'The model is rate limited right now. Try again in a moment.';
      } else if (err instanceof Anthropic.APIError) {
        failure = `The model call failed (${err.status ?? 'network'}): ${short(err.message, 200)}`;
      } else {
        failure = err instanceof Error ? short(err.message, 300) : 'The run failed.';
      }
    }
    l.generationCost = await generationCost(l).catch(() => l.generationCost);

    if (signal.aborted && !finished) {
      l.state = 'cancelled';
      await step(l, 'Cancelled. The saved versions are as they were; what was made stays under "Made for this effect".');
    } else if (finished) {
      l.state = 'done';
    } else if (refused !== null) {
      l.state = 'failed';
      l.error = 'The model declined this request. Try describing the effect differently.';
    } else if (failure) {
      l.state = 'failed';
      l.error = failure;
    } else if (json(graph) !== startJson && (await vsStart())?.worse) {
      // the model stopped with a change that scores below the version it started from: keep the start
      const c = (await vsStart())!;
      l.state = 'done';
      l.note = `${stopReason ? `The run stopped at ${stopReason}` : 'The agent stopped without its closing note'}, and what it had built scored ${c.now}, below the ${c.start} of version ${start.version}, so nothing was saved and version ${start.version} stays.`;
      await step(l, `Kept version ${start.version}: the change scored below it`);
    } else if (json(graph) !== startJson) {
      // the model stopped (a limit, or it ended without finish): keep what it built, and say so
      const why = stopReason ? `The run stopped at ${stopReason}` : 'The agent stopped without its closing note';
      try {
        const v = await tools.createVersion(user, { effectId: l.effectId, graph: checked(graph), note: `Effect agent (stopped): ${why}.`.slice(0, 500) });
        l.version = v.number;
        l.note = `${why}, so the effect was saved as it was at that moment and not checked further.${lastText ? ` Its last words: ${short(lastText, 600)}` : ''}`;
        l.state = 'done';
        await step(l, 'Saving the effect');
      } catch (err) {
        l.state = 'failed';
        l.error = `The working graph could not be saved: ${err instanceof Error ? err.message : 'unknown error'}`;
      }
    } else {
      l.state = 'failed';
      l.error = stopReason
        ? `The run stopped at ${stopReason} before it changed the effect.`
        : `The agent stopped without changing the effect.${lastText ? ` It said: ${short(lastText, 600)}` : ''}`;
    }
    await save(l);
    await writeLedger(deps.usageLog, { ...tally.ledger, state: l.state, toolCalls: l.toolCalls });
    emit(l, { type: 'end', run: liveToRun(l) });
  }

  // ------------------------------------------------------------------------------------------------ the API

  async function ownedRun(user: CurrentUser, id: unknown): Promise<RunRow> {
    if (!isId(id)) throw notFound('Job');
    const [row] = await db.select().from(agentRuns).where(and(eq(agentRuns.id, id), eq(agentRuns.ownerId, user.id)));
    if (!row) throw notFound('Job');
    return row;
  }

  const clientNow = (): Anthropic | null => (typeof opts.client === 'function' ? opts.client() : opts.client);

  return {
    get available() {
      return clientNow() !== null;
    },
    model: opts.model,
    limits,
    systemPrompt: system,

    /**
     * POST /api/effects/:id/generate: starts a run on the effect's latest version and answers it (202). Without a
     * task the agent makes the effect from the description and references; with one it changes the current version.
     */
    async start(caller: CurrentUser, input: { effectId: string } & Record<string, unknown>, override?: RunOverride): Promise<AgentRun> {
      // the run is the AI's work even when a studio tab started it: its versions are not that tab's own
      const { studioTab: _tab, ...rest0 } = caller;
      const user: CurrentUser = { ...rest0, via: override?.via ?? 'agent' };
      const client = override?.client ?? clientNow();
      const { effectId, ...rest } = input;
      const input0 = parseInput(generateEffectInput, rest);
      const feedback = input0.feedback ?? null;
      const task = input0.task ?? (feedback ? feedbackRequestText(feedback.notes) : undefined);
      const effect = await tools.getEffect(user, { id: effectId });
      await ownedProject(deps, user, effect.projectId, { forWriting: true });
      if (!client) {
        throw new ApiError(
          503,
          'agent_unavailable',
          'The effect agent is not set up on this server (no ANTHROPIC_API_KEY). Generate effect builds from the catalogue only.',
        );
      }
      for (const r of live.values()) {
        if (r.effectId === effect.id && r.state === 'running') {
          throw new ApiError(409, 'agent_busy', 'The agent is already working on this effect. Wait for it or cancel it.');
        }
      }
      const refs = await tools.getEffectReferences(user, { effectId: effect.id });
      if (!task && !refs.description.trim() && refs.references.length === 0) {
        throw badRequest('Write a description or attach references first.');
      }
      const budget = await tools.spendingLeft(user);
      if (budget.leftUsd < 0.05) {
        throw new ApiError(
          402,
          'spending_limit',
          `Today's generations and agent runs cost $${budget.spentUsd.toFixed(2)} of the $${budget.limitUsd.toFixed(2)} daily limit. The limit starts again at midnight UTC.`,
        );
      }
      const latest = await tools.getVersion(user, { effectId: effect.id, number: 'latest' });
      const parsed = parseGraph(latest.graph);
      if (!parsed.ok) throw new ApiError(422, 'invalid_graph', 'The latest version is not a valid effect graph.');
      const withKeys: Ref[] = [];
      for (const r of refs.references) {
        const row = await tools.ownedAssetRow(user, r.assetId);
        withKeys.push({ ...r, storageKey: row.storageKey });
      }

      const id = newId();
      const now = new Date();
      // the run may not spend more than is left of today's limit either
      const limitUsd = Math.min(limits.usd, round4(budget.leftUsd));
      // what the request asked for (spec 60): the judge compares the result with it
      const asked = askedStyleOf({ task: task ?? null, description: refs.description, stylePack: effect.stylePack });
      await db.insert(agentRuns).values({
        id,
        ownerId: user.id,
        projectId: effect.projectId,
        effectId: effect.id,
        task: task ?? null,
        feedback,
        askedStyle: asked.style,
        askedStyleFrom: asked.from,
        state: 'running',
        limitUsd,
        createdAt: now,
        updatedAt: now,
      });
      const l: Live = {
        id,
        user,
        projectId: effect.projectId,
        effectId: effect.id,
        task: task ?? null,
        feedback,
        state: 'running',
        steps: [],
        tokenCost: 0,
        generationCost: 0,
        toolCalls: 0,
        version: null,
        note: null,
        error: null,
        createdAt: now,
        updatedAt: now,
        limitUsd,
        ctrl: new AbortController(),
        bus: new EventEmitter(),
        done: Promise.resolve(),
        client,
      };
      l.bus.setMaxListeners(50);
      live.set(id, l);
      l.done = (async () => {
        try {
          await execute(l, { graph: parsed.graph, version: latest.number, refs: withKeys, description: refs.description, effectName: effect.name });
        } catch (err) {
          l.state = 'failed';
          l.error = err instanceof Error ? short(err.message, 300) : 'The run failed.';
          await save(l).catch(() => undefined);
          emit(l, { type: 'end', run: liveToRun(l) });
        } finally {
          // keep finished runs in memory a little, for late listeners; the database has them anyway
          setTimeout(() => live.delete(id), 60_000).unref();
        }
      })();
      return liveToRun(l);
    },

    /** GET /api/jobs/:id for agent runs. */
    async getRun(user: CurrentUser, input: { id: string }): Promise<AgentRun> {
      const l = live.get(input.id);
      if (l && l.user.id === user.id) return liveToRun(l);
      return rowToRun(await ownedRun(user, input.id));
    },

    /** The runs of an effect, newest first. */
    async listRuns(user: CurrentUser, input: { effectId: string }): Promise<AgentRun[]> {
      const effect = await tools.getEffect(user, { id: input.effectId });
      const rows = await db
        .select()
        .from(agentRuns)
        .where(and(eq(agentRuns.effectId, effect.id), eq(agentRuns.ownerId, user.id)))
        .orderBy(desc(agentRuns.createdAt))
        .limit(10);
      return rows.map((r) => {
        const l = live.get(r.id);
        return l ? liveToRun(l) : rowToRun(r);
      });
    },

    /**
     * Follows a run: `listener` gets a snapshot first, then every event; returns the function that stops listening.
     * A run that has ended gets its snapshot and its end.
     */
    async subscribe(user: CurrentUser, input: { id: string }, listener: (e: AgentEvent) => void): Promise<() => void> {
      const l = live.get(input.id);
      if (!l || l.user.id !== user.id) {
        const run = rowToRun(await ownedRun(user, input.id));
        listener({ type: 'snapshot', run });
        if (run.state !== 'running') listener({ type: 'end', run });
        return () => undefined;
      }
      listener({ type: 'snapshot', run: liveToRun(l) });
      if (l.state !== 'running') {
        listener({ type: 'end', run: liveToRun(l) });
        return () => undefined;
      }
      const on = (e: AgentEvent) => listener(e);
      l.bus.on('event', on);
      return () => l.bus.off('event', on);
    },

    /** POST /api/jobs/:id/cancel: stops the run; it keeps its assets and saves nothing. */
    async cancel(user: CurrentUser, input: { id: string }): Promise<AgentRun> {
      const l = live.get(input.id);
      if (!l || l.user.id !== user.id) {
        const row = await ownedRun(user, input.id);
        return rowToRun(row);
      }
      if (l.state === 'running') {
        l.ctrl.abort();
        await l.done;
      }
      return liveToRun(l);
    },

    /** Waits for a run (tests). */
    async settle(id: string): Promise<void> {
      await live.get(id)?.done;
    },

    /** Runs a restarted server cannot continue: marked failed. */
    async recover(): Promise<number> {
      const rows = await db
        .update(agentRuns)
        .set({ state: 'failed', error: 'The server restarted during this run.', updatedAt: new Date() })
        .where(inArray(agentRuns.state, ['running']))
        .returning({ id: agentRuns.id });
      return rows.length;
    },
  };
}

export type Agent = ReturnType<typeof createAgent>;
