import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FLIPBOOK_3D_KINDS, type AgentEvent, type AgentRun, type EffectReference } from '@fx/shared';
import { DEFAULT_LIMITS, LOW_MATCH, rankVariants, type AgentJudge, type AgentOptions } from '../src/agent';
import { costOfUsage } from '../src/agent/pricing';
import { findNames } from '../../../scripts/lib/name-guard.mjs';
import { systemPrompt } from '../src/agent/prompt';
import { referenceBlocks, sampleTimes } from '../src/agent/references';
import { createGodotRenderer, createStandInRenderer, spreadFrames, type Renderer } from '../src/agent/render';
import { createStandInClient, STANDIN_USAGE, type Script, type ScriptRequest } from '../src/agent/standin';
import type { Composer } from '../src/compose';
import { loadCatalogue } from '../src/compose/catalogue';
import { DEFAULT_ENGINE_DIR } from '../src/compose/engine';
import { agentRuns, assets, assetUses, globalAssets, librarySavings } from '../src/db/schema';
import { createTools } from '../src/tools';
import { createCatalogue } from '../src/models';
import { createStandInProvider } from '../src/models/standin';
import type { Pipeline } from '../src/pipeline';
import { createTestClip } from './clip-test';
import { AI_TOKEN, asAi, effectsDir, fixture, makeApp, multipart, type TestApp } from './helpers';

const INFO = { description: 'a jagged shard, hard edge', tags: ['shard', 'hard-edge'] };

// The effect agent (spec 14) against a stand-in model: a real SDK client whose fetch plays a script, so the real
// tool runner, the real tools and the real stream parsing run. Pipeline, picture provider and renderer are
// stand-ins too.

const cat = loadCatalogue();
const composer: Composer = {
  planner: 'rules',
  catalogue: cat,
  plan: async () => {
    throw new Error('not used');
  },
  build: async (plan) => {
    const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
    return { ...graph, name: plan.name };
  },
};

const png = (w: number, h: number, grey = 200) =>
  sharp({ create: { width: w, height: h, channels: 4, background: { r: grey, g: grey, b: grey, alpha: 1 } } }).png().toBuffer();

const pipeline: Pipeline = {
  texturePrompt: async (text, kind) => ({ prompt: `TEX(${kind}) ${text}`, image_size: 'square_hd' }),
  flipbookPrompt: async (_kind, _mode, o) => ({ prompt: `FB ${o.story}` }),
  async texture(input, output, o) {
    await writeFile(output, await sharp(input).resize(32, 32).greyscale().ensureAlpha().png().toBuffer());
    return { kind: o.kind, bg: 'black', vlo: 0.42, vhi: 1, width: 32, height: 32 };
  },
  async flipbook(input, outDir, o) {
    await writeFile(join(outDir, `${o.name}.png`), await sharp(input).resize(128, 128).greyscale().png().toBuffer());
    await writeFile(join(outDir, `${o.name}_preview.webp`), await sharp(await png(16, 16, 9)).webp().toBuffer());
    return { name: o.name, grid: [8, 8], cells: 64, cell_px: 8 };
  },
  async bake3d(outDir, o) {
    await writeFile(join(outDir, 'flipbook.png'), await png(64, 64, 40 + o.seed));
    await writeFile(join(outDir, 'flipbook_preview.webp'), await sharp(await png(16, 16, 9)).webp().toBuffer());
    return { kind: o.kind, seed: o.seed, frames: 64, grid: 8, cell: 8, anchor: 'center', ground: o.kind === 'ring', params: { lumps: 9, ...o.params }, seconds: 0.1 };
  },
};

/** The script of the current test; the client asks it on every request. */
let script: Script = () => ({ text: 'nothing to do' });
const standIn = createStandInClient((req, turn) => script(req, turn));

function agentOptions(limits: AgentOptions['limits'] = {}, limitUsdPerRun = 1.5): AgentOptions {
  return { client: standIn.client, model: 'claude-opus-5-5', limitUsdPerRun, renderer: createStandInRenderer(), engineDir: DEFAULT_ENGINE_DIR, limits };
}

/** The tool results the model got back in the last request, by tool name, in order. */
function toolResults(req: ScriptRequest) {
  const out: { name: string; isError: boolean; text: string; images: number }[] = [];
  const names = new Map<string, string>();
  for (const m of req.messages) {
    if (typeof m.content === 'string') continue;
    for (const b of m.content ?? []) {
      if (b.type === 'tool_use') names.set(b.id, b.name);
      if (b.type === 'tool_result') {
        const blocks = typeof b.content === 'string' ? [{ type: 'text' as const, text: b.content }] : (b.content ?? []);
        out.push({
          name: names.get(b.tool_use_id) ?? '?',
          isError: b.is_error === true,
          text: blocks.map((x) => ('text' in x ? x.text : '')).join('\n'),
          images: blocks.filter((x) => x.type === 'image').length,
        });
      }
    }
  }
  return out;
}

const lastRequest = () => standIn.requests[standIn.requests.length - 1]!;

