// The MCP server: a second thin wrapper around the tool functions in app/api/src/tools, next to the REST routes.
// Every tool here calls one of those functions; nothing is implemented only in this layer.

import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult, ContentBlock } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import {
  ASSET_INFO_HELP,
  ASSET_KINDS,
  ASSET_ORIGINS,
  applyRecipeInput,
  assetInfoShape,
  makeMeshInput,
  makeShaderInput,
  makeSimFlipbookInput,
  SIM_KINDS,
  composeChoiceInput,
  createProjectInput,
  createVersionInput,
  editLayersInput,
  sheetWarnings,
  setStageInput,
  findAssetsInput,
  FLIPBOOK_3D_KIND_LABELS,
  FLIPBOOK_3D_KINDS,
  FLIPBOOK_KIND_LABELS,
  FLIPBOOK_KINDS,
  FLIPBOOK_MODES,
  FLIPBOOK_SOURCES,
  generateImageInput,
  AUTO_SOUND_BUDGET_USD,
  AUTO_SOUND_MAX_NEW,
  makeSoundInput,
  MAX_SOUNDS,
  SOUND_BUSES,
  makeTextureInput,
  importImageInput,
  importSoundInput,
  editTextureInput,
  TEXTURE_EDIT_OPS,
  variantsField,
  textureBriefInput,
  IMAGE_SOURCE_CHOICES,
  patchEffectInput,
  REFERENCE_IMAGE_USES,
  setLayerTextureInput,
  TEXTURE_KIND_LABELS,
  type Asset,
  type ReuseInfo,
  useSharedAssetInput,
  type Effect,
  type EffectVersion,
  type FxGraph,
  type LayerEdit,
  moveFacts,
  type MoveMeasure,
  type JudgeScore,
  type StudioRequest,
  updateStudioRequestInput,
} from '@fx/shared';
import type { JudgeScoreValues } from '@fx/api/src/judge';
import type { CurrentUser, ImportPolicy, Tools } from '@fx/api/src/tools';
import { ApiError, badRequest } from '@fx/api/src/errors';
import { LAYER_SCHEMA, layerSchemaAnswer } from '@fx/api/src/tools/layer-schema';
import { EXEMPLAR_STYLES } from '@fx/api/src/tools/exemplars';
import { autoSoundInput, setSoundsInput } from '@fx/api/src/tools/sound';
import {
  CLIP_TAIL_S,
  clipStrip,
  DEFAULT_CHECK_VIEWS,
  liftExposure,
  liftViews,
  STRIP_VIEW,
  stripTimes,
  uniqueViews,
  viewGrid,
  VIEW_LABELS,
  VIEWS,
  type ClipView,
  type Renderer,
  type ViewName,
} from '@fx/api/src/agent/render';
import { ViewsSeen } from '@fx/api/src/agent/views-seen';
import { planParts } from '@fx/api/src/agent/parts';
import { closenessAnswer, closenessToExemplars } from '@fx/api/src/agent/skeleton';
import { lookAtMotion, measureMotion, probeGraph, shakeOf, timingReport, type TimingReport } from '@fx/api/src/agent/timing';
import { LOW_MATCH, MAX_VARIANTS, rankVariants } from '@fx/api/src/agent';
import { BAR_FAIL } from '@fx/api/src/agent/bar';
import type { PerfReport } from '@fx/api/src/agent/perf';
import { checkBar, recentBar, type CheckBarDeps } from '@fx/api/src/agent/check-bar';
import {
  judgeAnswers,
  lookAnswersSchema,
  lookCheckCritic,
  lookCheckReply,
  lookFixText,
  lookRemindText,
  LookChecks,
  lookQuestions,
  lookStrip,
  recordLookCheck,
} from '@fx/api/src/agent/look-check';
import { graphKey } from '@fx/api/src/agent/views-seen';
import { lookOf } from '@fx/api/src/agent/bar';
import { changeEffectPrompt, makeEffectPrompt, mcpPlaybook, PLAYBOOK_PARTS, serverInstructions, studioRequestsPrompt } from './playbook';
import { lessonsText, readLessons } from '@fx/api/src/knowledge/read';

export type McpServerOptions = {
  /** The same tool functions the REST routes call (`createTools(deps)`). */
  tools: Tools;
  /** Who the calls act for. Until accounts exist this is the local development user, as in the API. */
  user: () => Promise<CurrentUser>;
  /** The web app; results that change something end with a link there. */
  appUrl: string;
  /** The judge model (spec 60): score_render. Absent: the tool answers that the judge is not set up. */
  judge?:
    | {
        scoreRender(user: CurrentUser, input: unknown): Promise<JudgeScore>;
        /** Scores a graph that is not saved (remix_effect's directions); null without a trained model. */
        scoreGraph?(user: CurrentUser, input: { effectId: string; graph: FxGraph; task?: string | null }): Promise<(JudgeScoreValues & { sheet?: Buffer }) | null>;
      }
    | undefined;
  /** The engine's headless renderer (the effect agent's): render_frames. Absent: the tool answers that it is not set up. */
  renderer?: Renderer | null | undefined;
  /** Where render_frames writes the textures of a render (removed afterwards). Default: the system temp folder. */
  tmpDir?: string | undefined;
  /**
   * import_image's sources: paths only where the server runs on the caller's computer (stdio), optionally limited to
   * folders; URLs (public https) unless switched off. Default: no paths, URLs on.
   */
  imports?: ImportPolicy | undefined;
  /** The engine folder, for the stock textures the playbook lists. Default: the repository's engine/. */
  engineDir?: string | undefined;
  /** DATA_DIR/knowledge (spec 94c): the whole playbook ends with the lessons from people's fixes, when a pack has them. */
  knowledgeDir?: string | undefined;
  /** Told about every tool call before it runs (spec 94a: the studio shows the last tool and the effect it names). */
  onToolCall?: ((call: { tool: string; effectId: string | null }) => void) | undefined;
};

export const SERVER_NAME = 'pyronudge';

/**
 * The views each graph was looked at from, for every server of this process (the HTTP transport makes a server per
 * request, so this cannot live in one). finish_effect asks for a second direction when one is missing.
 */
const SEEN = new ViewsSeen();

/** Graphs finish_effect already held back once for being over their perf budget (spec 92d), per user. */
const PERF_HELD = new Set<string>();
/** Graphs finish_effect already held back once for being below the bar of their look (spec 92e), per user. */
const BAR_HELD = new Set<string>();
/** Graphs finish_effect already held back once for being nearly a copy of an exemplar (spec 93b), per user. */
const CLOSE_HELD = new Set<string>();
/** The look check (spec 96b): graphs the client looked at by eye and answered for, per user. */
const LOOK = new LookChecks();
const perfKey = (userId: string, graph: unknown) => `${userId}:${createHash('sha1').update(JSON.stringify(graph)).digest('hex')}`;

/** The camera of a single-view look, as a view (the wide stage and the plates look from where the game camera does). */
const VIEW_OF_CAMERA: Record<ClipView['camera'], ViewName | null> = { three_quarter: 'three_quarter', wide: 'game', effect: null };

const viewsList = Object.entries(VIEW_LABELS)
  .map(([k, v]) => `${k} (${v})`)
  .join('; ');
const viewsField = z
  .array(z.enum(VIEWS))
  .min(1)
  .max(5)
  .optional()
  .describe(`Look from these cameras at once, one labelled row per view: ${viewsList}. Use two or more that differ in direction (e.g. ["three_quarter", "side", "top"]): one camera hides what is flat, edge-on or only in its picture plane`);

const id = (what: string) => z.string().describe(`The ${what} id (a UUID from an earlier result)`);
const projectId = id('project');
const effectId = z
  .string()
  .describe('The effect id (a UUID from an earlier result). When the user says "this effect" or names none, get it from get_open_effect');

/** Leaves out keys whose value is undefined (the tool inputs are strict objects). */
function stripUndefined<T extends Record<string, unknown>>(v: T): T {
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)) as T;
}

/** Compact JSON: no indentation, the agent reads it, not a person. */
const json = (v: unknown) => JSON.stringify(v);

/** An error of the tool functions (ApiError) has a status and a code; it becomes a readable tool error. */
function errorResult(err: unknown): CallToolResult {
  const e = err as { status?: unknown; code?: unknown; message?: unknown; details?: unknown };
  if (typeof e?.status === 'number' && typeof e.code === 'string' && typeof e.message === 'string') {
    const details = Array.isArray(e.details) && e.details.length > 1 ? `\n${e.details.map((d) => `- ${d}`).join('\n')}` : '';
    return { isError: true, content: [{ type: 'text', text: `${e.message}${details}` }] };
  }
  console.error('[mcp]', err);
  return { isError: true, content: [{ type: 'text', text: 'Something went wrong on the server. Try again, or tell the user.' }] };
}

const effectSummary = (e: Effect) => ({ id: e.id, name: e.name, latestVersion: e.latestVersion, updatedAt: e.updatedAt });
const assetSummary = (a: Asset) => ({
  id: a.id,
  kind: a.kind,
  origin: a.origin,
  fileName: a.fileName,
  mime: a.mime,
  width: a.width,
  height: a.height,
  durationS: a.durationS,
  ...(a.prompt ? { prompt: a.prompt } : {}),
  ...(a.effectId ? { effectId: a.effectId } : {}),
  ...(a.sourceAssetId ? { sourceAssetId: a.sourceAssetId } : {}),
  ...(a.description ? { description: a.description, tags: a.tags } : {}),
});
const effectIdOpt = z
  .string()
  .optional()
  .describe('The effect this is made for (recommended): it then shows under "Made for this effect" in the studio');
const kindList = (labels: Record<string, string>) =>
  Object.entries(labels)
    .map(([k, v]) => `${k} (${v.replace(/^[^:]*:\s*/, '')})`)
    .join(', ');
const layerList = (graph: unknown) =>
  ((graph as { layers?: { type?: unknown }[] }).layers ?? []).map((l, i) => `${i}:${String(l.type)}`).join(' ');

/**
 * The layers a list of edits set or added, by their number after all edits (removes and moves shift them), so the
 * answer can show them in full.
 */
export function touchedLayers(edits: LayerEdit[], count: number): number[] {
  // the layer count before the edits, then one mark per layer that follows the layer through the edits
  const before = count - edits.filter((e) => e.op === 'add').length + edits.filter((e) => e.op === 'remove').length;
  const marks: boolean[] = Array.from({ length: Math.max(0, before) }, () => false);
  for (const e of edits) {
    if (e.op === 'set') marks[e.layer] = true;
    else if (e.op === 'add') marks.splice(e.at ?? marks.length, 0, true);
    else if (e.op === 'remove') marks.splice(e.layer, 1);
    else if (e.op === 'move') marks.splice(e.to, 0, marks.splice(e.layer, 1)[0] ?? false);
  }
  return marks.flatMap((m, n) => (m && n < count ? [n] : []));
}

/** The effect a tool call names, for presence and studio requests. */
function effectOf(args: unknown): string | null {
  const a = args as { effectId?: unknown } | null;
  return a && typeof a.effectId === 'string' ? a.effectId : null;
}

