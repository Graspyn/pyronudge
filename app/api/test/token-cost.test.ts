import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { planParts } from '../src/agent/parts';
import { playbookSections } from '../src/agent/prompt';
import { createStandInRenderer } from '../src/agent/render';
import { SHAPE_RECIPES, shapeRecipesText } from '../src/agent/shape-recipes';
import { createStandInClient } from '../src/agent/standin';
import type { RunLedger } from '../src/agent/ledger';
import { loadCatalogue } from '../src/compose/catalogue';
import { DEFAULT_ENGINE_DIR } from '../src/compose/engine';
import type { Composer } from '../src/compose';
import { layerSchemaAnswer, LAYER_SCHEMA } from '../src/tools/layer-schema';
import { effectsDir, makeApp, type TestApp } from './helpers';

// Token cost of a run: what every request carries before any work (system prompt and tools, cached together), and
// the ledger that counts where a run's tokens went. The ceilings are characters, a stand-in for tokens that needs no
// API key (about 3.5 characters a token); raise one only on purpose, with what the new text buys.

/** System prompt of the in-app agent, in characters (was 102k before the recipes moved into plan_parts). */
const SYSTEM_CHARS_MAX = 80_000;
/** The tool list of the in-app agent as sent, in characters. */
const TOOLS_CHARS_MAX = 54_000;

const standIn = createStandInClient(() => ({ tools: [{ name: 'finish', input: { note: 'Kept as it was.' } }] }));
const cat = loadCatalogue();
const composer: Composer = {
  planner: 'rules',
  catalogue: cat,
  plan: async () => {
    throw new Error('not used');
  },
  build: async () => {
    throw new Error('not used');
  },
};

describe('token cost of the effect agent', () => {
  let t: TestApp;
  let usageLog: string;
  beforeAll(async () => {
    usageLog = join(await mkdtemp(join(tmpdir(), 'fx-usage-')), 'agent-runs.jsonl');
    t = await makeApp({
      composer,
      usageLog,
      agent: { client: standIn.client, model: 'claude-opus-5-5', limitUsdPerRun: 1.5, renderer: createStandInRenderer(), engineDir: DEFAULT_ENGINE_DIR },
    });
  });
  afterAll(() => t.close());

  it('keeps the cached prefix under its ceiling, and writes the ledger of the run', async () => {
    const projectId = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id as string;
    const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
    const effectId = (await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Ice hit', graph } })).json()
      .effect.id as string;
    const res = await t.app.inject({ method: 'POST', url: `/api/effects/${effectId}/generate`, payload: { task: 'a bit bigger' } });
    expect(res.statusCode, res.body).toBe(202);
    await t.app.agent.settle(res.json().id);

    const req = standIn.requests[0]! as unknown as { system: { text: string; cache_control?: unknown }[]; tools: unknown[] };
    const system = req.system.map((b) => b.text).join('');
    const tools = JSON.stringify(req.tools);
    expect(system.length, `system prompt ${system.length} characters`).toBeLessThan(SYSTEM_CHARS_MAX);
    expect(tools.length, `tool list ${tools.length} characters`).toBeLessThan(TOOLS_CHARS_MAX);
    // the prefix is cached: system and tools are one cache entry, and nothing per run is in it
    expect(req.system.at(-1)!.cache_control).toEqual({ type: 'ephemeral' });
    expect(system).not.toContain(effectId);
    // the recipes' layers are not in it; their one-line index is
    expect(system).not.toContain('"curves":[');
    for (const r of SHAPE_RECIPES) expect(system).toContain(`(${r.name}, role`);

    const lines = (await readFile(usageLog, 'utf8')).trim().split('\n');
    const led = JSON.parse(lines.at(-1)!) as RunLedger;
    expect(led.runId).toBe(res.json().id);
    expect(led.effort).toBe('high');
    expect(led.requests).toBeGreaterThanOrEqual(1);
    expect(led.tokens.output).toBeGreaterThan(0);
    expect(led.firstContext).toBeGreaterThan(0);
    expect(led.tools.finish?.calls).toBe(1);
    expect(led.toolCalls).toBe(1);
  });
});

describe('knowledge on demand', () => {
  it('plan_parts carries the layers of the recipes it names, and any recipe by name', () => {
    const plan = planParts('tentacles wrap the target and drag it down');
    expect(Object.keys(plan.recipes ?? {})).toContain('tentacles_grab');
    const frag = plan.recipes!.tentacles_grab!;
    const recipe = SHAPE_RECIPES.find((r) => r.name === 'tentacles_grab')!;
    expect(frag.layers).toEqual(recipe.layers);
    expect(frag.stage?.motions).toEqual(recipe.motions);

    const byName = planParts('a fire pillar', { recipes: ['fiery_landing', 'nope'] });
    expect(Object.keys(byName.recipes ?? {})).toEqual(expect.arrayContaining(['fire_column', 'fiery_landing']));
    expect(byName.unknownRecipes?.asked).toEqual(['nope']);
    expect(byName.unknownRecipes?.known).toContain('lava_fissure');

    // the 18-prompt rerun: a tornado brief gets the vortex recipe without asking for it by name
    expect(Object.keys(planParts('A wind tornado spins up under the target and lifts it into the air').recipes ?? {})).toContain('vortex_lift');

    // a one-part brief with no recipe carries none
    expect(planParts('a small blue spark').recipes).toBeUndefined();
  });

  it('the playbook lists every recipe in one line for both readers', () => {
    for (const target of ['agent', 'mcp'] as const) {
      const shapes = playbookSections({ rules: '', stock: [], limits: { toolCalls: 10, pictures: 1, flipbooks: 1, renders: 1, usd: 1 }, target }).find(
        (s) => s.id === 'shapes',
      )!;
      expect(shapes.body.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(SHAPE_RECIPES.length);
      expect(shapes.body).toContain('recipes: [names]');
    }
    expect(shapeRecipesText('update_layers').length).toBeLessThan(9_000);
  });

  it('get_layer_schema answers the types, then the parameters of the ones asked for', () => {
    const index = layerSchemaAnswer();
    expect(index.ok && index.answer.types).toEqual(Object.keys(LAYER_SCHEMA));
    expect(JSON.stringify(index.ok && index.answer).length).toBeLessThan(1_000);
    const two = layerSchemaAnswer('sprite, sparks');
    expect(two.ok && Object.keys(two.answer)).toEqual(['sprite', 'sparks']);
    const bad = layerSchemaAnswer('sprite,nope');
    expect(bad.ok).toBe(false);
  });
});