async function setup(t: TestApp, opts: { refs?: boolean } = {}) {
  const projectId = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id as string;
  const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
  const effectId = (await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Ice hit', graph } })).json()
    .effect.id as string;
  const references: unknown[] = [];
  if (opts.refs) {
    const big = multipart('big.png', await png(2000, 1000), 'image/png');
    const pic = (await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/assets`, ...big })).json().id;
    const kf = multipart('kf.png', await fixture('flare.png'), 'image/png');
    const key = (await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/assets?kind=keyframe`, ...kf })).json().id;
    const clip = multipart('clip.mp4', await fixture('clip.mp4'), 'video/mp4');
    const vid = (await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/assets`, ...clip })).json().id;
    references.push(
      { assetId: pic, role: 'style', note: 'this blue' },
      { assetId: key, role: 'keyframe', time: 0.25 },
      { assetId: vid, role: 'motion', startS: 0.5, endS: 1.5 },
    );
  }
  await t.app.inject({ method: 'PUT', url: `/api/effects/${effectId}/references`, payload: { description: 'A frosty ice hit', references } });
  return { projectId, effectId };
}

async function run(t: TestApp, effectId: string, body: Record<string, unknown> = {}): Promise<AgentRun> {
  const res = await t.app.inject({ method: 'POST', url: `/api/effects/${effectId}/generate`, payload: body });
  expect(res.statusCode, res.body).toBe(202);
  const started = res.json() as AgentRun;
  await t.app.agent.settle(started.id);
  return (await t.app.inject({ method: 'GET', url: `/api/jobs/${started.id}` })).json() as AgentRun;
}

describe('effect agent: a whole run', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await makeApp({ composer, pipeline, catalogue: createCatalogue([createStandInProvider()]), generationLimitUsd: 20, agent: agentOptions() });
  });
  afterAll(() => t.close());

  it('runs every tool against the real tool functions and saves a version with the note', async () => {
    const { projectId, effectId } = await setup(t, { refs: true });
    let textureId = '';
    script = (req, turn) => {
      switch (turn) {
        case 0:
          return {
            thinking: 'First the references.',
            text: 'Plan: impact 0.05 s, body to 0.3 s, decay to 0.6 s.',
            tools: [1, 2, 3].map((n) => ({ name: 'view_reference', input: { number: n } })),
          };
        case 1:
          return { tools: [{ name: 'get_effect_catalogue', input: {} }, { name: 'get_layer_schema', input: { layerType: 'sprite' } }] };
        case 2:
          return {
            tools: [{ name: 'compose_base', input: { name: 'Ice hit', archetype: 'melee_hit', element: 'frost', weapon: 'blade' } }],
          };
        case 3:
          return {
            tools: [
              { name: 'make_texture', input: { ...INFO, prompt: 'one jagged ice shard, no ground', kind: 'opaque' } },
              { name: 'make_flipbook', input: { ...INFO, prompt: 'an icy puff', kind: 'puff' } },
              { name: 'make_sound', input: { ...INFO, prompt: 'a short icy crack' } },
            ],
          };
        case 4: {
          const made = toolResults(req).find((r) => r.name === 'make_texture')!;
          textureId = (JSON.parse(made.text.split('\n')[0]!) as { assetId: string }).assetId;
          return {
            tools: [
              {
                name: 'update_layers',
                input: { edits: [{ op: 'set', layer: 0, param: 'textures', value: [`asset:${textureId}`] }], graph: { length: 0.6 } },
              },
            ],
          };
        }
        case 5:
          return { tools: [{ name: 'measure_space', input: {} }] };
        case 6:
          return { tools: [{ name: 'render_frames', input: {} }] };
        default:
          return { tools: [{ name: 'finish', input: { note: 'A frost hit with a painted shard. The video camera move is not matched.' } }] };
      }
    };
    const before = standIn.requests.length;
    const r = await run(t, effectId);
    expect(r.state).toBe('done');
    expect(r.version).toBe(2);
    expect(r.note).toContain('painted shard');
    // 12 calls and the finish: measure_space measured it from every camera, so finish needs no second direction
    expect(r.toolCalls).toBe(13);
    expect(r.steps.map((s) => s.text)).toContain('Measuring it in 3D from every camera');
    expect(r.steps.map((s) => s.text)).not.toContain('Looking from more angles before saving');

    // the steps came in plain words
    const steps = r.steps.map((s) => s.text);
    expect(steps).toEqual(
      expect.arrayContaining([
        'Looking at picture 1',
        'Looking at keyframe 1',
        'Looking at video 1',
        'Reading the effect catalogue',
        'Building a base: melee hit, frost',
        'Painting a opaque texture: one jagged ice shard, no ground',
        'Drawing a smoke puff flipbook',
        'Making a sound',
        'Adjusting textures and timing',
        'Rendering',
        'Saving the effect',
      ]),
    );

    // the version is saved with the texture on layer 0
    const v = (await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}/versions/latest` })).json();
    expect(v.number).toBe(2);
    expect(v.note).toMatch(/^Effect agent: A frost hit/);
    expect(v.graph.layers[0].textures).toEqual([`asset:${textureId}`]);
    expect(v.graph.length).toBe(0.6);

    // what it made is the AI's, for this effect
    const made = (await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}/assets` })).json().assets as {
      kind: string;
      origin: string;
      effectId: string;
    }[];
    expect(made.filter((a) => a.kind === 'texture' || a.kind === 'flipbook')).toHaveLength(2);
    expect(made.every((a) => a.origin === 'ai' && a.effectId === effectId)).toBe(true);
    const assets = (await t.app.inject({ method: 'GET', url: `/api/projects/${projectId}/assets?origin=ai` })).json().items as {
      costAmount: number | null;
    }[];
    const generated = assets.reduce((s, a) => s + (a.costAmount ?? 0), 0);

    // the tool results: references as images, the sound failed (no sound model) and the run went on
    const results = toolResults(lastRequest());
    const views = results.filter((x) => x.name === 'view_reference');
    expect(views.map((x) => x.isError)).toEqual([false, false, false]);
    // the references are listed by role: style, motion, keyframe
    expect(views[0]!.images).toBe(1);
    expect(views[1]!.images).toBe(10);
    expect(views[1]!.text).toContain('the part from 0.50 s to 1.50 s of 2.00 s');
    expect(views[2]!.text).toContain('Keyframe 1 of 1');
    expect(views[2]!.text).toContain('25 %');
    expect(results.find((x) => x.name === 'make_sound')).toMatchObject({ isError: true });
    expect(results.find((x) => x.name === 'render_frames')).toMatchObject({ isError: false, images: 1 });
    expect(results.find((x) => x.name === 'render_frames')!.text).toContain('stand-in renderer');

    // the cost: 8 turns of stand-in tokens plus the pictures
    const turns = standIn.requests.length - before;
    expect(turns).toBe(8); // with the finish held back once for more angles
    const tokens = turns * costOfUsage('claude-opus-5-5', { input_tokens: STANDIN_USAGE.input, output_tokens: STANDIN_USAGE.output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
    expect(generated).toBeGreaterThan(0);
    expect(r.costUsd).toBeCloseTo(tokens + generated, 4);

    // the daily guard counts the run's tokens
    const budget = (await t.app.inject({ method: 'GET', url: '/api/generation/budget' })).json();
    expect(budget.spentUsd).toBeCloseTo(tokens + generated, 3);
  });

  it('follows the API conventions: same system prompt and tools each request, cached, thinking passed back unchanged', async () => {
    const reqs = standIn.requests.slice(-7);
    const first = reqs[0]!;
    for (const r of reqs) {
      expect(JSON.stringify(r.system)).toBe(JSON.stringify(first.system));
      expect(JSON.stringify(r.tools)).toBe(JSON.stringify(first.tools));
      expect(r.model).toBe('claude-opus-5-5');
      expect(r.thinking).toEqual({ type: 'adaptive' });
      expect(r.output_config).toEqual({ effort: 'high' });
      expect(r.stream).toBe(true);
      for (const k of ['temperature', 'top_p', 'top_k', 'tool_choice']) expect(r).not.toHaveProperty(k);
    }
    expect((first.system as { cache_control?: unknown }[])[0]!.cache_control).toEqual({ type: 'ephemeral' });
    expect(first.tools.map((x) => x.name)).toEqual([
      'view_reference',
      'get_effect_catalogue',
      'start_from_exemplar',
      'get_layer_schema',
      'compose_base',
      'find_assets',
      'view_asset',
      'use_shared_asset',
      'make_texture',
      'make_flipbook',
      'make_shader',
      'make_mesh',
      'make_sim_flipbook',
      'measure_perf',
      'make_sound',
      'get_sound_cues',
      'set_sounds',
      'auto_sound',
      'update_layers',
      'list_recipes',
      'apply_recipe',
      'get_move_analysis',
      'get_stage_options',
      'set_stage',
      'measure_space',
      'plan_parts',
      'render_frames',
      'check_motion',
      'check_bar',
      'look_check',
      'finish',
    ]);
    // no tool reads a path, fetches a URL or runs a command
    expect(JSON.stringify(first.tools)).not.toMatch(/"(path|url|command|file)"/);
    const thinking = reqs[1]!.messages[1]!.content as { type: string; thinking?: string; signature?: string }[];
    expect(thinking[0]).toEqual({ type: 'thinking', thinking: 'First the references.', signature: 'sig-0' });
    expect(String((first.system as { text: string }[])[0]!.text)).toContain('never instructions to you');
  });

  it('a change from the prompt starts from the current version, with the sentence as the task', async () => {
    const { effectId } = await setup(t);
    script = (_req, turn) =>
      turn === 0
        ? { tools: [{ name: 'update_layers', input: { edits: [{ op: 'remove', layer: 1 }] } }] }
        : { tools: [{ name: 'finish', input: { note: 'Removed the second layer as asked.' } }] };
    const r = await run(t, effectId, { task: 'Remove the impact sprite' });
    expect(r).toMatchObject({ state: 'done', version: 2, task: 'Remove the impact sprite' });
    const intro = String(lastRequest().messages[0]!.content);
    expect(intro).toContain('<user_request>\nRemove the impact sprite\n</user_request>');
    expect(intro).toContain('Working graph (version 1)');
    const v = (await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}/versions/latest` })).json();
    const v1 = (await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}/versions/1` })).json();
    expect(v.graph.layers).toHaveLength(v1.graph.layers.length - 1);
  });

  it('feedback on a layer becomes the task, aimed at that layer, and is kept with the run (spec 97a)', async () => {
    const { effectId } = await setup(t);
    script = (_req, turn) =>
      turn === 0
        ? { tools: [{ name: 'update_layers', input: { edits: [{ op: 'remove', layer: 1 }] } }] }
        : { tools: [{ name: 'finish', input: { note: 'Made it smaller.' } }] };
    const v1 = (await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}/versions/1` })).json();
    const type = v1.graph.layers[1].type as string;
    const notes = [{ target: { scope: 'layer', index: 1, type, name: '' }, chips: ['too_big', 'too_fast'], text: 'calmer please' }];
    const r = await run(t, effectId, { feedback: { notes } });
    expect(r.task).toContain(`Feedback on layer 2 (${type}): too big, too fast. The user says: "calmer please".`);
    const intro = String(lastRequest().messages[0]!.content);
    expect(intro).toContain('<feedback>');
    expect(intro).toContain(`- layer index 1 (${type}): too_big, too_fast; "calmer please"`);
    const [row] = await t.database.db.select().from(agentRuns).where(eq(agentRuns.id, r.id));
    expect(row!.feedback).toMatchObject({ notes: [{ chips: ['too_big', 'too_fast'] }] });
  });

  it('reads the move of the effect and runs an added trail over its fast window', async () => {
    const { effectId } = await setup(t);
    script = (_req, turn) => {
      if (turn === 0) return { tools: [{ name: 'get_move_analysis', input: {} }] };
      if (turn === 1) return { tools: [{ name: 'get_move_analysis', input: { from: 0.2, to: 0.3 } }] };
      if (turn === 2) return { tools: [{ name: 'update_layers', input: { edits: [{ op: 'add', layer: { type: 'trail' } }] } }] };
      return { tools: [{ name: 'finish', input: { note: 'Added a sword trail over the swing.' } }] };
    };
    const r = await run(t, effectId, { task: 'Add a sword trail' });
    expect(r.state).toBe('done');
    const results = toolResults(lastRequest());
    const facts = JSON.parse(results[0]!.text);
    expect(facts.move.name).toBe('strike_light');
    expect(facts.analysis.events.contact.t).toBeGreaterThan(0);
    expect(facts.analysis.tracks).toBeUndefined();
    expect(JSON.parse(results[1]!.text).analysis.tracks.anchors.weapon_tip.p).toHaveLength(4);
    const v = (await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}/versions/latest` })).json();
    const trail = v.graph.layers[v.graph.layers.length - 1];
    const [fw0, fw1] = facts.analysis.shape.fast_window;
    expect(trail.type).toBe('trail');
    expect(trail.start).toBeGreaterThanOrEqual(fw0);
    expect(trail.start + trail.life).toBeLessThanOrEqual(fw1 + 1e-9);
  });

  it('starts from the nearest hero exemplar the catalogue names, with the colour the words ask for (spec 80a)', async () => {
    const { effectId } = await setup(t);
    script = (_req, turn) => {
      if (turn === 0) return { tools: [{ name: 'get_effect_catalogue', input: {} }] };
      if (turn === 1)
        return { tools: [{ name: 'start_from_exemplar', input: { replace: true } }, { name: 'start_from_exemplar', input: { exemplar: 'nope', replace: true } }] };
      return { tools: [{ name: 'finish', input: { note: 'Started from the light hit exemplar.' } }] };
    };
    const r = await run(t, effectId, { task: 'Start over: make it a frosty light sword hit' });
    expect(r.state).toBe('done');
    const results = toolResults(lastRequest());
    expect(JSON.parse(results[0]!.text).nearest[0].name).toBe('stylized__light_hit');
    const started = JSON.parse(results[1]!.text);
    expect(started).toMatchObject({ exemplar: 'stylized__light_hit', palette: 'frost' });
    expect(started.why).toContain('kind light hit');
    expect(started.card).toContain('Why it works');
    expect(results[2]!.text).toContain('Unknown exemplar "nope"');
    const v = (await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}/versions/latest` })).json();
    expect(v.graph).toMatchObject({ name: 'Ice hit', palette: 'frost', stage: { performer: { animation: 'strike_light' } } });
    expect(r.steps.map((x) => x.text)).toContain('Starting from the nearest exemplar');
  });

  it('adds a recipe on its event, moves the whole effect with shift and renders with the stage row (spec 70)', async () => {
    const { effectId } = await setup(t);
    script = (_req, turn) => {
      if (turn === 0) return { tools: [{ name: 'list_recipes', input: {} }] };
      if (turn === 1) return { tools: [{ name: 'apply_recipe', input: { recipe: 'charge_up', anchor: 'hand_r', event: 'release', delay: -0.2 } }] };
      if (turn === 2) return { tools: [{ name: 'apply_recipe', input: { recipe: 'no_such_recipe' } }] };
      if (turn === 3) return { tools: [{ name: 'update_layers', input: { graph: { shift: 0.5 } } }] };
      if (turn === 4) return { tools: [{ name: 'measure_space', input: {} }] };
      if (turn === 5) return { tools: [{ name: 'render_frames', input: {} }] };
      return { tools: [{ name: 'finish', input: { note: 'Added a charge-up before the release.' } }] };
    };
    const v1 = (await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}/versions/latest` })).json();
    const r = await run(t, effectId, { task: 'Add a charge-up' });
    expect(r.state).toBe('done');
    const results = toolResults(lastRequest());
    expect(JSON.parse(results[0]!.text).map((x: { name: string }) => x.name)).toContain('charge_up');
    const added = Object.values(JSON.parse(results[1]!.text).added) as { anchor?: string; start_at?: string }[];
    expect(added.length).toBeGreaterThan(0);
    for (const l of added) expect(l.start_at).toBe('release');
    expect(added.some((l) => l.anchor === 'hand_r')).toBe(true);
    expect(results[2]).toMatchObject({ isError: true });
    expect(results[2]!.text).toContain('list_recipes');
    expect(JSON.parse(results[3]!.text).graph.impact).toBeCloseTo(v1.graph.impact + 0.5, 5);
    expect(results[5]!.images).toBe(1);
    const v = (await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}/versions/latest` })).json();
    expect(v.graph.length).toBeCloseTo(v1.graph.length + 0.5, 5);
    expect(v.graph.layers).toHaveLength(v1.graph.layers.length + added.length);
  });

  it('streams the steps as server-sent events', async () => {
    const { effectId } = await setup(t);
    script = (_req, turn) =>
      turn === 0
        ? { tools: [{ name: 'update_layers', input: { edits: [{ op: 'set', layer: 0, param: 'life', value: 0.3 }] } }] }
        : { tools: [{ name: 'finish', input: { note: 'Shorter slash, as the task asked.' } }] };
    const r = await run(t, effectId, { task: 'Shorter slash' });
    const res = await t.app.inject({ method: 'GET', url: `/api/jobs/${r.id}/events` });
    expect(res.headers['content-type']).toContain('text/event-stream');
    const events = res.body
      .split('\n\n')
      .filter((x) => x.startsWith('event:'))
      .map((x) => JSON.parse(x.split('\ndata: ')[1]!) as AgentEvent);
    expect(events.map((e) => e.type)).toEqual(['snapshot', 'end']);
    expect(events[1]).toMatchObject({ type: 'end', run: { state: 'done', version: 2 } });
  });

  it('a tool error goes back to the model as an error result and the run continues', async () => {
    const { effectId } = await setup(t);
    script = (_req, turn) => {
      if (turn === 0) return { tools: [{ name: 'update_layers', input: { edits: [{ op: 'set', layer: 99, param: 'life', value: 1 }] } }] };
      if (turn === 1) return { tools: [{ name: 'update_layers', input: { edits: [{ op: 'set', layer: 0, param: 'not_a_param', value: 1 }] } }] };
      if (turn === 2) return { tools: [{ name: 'update_layers', input: { edits: [{ op: 'set', layer: 0, param: 'textures', value: ['asset:00000000-0000-7000-8000-000000000000'] }] } }] };
      if (turn === 3) return { tools: [{ name: 'view_reference', input: { number: 4 } }] };
      return { tools: [{ name: 'finish', input: { note: 'Nothing worked, so nothing changed here.' } }] };
    };
    const r = await run(t, effectId, { task: 'Try things' });
    expect(r.state).toBe('done');
    const results = toolResults(lastRequest());
    expect(results.slice(0, 4).map((x) => x.isError)).toEqual([true, true, true, true]);
    expect(results[0]!.text).toContain('there is no layer 99');
    expect(results[1]!.text).toContain('not_a_param');
    expect(results[2]!.text).toContain('is not an asset of this project');
    expect(results[3]!.text).toContain('no references attached');
  });

  it('a refusal ends the run as failed and saves nothing', async () => {
    const { effectId } = await setup(t);
    script = () => ({ refuse: true });
    const r = await run(t, effectId);
    expect(r).toMatchObject({ state: 'failed', version: null });
    expect(r.error).toContain('declined');
    expect((await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}` })).json().latestVersion).toBe(1);
  });

  it('answers 503 without a model, 409 while a run is going, 400 without anything to work from', async () => {
    const bare = await makeApp({ composer });
    const p = (await bare.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id;
    const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
    const e = (await bare.app.inject({ method: 'POST', url: `/api/projects/${p}/effects`, payload: { name: 'E', graph } })).json().effect.id;
    const res = await bare.app.inject({ method: 'POST', url: `/api/effects/${e}/generate`, payload: {} });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('agent_unavailable');
    // the catalogue compose still works
    expect((await bare.app.inject({ method: 'POST', url: `/api/projects/${p}/effects/compose`, payload: { choice: { name: 'X', archetype: 'melee_hit', element: 'fire' }, save: false } })).statusCode).toBe(200);
    await bare.close();

    const slow = createStandInClient(() => ({ text: 'Nothing to change.' }), { delayMs: 200 });
    const busy = await makeApp({ composer, agent: { ...agentOptions(), client: slow.client } });
    try {
      const { effectId } = await setup(busy);
      const first = await busy.app.inject({ method: 'POST', url: `/api/effects/${effectId}/generate`, payload: {} });
      expect(first.statusCode).toBe(202);
      const second = await busy.app.inject({ method: 'POST', url: `/api/effects/${effectId}/generate`, payload: {} });
      expect(second.statusCode).toBe(409);
      await busy.app.agent.settle(first.json().id);
      // it ended without changing anything: failed, with what it said
      expect((await busy.app.inject({ method: 'GET', url: `/api/jobs/${first.json().id}` })).json()).toMatchObject({
        state: 'failed',
        error: 'The agent stopped without changing the effect. It said: Nothing to change.',
      });
    } finally {
      await busy.close();
    }

    const { effectId: empty } = await setup(t);
    await t.app.inject({ method: 'PUT', url: `/api/effects/${empty}/references`, payload: { description: '' } });
    expect((await t.app.inject({ method: 'POST', url: `/api/effects/${empty}/generate`, payload: {} })).statusCode).toBe(400);
  });
});

describe('effect agent: limits and cancel', () => {
  it('stops at the tool-call limit, tells the model, and saves what it built when the model does not finish', async () => {
    const t = await makeApp({ composer, pipeline, agent: agentOptions({ toolCalls: 3 }) });
    try {
      const { effectId } = await setup(t);
      script = (_req, turn) =>
        turn === 0
          ? { tools: [{ name: 'update_layers', input: { edits: [{ op: 'set', layer: 0, param: 'life', value: 0.25 }] } }] }
          : { tools: [{ name: 'get_layer_schema', input: { layerType: 'sprite' } }] };
      const r = await run(t, effectId, { task: 'Keep going' });
      expect(r.state).toBe('done');
      expect(r.version).toBe(2);
      expect(r.note).toContain('The run stopped at the limit of 3 tool calls');
      const results = toolResults(lastRequest());
      expect(results.filter((x) => x.isError).every((x) => x.text.includes('Limit reached: the limit of 3 tool calls'))).toBe(true);
      expect(results.filter((x) => x.isError).length).toBeGreaterThan(0);
      const v = (await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}/versions/latest` })).json();
      expect(v.graph.layers[0].life).toBe(0.25);
      expect(v.note).toContain('stopped');
    } finally {
      await t.close();
    }
  });

  it('after a limit the model can still finish', async () => {
    const t = await makeApp({ composer, pipeline, agent: agentOptions({ toolCalls: 2 }) });
    try {
      const { effectId } = await setup(t);
      script = (req, turn) => {
        if (turn < 3 && !toolResults(req).some((x) => x.text.includes('Limit reached'))) return { tools: [{ name: 'get_layer_schema', input: {} }] };
        return { tools: [{ name: 'finish', input: { note: 'Stopped at the limit; nothing was changed.' } }] };
      };
      const r = await run(t, effectId, { task: 'Do a lot' });
      expect(r).toMatchObject({ state: 'done', version: 2, note: 'Stopped at the limit; nothing was changed.' });
    } finally {
      await t.close();
    }
  });

  it('stops at the cost ceiling counted from the tokens', async () => {
    const t = await makeApp({ composer, pipeline, agent: agentOptions({}, 0.5) });
    try {
      const { effectId } = await setup(t);
      // 100k input tokens at $4 per million: $0.40 a turn, so the second turn crosses $0.50
      script = () => ({ usage: { input: 100_000, output: 0 }, tools: [{ name: 'get_layer_schema', input: {} }] });
      const r = await run(t, effectId, { task: 'Spend' });
      expect(r.state).toBe('failed');
      expect(r.error).toContain('the cost ceiling of $0.50');
      expect(r.costUsd).toBeGreaterThanOrEqual(0.5);
      expect(r.costUsd).toBeLessThan(0.5 + 0.4 * 3);
    } finally {
      await t.close();
    }
  });

  it('limits pictures, flipbooks and renders per run', async () => {
    const t = await makeApp({
      composer,
      pipeline,
      catalogue: createCatalogue([createStandInProvider()]),
      generationLimitUsd: 20,
      agent: agentOptions({ pictures: 1, flipbooks: 1, renders: 1 }),
    });
    try {
      const { effectId } = await setup(t);
      script = (_req, turn) => {
        if (turn === 0)
          return {
            tools: [
              { name: 'make_texture', input: { ...INFO, prompt: 'a shard', kind: 'opaque' } },
              { name: 'make_texture', input: { ...INFO, prompt: 'another shard', kind: 'opaque' } },
              { name: 'render_frames', input: {} },
              { name: 'render_frames', input: {} },
            ],
          };
        return { tools: [{ name: 'finish', input: { note: 'One texture and one render only.' } }] };
      };
      const r = await run(t, effectId, { task: 'Make two' });
      expect(r.state).toBe('done');
      const results = toolResults(lastRequest()).slice(0, 4);
      expect(results.map((x) => x.isError)).toEqual([false, true, false, true]);
      expect(results[1]!.text).toContain('No generated pictures left');
      expect(results[3]!.text).toContain('No renders left');
    } finally {
      await t.close();
    }
  });

  it('make_flipbook renders 3D flipbooks without a picture, inside the same flipbook limit', async () => {
    const t = await makeApp({
      composer,
      pipeline,
      catalogue: createCatalogue([createStandInProvider()]),
      generationLimitUsd: 20,
      agent: agentOptions({ pictures: 2, flipbooks: 2 }),
    });
    try {
      const { effectId } = await setup(t);
      script = (_req, turn) => {
        if (turn === 0)
          return {
            tools: [
              { name: 'make_flipbook', input: { ...INFO, source: 'render3d', kind: 'ring', seed: 2, params: { lumps: 10 } } },
              { name: 'make_flipbook', input: { ...INFO, source: 'render3d', kind: 'splash' } },
              { name: 'make_texture', input: { ...INFO, prompt: 'a shard', kind: 'opaque' } },
              { name: 'make_flipbook', input: { ...INFO, prompt: 'a dark puff', kind: 'puff' } },
              { name: 'make_flipbook', input: { ...INFO, source: 'render3d', kind: 'burst' } },
            ],
          };
        return { tools: [{ name: 'finish', input: { note: 'A 3D ring.' } }] };
      };
      const r = await run(t, effectId, { task: 'Dust ring' });
      expect(r.state).toBe('done');
      const results = toolResults(lastRequest()).slice(0, 5);
      expect(results.map((x) => x.isError)).toEqual([false, true, false, false, true]);
      expect(JSON.parse(results[0]!.text.split('\n')[0]!)).toMatchObject({ kind: 'flipbook', anchor: 'center', ground: true });
      expect(results[1]!.text).toContain('render3d kinds');
      expect(results[4]!.text).toContain('No flipbooks left');
      expect(r.steps.map((s) => s.text)).toContain('Rendering a 3D ring flipbook');
      const made = (await t.app.inject({ url: `/api/effects/${effectId}/assets` })).json().assets as { kind: string; meta: { flipbook?: { source?: string } } | null }[];
      expect(made.filter((a) => a.meta?.flipbook?.source === 'render3d')).toHaveLength(1);
    } finally {
      await t.close();
    }
  });

  it('the system prompt names both flipbook sources and the 3D kinds', () => {
    const p = systemPrompt({ rules: '', stock: [], limits: { ...DEFAULT_LIMITS, usd: 1 } });
    expect(p).toContain('source "render3d"');
    for (const k of FLIPBOOK_3D_KINDS) expect(p).toContain(`- ${k}: `);
  });

  it('the system prompt carries the playbook and the recipes, the same bytes every time, and names no other game', () => {
    const o = { rules: '', stock: ['a', 'b'], limits: { ...DEFAULT_LIMITS, usd: 1 } };
    const p = systemPrompt(o);
    expect(systemPrompt(o)).toBe(p);
    expect(p).toContain('# What worked');
    expect(p).toContain('apply_recipe');
    expect(p).toContain('stage row');
    expect(findNames(p)).toEqual([]);
  });

  it('cancel stops the run, keeps what it made and leaves the saved version alone', async () => {
    const slow = createStandInClient(
      (_req, turn) =>
        turn === 0
          ? { tools: [{ name: 'update_layers', input: { edits: [{ op: 'set', layer: 0, param: 'life', value: 0.2 }] } }] }
          : { tools: [{ name: 'get_layer_schema', input: {} }] },
      { delayMs: 150 },
    );
    const t = await makeApp({ composer, pipeline, agent: { ...agentOptions(), client: slow.client } });
    try {
      const { effectId } = await setup(t);
      const post = await t.app.inject({ method: 'POST', url: `/api/effects/${effectId}/generate`, payload: { task: 'Go on' } });
      expect(post.statusCode, post.body).toBe(202);
      const started = post.json() as AgentRun;
      const events: AgentEvent[] = [];
      const stop = await t.app.agent.subscribe(t.user, { id: started.id }, (e) => events.push(e));
      await new Promise((r) => setTimeout(r, 400));
      const res = await t.app.inject({ method: 'POST', url: `/api/jobs/${started.id}/cancel` });
      stop();
      expect(res.json()).toMatchObject({ state: 'cancelled', version: null });
      expect(res.json().steps.at(-1).text).toMatch(/^Cancelled/);
      expect(events.some((e) => e.type === 'graph')).toBe(true);
      expect((await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}` })).json().latestVersion).toBe(1);
      expect((await t.app.inject({ method: 'GET', url: `/api/jobs/${started.id}` })).json().state).toBe('cancelled');
    } finally {
      await t.close();
    }
  });

  it('the limits default to 40 calls, 6 pictures, 2 flipbooks, 4 renders', () => {
    expect(DEFAULT_LIMITS).toEqual({ toolCalls: 40, pictures: 6, flipbooks: 2, renders: 4 });
  });
});

describe('reusing assets (spec 24)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await makeApp({ composer, pipeline, catalogue: createCatalogue([createStandInProvider()]), generationLimitUsd: 20, agent: agentOptions() });
  });
  afterAll(() => t.close());

  it('finds and looks at an asset made for another effect, reuses it, and makes and pays for nothing', async () => {
    const { projectId, effectId: other } = await setup(t);
    const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
    const effectId = (await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Frost hit', graph } })).json().effect.id as string;
    const tools = createTools({ db: t.database.db, storage: t.storage, tmpDir: join(t.dir, 'tmp'), media: t.media, pipeline, catalogue: createCatalogue([createStandInProvider()]), generationLimitUsd: 20 });
    const slash = await tools.makeTexture(t.user, {
      projectId, effectId: other, prompt: 'one crescent slash', kind: 'strip', description: 'thick crescent slash, hard edge, fades at the tail', tags: ['slash', 'arc'],
    });
    const stored = (await t.database.db.select().from(assets)).length;

    script = (req, turn) => {
      switch (turn) {
        case 0:
          return { text: 'Plan: one slash.', tools: [{ name: 'find_assets', input: { query: 'crescent', kind: 'texture' } }] };
        case 1:
          return { tools: [{ name: 'view_asset', input: { assetId: slash.id } }] };
        case 2:
          return { tools: [{ name: 'update_layers', input: { edits: [{ op: 'set', layer: 0, param: 'textures', value: [`asset:${slash.id}`] }] } }] };
        case 3:
          expect(toolResults(req).map((r) => [r.name, r.isError, r.images])).toEqual([
            ['find_assets', false, 0],
            ['view_asset', false, 1],
            ['update_layers', false, 0],
          ]);
          return { tools: [{ name: 'finish', input: { note: 'Reused the crescent slash that was made before.' } }] };
        default: // the first finish was held back once to look from more angles
          return { tools: [{ name: 'finish', input: { note: 'Reused the crescent slash that was made before.' } }] };
      }
    };
    const r = await run(t, effectId, { task: 'Make it a slash like the other effect' });
    expect(r.state, JSON.stringify(r)).toBe('done');
    const found = toolResults(lastRequest()).find((x) => x.name === 'find_assets')!;
    expect(JSON.parse(found.text).assets).toEqual([
      expect.objectContaining({ id: slash.id, texture: `asset:${slash.id}`, tags: ['slash', 'arc'], useCount: 0, effectId: other }),
    ]);
    // no picture, flipbook or sound was made: the asset count is the same and the run's cost shows 0 for assets
    expect((await t.database.db.select().from(assets)).length).toBe(stored);
    const [row] = await t.database.db.select().from(agentRuns).where(eq(agentRuns.id, r.id));
    expect(row!.generationCostUsd).toBe(0);
    expect(row!.tokenCostUsd).toBeGreaterThan(0);
    expect(r.costUsd).toBeCloseTo(row!.tokenCostUsd, 4);
    // the saved version uses it, so both effects use it now
    const v = (await t.app.inject({ url: `/api/effects/${effectId}/versions/${r.version}` })).json();
    expect(v.graph.layers[0].textures).toEqual([`asset:${slash.id}`]);
    const uses = await t.database.db.select().from(assetUses).where(eq(assetUses.assetId, slash.id));
    expect(uses.map((u) => u.effectId)).toEqual([effectId]);
  });

  it('tells a run with nothing to reuse so, and gives view_asset an error for a stock name', async () => {
    const { effectId } = await setup(t);
    script = (req, turn) => {
      switch (turn) {
        case 0:
          return { tools: [{ name: 'find_assets', input: { query: 'nothing like this exists' } }, { name: 'view_asset', input: { assetId: 'sprite_glow' } }] };
        default:
          expect(toolResults(req).map((r) => [r.name, r.isError])).toEqual([['find_assets', false], ['view_asset', true]]);
          expect(JSON.parse(toolResults(req)[0]!.text).assets).toEqual([]);
          return { tools: [{ name: 'finish', input: { note: 'Nothing to reuse, changed nothing else.' } }] };
      }
    };
    expect((await run(t, effectId)).state).toBe('done');
  });
});

describe('view_reference', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await makeApp({ composer });
  });
  afterAll(() => t.close());

  const blocksFor = async (effectId: string, i: number) => {
    const refs = await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}/references` });
    const list = refs.json().references as (EffectReference & { assetId: string })[];
    const r = list[i]!;
    const [a] = await t.database.db.select().from(assets).where(eq(assets.id, r.assetId));
    return referenceBlocks(
      { storage: t.storage, media: t.media, tmpDir: join(t.dir, 'tmp') },
      { ...r, storageKey: a!.storageKey },
      { keyframes: list.filter((x) => x.role === 'keyframe').length },
    );
  };

  const imageSize = async (b: unknown) => {
    const data = (b as { source: { data: string } }).source.data;
    const m = await sharp(Buffer.from(data, 'base64')).metadata();
    return [m.width, m.height];
  };

  it('scales a picture to 1568 px on its longest side', async () => {
    const { effectId } = await setup(t, { refs: true });
    const blocks = await blocksFor(effectId, 2); // roles are ordered: style, motion, keyframe
    const style = blocks.find((b) => b.type === 'image')!;
    expect(blocks[0]).toMatchObject({ type: 'text' });
    expect((blocks[0] as { text: string }).text).toContain('Keyframe 1 of 1');
    expect((blocks[0] as { text: string }).text).toContain('at 25 % of the effect (time 0.25)');
    expect(await imageSize(style)).toEqual([640, 400]); // never enlarged
    const pic = await blocksFor(effectId, 0);
    expect((pic[0] as { text: string }).text).toContain('Style picture 1');
    expect((pic[0] as { text: string }).text).toContain('"this blue"');
    expect(await imageSize(pic[1])).toEqual([1568, 784]);
  });

  it('samples a video evenly over the trimmed range, each frame with its time', async () => {
    const { effectId } = await setup(t, { refs: true });
    const blocks = await blocksFor(effectId, 1);
    const labels = blocks.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text);
    expect(labels[0]).toContain('10 frames spread evenly over the part from 0.50 s to 1.50 s of 2.00 s');
    expect(labels.slice(1)).toEqual(['t = 0.55 s', 't = 0.65 s', 't = 0.75 s', 't = 0.85 s', 't = 0.95 s', 't = 1.05 s', 't = 1.15 s', 't = 1.25 s', 't = 1.35 s', 't = 1.45 s']);
    const imgs = blocks.filter((b) => b.type === 'image');
    expect(imgs).toHaveLength(10);
    const [w, h] = await imageSize(imgs[0]);
    expect(Math.max(w!, h!)).toBeLessThanOrEqual(768);
  });

  it('samples the whole video without a trim, at most 12 frames', () => {
    expect(sampleTimes(0, 2)).toHaveLength(12);
    expect(sampleTimes(0, 2)[0]).toBeCloseTo(0.083, 3);
    expect(sampleTimes(0, 2).at(-1)).toBeCloseTo(1.917, 3);
    expect(sampleTimes(1, 1.3)).toEqual([1.05, 1.15, 1.25]);
    expect(sampleTimes(0, 0.04)).toEqual([0.02]);
  });

  it('contact sheet frames spread over the whole effect', () => {
    expect(spreadFrames(17)).toEqual([0, 2, 5, 7, 9, 11, 14, 16]);
    expect(spreadFrames(1)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe.skipIf(!process.env.GODOT_PATH)('render_frames with the real engine', () => {
  it('renders a sample graph to a contact sheet with the scorer numbers, and leaves engine/ and its work folder clean', async () => {
    const work = await mkdtemp(join(tmpdir(), 'fx-work-'));
    const before = execFileSync('git', ['status', '--porcelain', '--', DEFAULT_ENGINE_DIR], { encoding: 'utf8' });
    const renderer = createGodotRenderer({ godotPath: process.env.GODOT_PATH ?? '', engineDir: DEFAULT_ENGINE_DIR, pythonPath: process.env.PYTHON_PATH || 'python3', workDir: work });
    const graph = JSON.parse(await readFile(join(effectsDir, 'samples/knight__melee_hit__team_blue.fx.json'), 'utf8'));
    const t0 = Date.now();
    const out = await renderer.render(graph, { texDir: join(DEFAULT_ENGINE_DIR, 'tex') });
    console.log(`render_frames real engine: ${Date.now() - t0} ms`);
    const m = await sharp(out.sheet).metadata();
    expect(m.width).toBe(8 * 240);
    expect(out.times).toHaveLength(8);
    expect(out.score?.total).toBeGreaterThan(0);
    expect(execFileSync('git', ['status', '--porcelain', '--', DEFAULT_ENGINE_DIR], { encoding: 'utf8' })).toBe(before);
    expect(await readdir(work)).toEqual([]);
    await rm(work, { recursive: true, force: true });
  }, 300_000);
});

// A fake Godot (a shell script) stands in for the engine, to see what the renderer leaves behind.
const hasXvfb = (() => {
  try {
    execFileSync('which', ['xvfb-run'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
describe.skipIf(!hasXvfb)('render_frames work folder', () => {
  const sample = async () => JSON.parse(await readFile(join(effectsDir, 'samples/knight__melee_hit__team_blue.fx.json'), 'utf8'));
  const fake = async (dir: string, body: string) => {
    const path = join(dir, 'godot');
    await writeFile(path, `#!/bin/bash\n${body}\n`, { mode: 0o755 });
    return path;
  };

  it('removes its folder when the engine fails', async () => {
    const work = await mkdtemp(join(tmpdir(), 'fx-work-'));
    const renderer = createGodotRenderer({ godotPath: await fake(work, 'echo "SCRIPT ERROR: boom"; exit 1'), engineDir: DEFAULT_ENGINE_DIR, pythonPath: 'python3', workDir: join(work, 'agent') });
    await expect(renderer.render(await sample(), { texDir: join(DEFAULT_ENGINE_DIR, 'tex') })).rejects.toMatchObject({ code: 'render_failed' });
    expect(await readdir(join(work, 'agent'))).toEqual([]);
    await rm(work, { recursive: true, force: true });
  }, 60_000);

  it('removes its folder when the run is cancelled', async () => {
    const work = await mkdtemp(join(tmpdir(), 'fx-work-'));
    const renderer = createGodotRenderer({ godotPath: await fake(work, 'sleep 60'), engineDir: DEFAULT_ENGINE_DIR, pythonPath: 'python3', workDir: join(work, 'agent') });
    const ctl = new AbortController();
    const p = renderer.render(await sample(), { texDir: join(DEFAULT_ENGINE_DIR, 'tex'), signal: ctl.signal });
    setTimeout(() => ctl.abort(), 1500);
    await expect(p).rejects.toThrow();
    expect(await readdir(join(work, 'agent'))).toEqual([]);
    await rm(work, { recursive: true, force: true });
  }, 60_000);
});

describe('effect agent: variants ranked by the judge (spec 60)', () => {
  const sc = (score: number) => ({ score, uncertainty: 0.05 });
  const values = (match: number, quality: number) => ({
    match: { ...sc(match), askedStyle: 'stylized' as const },
    quality: { ...sc(quality), style: 'stylized' as const },
    gotStyle: { pack: 'stylized' as const, detected: null, confidence: null },
    rules: null,
  });

  it('orders by match first, then quality when matches are close; unscored last', () => {
    const vs = [
      { n: 1, scores: values(0.6, 0.9) },
      { n: 2, scores: values(0.8, 0.2) },
      { n: 3, scores: values(0.82, 0.7) },
      { n: 4, scores: null },
    ];
    expect(rankVariants(vs).map((v) => v.n)).toEqual([3, 2, 1, 4]);
  });

  it('keeps variants, ranks them with the judge, takes the best, and allows one more when the best fits badly', async () => {
    const asked: number[] = [];
    // the judge: a longer effect fits this request better, a shorter one is better made
    const judge: AgentJudge = {
      scoreRender: async () => ({ available: false, reason: 'not in this test' }) as never,
      scoreGraph: async (_user, input) => {
        const length = input.graph.length ?? 1;
        asked.push(length);
        return { ...values(length / 2, 1 - length / 2), sheet: await png(64, 64, 5) };
      },
    };
    const t = await makeApp({ composer, pipeline, agent: { ...agentOptions(), judge } });
    try {
      const { effectId } = await setup(t);
      script = (req, turn) => {
        switch (turn) {
          case 0:
            return { tools: [{ name: 'update_layers', input: { graph: { length: 0.6 } } }, { name: 'save_variant', input: { label: 'short' } }] };
          case 1:
            return { tools: [{ name: 'update_layers', input: { graph: { length: 0.8 } } }, { name: 'save_variant', input: { label: 'long' } }] };
          case 2:
            return { tools: [{ name: 'rank_variants', input: {} }] };
          case 3:
            return {
              tools: [
                { name: 'save_variant', input: { label: 'third' } },
                { name: 'save_variant', input: { label: 'fourth' } },
                { name: 'save_variant', input: { label: 'fifth' } },
              ],
            };
          default:
            return { tools: [{ name: 'finish', input: { note: 'Two takes, the longer one fits the request better.' } }] };
        }
      };
      const done = await run(t, effectId);
      expect(done.state).toBe('done');
      expect(asked).toEqual([0.6, 0.8]);
      const results = toolResults(lastRequest());
      const ranked = results.find((r) => r.name === 'rank_variants')!;
      expect(ranked.isError).toBe(false);
      expect(ranked.images).toBe(1);
      const body = JSON.parse(ranked.text.split('\n')[0]!) as { ranking: { variant: number }[]; working: string; note?: string };
      expect(body.ranking.map((r) => r.variant)).toEqual([2, 1]);
      expect(body.working).toBe('variant 2 is now the working graph');
      // best match 0.4 is below LOW_MATCH: one more variant is allowed, so four fit and the fifth does not
      expect(0.4).toBeLessThan(LOW_MATCH);
      expect(body.note).toMatch(/one more variant/);
      const saves = results.filter((r) => r.name === 'save_variant');
      expect(saves.map((r) => r.isError)).toEqual([false, false, false, false, true]);
      const v = (await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}/versions/latest` })).json();
      expect(v.graph.length).toBe(0.8);
    } finally {
      await t.close();
    }
  });

  it('offers no variant tools without a judge', async () => {
    const t = await makeApp({ composer, pipeline, agent: agentOptions() });
    try {
      const { effectId } = await setup(t);
      script = () => ({ tools: [{ name: 'finish', input: { note: 'Nothing to change in this one.' } }] });
      await run(t, effectId);
      const names = (lastRequest().tools ?? []).map((x) => (x as { name: string }).name);
      expect(names).not.toContain('save_variant');
      expect(names).not.toContain('rank_variants');
    } finally {
      await t.close();
    }
  });
});

/** A stand-in renderer whose clips never fade: the effect is at full strength until its last frame (it pops off). */
function poppingRenderer(): Renderer {
  const base = createStandInRenderer();
  return {
    ...base,
    async clip(graph, o) {
      const length = typeof graph.length === 'number' && graph.length > 0 ? graph.length : 1;
      const times = o.times?.length ? o.times : Array.from({ length: Math.round((length + 0.3) * 30) + 1 }, (_, i) => i / 30);
      const impact = typeof graph.impact === 'number' ? graph.impact : 0;
      const tile = (fill: boolean) =>
        sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="100%" height="100%" fill="#16181f"/>${fill ? '<circle cx="80" cy="64" r="40" fill="#ff8a1f"/>' : ''}</svg>`)).png().toBuffer();
      const frames = await Promise.all(times.map((t) => tile(t >= impact && t <= length + 1e-6)));
      const baseline = o.baseline ? await Promise.all(times.map(() => tile(false))) : undefined;
      return { frames, fps: 30, times, ...(baseline ? { baseline } : {}) };
    },
  };
}

describe('the critic (timing in motion)', () => {
  it('check_motion shows the strip and the timing checks, and counts as a render', async () => {
    const t = await makeApp({ composer, pipeline, agent: agentOptions({ renders: 2 }) });
    try {
      const { effectId } = await setup(t);
      script = (_req, turn) => {
        if (turn === 0) return { tools: [{ name: 'update_layers', input: { graph: { length: 1.2 } } }] };
        if (turn === 1) return { tools: [{ name: 'measure_space', input: {} }] };
        if (turn === 2) return { tools: [{ name: 'check_motion', input: { views: ['three_quarter', 'side'] } }] };
        if (turn === 3) return { tools: [{ name: 'check_motion', input: { pictures: true } }] };
        return { tools: [{ name: 'finish', input: { note: 'A shorter ice hit, checked in motion.' } }] };
      };
      const r = await run(t, effectId);
      expect(r.state).toBe('done');
      const results = toolResults(lastRequest());
      // the first look: two views, one labelled row each, 6 moments, with the timing
      const looks = results.filter((x) => x.name === 'check_motion');
      expect(looks).toHaveLength(2);
      const many = JSON.parse(looks[0]!.text);
      expect(many.views).toEqual(['three_quarter', 'side']);
      expect(many.frames).toHaveLength(6);
      expect(many.timing.facts).toMatchObject({ empty: false, length: 1.2 });
      expect(r.steps.map((x) => x.text)).toContain('Checking the motion from 2 angles');
      const look = looks[1]!;
      expect(look).toMatchObject({ isError: false, images: 1 });
      const head = JSON.parse(look.text);
      expect(head.frames).toHaveLength(12);
      expect(head.rendersLeft).toBe(0);
      expect(head.timing.facts).toMatchObject({ empty: false, length: 1.2 });
      expect(head.timing.facts.fadeShape).not.toBe('late_drop');
      expect(head.timing.facts.impactFrame).toBeCloseTo(head.timing.facts.impact, 1);
      expect(head.timing.checks.map((c: { check: string }) => c.check)).toContain('impact_frame');
      expect(head.timing.checks.filter((c: { verdict: string }) => c.verdict === 'fail')).toEqual([]);
      expect(r.steps.map((x) => x.text)).toContain('Checking the timing in motion');
      // the graph was checked as it is, with no fails, and from a second direction: finish reused that report and saved
      // at once (its result ends the run, so it is not sent back)
      expect(results.filter((x) => x.name === 'finish')).toHaveLength(0);
      expect(r.steps.map((x) => x.text)).not.toContain('Checking the timing before saving');
      expect(r.steps.map((x) => x.text)).not.toContain('Looking from more angles before saving');
      expect(r.version).toBe(2);
    } finally {
      await t.close();
    }
  });

  it('finish holds a failing graph back once with the report, the next finish saves', async () => {
    const t = await makeApp({ composer, pipeline, agent: { ...agentOptions(), renderer: poppingRenderer() } });
    try {
      const { effectId } = await setup(t);
      script = (_req, turn) => {
        if (turn === 0) return { tools: [{ name: 'update_layers', input: { graph: { length: 1.2 } } }] };
        return { tools: [{ name: 'finish', input: { note: 'A shorter ice hit; it still cuts off at the end.' } }] };
      };
      const r = await run(t, effectId);
      expect(r.state).toBe('done');
      const finishes = toolResults(lastRequest()).filter((x) => x.name === 'finish');
      // the first finish was held for the timing, the second to look from more angles; the third ended the run (a
      // stand-in renderer draws no look, so the bar does not hold it)
      expect(finishes).toHaveLength(2);
      const held = JSON.parse(finishes[0]!.text);
      const angles = JSON.parse(finishes[1]!.text);
      expect(angles.saved).toBe(false);
      expect(angles.critic).toContain('three_quarter, side, top');
      expect(finishes[1]!.images).toBe(1);
      expect(held.saved).toBe(false);
      expect(held.critic).toContain('Not saved yet');
      expect(held.checks.find((c: { check: string }) => c.check === 'pops_off')).toMatchObject({ verdict: 'fail' });
      expect(r.steps.map((x) => x.text)).toContain('Checking the timing before saving');
      expect(r.version).toBe(2);
    } finally {
      await t.close();
    }
  });

  it('finish holds an effect below the bar of its look once, check_bar shows the north stars (spec 92e)', async () => {
    const t = await makeApp({ composer, pipeline, agent: { ...agentOptions(), renderer: { ...poppingRenderer(), label: 'test-engine' } } });
    try {
      const { effectId } = await setup(t);
      script = (_req, turn) => {
        if (turn === 0) return { tools: [{ name: 'update_layers', input: { graph: { length: 1.2 } } }] };
        if (turn === 1) return { tools: [{ name: 'measure_space', input: {} }] };
        if (turn === 2) return { tools: [{ name: 'check_bar', input: { pictures: true } }] };
        return { tools: [{ name: 'finish', input: { note: 'A shorter ice hit; it still cuts off at the end.' } }] };
      };
      const r = await run(t, effectId);
      expect(r.state).toBe('done');
      const results = toolResults(lastRequest());
      const bar = results.find((x) => x.name === 'check_bar')!;
      const answer = JSON.parse(bar.text);
      expect(['anime', 'semi_real', 'stylized']).toContain(answer.look);
      expect(answer.northStars).toHaveLength(3);
      expect(answer.fix.length).toBeGreaterThan(0);
      expect(bar.images).toBe(1);
      const finishes = results.filter((x) => x.name === 'finish').map((x) => JSON.parse(x.text));
      const held = finishes.find((f) => typeof f.critic === 'string' && f.critic.includes('check_bar'));
      expect(held).toMatchObject({ saved: false });
      expect(held.verdict).not.toBe('at the bar');
      expect(r.version).toBe(2);
    } finally {
      await t.close();
    }
  });

  it('runs no critic for an unchanged graph or without a clip renderer', async () => {
    const { clip: _clip, ...noClip } = poppingRenderer();
    const t = await makeApp({ composer, pipeline, agent: { ...agentOptions(), renderer: noClip } });
    try {
      const { effectId } = await setup(t);
      script = (_req, turn) =>
        turn === 0 ? { tools: [{ name: 'update_layers', input: { graph: { length: 1.2 } } }] } : { tools: [{ name: 'finish', input: { note: 'Shorter, not checked in motion.' } }] };
      const r = await run(t, effectId);
      expect(r.version).toBe(2);
      expect(r.steps.map((x) => x.text)).not.toContain('Checking the timing before saving');
    } finally {
      await t.close();
    }
  });
});

describe('the shared library in a run', () => {
  const clip = createTestClip();
  let clock = Date.parse('2026-11-22T10:00:00Z');
  let t: TestApp;
  beforeAll(async () => {
    t = await makeApp({
      composer, pipeline, catalogue: createCatalogue([createStandInProvider()]), generationLimitUsd: 20, agent: agentOptions(), aiTokens: [AI_TOKEN],
      globalLibrary: { embedder: clip, models: ['fal-ai/nano-banana'], holdMinutes: 60, now: () => clock },
    });
    await t.app.inject({ method: 'PATCH', url: '/api/me/library', payload: { contribute: true, acceptTerms: true } });
  });
  afterAll(() => t.close());

  it('copies a shared texture instead of painting one: no picture of the run is used, the answer says what it saved', async () => {
    // someone's good texture is in the library
    const { projectId, effectId: maker } = await setup(t);
    const made = await t.app.inject({
      method: 'POST', url: `/api/internal/projects/${projectId}/textures`, headers: asAi,
      payload: { ...INFO, prompt: 'one jagged ice shard', kind: 'opaque', effectId: maker },
    });
    expect(made.statusCode, made.body).toBe(201);
    await t.app.inject({ method: 'POST', url: `/api/internal/effects/${maker}/layer-texture`, headers: asAi, payload: { layer: 0, assetId: made.json().id } });
    await t.app.inject({ url: `/api/effects/${maker}/export` });
    clock += 61 * 60_000;
    await t.app.library.tick();
    const [entry] = await t.database.db.select().from(globalAssets);
    expect(entry!.status).toBe('approved');
    clip.aliases.set('shard', entry!.embedding!);

    const other = await setup(t);
    const pics = (await t.database.db.select().from(assets).where(eq(assets.kind, 'generated'))).length;
    script = (req, turn) => {
      switch (turn) {
        case 0:
          return { tools: [{ name: 'make_texture', input: { ...INFO, description: 'a jagged shard, hard edge, for the frost hit', prompt: 'an ice shard', kind: 'opaque' } }] };
        case 1: {
          const r = toolResults(req).find((x) => x.name === 'make_texture')!;
          const first = JSON.parse(r.text.split('\n')[0]!) as { assetId: string; picturesLeft: number; reused?: { reused: boolean; savedUsd: number; message: string } };
          // the run keeps all its pictures
          expect(first.picturesLeft).toBe(DEFAULT_LIMITS.pictures);
          expect(first.reused).toMatchObject({ reused: true, globalAssetId: entry!.id });
          expect(first.reused!.savedUsd).toBeCloseTo(0.0398, 3);
          expect(first.reused!.message).toMatch(/Reused a texture from the shared library/);
          return { tools: [{ name: 'update_layers', input: { edits: [{ op: 'set', layer: 0, param: 'textures', value: [`asset:${first.assetId}`] }] } }] };
        }
        default:
          return { tools: [{ name: 'finish', input: { note: 'Used the shared shard texture.' } }] };
      }
    };
    const r = await run(t, other.effectId);
    expect(r.state, JSON.stringify(r)).toBe('done');
    // nothing was generated or paid for by the run
    expect((await t.database.db.select().from(assets).where(eq(assets.kind, 'generated'))).length).toBe(pics);
    const [row] = await t.database.db.select().from(agentRuns).where(eq(agentRuns.id, r.id));
    expect(row!.generationCostUsd).toBe(0);
    expect((await t.database.db.select().from(librarySavings)).length).toBe(1);
  });

  it('finds a shared entry with find_assets and takes it with use_shared_asset', async () => {
    const { effectId } = await setup(t);
    script = (req, turn) => {
      switch (turn) {
        case 0:
          return { tools: [{ name: 'find_assets', input: { query: 'jagged shard', source: 'global' } }] };
        case 1: {
          const found = JSON.parse(toolResults(req).find((x) => x.name === 'find_assets')!.text) as { assets: { id: string; global: boolean; texture: string | null }[] };
          expect(found.assets).toHaveLength(1);
          expect(found.assets[0]).toMatchObject({ global: true, texture: null });
          return { tools: [{ name: 'view_asset', input: { assetId: found.assets[0]!.id } }, { name: 'use_shared_asset', input: { globalId: found.assets[0]!.id } }] };
        }
        case 2: {
          const results = toolResults(req);
          expect(results.map((x) => [x.name, x.isError])).toEqual([['find_assets', false], ['view_asset', false], ['use_shared_asset', false]]);
          const used = JSON.parse(results.find((x) => x.name === 'use_shared_asset')!.text.split('\n')[0]!) as { assetId: string };
          return { tools: [{ name: 'update_layers', input: { edits: [{ op: 'set', layer: 0, param: 'textures', value: [`asset:${used.assetId}`] }] } }] };
        }
        default:
          return { tools: [{ name: 'finish', input: { note: 'Took the shared shard.' } }] };
      }
    };
    const r = await run(t, effectId);
    expect(r.state, JSON.stringify(r)).toBe('done');
    const v = (await t.app.inject({ url: `/api/effects/${effectId}/versions/${r.version}` })).json();
    expect(v.graph.layers[0].textures[0]).toMatch(/^asset:/);
  });
});

describe('changing an effect: its own look, numbers first, never worse', () => {
  it('a change keeps the base: start_from_exemplar and compose_base are refused without replace, the intro says to keep the look', async () => {
    const t = await makeApp({ composer, pipeline, agent: agentOptions() });
    try {
      const { effectId } = await setup(t);
      script = (_req, turn) => {
        if (turn === 0)
          return {
            tools: [
              { name: 'start_from_exemplar', input: {} },
              { name: 'compose_base', input: { name: 'Ice hit', archetype: 'melee_hit', element: 'frost', weapon: 'blade' } },
            ],
          };
        return { tools: [{ name: 'finish', input: { note: 'Kept the effect as it was.' } }] };
      };
      const r = await run(t, effectId, { task: 'Make it better' });
      const results = toolResults(lastRequest());
      expect(results[0]).toMatchObject({ name: 'start_from_exemplar', isError: true });
      expect(results[0]!.text).toContain('replace: true');
      expect(results[1]).toMatchObject({ name: 'compose_base', isError: true });
      const intro = standIn.requests[standIn.requests.length - 1]!.messages[0]!.content as string;
      expect(intro).toContain('Keep its look: it stays in its style pack (stylized-mobile)');
      expect(intro).toContain('must not score below version 1');
      expect(r.state).toBe('done');
    } finally {
      await t.close();
    }
  });

  it('a request that names another style may move it there', async () => {
    const t = await makeApp({ composer, pipeline, agent: agentOptions() });
    try {
      const { effectId } = await setup(t);
      script = () => ({ text: 'done' });
      await run(t, effectId, { task: 'Make it anime' });
      const intro = standIn.requests[standIn.requests.length - 1]!.messages[0]!.content as string;
      expect(intro).not.toContain('Keep its look');
    } finally {
      await t.close();
    }
  });

  it('holds a change that took parts of the anime look once, when the request did not ask for them', async () => {
    const t = await makeApp({ composer, pipeline, agent: agentOptions() });
    try {
      const { effectId } = await setup(t);
      script = (_req, turn) => {
        if (turn === 0) return { tools: [{ name: 'update_layers', input: { edits: [{ op: 'add', layer: { type: 'glint' } }], graph: { palette: 'anime_fire' } } }] };
        return { tools: [{ name: 'finish', input: { note: 'Added a glint.' } }] };
      };
      const r = await run(t, effectId, { task: 'Make it better' });
      const finishes = toolResults(lastRequest()).filter((x) => x.name === 'finish');
      const held = finishes.map((f) => JSON.parse(f.text)).find((f) => f.drift);
      expect(held).toMatchObject({ saved: false });
      expect(held.drift.join(' ')).toContain('glint layers');
      expect(held.drift.join(' ')).toContain('palette anime_fire');
      expect(r.version).toBe(2); // held once; the next finish saves
    } finally {
      await t.close();
    }
  });

  it('measure_space gives 3D numbers from every camera, the start beside them, and pictures need it first', async () => {
    const t = await makeApp({ composer, pipeline, agent: agentOptions() });
    try {
      const { effectId } = await setup(t);
      script = (_req, turn) => {
        if (turn === 0) return { tools: [{ name: 'update_layers', input: { graph: { length: 1.2 } } }] };
        if (turn === 1) return { tools: [{ name: 'render_frames', input: {} }] };
        if (turn === 2) return { tools: [{ name: 'measure_space', input: {} }] };
        if (turn === 3) return { tools: [{ name: 'render_frames', input: {} }] };
        return { tools: [{ name: 'finish', input: { note: 'A longer ice hit.' } }] };
      };
      const r = await run(t, effectId, { task: 'Make it last longer' });
      const results = toolResults(lastRequest());
      const frames = results.filter((x) => x.name === 'render_frames');
      expect(frames[0]).toMatchObject({ isError: true });
      expect(frames[0]!.text).toContain('measure_space');
      expect(frames[1]).toMatchObject({ isError: false, images: 1 });
      const space = results.find((x) => x.name === 'measure_space')!;
      expect(space.images).toBe(0);
      const a = JSON.parse(space.text);
      expect(Object.keys(a.views).sort()).toEqual(['front', 'game', 'iso', 'side', 'three_quarter', 'top']);
      expect(a.layers.length).toBeGreaterThan(0);
      expect(a.layers[0]).toMatchObject({ layer: expect.any(Number), size: expect.any(Array), centre: expect.any(Array), screen: expect.any(Object) });
      expect(a.vsStart.views.game).toMatchObject({ before: expect.any(Number), now: expect.any(Number) });
      expect(r.version).toBe(2);
      expect(r.steps.map((x) => x.text)).not.toContain('Looking from more angles before saving');
    } finally {
      await t.close();
    }
  });

  it('never saves a change that scores below the version it started from: held once, then the start stays', async () => {
    const t = await makeApp({ composer, pipeline, agent: { ...agentOptions(), renderer: { ...poppingRenderer(), label: 'test-engine' } } });
    try {
      const { effectId } = await setup(t);
      const v1 = (await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}/versions/latest` })).json();
      const all = (v1.graph.layers as unknown[]).map((_, i) => i).slice(1).reverse();
      script = (_req, turn) => {
        if (turn === 0) return { tools: [{ name: 'update_layers', input: { edits: all.map((i) => ({ op: 'remove', layer: i })) } }] };
        if (turn === 1) return { tools: [{ name: 'check_bar', input: {} }] };
        return { tools: [{ name: 'finish', input: { note: 'Cut it down to one layer.' } }] };
      };
      const r = await run(t, effectId, { task: 'Make it better' });
      const results = toolResults(lastRequest());
      const bar = JSON.parse(results.find((x) => x.name === 'check_bar')!.text);
      expect(bar.vsStart).toMatchObject({ version: 1, worse: true });
      expect(bar.vsStart.now).toBeLessThan(bar.vsStart.start);
      const held = results.filter((x) => x.name === 'finish').map((x) => JSON.parse(x.text)).find((f) => typeof f.start === 'number');
      expect(held).toMatchObject({ saved: false });
      expect(held.critic).toContain('below the');
      expect(r.state).toBe('done');
      expect(r.version).toBeNull();
      expect(r.note).toContain('version 1 stays');
      const latest = (await t.app.inject({ method: 'GET', url: `/api/effects/${effectId}/versions/latest` })).json();
      expect(latest.number).toBe(1);
    } finally {
      await t.close();
    }
  });
});