export function createMcpServer(opts: McpServerOptions): McpServer {
  const { tools } = opts;
  // what an MCP client saves is marked as made over MCP (the studio's "MCP" badge, spec 94a)
  const user = async (): Promise<CurrentUser> => ({ ...(await opts.user()), via: 'mcp' });
  const app = opts.appUrl.replace(/\/+$/, '');
  const projectLink = (pid: string) => `Open in the app: ${app}/p/${pid}`;
  const effectLink = (pid: string, eid: string) => `Open in the app: ${app}/p/${pid}/e/${eid}`;

  const server = new McpServer(
    { name: SERVER_NAME, version: '0.1.0' },
    {
      instructions: serverInstructions(opts.engineDir),
    },
  );
  /** The connected client's name from initialize (the studio shows it on requests the client takes). */
  const clientName = () => server.server.getClientVersion()?.name ?? 'MCP client';

  const QUEUE_TOOLS = new Set(['get_studio_requests', 'update_studio_request']);
  // every tool call is told to presence before it runs, and to the studio request of its effect after (spec 94a)
  const register = server.registerTool.bind(server);
  server.registerTool = ((name: string, config: unknown, cb: (...a: unknown[]) => Promise<CallToolResult>) =>
    register(name, config as never, (async (...a: unknown[]) => {
      const effectId = effectOf(a[0]);
      try {
        // waiting for and closing studio requests is bookkeeping, not work on an effect: the pill does not show it
        if (!QUEUE_TOOLS.has(name)) opts.onToolCall?.({ tool: name, effectId });
      } catch {
        // presence never breaks a tool
      }
      const result = await cb(...a);
      if (effectId) void user().then((u) => tools.noteToolCall(u, { client: clientName(), tool: name, effectId, ok: !result.isError }));
      return result;
    }) as never)) as typeof server.registerTool;

  /** Runs a tool function as the current user; errors come back as a readable tool error, never a crash. */
  async function run(fn: (u: CurrentUser) => Promise<ContentBlock[] | string>): Promise<CallToolResult> {
    try {
      const out = await fn(await user());
      return { content: typeof out === 'string' ? [{ type: 'text', text: out }] : out };
    } catch (err) {
      return errorResult(err);
    }
  }

  /** Renders a saved version (default the latest) with the engine; the textures go to a folder removed afterwards. */
  async function renderVersion(u: CurrentUser, eid: string, versionId: number | string | undefined, stage = false, views?: readonly ViewName[]) {
    if (!opts.renderer) throw new ApiError(503, 'render_unavailable', 'Rendering is not set up on this server: GODOT_PATH must point at Godot 4.7.');
    const v = await tools.getVersion(u, { effectId: eid, number: versionId ?? 'latest' });
    const base = opts.tmpDir ?? tmpdir();
    await mkdir(base, { recursive: true });
    const dir = await mkdtemp(join(base, 'mcp-render-'));
    try {
      await tools.writeEffectTextures(u, { graph: v.graph, dir });
      const out = await opts.renderer.render(v.graph as FxGraph, { texDir: dir, stage, ...(stage && views?.length ? { views } : {}) });
      SEEN.add(v.graph, stage && views?.length ? views : ['game'], u.id);
      return { version: v.number, out };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  type LookOptions = {
    frames: number;
    from?: number | undefined;
    to?: number | undefined;
    camera: ClipView['camera'];
    timing: boolean;
    views?: readonly ViewName[] | undefined;
  };

  /**
   * render_clip: a saved version in motion as a strip, with its timing measured and checked (the critic) when asked.
   * The same look the effect agent's check_motion gives, on a saved version.
   */
  async function lookAt(u: CurrentUser, eid: string, versionId: number | 'latest', o: LookOptions) {
    const renderer = opts.renderer;
    if (!renderer?.clip) throw new ApiError(503, 'render_unavailable', 'Rendering is not set up on this server: GODOT_PATH must point at Godot 4.7.');
    const v = await tools.getVersion(u, { effectId: eid, number: versionId });
    const graph = v.graph as FxGraph;
    const length = typeof graph.length === 'number' ? graph.length : 1;
    const from = o.from ?? 0;
    const to = o.to ?? length + CLIP_TAIL_S;
    if (to <= from) throw new ApiError(400, 'bad_request', `to (${to}) must be later than from (${from}).`);
    const times = stripTimes(o.frames, from, to);
    const view: ClipView = { ...STRIP_VIEW, camera: o.camera };
    const views = o.views?.length ? uniqueViews(o.views) : null;
    const base = opts.tmpDir ?? tmpdir();
    await mkdir(base, { recursive: true });
    const dir = await mkdtemp(join(base, 'mcp-clip-'));
    try {
      await tools.writeEffectTextures(u, { graph: v.graph, dir });
      const head = {
        effectId: eid,
        version: v.number,
        times: [] as number[],
        impact: typeof graph.impact === 'number' ? graph.impact : null,
        length,
        camera: o.camera,
        ...(views ? { views } : {}),
        exposure: null as string | null,
        shake: shakeOf(graph),
      };
      let strip: Buffer;
      let timing: (Omit<TimingReport, 'exemplar'> & { exemplar: { name: string; why: string; stale?: true } | null }) | null = null;
      if (o.timing) {
        const ctx = await timingContext(u, eid, graph);
        const look = await lookAtMotion(renderer, graph, { texDir: dir, context: ctx.context, strip: { times, view, ...(views ? { views } : {}) } });
        strip = look.strip!;
        head.times = look.times;
        head.exposure = exposureOf(look.views ?? null, look.gamma);
        timing = { ...look.report, exemplar: ctx.exemplar };
      } else if (views) {
        const clip = await renderer.clip(probeGraph(graph), { texDir: dir, times, view, views });
        const rows = await liftViews(clip.views ?? [{ view: views[0]!, frames: clip.frames }]);
        strip = await viewGrid(rows, clip.times);
        head.times = clip.times;
        head.exposure = exposureOf(rows, null);
      } else {
        const clip = await renderer.clip(probeGraph(graph), { texDir: dir, times, view });
        const lifted = await liftExposure(clip.frames);
        strip = await clipStrip(lifted.frames, clip.times, 4, 480);
        head.times = clip.times;
        head.exposure = lifted.gamma ? `gamma ${lifted.gamma} (dark set)` : null;
      }
      head.times = head.times.map((t) => Math.round(t * 1000) / 1000);
      const seen = views ?? [VIEW_OF_CAMERA[o.camera]].filter((v): v is ViewName => v !== null);
      SEEN.add(graph, seen, u.id);
      return { head, timing, strip };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** The exposure line of a look: one gamma, or one per view that was lifted. */
  function exposureOf(rows: { view: ViewName; gamma: number | null }[] | null, gamma: number | null): string | null {
    if (!rows) return gamma ? `gamma ${gamma} (dark set)` : null;
    const lifted = rows.filter((r) => r.gamma);
    return lifted.length ? `${lifted.map((r) => `${r.view} gamma ${r.gamma}`).join(', ')} (dark set)` : null;
  }

  /** What a graph's timing is checked against: its phases (or its move's) and the nearest exemplar. */
  async function timingContext(u: CurrentUser, eid: string, graph: FxGraph) {
    const effect = await tools.getEffect(u, { id: eid });
    const ex = tools.timingExemplar(u, { graph, text: `${effect.name} ${effect.description}` });
    const move = graph.phases ? null : await tools.getEffectMoveAnalysis(u, { effectId: eid }).catch(() => null);
    return {
      context: { phases: graph.phases ?? move?.analysis?.phases, exemplar: ex },
      exemplar: ex ? { name: ex.name, why: ex.why, ...(ex.stale ? { stale: true as const } : {}) } : null,
    };
  }

  /** The timing in short: the verdict, the checks that are not ok and the facts that matter, for answers that carry a check. */
  const shortTiming = (t: Omit<TimingReport, 'exemplar'> & { exemplar: unknown }) => ({
    verdict: t.verdict,
    checks: t.checks.filter((c) => c.verdict !== 'ok'),
    facts: {
      onset: t.facts.onset,
      impactFrame: t.facts.impactFrame,
      riseFrames: t.facts.riseFrames,
      anticipation: t.facts.anticipation.present ? t.facts.anticipation.seconds : 0,
      peak: t.facts.peak.t,
      holdS: t.facts.holdS,
      fadeS: t.facts.fadeS,
      fadeShape: t.facts.fadeShape,
      atEnd: t.facts.atEnd,
    },
    exemplar: t.exemplar,
  });

  /**
   * render: true on an edit: the new version's strip and its timing checks in the same answer (12 frames from the
   * three-quarter camera, as render_clip by default). A server that cannot render says so; the edit is saved either way.
   */
  async function checkAfter(u: CurrentUser, eid: string, version: number, text: string): Promise<ContentBlock[]> {
    if (!opts.renderer?.clip) return [{ type: 'text', text: `${text}\ncheck: not rendered (rendering is not set up on this server: GODOT_PATH)` }];
    try {
      const look = await lookAt(u, eid, version, { frames: 12, camera: 'three_quarter', timing: true });
      return [
        { type: 'text', text: `${text}\ncheck: ${json({ times: look.head.times, exposure: look.head.exposure, ...(look.timing ? shortTiming(look.timing) : {}) })}` },
        { type: 'image', data: look.strip.toString('base64'), mimeType: 'image/png' },
      ];
    } catch (err) {
      const e = err as { message?: unknown };
      return [{ type: 'text', text: `${text}\ncheck: the render failed (${typeof e?.message === 'string' ? e.message : 'unknown error'}); the version is saved, look with render_clip` }];
    }
  }
  const renderField = z
    .boolean()
    .optional()
    .describe('true: the answer also shows the new version in motion with its timing checks (what render_clip shows), so the change and its check are one call');

  const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
  const writes = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

  // ---------------------------------------------------------------- what the user has open

  server.registerTool(
    'get_open_effect',
    {
      title: 'What the user has open in the studio',
      description:
        'What the user is looking at in the studio right now: the project and effect, the saved version their work is ' +
        'based on, whether they have unsaved changes or are looking at an older version, the selected layers (numbered ' +
        'from 0, as in update_effect_layers) and the playhead in seconds. Call it first when the user says "this ' +
        'effect", "this layer", "here" or names no effect. With several studio tabs it answers the one the user changed ' +
        'something in last and lists the others. open: false when no studio tab reported in the last three minutes; ' +
        'then it names the last effect seen, so ask the user before changing it. A version you save shows up in their ' +
        'studio by itself. Next: get_effect with effect.id.',
      inputSchema: z.strictObject({}),
      annotations: readOnly,
    },
    () =>
      run(async (u) => {
        const o = await tools.getOpenEffect(u, { appUrl: app });
        const { link, ...rest } = o;
        return link ? `${json(rest)}\nOpen in the app: ${link}` : json(rest);
      }),
  );

  // ---------------------------------------------------------------- requests from the studio (spec 94a)

  const requestOut = (r: StudioRequest) => ({
    id: r.id,
    effectId: r.effectId,
    projectId: r.projectId,
    text: r.text,
    state: r.state,
    baseVersion: r.baseVersion,
    // spec 97a: feedback aimed at layers (index from 0, as the tools count) and fixes people kept for the same chips
    ...(r.feedback ? { feedback: r.feedback } : {}),
    createdAt: r.createdAt,
  });

  server.registerTool(
    'get_studio_requests',
    {
      title: 'Take the requests the user sent from the studio',
      description:
        'What the user typed into the studio\'s AI box for you (the box is in MCP mode while you are connected), oldest ' +
        'first, marked as taken by you so the studio shows "picked up"; also the ones you took before and have not ' +
        'closed. Each names its effect and the version the user\'s work was based on. A request with feedback names ' +
        'the layers it is about (index from 0) with chips such as too_small, and hints from fixes people kept for the ' +
        'same chips on the same layer kinds: aim the change at those layers. Do each like a change_effect ' +
        'request on that effect: get_effect, the change, the critic, then finish_effect (which closes the request with ' +
        'its version) or update_studio_request with state failed and why. With wait (seconds, up to 120) it waits for a ' +
        'request to arrive before it answers: call it again and again to keep working on what the user sends. Free.',
      inputSchema: z.strictObject({
        effectId: z.string().optional().describe('Only the requests of this effect; default all of the user\'s'),
        wait: z.number().int().min(0).max(120).optional().describe('Seconds to wait for a request when none is queued (default 0)'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args, extra) =>
      run(async (u) => {
        const until = Date.now() + (args.wait ?? 0) * 1000;
        const token = extra._meta?.progressToken;
        let tick = 0;
        for (;;) {
          const list = await tools.takeStudioRequests(u, { effectId: args.effectId, client: clientName() });
          if (list.length || Date.now() >= until || extra.signal.aborted) {
            const lines = list.map((r) => `${app}/p/${r.projectId}/e/${r.effectId}`);
            const message = list.length
              ? `${list.length} request${list.length === 1 ? '' : 's'} from the studio. Do each on its effect, then finish_effect (it closes the request) or update_studio_request.`
              : 'No request from the studio right now.';
            return `${json({ requests: list.map(requestOut), message })}${lines.length ? `\nOpen in the app: ${[...new Set(lines)].join(' ')}` : ''}`;
          }
          await new Promise((r) => setTimeout(r, 1000));
          // a long wait keeps the client's timeout from running out
          if (token !== undefined && ++tick % 10 === 0) {
            await extra.sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: tick, message: 'Waiting for a request from the studio' } }).catch(() => undefined);
          }
        }
      }),
  );

  server.registerTool(
    'update_studio_request',
    {
      title: 'Say how a studio request is going',
      description:
        'Tells the studio about a request you took (get_studio_requests): working (you started), done (with a note ' +
        'of one or two sentences; the version is the newest you saved since you took it, or version), or failed (with ' +
        'why and what the user could do). finish_effect closes the request of its effect by itself; use this when you ' +
        'end without finish_effect or cannot do it.',
      inputSchema: updateStudioRequestInput,
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const r = await tools.updateStudioRequest(u, args);
        return `${json({ request: requestOut(r), version: r.version, note: r.note, error: r.error })}\n${effectLink(r.projectId, r.effectId)}`;
      }),
  );

  // ---------------------------------------------------------------- projects

  server.registerTool(
    'list_projects',
    {
      title: 'List projects',
      description:
        'Lists the projects of the user, most recently changed first. Effects and pictures live inside a project, so ' +
        'start here to get a project id. Returns id, name and how many effects and assets each has. If there is no ' +
        'fitting project, make one with create_project. Next: list_effects or compose_effect with a project id.',
      inputSchema: z.strictObject({ includeArchived: z.boolean().default(false).describe('Also list archived projects') }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const list = await tools.listProjects(u, { includeArchived: args.includeArchived });
        return json(
          list.map((p) => ({
            id: p.id,
            name: p.name,
            effects: p.effectCount,
            assets: p.assetCount,
            updatedAt: p.updatedAt,
            ...(p.archivedAt ? { archived: true } : {}),
          })),
        );
      }),
  );

  server.registerTool(
    'create_project',
    {
      title: 'Create a project',
      description:
        'Creates an empty project (a folder for effects and reference pictures) and returns its id. Use it when the ' +
        'user starts something new or no existing project fits. Next: compose_effect or generate_image with the id.',
      inputSchema: createProjectInput,
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const p = await tools.createProject(u, args);
        return `${json({ id: p.id, name: p.name })}\n${projectLink(p.id)}`;
      }),
  );

  // ---------------------------------------------------------------- effects

  server.registerTool(
    'list_effects',
    {
      title: 'List effects',
      description:
        'Lists the effects in a project, most recently changed first: id, name and latest version number. Next: ' +
        'get_effect to read one.',
      inputSchema: z.strictObject({ projectId }),
      annotations: readOnly,
    },
    (args) => run(async (u) => json((await tools.listEffects(u, args)).map(effectSummary))),
  );

  server.registerTool(
    'get_effect',
    {
      title: 'Read an effect',
      description:
        'Reads one effect with the graph of its latest version. The graph is JSON: top-level fields (name, length in ' +
        'seconds, palette, ...) and `layers`, a list of layers each with a `type` and its parameters; parameters that ' +
        'are left out use the default from get_layer_schema. Layers are numbered from 0 in list order. Next: change ' +
        'a few values with update_effect_layers, or send a whole edited graph with save_effect_version. For "this ' +
        'effect" (no effect named) call get_open_effect first.',
      inputSchema: z.strictObject({ effectId }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const effect = await tools.getEffect(u, { id: args.effectId });
        const version = await tools.getVersion(u, { effectId: effect.id, number: 'latest' });
        return json({
          effect: { ...effectSummary(effect), projectId: effect.projectId, characterId: effect.characterId, moveId: effect.moveId },
          version: version.number,
          graph: version.graph,
        });
      }),
  );

  server.registerTool(
    'list_effect_versions',
    {
      title: 'List the versions of an effect',
      description:
        'Lists every saved version of an effect, newest first: number, note and time. Each save makes a new version; ' +
        'old versions are kept. get_effect always reads the newest.',
      inputSchema: z.strictObject({ effectId }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) =>
        json((await tools.listVersions(u, args)).map((v: EffectVersion) => ({ number: v.number, note: v.note, createdAt: v.createdAt }))),
      ),
  );

  server.registerTool(
    'get_effect_catalogue',
    {
      title: 'Read the effect catalogue',
      description:
        'What compose_effect can build: the effect types (archetypes) with a sentence each, the colour families ' +
        '(elements), and the ranges of weight, power, weapon and size. Read it before compose_effect and pick the ' +
        'closest entries for what the user wants. Also available as the resource fx://catalogue. ' +
        'It also lists the hero exemplars (exemplars): finished effects, realistic and stylized, one per common kind ' +
        '(light hit, heavy slam, spin strike, projectile, ice and fire burst, lightning from above, heal aura, poison ' +
        'cloud, shield block, charge-up and release, dash), each made on the humanoid\'s measured move and worked until ' +
        'it holds up next to a reference. With `request` (the user\'s words) the answer names the nearest ones ' +
        '(nearest: name, why, score, palette to use, and the card that says how it is built). Start a new effect from the ' +
        'nearest exemplar of its style with use_exemplar, then change what the request asks beyond it. Style packs ' +
        '(stylePacks: anime, anime manga, painterly, pixel art, sci-fi hologram, dark fantasy) each have their own exemplars; a ' +
        'kind a pack has none of starts from the base style and is put in the pack (nearest[].stylePack). For the anime pack ' +
        'the answer also carries elementPresets: the seven elements (fire, water, ice, lightning, wind, earth, nature) with ' +
        'their palette, look, motion and ready layer fragments (slash, glint, glyph, cel volumes). Compose from the ' +
        'catalogue only when no exemplar has the kind, or for a small mobile tick. The rule scorer is fitted to short ' +
        'mobile ticks and marks down the coverage, anticipation and tails a hero effect needs: judge those by render_clip.',
      inputSchema: z.strictObject({
        request: z.string().trim().max(2000).optional().describe('What the user wants, in their words: picks the nearest exemplars'),
        style: z.enum(EXEMPLAR_STYLES).optional().describe('The style asked for (realistic, stylized or a style pack), when the words do not say'),
      }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const catalogue = (await tools.getComposeCatalogue(u)) as Record<string, unknown>;
        const exemplars = tools.listExemplars(u);
        const stylePacks = tools.listStylePacks(u);
        const presets = tools.elementPresetsFor(u, { text: args.request, style: args.style });
        const elementPresets = presets ? { elementPresets: presets } : {};
        if (!args.request) return json({ ...catalogue, exemplars, stylePacks, ...elementPresets });
        const nearest = tools.nearestExemplars(u, { text: args.request, style: args.style, limit: 3 });
        return json({ ...catalogue, exemplars, stylePacks, nearest, ...elementPresets });
      }),
  );

  server.registerTool(
    'use_exemplar',
    {
      title: 'Start from a hero exemplar',
      description:
        'Puts a hero exemplar (from get_effect_catalogue) into an effect as its next version: its layers, timing, ' +
        'stage (the humanoid move it is made on) and camera. Without `exemplar` the nearest one to `request` (default: ' +
        'the effect\'s description and name) is taken. The palette follows the colour the words name (fire, ice, ' +
        'poison, ...) or `palette`; the effect\'s sounds stay. The answer says which exemplar and why, and carries its ' +
        'card (what it is, the layer budget, the timing, why it works). Then adjust what the request asks beyond it with ' +
        'update_effect_layers and check it with render_clip (or render: true here): its timing checks compare the result ' +
        'with this exemplar.',
      inputSchema: z.strictObject({
        effectId,
        exemplar: z.string().optional().describe('An exemplar name from get_effect_catalogue; default: the nearest to request'),
        request: z.string().trim().max(2000).optional().describe("The user's words; default: the effect's description and name"),
        style: z.enum(EXEMPLAR_STYLES).optional().describe('The style asked for (realistic, stylized or a style pack), when the words do not say'),
        stylePack: z
          .string()
          .optional()
          .describe("A style pack to put the exemplar in (get_effect_catalogue stylePacks: its grade, palette, shading, outlines); default: the one the words ask for, else the exemplar's own look"),
        palette: z.string().optional().describe('A colour family (catalogue element, or a style pack palette) instead of the one the words name'),
        moveId: id('move')
          .optional()
          .describe('A move from list_moves: the exemplar is set up on it, impact on its contact, the trail on its swing, sizes by its reach'),
        kit: z
          .boolean()
          .optional()
          .describe("Default true: in another element than the exemplar's, its element kit swaps and adds layers (ice shards and a frost mark for frost). false: colours only"),
        render: renderField,
      }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        if (args.palette !== undefined) {
          const names = tools.listPalettes(u).map((p) => p.name);
          if (names.length && !names.includes(args.palette)) {
            throw badRequest(`Unknown palette "${args.palette}". Palettes are the catalogue's elements and the style packs' palettes: ${names.join(', ')}.`);
          }
        }
        const { render, ...rest } = args;
        const used = await tools.useExemplar(u, stripUndefined(rest));
        const e = await tools.getEffect(u, { id: args.effectId });
        const head = {
          effectId: args.effectId,
          version: used.version.number,
          exemplar: used.exemplar,
          why: used.why,
          palette: used.palette,
          stylePack: used.stylePack,
          ...(used.kit ? { kit: used.kit } : {}),
          layers: layerList(used.version.graph),
          ...(used.warnings.length ? { warnings: used.warnings } : {}),
        };
        const text = `${json(head)}\n${used.card}\n${effectLink(e.projectId, args.effectId)}`;
        return render ? checkAfter(u, args.effectId, used.version.number, text) : text;
      }),
  );

  server.registerTool(
    'apply_style_pack',
    {
      title: 'Put an effect in a style pack',
      description:
        'Puts the effect\'s latest version in a style pack (get_effect_catalogue stylePacks: anime, anime_manga, painterly, pixel, ' +
        'scifi_hologram, dark_fantasy) and saves it as the next version: the pack\'s grade, its palette (or `palette`), ' +
        'its shading ramp on the toon layers (outline width, smoke steps), its backdrop, and a `stylize` screen pass with ' +
        'its outline rule (ink edges) and its texture (pixel blocks, brush strokes, scan lines, grain). Layers, timing and ' +
        'stage stay. A pack\'s grade and stylize layers replace earlier ones, so a second call switches packs. Then add ' +
        'the pack\'s motifs by hand (the pack exemplars\' cards say which) and look with render_clip.',
      inputSchema: z.strictObject({
        effectId,
        stylePack: z.string().min(1).describe('A style pack id from get_effect_catalogue stylePacks'),
        palette: z.string().optional().describe("Keep another colour than the pack's palette"),
      }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const r = await tools.applyStylePackToEffect(u, stripUndefined(args));
        const e = await tools.getEffect(u, { id: args.effectId });
        const head = { effectId: args.effectId, version: r.version.number, stylePack: r.stylePack, palette: r.palette, layers: layerList(r.version.graph) };
        return `${json(head)}\n${effectLink(e.projectId, args.effectId)}`;
      }),
  );

  server.registerTool(
    'remix_effect',
    {
      title: 'Remix an effect',
      description:
        'Changes the effect\'s latest version the way a person asks for it in words, and makes three directions: close ' +
        '(the change as asked), bold (pushed further, more layers) and other (the element\'s second sub-style, such as ' +
        'blizzard for frost or smouldering for fire). An element ("icier", "fire", "poison") brings its element kit: ' +
        'its particle shapes and simulated flipbooks, a ground mark, swaps of dust and rocks, light and sound cues, not ' +
        'only a colour. It also reads bigger or smaller, faster or slower, more, less or no debris, less or no screen ' +
        'shake, brighter or darker, and "on the <name> move" (give that move\'s moveId from list_moves). The judge ranks ' +
        'the directions where a model is trained, else the rules (what the request gained, room in the layer budget). ' +
        'The best is saved as the next version; pass direction to save another one instead (call again with the same ' +
        'changes). The answer lists all three with what each did and the sound cues to make with make_sound or ' +
        'auto_sound. Check the result with render_clip (or render: true here) and act on its timing checks.',
      inputSchema: z.strictObject({
        effectId,
        changes: z.string().trim().min(2).max(500).describe('The change in the user\'s words: "icier", "bigger and faster", "more debris, less screen shake"'),
        direction: z.enum(['close', 'bold', 'other']).optional().describe('Save this direction instead of the best ranked one'),
        moveId: id('move').optional().describe('A move from list_moves to set every direction on'),
        render: renderField,
      }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const judge = opts.judge;
        const score = judge?.scoreGraph ? (user: CurrentUser, input: { effectId: string; graph: FxGraph; task: string }) => judge.scoreGraph!(user, input) : undefined;
        const { render, ...rest } = args;
        const r = await tools.remixEffect(u, stripUndefined(rest), { score });
        const e = await tools.getEffect(u, { id: args.effectId });
        const head = {
          effectId: args.effectId,
          version: r.version.number,
          saved: r.saved,
          rankedBy: r.rankedBy,
          read: r.read,
          ...(r.unread.length ? { unread: r.unread } : {}),
          ...(r.warnings.length ? { warnings: r.warnings } : {}),
          directions: r.directions.map(({ graph: _g, ...d }) => d),
          layers: layerList(r.version.graph),
        };
        const text = `${json(head)}\n${effectLink(e.projectId, args.effectId)}`;
        return render ? checkAfter(u, args.effectId, r.version.number, text) : text;
      }),
  );

  server.registerTool(
    'compose_effect',
    {
      title: 'Compose a new effect',
      description:
        'Builds a new effect from catalogue choices and saves it as version 1 in the project. Read ' +
        'get_effect_catalogue first: archetype, element and weapon must be names from it. You choose the inputs that ' +
        'best match the user\'s wish: archetype (effect type), element (colour family), weight (0 light to 2 heavy), ' +
        'power (0 to 4, how strong it reads), weapon, size (0.6 to 1.6) and seed (another number gives a variation). ' +
        'The catalogue does not cover everything: tell the user plainly which parts of their wish it does not cover ' +
        '(for example a colour or a shape it has no entry for), and that you can adjust layers afterwards. Returns the ' +
        'new effect id, its layers by number and type, and `move`: the humanoid move it is set on and why (null: the ' +
        'stage\'s own choice for its role). Next: get_effect to read the graph, update_effect_layers to adjust it. ' +
        'With effectId instead of projectId it composes into that effect (one the user made, with its description and ' +
        'references) as its next version: the composer\'s length and impact, the effect\'s stage and sounds stay (a ' +
        'picked move only when it had no stage), and the answer says what the stage shows (the role follows the effect ' +
        'type unless set_stage set one).',
      inputSchema: composeChoiceInput.extend({
        projectId: projectId.optional().describe('The project for a new effect (or give effectId)'),
        effectId: effectId.optional().describe('An existing effect to compose into, as its next version (or give projectId)'),
      }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const { projectId: pid, effectId: eid, ...choice } = args;
        if (eid) {
          const into = await tools.composeIntoEffect(u, { effectId: eid, choice });
          const e = await tools.getEffect(u, { id: eid });
          const stage = (await tools.getStageOptions(u, { effectId: eid })) as { current?: { role?: string; roleFrom?: string; shows?: string } };
          const head = {
            effectId: eid,
            name: e.name,
            version: into.version.number,
            plan: into.plan,
            notes: into.notes,
            length: into.graph.length,
            impact: into.graph.impact,
            move: into.picked,
            stage: { role: stage.current?.role, from: stage.current?.roleFrom, shows: stage.current?.shows },
            layers: layerList(into.graph),
          };
          return (
            `${json(head)}\n` +
            effectLink(e.projectId, eid)
          );
        }
        if (!pid) throw badRequest('Give projectId for a new effect, or effectId to compose into an effect that exists.');
        const made = await tools.composeEffect(u, { projectId: pid, choice });
        const e = made.effect!;
        return (
          `${json({
            effectId: e.id,
            name: e.name,
            version: made.version?.number ?? 1,
            plan: made.plan,
            move: made.picked,
            notes: made.notes,
            layers: layerList(made.graph),
          })}\n` +
          effectLink(e.projectId, e.id)
        );
      }),
  );

  server.registerTool(
    'list_recipes',
    {
      title: 'List the recipes',
      description:
        'The recipes: small stacks of layers that many effects need in the same form (the hit moment, a shock ring, a ' +
        'weapon trail, a charge-up, rising motes, a ground cloud, a lightning ring), each with what it looks like, ' +
        'when to use it and its layers with the event they start from. Add one with apply_recipe instead of building ' +
        'the same layers by hand; the colours come from the effect\'s palette.',
      inputSchema: z.strictObject({}),
      annotations: readOnly,
    },
    () => run(async (u) => json(tools.listRecipes(u))),
  );

  server.registerTool(
    'apply_recipe',
    {
      title: 'Add a recipe to an effect',
      description:
        'Adds the layers of a recipe (list_recipes) to the latest version of an effect and saves a new version. ' +
        'Times count from an event (usually impact; event changes it, e.g. contact, release, windup), so the recipe ' +
        'lands at the right moment. anchor puts every layer on a point of the stage (weapon_tip, hand_r, ' +
        'target:chest, root ...), size scales sizes and radii, offset moves the layers, delay adds seconds, at ' +
        'inserts at a layer position. A trail of the recipe runs over the move\'s fast window when the effect is ' +
        'made for a move. Returns the new version, the layer list and the numbers of the added layers; change them ' +
        'afterwards with update_effect_layers.',
      inputSchema: applyRecipeInput.extend({ effectId }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const { effectId: eid, ...rest } = args;
        const r = await tools.applyRecipe(u, { effectId: eid, ...stripUndefined(rest) });
        const e = await tools.getEffect(u, { id: eid });
        return `${json({ effectId: eid, version: r.version.number, note: r.version.note, layers: layerList(r.version.graph), added: r.added })}\n${effectLink(e.projectId, eid)}`;
      }),
  );

  server.registerTool(
    'get_layer_schema',
    {
      title: 'Read the layer schema',
      description:
        'The parameters a layer type accepts, as layer type -> parameter -> [value type, default]. Value types: ' +
        'float, int, bool, string, vec2/vec3 (arrays of 2 or 3 numbers), vec2i, array. Use it before changing or ' +
        'adding layers: unknown parameters and wrong value types are refused. Pass layerType for one type, or ' +
        'several comma separated ("sprite,sparks"); without it, the list of layer types. The whole schema is the ' +
        'resource fx://layer-schema.',
      inputSchema: z.strictObject({ layerType: z.string().optional().describe('One layer type, e.g. "sprite", or several comma separated; the list of types when left out') }),
      annotations: readOnly,
    },
    (args) =>
      run(async () => {
        const r = layerSchemaAnswer(args.layerType);
        if (!r.ok) throw Object.assign(new Error(r.error), { status: 400, code: 'bad_request' });
        return json(r.answer);
      }),
  );

  server.registerTool(
    'save_effect_version',
    {
      title: 'Save a whole edited graph',
      description:
        'Saves a complete effect graph as the next version of the effect. Use it for large changes; for a few values ' +
        'update_effect_layers is shorter. Send the whole graph as returned by get_effect, with your changes. If the ' +
        'graph is not valid nothing is saved and the answer names each problem by layer number and parameter: fix ' +
        'those and send again. Returns the new version number. Check the version with render_clip (its timing checks ' +
        'are the critic) before you call the effect done. For "this effect" call get_open_effect first; the studio ' +
        'shows the new version by itself.',
      inputSchema: createVersionInput.extend({ effectId, graph: z.record(z.string(), z.unknown()).describe('The whole effect graph object') }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const { effectId: eid, ...rest } = args;
        const v = await tools.createVersion(u, { effectId: eid, ...rest });
        const e = await tools.getEffect(u, { id: eid });
        return `${json({ effectId: eid, version: v.number })}\n${effectLink(e.projectId, eid)}`;
      }),
  );

  server.registerTool(
    'update_effect_layers',
    {
      title: 'Edit layers of an effect',
      description:
        'Applies small edits to the newest version of an effect and saves the result as a new version, so you do not ' +
        'resend the whole graph to change one number. Edits run in order; layer numbers start at 0 and refer to the ' +
        'list as it is after the edits before. Ops: {op:"set", layer, param, value} changes one parameter (value null ' +
        'goes back to the default); {op:"add", layer:{type, ...params}, at?} inserts a layer (at the end without ' +
        '`at`); {op:"remove", layer}; {op:"move", layer, to}. Check parameter names with get_layer_schema. graph ' +
        'changes the effect itself: length, impact, palette (an element of the catalogue: the colours of every ' +
        'layer), scale, name, and shift (seconds: moves impact, length and every layer start in plain seconds later, ' +
        'to make room for a charge-up; layers with start_at follow their event). If an edit does not fit, nothing is ' +
        'saved and the answer says which edit and why. Returns the new version number, the layer list and each ' +
        'layer you set or added in full. fromVersion applies the edits to an earlier version instead of the latest ' +
        '(the result is still the next version; with no edits it brings that version back): build variants from one ' +
        'base this way and rank them with rank_variants. After a change to timing, sizes or layers, check it with ' +
        'render_clip (its timing checks are the critic) before you call the effect done, or pass render: true to get ' +
        'that check in this answer. For "this effect" or "this layer" call get_open_effect first: it gives the effect ' +
        'and the selected layer numbers; the studio shows the new version by itself.',
      inputSchema: editLayersInput.extend({ effectId, render: renderField }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const { effectId: eid, render, ...rest } = args;
        const v = await tools.updateEffectLayers(u, { effectId: eid, ...stripUndefined(rest) });
        const e = await tools.getEffect(u, { id: eid });
        const g = v.graph as FxGraph;
        const touched = touchedLayers(rest.edits ?? [], g.layers.length);
        const out = {
          effectId: eid,
          version: v.number,
          note: v.note,
          layers: layerList(g),
          ...(rest.graph ? { graph: { length: g.length, impact: g.impact, palette: g.palette, scale: g.scale } } : {}),
          ...(touched.length ? { changed: Object.fromEntries(touched.map((n) => [n, g.layers[n]])) } : {}),
          ...(sheetWarnings(g).length ? { warnings: sheetWarnings(g) } : {}),
        };
        const text = `${json(out)}\n${effectLink(e.projectId, eid)}`;
        return render ? checkAfter(u, eid, v.number, text) : text;
      }),
  );

  server.registerTool(
    'list_characters',
    {
      title: 'List the characters of a project',
      description:
        'The characters of a project: the default humanoid (default:humanoid) and "none" (default:none, effects ' +
        'without a body) first, then the uploaded ones (asset:<id>), each with its number of moves and effects. ' +
        'Next: list_moves for the moves of one.',
      inputSchema: z.strictObject({ projectId }),
      annotations: readOnly,
    },
    (args) => run(async (u) => json(await tools.listCharacters(u, args))),
  );

  server.registerTool(
    'list_moves',
    {
      title: 'List the moves of a character',
      description:
        'The moves (animations) of one character: id, name, role (strike, cast, shot, block, hit, locomotion, idle ' +
        '...), length and loop in seconds, the measured events (contact, release, windup, recover, step_l, land ...) ' +
        'and phases, and how many effects are made for it. Next: get_move_analysis for the shape of a move.',
      inputSchema: z.strictObject({ characterId: id('character') }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const c = await tools.getCharacter(u, { id: args.characterId });
        const { moves, ...character } = c;
        return json({ character, moves: moves.map(({ characterId: _c, createdAt: _t, ...m }) => m) });
      }),
  );

  server.registerTool(
    'get_move_analysis',
    {
      title: 'Read the measured motion of a move',
      description:
        'What the engine measured on a move, as compact JSON: events in seconds with confidence and source, phases ' +
        '(anticipation, action, follow_through, recovery), shape facts (fast_window [from, to] when the swing is ' +
        'fastest, swing_anchor, peak speed, reach, the arc\'s plane normal, centre, angle and direction) and the ' +
        'settings of a slash sprite lying in the swing (spin_deg, polar, polar_span, polar_flip). Give a moveId, or an ' +
        'effectId for the move that effect is made for. from/to (seconds) add the anchors\' tracks of that window ' +
        '(positions p, velocities v, speeds s at 30 per second); leave them out unless you need the raw motion. Use ' +
        'it to place layers: trails on weapon_tip over the fast window, impacts at contact on target:chest, dust at ' +
        'step and land on the feet, charge in anticipation.',
      inputSchema: z.strictObject({
        moveId: id('move').optional(),
        effectId: effectId.optional(),
        from: z.number().min(0).max(30).optional().describe('Start of a window of raw tracks, in seconds'),
        to: z.number().min(0).max(30).optional().describe('End of that window, in seconds'),
      }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        if (!args.moveId === !args.effectId) throw badRequest('Give either moveId or effectId.');
        if (args.effectId) return json(await tools.getEffectMoveAnalysis(u, stripUndefined({ effectId: args.effectId, from: args.from, to: args.to })));
        const got = await tools.getMoveAnalysis(u, stripUndefined({ id: args.moveId!, from: args.from, to: args.to }));
        const a = got.analysis as (MoveMeasure & { tracks?: unknown }) | null;
        const { characterId: _c, createdAt: _t, events: _e, phases: _p, ...move } = got.move;
        return json({
          move,
          character: got.character,
          analysis: a ? { ...moveFacts(a), ...(a.tracks ? { tracks: a.tracks } : {}) } : null,
        });
      }),
  );

  server.registerTool(
    'get_stage_options',
    {
      title: 'Read what the stage can show',
      description:
        'The preview stage of an effect: who stands where and what they do while the effect plays. Answers the roles ' +
        '(strike, cast, shot, hit, area, buff) with what each shows, the characters (default:fighter, ' +
        'default:target, none, and the project\'s own as asset:<id>) with their animations and event times ' +
        '(windup, contact, release, recover), the backdrops, the anchors layers can sit on (anchor on a layer: ' +
        'weapon_tip, hand_r, chest, ground, target:chest ...), and what the effect shows now and why. Read it before ' +
        'set_stage.',
      inputSchema: z.strictObject({ effectId }),
      annotations: readOnly,
    },
    (args) => run(async (u) => json(await tools.getStageOptions(u, { effectId: args.effectId }))),
  );

  server.registerTool(
    'set_stage',
    {
      title: 'Change the stage of an effect',
      description:
        'Sets the role and the stage of the newest version and saves the result as a new version. Fields left out ' +
        'stay; null goes back to Automatic (the role decides). performer/target: {character, animation, start, speed, ' +
        'position, facing, pull, motions}; animations must be ones the character has (get_stage_options). motions: ' +
        'what the effect does to the body, in order, each {type, start, end, ...}: knockback, lift, spin, slam, ' +
        'freeze, scale, sink, drag (along a curve), shake (their fields: get_playbook; back = seconds to return after end, a lift comes down only with back). ' +
        'The role puts the target (strike, shot, area, hit) or the performer (cast, buff) at the centre of the game camera: an effect on the target takes area or shot. backdrop: meadow, dark, neutral, grit (the semi-real ' +
        'look\'s dark stone ground, lit by the effect) or calm (the anime look\'s soft light ground). The characters line up with the effect by themselves: the performer\'s contact (or release) ' +
        'happens at impact, so set start only to break that. Returns the new version number and what the stage shows.',
      inputSchema: setStageInput.extend({ effectId, note: z.string().max(500).optional().describe('Version note') }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const { effectId: eid, ...rest } = args;
        const v = await tools.setStage(u, { effectId: eid, ...rest });
        const e = await tools.getEffect(u, { id: eid });
        const shows = (await tools.getStageOptions(u, { effectId: eid })).current;
        return `${json({ effectId: eid, version: v.number, shows: shows.shows, warnings: shows.warnings })}\n${effectLink(e.projectId, eid)}`;
      }),
  );

  server.registerTool(
    'rename_effect',
    {
      title: 'Rename an effect',
      description: 'Changes the name of an effect. The graph and its versions stay as they are.',
      inputSchema: patchEffectInput.extend({ effectId }),
      annotations: { ...writes, idempotentHint: true },
    },
    (args) =>
      run(async (u) => {
        const e = await tools.updateEffect(u, { id: args.effectId, name: args.name });
        return `${json(effectSummary(e))}\n${effectLink(e.projectId, e.id)}`;
      }),
  );

  server.registerTool(
    'duplicate_effect',
    {
      title: 'Duplicate an effect',
      description:
        'Makes a copy of an effect: its latest version becomes version 1 of "<name> copy", with the same description ' +
        'and references. The AI-made files are not copied, the copy uses the same ones. The original stays as it is.',
      inputSchema: z.strictObject({ effectId }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const { effect: e } = await tools.duplicateEffect(u, { id: args.effectId });
        return `${json(effectSummary(e))}\n${effectLink(e.projectId, e.id)}`;
      }),
  );

  server.registerTool(
    'retarget_effect',
    {
      title: 'Use an effect on another character',
      description:
        'Makes a new effect from an effect\'s latest version, set up on another character\'s move of the same project ' +
        '(moveId from list_moves): anchors carry over by name, impact goes to the new move\'s contact (or release), ' +
        'layer times move with its events (what sat on contact sits on its contact), a weapon_tip trail runs over ' +
        'its fast window, sizes scale with the reach of the two moves. The original stays as it is. warnings names ' +
        'anchors the new character has no bone for.',
      inputSchema: z.strictObject({ effectId, moveId: id('move') }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const { effect: e, version, warnings } = await tools.retargetEffect(u, { id: args.effectId, moveId: args.moveId });
        const g = version.graph as { impact?: number; length?: number; scale?: number };
        const out = { ...effectSummary(e), impact: g.impact ?? null, length: g.length ?? null, scale: g.scale ?? 1, warnings };
        return `${json(out)}\n${effectLink(e.projectId, e.id)}`;
      }),
  );

  server.registerTool(
    'delete_effect',
    {
      title: 'Delete an effect',
      description:
        'Deletes an effect with all its versions; it no longer shows in the project. Only do this when the user asked ' +
        'for it.',
      inputSchema: z.strictObject({ effectId }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    (args) =>
      run(async (u) => {
        const e = await tools.getEffect(u, { id: args.effectId });
        await tools.deleteEffect(u, { id: e.id });
        return `Deleted the effect "${e.name}".\n${projectLink(e.projectId)}`;
      }),
  );

  // ---------------------------------------------------------------- assets

  server.registerTool(
    'list_assets',
    {
      title: 'List the library',
      description:
        'Lists the files of a project, newest first. origin "user" (default): the references the user collected ' +
        '(pictures, videos, keyframes, generated pictures). origin "ai": what was made for effects (textures, ' +
        'flipbooks, sounds and the pictures they were made from). Filter with kind. Returns id, kind, origin, file ' +
        'name, size and, for generated files, the prompt. Next: get_asset to see one.',
      inputSchema: z.strictObject({
        projectId,
        kind: z.enum(ASSET_KINDS).optional().describe('Only this kind'),
        origin: z.enum(ASSET_ORIGINS).default('user').describe('user: references (default); ai: made for effects'),
      }),
      annotations: readOnly,
    },
    (args) => run(async (u) => json((await tools.listAssets(u, args)).map(assetSummary))),
  );

  const withThumb = async (u: CurrentUser, a: Asset, extra: string): Promise<ContentBlock[]> => {
    const thumb = await tools.readAssetThumbnail(u, { id: a.id });
    const blocks: ContentBlock[] = [{ type: 'text', text: `${json(assetSummary(a))}${extra}` }];
    if (thumb) blocks.unshift({ type: 'image', data: thumb.toString('base64'), mimeType: 'image/webp' });
    return blocks;
  };

  /** 2 to 4 variants of a make tool on one numbered sheet (plan workstream A). */
  const variantsResult = async (
    u: CurrentUser,
    tool: 'make_texture' | 'make_flipbook' | 'edit_texture',
    count: number,
    args: { projectId: string } & Record<string, unknown>,
  ): Promise<ContentBlock[]> => {
    const made = await tools.makeVariants(u, { tool, count, args });
    const list = made.variants.map((v) => {
      const fb = v.asset.meta?.flipbook;
      return { n: v.n, seed: v.seed, id: v.asset.id, texture: `asset:${v.asset.id}`, ...(fb ? { grid: fb.grid, frames: fb.frames } : {}) };
    });
    const first = made.variants[0]!.asset;
    const text =
      `${json({ variants: list, ...(made.stopped ? { stopped: made.stopped } : {}) })}\n` +
      'Pick one by its number on the sheet and put it on a layer with set_layer_texture.\n' +
      (first.effectId ? effectLink(first.projectId, first.effectId) : projectLink(first.projectId));
    return [{ type: 'text', text }, { type: 'image', data: made.sheet.toString('base64'), mimeType: 'image/png' }];
  };

  server.registerTool(
    'get_asset',
    {
      title: 'See a picture or video',
      description:
        'Shows one library item: its 320 px thumbnail (for a video the poster frame) as an image, plus its details.',
      inputSchema: z.strictObject({ assetId: id('asset') }),
      annotations: readOnly,
    },
    (args) => run(async (u) => withThumb(u, await tools.getAsset(u, { id: args.assetId }), '')),
  );

  server.registerTool(
    'generate_image',
    {
      title: 'Generate a reference picture',
      description:
        'Makes one reference picture from a prompt and stores it in the library as kind "generated": something that ' +
        'shows what the user means (use "reference", the prompt as written) or one moment of the effect (use ' +
        '"keyframe", one effect frame on black). For the textures an effect is built from use make_texture instead. ' +
        'model: a picture model id from the app\'s model list (default: the first recommended one). Takes several ' +
        'seconds and costs the user money per picture (a daily limit applies), so make one at a time. Returns the ' +
        'thumbnail and the asset id.',
      inputSchema: generateImageInput
        .pick({ prompt: true, model: true })
        .extend({ projectId, use: z.enum(REFERENCE_IMAGE_USES).default('reference') }),
      annotations: { ...writes, openWorldHint: true },
    },
    (args) =>
      run(async (u) => {
        const { projectId: pid, ...rest } = args;
        const a = await tools.generateImage(u, { projectId: pid, ...rest });
        return withThumb(u, a, `\n${projectLink(a.projectId)}`);
      }),
  );

  // ---------------------------------------------------------------- references and what the AI makes (spec 13)

  server.registerTool(
    'get_effect_references',
    {
      title: 'Read what the user wants for an effect',
      description:
        'The description the user wrote for an effect and the references they attached: pictures (role "style": ' +
        'take the look or colours), videos (role "motion", with the part that matters as startS..endS seconds) and ' +
        'keyframes (role "keyframe", in order, time 0..1 in the effect), each with the user\'s note. Pictures come ' +
        'back as thumbnails (up to 8). Read this before you make or change the effect, and say which references ' +
        'you could not follow.',
      inputSchema: z.strictObject({ effectId }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const refs = await tools.getEffectReferences(u, { effectId: args.effectId });
        const blocks: ContentBlock[] = [
          {
            type: 'text',
            text: json({
              description: refs.description,
              references: refs.references.map((r) => ({
                assetId: r.assetId,
                role: r.role,
                position: r.position,
                ...(r.time !== null ? { time: r.time } : {}),
                ...(r.note ? { note: r.note } : {}),
                ...(r.startS !== null || r.endS !== null ? { startS: r.startS, endS: r.endS } : {}),
                fileName: r.asset.fileName,
                kind: r.asset.kind,
                ...(r.asset.durationS !== null ? { durationS: r.asset.durationS } : {}),
              })),
            }),
          },
        ];
        for (const r of refs.references.filter((x) => x.asset.hasThumb).slice(0, 8)) {
          const thumb = await tools.readAssetThumbnail(u, { id: r.assetId });
          if (thumb) blocks.push({ type: 'image', data: thumb.toString('base64'), mimeType: 'image/webp' });
        }
        return blocks;
      }),
  );

  server.registerTool(
    'list_effect_assets',
    {
      title: 'List what was made for an effect',
      description:
        'The textures, flipbooks and sounds made for an effect (and anything else its latest version uses as a ' +
        'texture), with the layers that use each (usedBy: layer numbers), how many effects use it (usedByEffects), ' +
        'and its description and tags. To look for assets made for other effects, use find_assets.',
      inputSchema: z.strictObject({ effectId }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const made = await tools.listEffectAssets(u, { effectId: args.effectId });
        return json(made.assets.map((a) => ({ ...assetSummary(a), usedBy: made.usedBy[a.id] ?? [], usedByEffects: a.useCount })));
      }),
  );

  server.registerTool(
    'make_texture',
    {
      title: 'Make a texture',
      description:
        'Makes an engine texture (greyscale ramp value + alpha; the effect\'s palette colours it) for an effect. ' +
        'Either from a prompt (a picture is generated in the form the kind needs, then converted; costs one picture) ' +
        'or from a stored picture (sourceAssetId, for example a user reference whose shape fits; no cost). Kinds: ' +
        `${kindList(TEXTURE_KIND_LABELS)}. With variants (2 to 4, prompt only) you get that many with the seeds ` +
        'seed, seed + 1, ... on one numbered sheet and pick (each costs one picture). ' +
        'Prompts work best as one element made only of light or paint, no ' +
        'background objects ("a jagged ice shard, no rock, no ground"). Returns the texture asset; put it on a layer ' +
        'with set_layer_texture. First look with find_assets whether the project already has one that fits. ' +
        'From a prompt it first looks in the shared library (what other users shared): a close match is copied instead ' +
        'of generating a picture, and the answer says it was reused and what that saved (pass fresh: true to skip this). ' +
        'Who makes the picture (imageSource, default auto): first you, the connected AI, when you can make pictures ' +
        '(the studio asks you over MCP sampling; it checked once with a tiny test picture), then the user\'s image key ' +
        '(fal), then a free drawing made here (a simple shape, no cost). Claude can see pictures but not make them, so ' +
        'with Claude it is the image key or the free drawing. If you have an image tool of your own that sampling does ' +
        'not reach, paint it yourself with get_texture_brief and bring it in with import_image instead. The answer says ' +
        'which way was used (imageSource); the open studio shows the picture as it arrives. ' +
        `description and tags are required: ${ASSET_INFO_HELP}.`,
      inputSchema: z.strictObject({ projectId, effectId: effectIdOpt, ...makeTextureInput.shape, variants: variantsField }),
      annotations: { ...writes, openWorldHint: true },
    },
    (args) =>
      run(async (u) => {
        const { variants, ...one } = args;
        if (variants) return variantsResult(u, 'make_texture', variants, stripUndefined(one));
        const { reuse, notes, ...a } = await tools.makeTexture(u, stripUndefined(one));
        const link = a.effectId ? `\n${effectLink(a.projectId, a.effectId)}` : `\n${projectLink(a.projectId)}`;
        const source = a.madeFrom?.imageSource ? `\n${json({ imageSource: a.madeFrom.imageSource, ...(a.madeFrom.client ? { client: a.madeFrom.client } : {}) })}` : '';
        return withThumb(u, a, `${reuse ? `\n${reuse.message}\n${json({ reused: reuse })}` : ''}${source}${notes?.length ? `\n${notes.join(' ')}` : ''}${link}`);
      }),
  );

  server.registerTool(
    'make_flipbook',
    {
      title: 'Make a flipbook',
      description:
        'Makes an animated flipbook (8 x 8 frame sheet) for an effect, from one of two sources. ' +
        'source "render3d": animated 3D shapes rendered in Blender, for volumetric bodies that must look solid and ' +
        'stay consistent from frame to frame (explosions, smoke, dust, pillars). No picture is generated and it costs ' +
        `nothing. Kinds: ${Object.entries(FLIPBOOK_3D_KIND_LABELS).map(([k, v]) => `${k} (${v.toLowerCase()})`).join(', ')}. ` +
        'seed changes the layout of the lumps; params shapes the look (lumps, spread, heat, breakup, rise and more: ' +
        'describe_flipbook_kinds lists every parameter with its default, range and effect). Takes 10 to 60 seconds. ' +
        'source "paint" (default): for hand-drawn bursts, splashes and magic shapes; from a prompt (the model draws ' +
        'the frames as a grid with mode "sheet", or one still that is animated in code with mode "animate"; costs ' +
        'one picture) or from a stored picture (imageAssetId; a drawn grid, or a still with mode "animate"). Kinds: ' +
        `${Object.entries(FLIPBOOK_KIND_LABELS).map(([k, v]) => `${k} (${v.toLowerCase()})`).join(', ')}. ` +
        'variants (2 to 4) makes that many with the seeds seed, seed + 1, ... and answers one numbered sheet to pick ' +
        'from (free with render3d). Still shapes are textures, not flipbooks. ' +
        'paint from a prompt: who makes the picture is chosen as for make_texture (imageSource: auto = you when you can ' +
        'make pictures, then the image key, then a free drawing animated in code). ' +
        'Returns the flipbook asset (texture name "asset:<id>", grid, ' +
        'frames; render3d also anchor and ground); put it on a layer with set_layer_texture. First look with ' +
        'find_assets whether the project already has one that fits. ' +
        `description and tags are required: ${ASSET_INFO_HELP}.`,
      inputSchema: z.strictObject({
        projectId,
        effectId: effectIdOpt,
        ...assetInfoShape,
        source: z.enum(FLIPBOOK_SOURCES).default('paint').describe('render3d: rendered 3D shapes; paint: from a picture'),
        prompt: z.string().trim().max(2000).optional().describe('paint: what happens in the animation. Send this or imageAssetId'),
        imageAssetId: z.string().optional().describe('paint: a stored picture to make the flipbook from'),
        kind: z
          .enum([...new Set([...FLIPBOOK_KINDS, ...FLIPBOOK_3D_KINDS])] as [string, ...string[]])
          .default('burst')
          .describe(`paint: ${FLIPBOOK_KINDS.join(', ')}. render3d: ${FLIPBOOK_3D_KINDS.join(', ')}`),
        mode: z.enum(FLIPBOOK_MODES).optional().describe('paint only: sheet (default) or animate'),
        model: z.string().optional().describe('paint, prompt only: a picture model id'),
        fresh: z.boolean().optional().describe('paint, prompt only: true to draw a new one even if the shared library has a close match'),
        imageSource: z
          .enum(IMAGE_SOURCE_CHOICES)
          .optional()
          .describe('paint, prompt only: who makes the picture. auto (default): you when you can make pictures, else the image key (fal, Gemini or OpenAI), else a free local drawing'),
        layout: z.string().optional().describe('paint, prompt only: the grid the model is asked to draw, COLSxROWS, default 4x4'),
        grid: z.string().optional().describe('paint, imageAssetId only: the picture\'s grid when detection gets it wrong'),
        seed: z.number().int().min(0).max(99999).default(1),
        params: z
          .record(z.string(), z.number())
          .optional()
          .describe('render3d: look parameters overriding the kind\'s defaults, e.g. {"lumps": 12, "heat": 0.3}'),
        frames: z.number().int().min(1).max(10000).optional().describe('render3d: frames rendered (default 64)'),
        cell: z.number().int().min(16).max(512).optional().describe('render3d: cell size in px (default 256)'),
        name: z.string().optional().describe('render3d: file name of the sheet'),
        variants: variantsField,
      }),
      annotations: { ...writes, openWorldHint: true },
    },
    (args) =>
      run(async (u) => {
        const { source, prompt, imageAssetId, model, fresh, layout, grid, params, frames, cell, name, mode, variants, imageSource, ...common } = args;
        if (variants) {
          const input =
            source === 'render3d'
              ? { ...common, source, params, frames, cell }
              : imageAssetId !== undefined
                ? { ...common, mode: mode ?? 'sheet', imageAssetId, grid }
                : { ...common, mode: mode ?? 'sheet', prompt: prompt ?? '', model, layout, imageSource };
          return variantsResult(u, 'make_flipbook', variants, stripUndefined(input));
        }
        let a: Asset;
        let reuse: ReuseInfo | undefined;
        let notes: string[] = [];
        if (source === 'render3d') {
          const made = await tools.makeFlipbook(u, stripUndefined({ ...common, source, params, frames, cell, name }), { wait: true });
          a = made.asset!;
        } else {
          const paint = { ...common, mode: mode ?? 'sheet' };
          const input =
            imageAssetId !== undefined ? { ...paint, imageAssetId, grid } : { ...paint, prompt: prompt ?? '', model, layout, fresh, imageSource };
          const { reuse: r, notes: n, ...made } = await tools.createFlipbook(u, stripUndefined(input));
          a = made;
          reuse = r;
          notes = n ?? [];
        }
        const fb = a.meta?.flipbook;
        const said =
          (reuse ? `\n${reuse.message}\n${json({ reused: reuse })}` : '') +
          (a.madeFrom?.imageSource ? `\n${json({ imageSource: a.madeFrom.imageSource, ...(a.madeFrom.client ? { client: a.madeFrom.client } : {}) })}` : '') +
          (notes.length ? `\n${notes.join(' ')}` : '');
        const facts =
          said +
          (fb
            ? `\n${json({ texture: `asset:${a.id}`, grid: fb.grid, frames: fb.frames, ...(fb.source === 'render3d' ? { anchor: fb.anchor, ground: fb.ground } : {}) })}`
            : '');
        return withThumb(u, a, `${facts}\n${a.effectId ? effectLink(a.projectId, a.effectId) : projectLink(a.projectId)}`);
      }),
  );

  const imports: ImportPolicy = opts.imports ?? { paths: false, urls: true };
  server.registerTool(
    'get_texture_brief',
    {
      title: 'How to paint a texture with your own image model',
      description:
        'The exact form a picture must have so the app turns it into a good engine texture or flipbook, for any image ' +
        'model you can use yourself (your own image tool, a local model, a picture drawn in code): canvas size and ' +
        'aspect, the flat background colour and why, greyscale rules, what the one element must look like, what to ' +
        'avoid, the grid for flipbook sheets, what it converts to, a prompt_template ({subject} or {story}) and an ' +
        'example; with subject the filled prompt. Then make the picture and bring it in with import_image ' +
        '(textureKind or flipbookKind converts it in the same call). Use this when you can make pictures yourself ' +
        '(an image tool of your own); Claude can see pictures but not make them, so with Claude use make_texture, ' +
        'which uses the image key or draws one for free. Pass effectId (and projectId) so the open studio shows that ' +
        'you are painting. Costs nothing. Kinds: ' +
        `${kindList(TEXTURE_KIND_LABELS)}; paint flipbooks: ${Object.entries(FLIPBOOK_KIND_LABELS).map(([k, v]) => `${k} (${v.toLowerCase()})`).join(', ')}.`,
      inputSchema: z.strictObject({ ...textureBriefInput.shape, projectId: projectId.optional(), effectId: effectIdOpt }),
      annotations: readOnly,
    },
    (args) => run(async (u) => json(await tools.getTextureBrief(u, stripUndefined(args)))),
  );

  server.registerTool(
    'import_image',
    {
      title: 'Bring in a picture from your own image model',
      description:
        'Stores a PNG, JPEG or WebP you made with your own image model (or drew in code) in the project, for an ' +
        'effect, so make_texture (sourceAssetId) or make_flipbook (imageAssetId) can turn it into an engine asset at no ' +
        'cost. Exactly one source: base64 (works everywhere), url (public https only, up to 25 MB)' +
        (imports.paths ? ', or path (an absolute path or ~/... on this computer)' : '; path is off on this server') +
        '. With textureKind or flipbookKind it is converted in the same call (then description and tags are ' +
        'required). Paint it in the form get_texture_brief gives for the kind: one greyscale element on flat black (or ' +
        'magenta for smoke, opaque and decal), nothing touching the borders. prompt and model are kept with the ' +
        'picture. The same file twice answers the stored one (created: false). The open studio shows it at once, ' +
        'marked as made by you over MCP. Look at the result before using it.',
      inputSchema: z.strictObject({ projectId, effectId: effectIdOpt, ...importImageInput.shape }),
      annotations: { ...writes, openWorldHint: true },
    },
    (args) =>
      run(async (u) => {
        const made = await tools.importImage(u, stripUndefined(args), imports);
        const shown = made.texture ?? made.flipbook ?? made.picture;
        const fb = made.flipbook?.meta?.flipbook;
        const head = {
          picture: assetSummary(made.picture),
          created: made.created,
          ...(made.texture ? { texture: assetSummary(made.texture), use: `asset:${made.texture.id}` } : {}),
          ...(made.flipbook ? { flipbook: assetSummary(made.flipbook), use: `asset:${made.flipbook.id}`, grid: fb?.grid, frames: fb?.frames } : {}),
        };
        const next = made.texture || made.flipbook
          ? 'Next: look at it with view_asset, then put it on a layer with set_layer_texture.'
          : `Next: make_texture with sourceAssetId "${made.picture.id}" or make_flipbook with imageAssetId "${made.picture.id}".`;
        const link = shown.effectId ? effectLink(shown.projectId, shown.effectId) : projectLink(shown.projectId);
        const blocks: ContentBlock[] = [{ type: 'text', text: `${json(head)}\n${next}\n${link}` }];
        const thumb = await tools.readAssetThumbnail(u, { id: shown.id });
        if (thumb) blocks.push({ type: 'image', data: thumb.toString('base64'), mimeType: 'image/webp' });
        return blocks;
      }),
  );

  server.registerTool(
    'edit_texture',
    {
      title: 'Edit a texture',
      description:
        'A new texture from a texture of the project (asset id) or the library (lib_ name); the original stays. ' +
        `edits are free local changes applied in order: ${TEXTURE_EDIT_OPS.join(', ')}. Use them for "thinner", ` +
        '"softer", "more broken up" (erode), "wobblier" (warp), "fill the canvas" (crop), "repeat without seams" ' +
        '(tileable), "make this strip a ring" (polar). prompt (paid, one picture, default fal-ai/nano-banana/edit with a fal key, ' +
        'else the first Gemini or OpenAI picture model; or name one, e.g. gemini-api/<model>) asks an image edit model to repaint it first, for changes only painting can make ("same ' +
        'flame but more wisps", "add cracks"); the result is converted in the texture\'s kind, then the edits run. ' +
        'variants (2 to 4) gives that many with the seeds seed, seed + 1, ... (warp and erode change; a prompt asks ' +
        'for another variation each time) on one numbered sheet. Flipbooks are not edited here. Returns the new texture with a thumbnail; put it on a layer with ' +
        `set_layer_texture. description and tags are required: ${ASSET_INFO_HELP}.`,
      inputSchema: z.strictObject({ projectId, effectId: effectIdOpt, ...editTextureInput.shape, variants: variantsField }),
      annotations: { ...writes, openWorldHint: true },
    },
    (args) =>
      run(async (u) => {
        const { variants, ...one } = args;
        if (variants) return variantsResult(u, 'edit_texture', variants, stripUndefined(one));
        const a = await tools.editTexture(u, stripUndefined(one));
        return withThumb(u, a, `\n${json({ texture: `asset:${a.id}` })}\n${a.effectId ? effectLink(a.projectId, a.effectId) : projectLink(a.projectId)}`);
      }),
  );

  server.registerTool(
    'find_assets',
    {
      title: 'Find AI assets in the project',
      description:
        'Finds the textures, flipbooks and sounds the AI made for any effect of a project, newest first, so one can ' +
        'be used again instead of making (and paying for) a new one. query matches words and word beginnings in the ' +
        'description, tags and prompt; tags keeps assets that have all of them; kind is texture, flipbook or sound. ' +
        'Each result has the texture name to use ("asset:<id>"), size or length, grid and frames (flipbooks), ' +
        'description, tags, how many effects use it and a thumbnail path. Look at a candidate with view_asset, then ' +
        'put it on a layer with set_layer_texture. Make a new one only when nothing fits or the references ask for a ' +
        'specific look. Stock textures of the style pack stay available as before. After the project\'s own assets come ' +
        'entries of the bundled library (library: true): textures and flipbooks that ship with the app, free, made for ' +
        'the realistic or the stylized pack (styles; filter with style), used by their plain name (texture "lib_..."). ' +
        'source "library" lists only those, "project" only the project\'s. When a query is given, entries other users ' +
        'shared come last (global: true, id "global:<uuid>", similarity to your words, free; source "global" lists only ' +
        'those): look at one with view_asset and copy a fitting one into the project with use_shared_asset.',
      inputSchema: z.strictObject({ projectId, ...findAssetsInput.shape }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const { projectId: pid, ...rest } = args;
        const found = await tools.findAssets(u, { projectId: pid, ...stripUndefined(rest) });
        return json(found.map((a) => ({ ...a, thumb: a.thumb ? `${app}${a.thumb}` : null })));
      }),
  );

  server.registerTool(
    'use_shared_asset',
    {
      title: 'Use a shared asset',
      description:
        'Copies a texture or flipbook other users shared (find_assets, global: true, id "global:<uuid>") into the project ' +
        'for an effect and returns it as an asset of the project (texture name "asset:<id>"), free: no picture is ' +
        'generated, and what that saved is booked. Look at it with view_asset first, then put it on a layer with ' +
        'set_layer_texture.',
      inputSchema: z.strictObject({ projectId, effectId: effectIdOpt, ...useSharedAssetInput.shape }),
      annotations: { ...writes },
    },
    (args) =>
      run(async (u) => {
        const made = await tools.useSharedAsset(u, stripUndefined(args));
        const a = made.asset;
        return withThumb(u, a, `\n${made.reuse.message}\n${json({ reused: made.reuse, texture: `asset:${a.id}` })}${a.effectId ? `\n${effectLink(a.projectId, a.effectId)}` : `\n${projectLink(a.projectId)}`}`);
      }),
  );

  server.registerTool(
    'view_asset',
    {
      title: 'Look at an AI asset',
      description:
        'Shows an AI asset (texture, flipbook or sound made for an effect of the project): a texture as its picture on ' +
        'a dark plate, a flipbook as a contact sheet of 8 frames spread over the animation, numbered. Use it to judge ' +
        'whether a find_assets result fits before you use it. Makes nothing and costs nothing. Sounds have no picture. ' +
        'A library entry is shown by its name (assetId "lib_..."), a shared one by its id ("global:<uuid>").',
      inputSchema: z.strictObject({ assetId: z.string().describe('The asset id (a UUID from an earlier result), or a library entry\'s name (lib_...)') }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const seen = await tools.viewAsset(u, { assetId: args.assetId });
        const blocks: ContentBlock[] = [{ type: 'text', text: json({ ...seen.asset, usedBy: seen.users.map((x) => x.effectName) }) }];
        if (seen.image) blocks.push({ type: 'image', data: seen.image.toString('base64'), mimeType: 'image/png' });
        return blocks;
      }),
  );

  /** A refusal of a make tool (spec 92d): the reasons as the tool's answer, so the caller can fix them. */
  const refusedOr = async (fn: () => Promise<ContentBlock[] | string>): Promise<ContentBlock[] | string> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'make_refused') {
        return json({ made: false, why: err.message, errors: err.details ?? [] });
      }
      throw err;
    }
  };

  server.registerTool(
    'make_shader',
    {
      title: 'Write shader code',
      description:
        'Makes a custom shader snippet for an effect: any procedural look a texture cannot give (glyph and rune rings, ' +
        'energy swirls, caustics, hex shields, cel-shaded fire, scrolling patterns). The snippet is one function ' +
        'vec4 fx_code(vec2 uv, float time, float life, vec4 color, vec4 p) (helpers above it are fine) returning colour ' +
        'and alpha: uv 0..1 over the surface, time in seconds, life 0..1, color = the material stack\'s result, p = the ' +
        'layer\'s a, b, c, d. It may call GLSL maths and fx_ramp(v) (palette colour), fx_noise(uv), fx_noise2(uv), ' +
        'fx_tex(uv) (the layer\'s texture), fx_hash(q), fx_polar(uv); loops need literal bounds (at most 64). It is ' +
        'checked, compiled in the engine and drawn at life 0.15, 0.5 and 0.85 (mix above, add below): the answer is the ' +
        'preview or the compile errors. Free. Use it as "asset:<id>" in a shader layer\'s code or in a material\'s ' +
        'code.shader (mesh, sprite-like and ribbon layers). Library snippets to start from: lib_code_glyph_ring, ' +
        'lib_code_energy_swirl, lib_code_caustics, lib_code_hex_shield, lib_code_cel_fire. docs/shader-code.md has more. ' +
        `description and tags are required: ${ASSET_INFO_HELP}.`,
      inputSchema: z.strictObject({ projectId, effectId: effectIdOpt, ...assetInfoShape, ...makeShaderInput.shape }),
      annotations: writes,
    },
    (args) =>
      run(async (u) =>
        refusedOr(async () => {
          const { cost, ...a } = await tools.makeShader(u, stripUndefined(args));
          return withThumb(u, a, `\n${json({ code: `asset:${a.id}`, cost })}\n${a.effectId ? effectLink(a.projectId, a.effectId) : projectLink(a.projectId)}`);
        }),
      ),
  );

  server.registerTool(
    'make_mesh',
    {
      title: 'Build a mesh',
      description:
        'Builds a mesh for an effect from a recipe and stores it as .glb: parts (sphere, box, cylinder, cone, torus, ' +
        'capsule, rock; lathe of a [radius, y] profile; sweep of a section along a spine, with radius_to, radius_curve ' +
        'and twist; extrude of an outline with scale_back), each placed with at, rotate (degrees) and scale and joined ' +
        'to the parts before it with op union, subtract or intersect; deform steps (displace with noise, ridged or ' +
        'cells; twist; taper; bend; scale); fracture into 2 to 24 Voronoi pieces; shading smooth or flat; size (the ' +
        'largest side, metres) and origin center or bottom. The answer has a preview from four sides, triangles and ' +
        'pieces. Free. Use it as "asset:<id>" in a mesh layer\'s glb (horns, blades, crystals, shells, tentacles, rune ' +
        'plates) or a debris layer\'s glb (a fractured recipe throws its pieces as the chunks). ' +
        `description and tags are required: ${ASSET_INFO_HELP}.`,
      inputSchema: z.strictObject({ projectId, effectId: effectIdOpt, ...assetInfoShape, ...makeMeshInput.shape }),
      annotations: writes,
    },
    (args) =>
      run(async (u) =>
        refusedOr(async () => {
          const a = await tools.makeMesh(u, stripUndefined(args));
          const m = a.meta?.mesh;
          return withThumb(u, a, `\n${json({ glb: `asset:${a.id}`, ...(m ? { triangles: m.triangles, pieces: m.pieces, size: m.size } : {}) })}\n${a.effectId ? effectLink(a.projectId, a.effectId) : projectLink(a.projectId)}`);
        }),
      ),
  );

  server.registerTool(
    'make_sim_flipbook',
    {
      title: 'Simulate a flipbook',
      description:
        `Simulates a flipbook on this server (free, seconds to a minute): kind ${SIM_KINDS.join(', ')}; style ` +
        'realistic (soft lit volume) or toon (banded tones, dark outline); params override the simulation\'s defaults ' +
        '(describe_sim_kinds lists every parameter with its range). The 8 x 8 sheet comes with motion-vector and normal ' +
        'sheets: a sprite with motion > 0 plays it smooth, smoke with normal_map lights it. Prefer it over render3d for ' +
        'anything that should flow (rolling fireballs, curling smoke, wisps, water). Returns the flipbook asset ' +
        '("asset:<id>") and a strip of frames. ' +
        `description and tags are required: ${ASSET_INFO_HELP}.`,
      inputSchema: z.strictObject({ projectId, effectId: effectIdOpt, ...assetInfoShape, ...makeSimFlipbookInput.shape }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const a = await tools.makeSimFlipbook(u, stripUndefined(args));
        const fb = a.meta?.flipbook;
        return withThumb(u, a, `\n${json({ texture: `asset:${a.id}`, grid: fb?.grid, frames: fb?.frames, companions: fb?.companions ?? [] })}\n${a.effectId ? effectLink(a.projectId, a.effectId) : projectLink(a.projectId)}`);
      }),
  );

  server.registerTool(
    'describe_sim_kinds',
    {
      title: 'Describe the simulated flipbook kinds',
      description: 'The kinds and styles of make_sim_flipbook and every simulation parameter with its range and what it does.',
      inputSchema: z.strictObject({}),
      annotations: readOnly,
    },
    () => run(async (u) => json(await tools.describeSims(u))),
  );

  server.registerTool(
    'measure_perf',
    {
      title: 'Measure what an effect costs',
      description:
        'Plays a version of an effect (default the latest) in the engine at 1280 x 720, frame by frame, and checks it ' +
        'against the budget of its style and class (stylized mobile strict, anime medium, semi-real low per effect; ' +
        'hero effects get more): particles alive (CPU-posed and GPU), draw calls, overdraw and shader fill in screens, ' +
        'script time per layer, lights. Answers the verdict, what is over, advice per costly layer (for example gpu ' +
        '"on" for dense sparks) and the costliest layers. web: true also plays it in the web player (slow on the ' +
        'server). Free. finish_effect measures too and holds an effect that is over budget once.',
      inputSchema: z.strictObject({
        effectId,
        version: z.number().int().min(1).optional().describe('The version number (default the latest)'),
        web: z.boolean().optional().describe('Also measure the web player\'s frame time'),
      }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const v = await tools.getVersion(u, { effectId: args.effectId, number: args.version ?? 'latest' });
        const { answer } = await tools.measurePerf(u, { graph: v.graph as FxGraph, web: args.web });
        return json({ version: v.number, ...answer });
      }),
  );

  server.registerTool(
    'measure_space',
    {
      title: 'Measure an effect in 3D from every camera',
      description:
        'The numbers to iterate on, free and without a picture: plays a version of an effect (default the latest) in the ' +
        'engine and measures it in 3D. For the whole effect: when it is on stage, its extent in metres, its box at the ' +
        'impact, and per named camera (game, three_quarter, side, front, top, iso) the most of the screen it covers and ' +
        'how much of it is inside the frame. Per layer: when it is on and biggest, its size and centre then (metres; y up, ' +
        'floor 0, x along the attack line), its height over its life, how far it travels, its distance from the target, ' +
        'whether it faces every camera or is a flat card, its screen share per camera and the cameras it thins to a line ' +
        'from. Checks name what reads from one side only. fromVersion: the same numbers for that version beside them ' +
        '(vsStart), to judge a change against the version it started from. Needs GODOT_PATH. Free.',
      inputSchema: z.strictObject({
        effectId,
        version: z.number().int().min(1).optional().describe('The version number (default the latest)'),
        fromVersion: z.number().int().min(1).optional().describe('A version to compare with, e.g. the one a change started from'),
      }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const v = await tools.getVersion(u, { effectId: args.effectId, number: args.version ?? 'latest' });
        const now = await tools.measureSpace(u, { graph: v.graph as FxGraph });
        const before =
          args.fromVersion && args.fromVersion !== v.number
            ? await tools.measureSpace(u, { graph: (await tools.getVersion(u, { effectId: args.effectId, number: args.fromVersion })).graph as FxGraph })
            : null;
        return json({ version: v.number, ...(before ? { fromVersion: args.fromVersion } : {}), ...tools.spaceAnswer(now, before) });
      }),
  );

  /** What check_bar needs for a user: the renderer, the effect's textures and the perf meter. Null without clips. */
  const barDeps = (u: CurrentUser): CheckBarDeps | null =>
    opts.renderer?.clip
      ? {
          renderer: opts.renderer,
          tmpDir: opts.tmpDir ?? tmpdir(),
          writeTextures: (g, dir) => tools.writeEffectTextures(u, { graph: g, dir }),
          measurePerf: async (g) => (await tools.measurePerf(u, { graph: g })).report,
          barFile: tools.barOverrideFile(),
        }
      : null;

  server.registerTool(
    'check_bar',
    {
      title: 'Check an effect against the bar of its style',
      description:
        "Scores a version of an effect (default the latest) by its look's rubric (spec 92e: anime, a polished " +
        'cel-shaded fantasy action game; semi-real, a dark isometric action RPG; stylized, a bright mobile strategy ' +
        'game), each criterion 0 to 10 with what to change: shape language, palette, timing, density, readability from ' +
        "the look's main camera (three_quarter, iso or game) and the perf budget. Shows the effect side by side with the " +
        "look's three north stars (the best effects of that style) at the same beats from the main camera, with the gap " +
        'per criterion. At the bar: 7.5 or more with no criterion under 5; any criterion under 4 is below the bar. Use it once the effect stands and its timing ' +
        'passes, close the biggest gaps, and check again; finish_effect holds an effect below the bar back once. 40 to 90 ' +
        'seconds. Needs GODOT_PATH. Free.',
      inputSchema: z.strictObject({
        effectId,
        version: z.number().int().min(1).optional().describe('The version number (default the latest)'),
      }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const d = barDeps(u);
        if (!d) throw new ApiError(503, 'render_unavailable', 'Rendering is not set up on this server: GODOT_PATH must point at Godot 4.7.');
        const v = await tools.getVersion(u, { effectId: args.effectId, number: args.version ?? 'latest' });
        const r = await checkBar(d, v.graph as FxGraph, { label: `version ${v.number}` });
        const blocks: ContentBlock[] = [{ type: 'text', text: json({ version: v.number, ...r.answer }) }];
        if (r.sheet) blocks.push({ type: 'image', data: r.sheet.toString('base64'), mimeType: 'image/jpeg' });
        return blocks;
      }),
  );

  server.registerTool(
    'look_check',
    {
      title: 'Answer the look check',
      description:
        'The look check (spec 96b): finish_effect shows the effect from the main camera and the second view of its look, ' +
        'next to the north stars of the look, with fixed questions (does the main body read as its material from the main ' +
        'camera, is it at least as big as the north stars, does the prop do its action on screen). Answer each with yes ' +
        'or no and what you see; be honest: the answers are kept with the effect to calibrate the rubric. A "no" sends it ' +
        'back for another round; after two rounds of no finish_effect saves and the note says what does not read. Free.',
      inputSchema: z.strictObject({ effectId, answers: lookAnswersSchema }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const latest = await tools.getVersion(u, { effectId: args.effectId, number: 'latest' });
        const graph = latest.graph as FxGraph;
        const questions = lookQuestions(graph);
        const r = judgeAnswers(questions, args.answers);
        const noSoFar = r.ok && r.no.length ? LOOK.countNo(args.effectId, u.id) : 0;
        const reply = lookCheckReply(r, { noSoFar, update: 'update_effect_layers', finish: 'finish_effect' });
        if (!r.ok) return json({ recorded: false, questions, answer: reply.text });
        LOOK.answer(graph, args.effectId, questions, args.answers, reply.passed, u.id);
        const bar = recentBar(graph);
        await recordLookCheck(tools.lookCheckDir(), {
          effectId: args.effectId,
          version: null,
          graph: graphKey(graph),
          look: lookOf(graph.style_pack),
          questions,
          answers: args.answers,
          passed: !r.no.length,
          bar: bar ? { score: bar.score, verdict: bar.verdict } : null,
          client: 'mcp',
          at: new Date().toISOString(),
        }).catch(() => undefined);
        return json({ recorded: true, readsByEye: !r.no.length, canSave: reply.passed, answer: reply.text });
      }),
  );

  server.registerTool(
    'describe_flipbook_kinds',
    {
      title: 'Describe the 3D flipbook kinds',
      description:
        'The kinds of make_flipbook with source "render3d" and every look parameter: its default per kind, its range ' +
        'and one sentence on what it does to the look. Use it to shape a flipbook to a reference instead of taking a ' +
        'kind as it is. available is false (with an install hint) when this server has no Blender.',
      inputSchema: z.strictObject({}),
      annotations: readOnly,
    },
    () => run(async (u) => json(await tools.describeFlipbookKinds(u))),
  );

  server.registerTool(
    'plan_parts',
    {
      title: 'Split a brief into parts and map them to the engine',
      description:
        'The planning step for a brief with more than one thing in it ("tentacles from the ground, water rising in the ' +
        'middle, pulling the enemy in"): splits it into parts and gives for each the layers and features that build it, ' +
        'how well (direct, approximate with what it lacks, or none: the engine cannot), the views that show whether ' +
        'it worked, the parts nothing names (unknown) and what to do next. Call it before you pick a base whenever the ' +
        'brief names more than one thing or anything unusual; then build every part, and name the approximate and ' +
        'impossible ones in the note instead of falling back to the nearest exemplar alone. The shape recipes it ' +
        'names come with their layers and stage motions (recipes); recipes: [names] gives any playbook recipe by name. ' +
        'Reads words only; free.',
      inputSchema: z.strictObject({
        text: z.string().trim().max(4000).optional().describe("The brief in the user's words; default the effect's description"),
        effectId: effectId.optional(),
        recipes: z.array(z.string().trim().max(40)).max(6).optional().describe("Shape recipes (the playbook's list) to get the layers of, by name"),
      }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        let text = args.text ?? '';
        if (!text && args.effectId) {
          const e = await tools.getEffect(u, { id: args.effectId });
          text = `${e.name}. ${e.description}`;
        }
        if (!text.trim() && args.recipes?.length) return json(planParts('', { recipes: args.recipes }));
        if (!text.trim()) throw badRequest('Give the brief as text, an effectId whose description is the brief, or recipes by name.');
        return json(planParts(text, { recipes: args.recipes ?? [] }));
      }),
  );

  server.registerTool(
    'render_frames',
    {
      title: 'Render an effect',
      description:
        'Renders a saved version of an effect in the engine (default the latest; 10 to 40 seconds) and shows it: one ' +
        'image with 8 frames spread over the effect on a dark plate (top row) and a bright plate (second row), each ' +
        "headed by its time, plus the rule scorer's total (0 to 100), grade, metrics and notes. The two plates have no " +
        'characters, so a layer on an anchor (hand_r, weapon_tip, target:chest) sits at the centre of the floor there; ' +
        'the third row (stage, on by default) shows the same times in the preview player with the performer and ' +
        'the target, which is what the user sees. Look at it after every change that matters; the notes say what ' +
        'the scorer punishes (too dark, too bright, washed out, too small). views puts one stage row per camera ' +
        'instead of the one wide stage row (e.g. ["side", "top"]), so the same moments are seen from several angles.',
      inputSchema: z.strictObject({
        effectId,
        versionId: z.number().int().min(1).optional().describe('A version number; default the latest'),
        stage: z.boolean().default(true).describe('Add the row from the preview player with the characters (a few seconds more)'),
        views: viewsField,
      }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const { version, out } = await renderVersion(u, args.effectId, args.versionId, args.stage, args.views);
        const head = {
          effectId: args.effectId,
          version,
          frames: out.times.map((t) => Math.round(t * 100) / 100),
          ...(args.stage && args.views?.length ? { views: uniqueViews(args.views) } : {}),
          score: out.score,
        };
        return [
          { type: 'text', text: json(head) },
          { type: 'image', data: out.sheet.toString('base64'), mimeType: 'image/png' },
        ];
      }),
  );

  server.registerTool(
    'render_clip',
    {
      title: 'Look at an effect in motion and check its timing',
      description:
        'Renders a saved version (default the latest) on the stage of the preview player, with the performer and the ' +
        'target, and shows `frames` evenly spaced moments (default 12) as one strip in time order, four large frames a ' +
        'row, each headed by its time. The camera is three_quarter by default: closer, from the performer\'s side, so ' +
        'both figures read; wide shows the whole stage, effect plays the graph\'s own camera track. A dark set gets ' +
        'auto exposure (exposure says the lift; black stays black). Screen shake is left out of the pictures and listed ' +
        'under shake. The answer also carries timing: facts measured on every frame at 30 fps against the same stage ' +
        'without the effect (onset, the impact frame, frames to the peak, anticipation, hold, fade and its shape, ' +
        'screen coverage and added light over time as curves in percent), and checks of those facts against the ' +
        'impact and the move\'s anticipation phase, the playbook\'s timing rules and the nearest hero exemplar\'s ' +
        'measured timing. Each check is ok, warn, fail or info with one sentence on what to change. Use it as the ' +
        'critic after every change that matters: fix every fail and the warns that the request does not explain, then ' +
        'look again; say in your answer to the user which warns you left and why. from/to (seconds; default the ' +
        'whole effect plus 0.3 s) narrow the strip: impact - 0.1 to impact + 0.4 shows the hit frame by frame (the ' +
        'timing is always of the whole effect). views looks from several cameras in one call: one labelled row per ' +
        'view with the same moments (default 6 with views), the timing still measured from three_quarter. Before ' +
        'you finish, look from at least two views, one of them side, front or top: a card seen edge-on, a ring that ' +
        'reaches less far than it seems or a shape that only stands in one picture plane shows only from another ' +
        'direction. 15 to 60 seconds (about 10 more per extra view). Needs GODOT_PATH.',
      inputSchema: z.strictObject({
        effectId,
        versionId: z.number().int().min(1).optional().describe('A version number; default the latest'),
        frames: z.number().int().min(2).max(24).optional().describe('How many moments (2 to 24; default 12, or 6 with views, at most 8 with views)'),
        from: z.number().min(0).max(30).optional().describe('First moment in seconds; default 0'),
        to: z.number().min(0).max(30).optional().describe('Last moment in seconds; default the length plus 0.3 s'),
        camera: z.enum(['three_quarter', 'wide', 'effect']).default('three_quarter').describe('The strip\'s camera; the timing is always measured from three_quarter'),
        timing: z.boolean().default(true).describe('Measure and check the timing (a few seconds more)'),
        views: viewsField,
      }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const frames = args.views?.length ? Math.min(args.frames ?? 6, 8) : (args.frames ?? 12);
        const look = await lookAt(u, args.effectId, args.versionId ?? 'latest', { ...args, frames });
        return [
          { type: 'text', text: json(look.timing ? { ...look.head, timing: look.timing } : look.head) },
          { type: 'image', data: look.strip.toString('base64'), mimeType: 'image/png' },
        ];
      }),
  );

  server.registerTool(
    'score_render',
    {
      title: 'Score an effect with the judge',
      description:
        "The judge model's two scores of an effect version, each 0 to 1 with an uncertainty: quality (how well made " +
        'it is within its own style) and match (how well it fits what was asked: style, prompt, references). Also the ' +
        "style it got (style pack, checked by the style detector) and the rule scorer's result. Renders the version " +
        'first when it has not been rendered (seconds). available is false on a server without a trained judge; then ' +
        'judge by looking at render_frames yourself; the rule scorer\'s result (rules) still comes back.',
      inputSchema: z.strictObject({
        effectId,
        versionId: z.union([z.string(), z.number().int().min(1)]).optional().describe('A version id or number; default the latest'),
      }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const scored = opts.judge ? await opts.judge.scoreRender(u, stripUndefined(args)) : { available: false as const, reason: 'The judge is not set up on this server.' };
        if (scored.available || !opts.renderer || (typeof args.versionId === 'string' && !/^\d+$/.test(args.versionId))) return json(scored);
        // no judge: the rule scorer still answers, so a caller always gets one score to compare rounds with
        const r = await renderVersion(u, args.effectId, args.versionId);
        const rules = r.out.score ? { total: r.out.score.total, grade: r.out.score.grade, notes: r.out.score.notes } : null;
        return json({ ...scored, version: r.version, rules });
      }),
  );

  server.registerTool(
    'make_sound',
    {
      title: 'Make a sound effect',
      description:
        'Makes a sound effect for an effect from a description (ElevenLabs sound effects, 0.5 to 30 seconds) and ' +
        'stores it as an AI asset. Describe the sound, not the picture: material, attack, tail ("a short icy crack ' +
        'with a glassy ring that fades in half a second"). Costs the user money (a daily limit applies). Needs ' +
        'ELEVENLABS_API_KEY on the server (without one, auto_sound places the free starter library sounds, and ' +
        'import_sound brings in a sound from your own sound model). First look with find_assets whether the project already has a sound that ' +
        `fits. description and tags are required: say what it sounds like (material, attack, tail), never the effect's ` +
        'name, e.g. "short icy crack, glassy ring, fades in half a second", tags crack, ice, glass, short. With cue ' +
        '(from get_sound_cues) the prompt is built from the cue type, the element and your prompt; tag it with the ' +
        'cue type so auto_sound can reuse it. The sound is trimmed to its first transient: place it with set_sounds.',
      inputSchema: makeSoundInput.extend({ projectId, effectId: effectIdOpt }),
      annotations: { ...writes, openWorldHint: true },
    },
    (args) =>
      run(async (u) => {
        const a = await tools.makeSound(u, stripUndefined(args));
        return `${json(assetSummary(a))}\n${a.effectId ? effectLink(a.projectId, a.effectId) : projectLink(a.projectId)}`;
      }),
  );

  server.registerTool(
    'import_sound',
    {
      title: 'Bring in a sound from your own sound model',
      description:
        'Stores a WAV or MP3 you made with your own sound model (or synthesised in code, or found with a licence that ' +
        'allows shipping it) in the project, for an effect, at no cost. Exactly one source: base64 (works ' +
        'everywhere), url (public https only, up to 25 MB)' +
        (imports.paths ? ', or path (an absolute path or ~/... on this computer)' : '; path is off on this server') +
        '. It is trimmed to its first transient and peak-normalised like a made sound. description and tags are ' +
        'required: what it sounds like (material, attack, tail), never the effect\'s name. With cue (a cue type ' +
        'from get_sound_cues) it is tagged with that type, so auto_sound uses it for that cue; or place it yourself ' +
        'with set_sounds as "asset:<id>". One short sound per cue type works best: a single hit, not a sequence.',
      inputSchema: z.strictObject({ projectId, effectId: effectIdOpt, ...importSoundInput.shape }),
      annotations: { ...writes, openWorldHint: true },
    },
    (args) =>
      run(async (u) => {
        const made = await tools.importSound(u, stripUndefined(args), imports);
        const a = made.sound;
        const next = args.cue ? `Next: auto_sound uses it for ${args.cue} cues, or place it with set_sounds.` : 'Next: place it with set_sounds.';
        return `${json({ sound: assetSummary(a), created: made.created, use: `asset:${a.id}` })}\n${next}\n${a.effectId ? effectLink(a.projectId, a.effectId) : projectLink(a.projectId)}`;
      }),
  );

  server.registerTool(
    'get_sound_cues',
    {
      title: 'Get the sound cues of an effect',
      description:
        "The engine's sound cues for the latest version of an effect: when something in the picture wants a sound " +
        '(t in seconds, type such as charge, swing, hit, boom, zap, shatter, s = strength 0 to 1, d = duration). A cue ' +
        "is a suggestion; what plays is the effect's sounds list (also returned; automatic is true while the effect " +
        'has none and plays the cues). Use a cue with make_sound (cue) and place the result with set_sounds.',
      inputSchema: z.strictObject({ effectId }),
      annotations: readOnly,
    },
    (args) => run(async (u) => json(await tools.getSoundCues(u, { effectId: args.effectId }))),
  );

  server.registerTool(
    'set_sounds',
    {
      title: 'Place the sounds of an effect',
      description:
        'Writes the sounds list of an effect and saves a new version. Each entry: asset ("asset:<id>" of a sound ' +
        'from make_sound, import_sound or find_assets, or "lib:<cue type>" for the free starter library sound such as ' +
        'lib:hit, lib:swing, lib:boom), start in seconds (with start_at an event such as impact or contact, as on ' +
        `layers), gain in dB, pitch in semitones, bus (${SOUND_BUSES.join(', ')}). At most ${MAX_SOUNDS} entries; an ` +
        'empty list means silence. Prefer auto_sound unless the user asked for particular sounds or timing.',
      inputSchema: setSoundsInput.extend({ effectId }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const { effectId: eid, ...rest } = args;
        const v = await tools.setSounds(u, { effectId: eid, ...stripUndefined(rest) });
        const e = await tools.getEffect(u, { id: eid });
        return `${json({ effectId: eid, version: v.number, note: v.note })}\n${effectLink(e.projectId, eid)}`;
      }),
  );

  server.registerTool(
    'auto_sound',
    {
      title: 'Give an effect its sound',
      description:
        'Gives an effect its sound in one call: reads the cues and places one sound per cue type: a project sound ' +
        'tagged with that type (yours from import_sound or make_sound), else the free starter library sound for the ' +
        'type (lib:<type>, no key needed), and saves a new version. With generate true it makes new sounds with the sound ' +
        `model instead (needs ELEVENLABS_API_KEY; at most ${AUTO_SOUND_MAX_NEW}, inside budgetUsd, default ` +
        `$${AUTO_SOUND_BUDGET_USD}); the library fills what cannot be made. Returns the sounds, where each came from ` +
        '(project, library, made), what was left out and why, and the cost.',
      inputSchema: autoSoundInput.partial().extend({ effectId }),
      annotations: { ...writes, openWorldHint: true },
    },
    (args) =>
      run(async (u) => {
        const { effectId: eid, ...rest } = args;
        const r = await tools.autoSound(u, { effectId: eid, ...stripUndefined(rest) });
        const e = await tools.getEffect(u, { id: eid });
        const { cues: _cues, version, ...out } = r;
        return `${json({ ...out, version: version.number })}\n${effectLink(e.projectId, eid)}`;
      }),
  );

  server.registerTool(
    'set_layer_texture',
    {
      title: 'Put a texture on a layer',
      description:
        'Puts a texture or flipbook made with make_texture or make_flipbook on a layer of an effect (as ' +
        '"asset:<id>") and saves a new version. sprite and sparks take a list (textures; replaced unless add is ' +
        'true), shape and lightning one texture, projectile head_texture, trail_texture or puff_texture. Returns the ' +
        'new version number. assetId can also name a library entry (lib_..., from find_assets): it goes on the layer by ' +
        'that name, and a library flipbook on a sprite also sets its grid and frames.',
      inputSchema: setLayerTextureInput.extend({ effectId }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const { effectId: eid, ...rest } = args;
        const v = await tools.setLayerTexture(u, { effectId: eid, ...stripUndefined(rest) });
        const e = await tools.getEffect(u, { id: eid });
        return `${json({ effectId: eid, version: v.number, note: v.note })}\n${effectLink(e.projectId, eid)}`;
      }),
  );

  // ---------------------------------------------------------------- the effect agent's own steps (tool parity)
  // The in-app agent's tools each have a twin here (MCP_TWINS in app/api/src/agent/prompt.ts; a test checks it).
  // These are the ones that had none: the playbook, one reference in full, ranking variants and finishing.

  server.registerTool(
    'get_playbook',
    {
      title: 'Read the playbook',
      description:
        'The playbook the effect agent inside the app works by, with this server\'s tool names: every tool and when ' +
        'to use it, the stage, the order of work, what worked (timing, layer counts and colour numbers), the budget of ' +
        'one effect, the rules every effect is judged by, the note and honesty. Read it once before your first effect ' +
        '(the make_effect and change_effect prompts and the pyronudge skill already carry it). parts gives single ' +
        `sections: ${PLAYBOOK_PARTS.join(', ')}. Free.`,
      inputSchema: z.strictObject({
        parts: z.array(z.enum(PLAYBOOK_PARTS)).max(PLAYBOOK_PARTS.length).optional().describe('Only these sections; default all'),
      }),
      annotations: readOnly,
    },
    (args) =>
      run(async () => {
        const text = mcpPlaybook({ engineDir: opts.engineDir, parts: args.parts });
        // what people's fixes taught (spec 94c): only with the whole playbook, and only when a pack has lessons
        const lessons = args.parts?.length ? '' : lessonsText(readLessons(opts.knowledgeDir));
        return lessons ? `${text}\n\n${lessons}` : text;
      }),
  );

  server.registerTool(
    'view_reference',
    {
      title: 'Look at one reference in full',
      description:
        'Shows one reference of an effect in full, by its number from 1 in the order get_effect_references lists ' +
        'them: a picture at full size, a keyframe with its time in the effect, or up to 12 frames from the part of a ' +
        'video the user marked, each with its time. get_effect_references only has small thumbnails and no video ' +
        'frames; look at every reference with this before you plan. Free.',
      inputSchema: z.strictObject({ effectId, number: z.number().int().min(1).describe('The reference number, from 1') }),
      annotations: readOnly,
    },
    (args) =>
      run(async (u) => {
        const seen = await tools.viewReference(u, { effectId: args.effectId, number: args.number });
        return seen.blocks.map((b): ContentBlock => {
          if (b.type === 'image' && b.source.type === 'base64') return { type: 'image', data: b.source.data, mimeType: b.source.media_type };
          return { type: 'text', text: b.type === 'text' ? b.text : '' };
        });
      }),
  );

  server.registerTool(
    'rank_variants',
    {
      title: 'Rank variants with the judge',
      description:
        'Ranks two to four saved versions of an effect as variants: renders each and asks the judge model, match to ' +
        'the request (asked style, description, references) first, then quality within its style. The best becomes ' +
        'the latest version (saved again as the next version when it is not the latest already) and you see its ' +
        `frames. Build the variants from one base with update_effect_layers fromVersion (at most ${MAX_VARIANTS}; one ` +
        'more when the answer allows it). task: what the user asked, when it is not the effect\'s description. Each ' +
        'variant costs one render. Without a trained judge it says so: compare them with render_clip (versionId) ' +
        'yourself and bring the best back with update_effect_layers fromVersion.',
      inputSchema: z.strictObject({
        effectId,
        versions: z.array(z.number().int().min(1)).min(2).max(MAX_VARIANTS + 1).describe('The version numbers of the variants'),
        labels: z.array(z.string().trim().min(1).max(80)).max(MAX_VARIANTS + 1).optional().describe('A few words per variant on what makes it different, in the order of versions'),
        task: z.string().trim().max(2000).optional().describe("The user's request, when it is not the effect's description"),
      }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const versions = [...new Set(args.versions)];
        if (versions.length < 2) throw badRequest('Give at least two different version numbers.');
        const scoreGraph = opts.judge?.scoreGraph;
        if (!scoreGraph) {
          return json({ available: false, reason: 'The judge is not set up on this server. Compare the variants with render_clip (versionId) and bring the best back with update_effect_layers fromVersion.' });
        }
        const scored = [];
        for (const [i, n] of versions.entries()) {
          const v = await tools.getVersion(u, { effectId: args.effectId, number: n });
          const s = await scoreGraph(u, { effectId: args.effectId, graph: v.graph as FxGraph, task: args.task ?? null });
          scored.push({ version: n, label: args.labels?.[args.versions.indexOf(n)] ?? `version ${n}`, graph: v.graph as FxGraph, scores: s, sheet: s?.sheet ?? null, i });
        }
        if (scored.every((v) => v.scores === null)) {
          return json({ available: false, reason: 'The judge has no trained model on this server. Compare the variants with render_clip (versionId) and bring the best back with update_effect_layers fromVersion.' });
        }
        const ranked = rankVariants(scored);
        const best = ranked[0]!;
        const latest = await tools.getVersion(u, { effectId: args.effectId, number: 'latest' });
        let working = latest.number;
        if (best.version !== latest.number) {
          const v = await tools.updateEffectLayers(u, { effectId: args.effectId, fromVersion: best.version, edits: [], note: `Best of variants ${versions.join(', ')}: version ${best.version} (${best.label})`.slice(0, 500) });
          working = v.number;
        }
        const bestMatch = best.scores?.match?.score ?? null;
        const e = await tools.getEffect(u, { id: args.effectId });
        const head = {
          effectId: args.effectId,
          ranking: ranked.map((v) => ({
            version: v.version,
            label: v.label,
            match: v.scores?.match ?? null,
            quality: v.scores?.quality ?? null,
            style: v.scores?.gotStyle ?? null,
            rules: v.scores?.rules ? { total: v.scores.rules.total, grade: v.scores.rules.grade } : null,
          })),
          best: best.version,
          version: working,
          views: 'The judge scored each variant from the game camera only; look at the best from a second direction (render_clip views) before finish_effect.',
          ...(bestMatch !== null && bestMatch < LOW_MATCH && versions.length <= MAX_VARIANTS
            ? { note: `The best fits the request only weakly (match ${bestMatch.toFixed(2)}). You may make one more variant and rank again.` }
            : {}),
        };
        const blocks: ContentBlock[] = [{ type: 'text', text: `${json(head)}\n${effectLink(e.projectId, args.effectId)}` }];
        if (best.sheet) blocks.push({ type: 'text', text: `Frames of version ${best.version}:` }, { type: 'image', data: best.sheet.toString('base64'), mimeType: 'image/png' });
        return blocks;
      }),
  );

  server.registerTool(
    'finish_effect',
    {
      title: 'Finish an effect with a note',
      description:
        'The end of the work on an effect, as the effect agent inside the app ends its run: runs the timing checks on ' +
        'the latest version (the critic) and saves it once more with your note to the user, which shows in the ' +
        "studio's version list. A failing check (a hit off the impact, an effect that pops off at its last frame, " +
        'nothing on screen) holds it back with the report: fix it with update_effect_layers, or call again with force ' +
        'true and say in the note what you left and why. An effect nobody looked at from a second direction (side, ' +
        'front or top, with render_clip or render_frames views) is held back once too: the answer then shows it from ' +
        `${DEFAULT_CHECK_VIEWS.join(', ')}; fix what falls apart there, or call again. An effect that keeps nearly all the layers of the exemplar it started from (a new palette or timing alone) is held back once with the advice to make it its own; one over the perf budget of its style (measure_perf) once with the advice, and one below the bar of its look (check_bar) once with what to fix. Then the look check (spec 96b): the answer shows the effect from the main camera and a second view with fixed questions (does each body read as its material, is it big enough, does each prop do its action); answer them with look_check, and a no sends it back to fix, at most two rounds. The note: two to five short sentences in the language of the ` +
        'user, what you built and what from the references you could not match. Then give the user the link.',
      inputSchema: z.strictObject({
        effectId,
        note: z.string().trim().min(10).max(1500).describe('What you built, and what from the references you could not match'),
        force: z.boolean().optional().describe('Save even though a timing check fails'),
      }),
      annotations: writes,
    },
    (args) =>
      run(async (u) => {
        const latest = await tools.getVersion(u, { effectId: args.effectId, number: 'latest' });
        const graph = latest.graph as FxGraph;
        // too close to its exemplar (spec 93b): nearly an exemplar's layers unchanged is held back once (force saves)
        if (!args.force) {
          const key = perfKey(u.id, graph);
          let close: ReturnType<typeof closenessToExemplars> = null;
          try {
            close = closenessToExemplars(graph);
          } catch {
            close = null; // a failed comparison never blocks the save
          }
          if (close?.tooClose && !CLOSE_HELD.has(key)) {
            CLOSE_HELD.add(key);
            return json({
              saved: false,
              critic: `Not saved yet: ${close.advice} Change it with update_effect_layers, or call finish_effect again (it saves then) and say in the note why it stays this close.`,
              ...closenessAnswer(close),
            });
          }
        }
        let checked: string = 'not checked (rendering is not set up on this server)';
        let warns: unknown[] = [];
        let timingFacts: TimingReport['facts'] | null = null;
        if (opts.renderer?.clip) {
          const base = opts.tmpDir ?? tmpdir();
          await mkdir(base, { recursive: true });
          const dir = await mkdtemp(join(base, 'mcp-finish-'));
          let report: TimingReport | null = null;
          try {
            await tools.writeEffectTextures(u, { graph, dir });
            const ctx = await timingContext(u, args.effectId, graph);
            report = timingReport(await measureMotion(opts.renderer, graph, { texDir: dir }), { ...ctx.context, graph });
          } catch {
            report = null; // a failed probe never blocks the save
          } finally {
            await rm(dir, { recursive: true, force: true });
          }
          if (report) {
            timingFacts = report.facts;
            const fails = report.checks.filter((c) => c.verdict === 'fail');
            warns = report.checks.filter((c) => c.verdict === 'warn');
            if (fails.length && !args.force) {
              return json({
                saved: false,
                critic: `Not saved yet: ${report.verdict} Fix them with update_effect_layers (render_clip shows the frames), or call finish_effect again with force true and say in the note what you left and why.`,
                checks: [...fails, ...warns],
                exemplar: report.exemplar,
              });
            }
            checked = report.verdict;
          } else checked = 'not checked (the timing probe failed)';
          // the second angle: one look from other directions before the effect counts as done (once per graph)
          if (!SEEN.enough(graph, u.id)) {
            const seenBefore = SEEN.get(graph, u.id);
            try {
              const look = await lookAt(u, args.effectId, latest.number, { frames: 5, camera: 'three_quarter', timing: false, views: DEFAULT_CHECK_VIEWS });
              return [
                {
                  type: 'text',
                  text: json({
                    saved: false,
                    critic:
                      `Not saved yet: this version was only looked at from ${seenBefore.length ? seenBefore.join(' and ') : 'no camera'}. ` +
                      `Here it is from ${DEFAULT_CHECK_VIEWS.join(', ')}. Check every part of the plan in every row: flat cards seen edge-on, ` +
                      'ribbons that thin to a line, rings or spreads that reach less far than from the game camera, anything hidden behind a character. ' +
                      'Fix what falls apart with update_effect_layers, or call finish_effect again (it saves then) and say in the note what reads from one side only.',
                    times: look.head.times,
                    views: DEFAULT_CHECK_VIEWS,
                    exposure: look.head.exposure,
                    ...(warns.length ? { warns } : {}),
                  }),
                },
                { type: 'image', data: look.strip.toString('base64'), mimeType: 'image/png' },
              ];
            } catch {
              // a failed look never blocks the save
            }
          }
        }
        // the budget (spec 92d): an effect over its style's budget is held back once (force saves)
        let perf: string = 'not measured (the perf meter is not set up on this server)';
        let perfMeasured: PerfReport | null = null;
        try {
          const { report, answer } = await tools.measurePerf(u, { graph });
          perf = report.verdict;
          perfMeasured = report;
          const key = perfKey(u.id, graph);
          if (report.verdict === 'over' && !args.force && !PERF_HELD.has(key)) {
            PERF_HELD.add(key);
            return json({
              saved: false,
              critic: `Not saved yet: over the ${report.style} budget. ${report.summary} Bring it into budget with update_effect_layers (the advice says how), or call finish_effect again (it saves then) and say in the note what is over and why.`,
              ...answer,
            });
          }
        } catch {
          // a failed measure never blocks the save
        }
        // the bar (spec 92e): an effect below the bar of its look is held back once (force saves)
        let bar: string = opts.renderer?.label === 'stand-in' ? 'not checked (stand-in renderer)' : 'not checked (rendering is not set up on this server)';
        let barScored: { score: number; verdict: string } | null = null;
        const d = barDeps(u);
        // a stand-in renderer draws no look (tests, the e2e run): there is no bar to hold it to
        if (d && d.renderer.label !== 'stand-in') {
          try {
            const { report } = await checkBar(d, graph, { compare: false, timing: timingFacts, perf: perfMeasured });
            bar = report.summary;
            barScored = { score: report.score, verdict: report.verdict };
            const key = perfKey(u.id, graph);
            const fails = report.criteria.filter((c) => c.score !== null && c.score < BAR_FAIL);
            if ((report.verdict === 'below the bar' || fails.length) && !args.force && !BAR_HELD.has(key)) {
              BAR_HELD.add(key);
              return json({
                saved: false,
                critic: `Not saved yet: ${report.summary} Close the biggest gaps (fix, below) with update_effect_layers and look again with check_bar (it shows the north stars of the look side by side), or call finish_effect again (it saves then) and say in the note what is below the bar and why.`,
                score: report.score,
                verdict: report.verdict,
                criteria: Object.fromEntries(report.criteria.map((c) => [c.criterion, c.score])),
                fix: report.fix,
              });
            }
          } catch {
            bar = 'not checked (the bar check failed)';
          }
        }
        // the look check (spec 96b): the client looks at the strip next to the north stars and answers by eye first
        const lookNext = d && d.renderer.label !== 'stand-in' && !args.force ? LOOK.step(graph, u.id) : 'pass';
        if (lookNext === 'fix') return json({ saved: false, critic: lookFixText({ update: 'update_effect_layers', finish: 'call finish_effect', tool: 'look_check' }) });
        if (lookNext === 'remind') return json({ saved: false, critic: lookRemindText({ tool: 'look_check', finish: 'call finish_effect' }) });
        if (d && lookNext === 'ask') {
          const base = opts.tmpDir ?? tmpdir();
          await mkdir(base, { recursive: true });
          const dir = await mkdtemp(join(base, 'mcp-look-'));
          try {
            await tools.writeEffectTextures(u, { graph, dir });
            const { strip, views } = await lookStrip(d.renderer, graph, { texDir: dir });
            const sheet = (await checkBar(d, graph, { compare: true, timing: timingFacts, perf: perfMeasured, label: 'this effect' })).sheet;
            const questions = lookQuestions(graph);
            return [
              { type: 'text', text: json({ saved: false, critic: lookCheckCritic(questions, { tool: 'look_check', finish: 'call finish_effect', views }), questions }) },
              { type: 'image', data: strip.toString('base64'), mimeType: 'image/jpeg' },
              ...(sheet ? [{ type: 'image' as const, data: sheet.toString('base64'), mimeType: 'image/jpeg' }] : []),
            ];
          } catch {
            // a failed look never blocks the save
          } finally {
            await rm(dir, { recursive: true, force: true });
          }
        }
        const v = await tools.createVersion(u, { effectId: args.effectId, graph, note: `AI: ${args.note}`.slice(0, 500) });
        const looked = LOOK.lastAnswers(graph, u.id);
        if (looked) {
          await recordLookCheck(tools.lookCheckDir(), {
            effectId: args.effectId,
            version: v.number,
            graph: graphKey(graph),
            look: lookOf(graph.style_pack),
            questions: looked.questions,
            answers: looked.answers,
            passed: looked.answers.every((a) => a.yes),
            bar: barScored,
            client: 'mcp',
            at: new Date().toISOString(),
          }).catch(() => undefined);
        }
        const e = await tools.getEffect(u, { id: args.effectId });
        // a request the user sent from the studio for this effect is done with this version (spec 94a)
        const closed = await tools.finishRequestsOf(u, { client: clientName(), effectId: args.effectId, version: v.number, note: args.note }).catch(() => []);
        return `${json({ effectId: args.effectId, version: v.number, saved: true, timing: checked, perf, bar, ...(warns.length ? { warns } : {}), ...(closed.length ? { studioRequestsDone: closed.map((r) => r.id) } : {}) })}\n${effectLink(e.projectId, args.effectId)}`;
      }),
  );

  // Rendering and export tools (packages 6 and 8) are registered here once those packages exist.

  // ---------------------------------------------------------------- resources and prompt

  server.registerResource(
    'catalogue',
    'fx://catalogue',
    { title: 'Effect catalogue', description: 'What compose_effect can build', mimeType: 'application/json' },
    async (uri) => {
      const u = await user();
      const catalogue = (await tools.getComposeCatalogue(u)) as Record<string, unknown>;
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text: json({ ...catalogue, exemplars: tools.listExemplars(u), stylePacks: tools.listStylePacks(u) }) }] };
    },
  );

  server.registerResource(
    'layer-schema',
    'fx://layer-schema',
    { title: 'Layer schema', description: 'Every parameter per layer type: [value type, default]', mimeType: 'application/json' },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: json(LAYER_SCHEMA) }] }),
  );

  server.registerResource(
    'playbook',
    'fx://playbook',
    {
      title: 'Playbook',
      description: 'How an effect is made here: the playbook the effect agent inside the app works by, with this server\'s tool names (same as get_playbook)',
      mimeType: 'text/markdown',
    },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: mcpPlaybook({ engineDir: opts.engineDir }) }] }),
  );

  const promptMessage = (text: string) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }] });

  server.registerPrompt(
    'make_effect',
    {
      title: 'Make an effect',
      description:
        'Makes a new effect from a wish the way the effect agent inside the app does: references, a plan of beats, the ' +
        'nearest exemplar, reuse, the critic on timing, ranked variants, finish with a note. Carries the whole playbook.',
      argsSchema: {
        wish: z.string().describe('What the user wants, in their words'),
        projectId: z.string().optional().describe('Project to put it in; a new or existing one is chosen otherwise'),
        effectId: z.string().optional().describe('An effect the user already made (with its description and references) to build'),
      },
    },
    ({ wish, projectId: pid, effectId: eid }) => promptMessage(makeEffectPrompt({ wish, projectId: pid, effectId: eid }, opts.engineDir)),
  );

  server.registerPrompt(
    'change_effect',
    {
      title: 'Change an effect',
      description:
        'Changes an existing effect as asked, the way the effect agent inside the app does: keeps what the request does ' +
        'not touch, remix or edits, the critic on timing, finish with a note. Carries the whole playbook.',
      argsSchema: {
        effectId: z.string().describe('The effect to change'),
        change: z.string().describe('The change, in the user\'s words'),
      },
    },
    ({ effectId: eid, change }) => promptMessage(changeEffectPrompt({ effectId: eid, change }, opts.engineDir)),
  );

  server.registerPrompt(
    'studio_requests',
    {
      title: 'Work on what the user sends from the studio',
      description:
        'Keeps this chat working on the requests the user types into the studio\'s AI box: waits for one ' +
        '(get_studio_requests with wait), does it like change_effect, closes it, and waits for the next. Carries the whole playbook.',
      argsSchema: {},
    },
    () => promptMessage(studioRequestsPrompt(opts.engineDir)),
  );

  return server;
}
