// Spec 70: the tools the MCP tuning runs added or changed: compose into an effect, graph fields and shift on
// update_effect_layers, recipes, render_frames and score_render without a judge.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { createStandInRenderer } from '@fx/api/src/agent/render';
import { loadRecipes } from '@fx/api/src/tools/recipes';
import { applyGraphFields } from '@fx/api/src/tools/effects';
import { MAX_RECIPES, recipeLayers, type FxGraph } from '@fx/shared';
import { createMcpServer, touchedLayers } from '../src/server';
import { APP_URL, jsonOf, makeEnv, textOf, type TestEnv } from './helpers';

let env: TestEnv;
let mcp: Client;
let projectId: string;
let effectId: string;

const call = (name: string, args: Record<string, unknown> = {}, client = mcp) =>
  client.callTool({ name, arguments: args }) as Promise<CallToolResult>;
const graphOf = async (id = effectId) => jsonOf(await call('get_effect', { effectId: id })).graph as FxGraph;

/** A client on a server with the stand-in renderer (no Godot), as the stdio server has the engine's. */
async function withRenderer(): Promise<Client> {
  const server = createMcpServer({ tools: env.tools, user: async () => env.user, appUrl: APP_URL, renderer: createStandInRenderer(), tmpDir: env.deps.tmpDir });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

beforeAll(async () => {
  env = await makeEnv();
  mcp = await env.connect();
  projectId = jsonOf(await call('create_project', { name: 'Tuning' })).id;
  // the user's effect: made empty, with a description, as the studio makes it
  const made = await env.tools.createEffect(env.user, { projectId, name: 'User effect', description: 'a quick sword hit' });
  effectId = made.effect.id;
});
afterAll(() => env.close());

describe('compose_effect into an effect', () => {
  it('saves the composed graph as the next version of that effect and says what the stage shows', async () => {
    const r = await call('compose_effect', { effectId, name: 'hit', archetype: 'melee_hit', element: 'holy', weapon: 'blade' });
    expect(r.isError, textOf(r)).toBeFalsy();
    const out = jsonOf(r);
    expect(out).toMatchObject({ effectId, name: 'User effect', version: 2, length: 0.5, impact: 0.06 });
    expect(out.stage.role).toBe('strike');
    expect(out.layers).toMatch(/^0:/);
    const list = jsonOf(await call('list_effects', { projectId }));
    expect(list).toHaveLength(1); // no new effect
    expect((await graphOf()).layers.length).toBeGreaterThan(3);
  });

  it('keeps the stage without the slots\' own start, and asks for a project or an effect', async () => {
    await call('set_stage', { effectId, role: 'strike', target: { animation: 'hit_heavy', start: 0.5 } });
    await call('compose_effect', { effectId, name: 'hit', archetype: 'melee_hit', element: 'holy', weapon: 'blade' });
    const g = await graphOf();
    expect(g.stage?.target).toMatchObject({ animation: 'hit_heavy' });
    expect(g.stage?.target).not.toHaveProperty('start');
    const bad = await call('compose_effect', { name: 'x', archetype: 'melee_hit', element: 'holy' });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain('Give projectId for a new effect, or effectId');
  });
});

describe('update_effect_layers with graph fields', () => {
  it('sets the palette and the length and shows the layers it set or added in full', async () => {
    const r = await call('update_effect_layers', {
      effectId,
      edits: [
        { op: 'set', layer: 1, param: 'life', value: 0.2 },
        { op: 'add', layer: { type: 'hitflash', strength: 0.4 }, at: 0 },
      ],
      graph: { palette: 'frost', length: 0.8 },
    });
    expect(r.isError, textOf(r)).toBeFalsy();
    const out = jsonOf(r);
    expect(out.graph).toMatchObject({ palette: 'frost', length: 0.8 });
    expect(Object.keys(out.changed)).toEqual(['0', '2']);
    expect(out.changed['0']).toEqual({ type: 'hitflash', strength: 0.4 });
    expect(out.changed['2'].life).toBe(0.2);
    expect(out.note).toContain('palette = "frost"');
  });

  it('takes graph fields without edits, and refuses an unknown palette or nothing at all', async () => {
    const ok = await call('update_effect_layers', { effectId, graph: { scale: 0.9 } });
    expect(ok.isError, textOf(ok)).toBeFalsy();
    expect((await graphOf()).scale).toBe(0.9);
    const bad = await call('update_effect_layers', { effectId, graph: { palette: 'pink' } });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain('Unknown palette "pink"');
    const none = await call('update_effect_layers', { effectId, edits: [] });
    expect(none.isError).toBe(true);
  });

  it('shift moves impact, length and plain starts, not layers that count from an event', () => {
    const g = {
      format: 'fxgraph',
      version: '0.2',
      impact: 0.3,
      length: 1,
      layers: [{ type: 'sprite', start: 0.3 }, { type: 'sprite' }, { type: 'sprite', start: -0.1, start_at: 'impact' }],
    } as FxGraph;
    const s = applyGraphFields(g, { shift: 0.8 });
    expect(s).toMatchObject({ impact: 1.1, length: 1.8 });
    expect(s.layers.map((l) => l.start)).toEqual([1.1, 0.8, -0.1]);
    expect(applyGraphFields(g, { shift: -0.5 }).layers.map((l) => l.start)).toEqual([0, 0, -0.1]);
    expect(applyGraphFields(g, undefined)).toBe(g);
  });

  it('touchedLayers follows the layers through removes and moves', () => {
    expect(touchedLayers([{ op: 'set', layer: 2, param: 'x', value: 1 }, { op: 'remove', layer: 0 }], 4)).toEqual([1]);
    expect(touchedLayers([{ op: 'add', layer: { type: 'shake' } }, { op: 'move', layer: 3, to: 0 }], 4)).toEqual([0]);
  });
});

describe('recipes', () => {
  it('every file in effects/recipes fits the schema, and there are at most eight', () => {
    const recipes = loadRecipes();
    expect(recipes.length).toBeGreaterThanOrEqual(5);
    expect(recipes.length).toBeLessThanOrEqual(MAX_RECIPES);
    for (const r of recipes) expect(r.layers.length, r.name).toBeGreaterThan(0);
  });

  it('places a recipe on an anchor, from an event, scaled and moved', () => {
    const flash = loadRecipes().find((r) => r.name === 'impact_flash')!;
    const plain = recipeLayers(flash, { recipe: 'impact_flash', delay: 0, size: 1 });
    expect(plain[0]).toMatchObject({ offset: [0, 0.95, 0.35], start_at: 'impact' });
    const placed = recipeLayers(flash, { recipe: 'impact_flash', anchor: 'target:chest', event: 'contact', delay: 0.1, size: 2, offset: [0, 0.2, 0] });
    expect(placed[0]).toMatchObject({ offset: [0, 0.2, 0], anchor: 'target:chest', start_at: 'contact', start: 0.1, size_to: 1.2 });
    expect(placed.find((l) => l.type === 'hitflash')).not.toHaveProperty('anchor');
  });

  it('lists the recipes and adds one as a new version', async () => {
    const list = jsonOf(await call('list_recipes'));
    expect(list.map((r: { name: string }) => r.name)).toContain('shock_ring');
    const before = (await graphOf()).layers.length;
    const r = await call('apply_recipe', { effectId, recipe: 'shock_ring', size: 0.8 });
    expect(r.isError, textOf(r)).toBeFalsy();
    const out = jsonOf(r);
    expect(out.added).toEqual([before, before + 1, before + 2]);
    expect(out.note).toBe('Recipe shock_ring');
    const g = await graphOf();
    expect(g.layers[before + 1]).toMatchObject({ textures: ['shock_ck'], size_to: 2.56, start_at: 'impact' });
    const bad = await call('apply_recipe', { effectId, recipe: 'nope' });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain('Unknown recipe "nope". Recipes: ');
  });
});

describe('render_frames and score_render', () => {
  it('says rendering is not set up on a server without a renderer', async () => {
    const r = await call('render_frames', { effectId });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('GODOT_PATH');
  });

  it('renders the latest version as one picture with the rule score, with the stage row by default', async () => {
    const c = await withRenderer();
    const r = await call('render_frames', { effectId }, c);
    expect(r.isError, textOf(r)).toBeFalsy();
    const head = jsonOf(r);
    expect(head.frames).toHaveLength(8);
    expect(head.score.total).toBe(72);
    const img = r.content.find((b) => b.type === 'image');
    expect(img?.mimeType).toBe('image/png');
    const without = await call('render_frames', { effectId, stage: false, versionId: 1 }, c);
    expect(jsonOf(without).version).toBe(1);
    const tall = (b: CallToolResult) => Buffer.from((b.content.find((x) => x.type === 'image') as { data: string }).data, 'base64').readUInt32BE(20);
    expect(tall(without)).toBeLessThan(tall(r));
    await c.close();
  });

  it('score_render without a judge still answers the rule score when the server can render', async () => {
    const c = await withRenderer();
    const r = jsonOf(await call('score_render', { effectId }, c));
    expect(r).toMatchObject({ available: false, rules: { total: 72, grade: 'B' } });
    expect(jsonOf(await call('score_render', { effectId }))).toEqual({ available: false, reason: 'The judge is not set up on this server.' });
    await c.close();
  });
});
