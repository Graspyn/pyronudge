// Spec 80a: exemplar retrieval over MCP: get_effect_catalogue names the nearest hero exemplars with why,
// use_exemplar starts an effect from one, render_clip shows an effect in motion as one strip.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { createStandInRenderer } from '@fx/api/src/agent/render';
import type { FxGraph } from '@fx/shared';
import { createMcpServer } from '../src/server';
import { APP_URL, jsonOf, makeEnv, textOf, type TestEnv } from './helpers';

let env: TestEnv;
let mcp: Client;
let projectId: string;
let effectId: string;

const call = (name: string, args: Record<string, unknown> = {}, client = mcp) =>
  client.callTool({ name, arguments: args }) as Promise<CallToolResult>;
const graphOf = async (id = effectId) => jsonOf(await call('get_effect', { effectId: id })).graph as FxGraph;

beforeAll(async () => {
  env = await makeEnv();
  mcp = await env.connect();
  projectId = jsonOf(await call('create_project', { name: 'Exemplars' })).id;
  const made = await env.tools.createEffect(env.user, { projectId, name: 'Frost nova', description: 'a realistic ice burst around the enemy' });
  effectId = made.effect.id;
});
afterAll(() => env.close());

describe('get_effect_catalogue with a request', () => {
  it('lists the exemplars, and with a request names the nearest three with why and the card', async () => {
    const plain = jsonOf(await call('get_effect_catalogue'));
    expect(plain.exemplars).toHaveLength(90);
    expect(plain.stylePacks.map((p: { id: string }) => p.id)).toEqual(['anime', 'anime_manga', 'painterly', 'pixel', 'scifi_hologram', 'dark_fantasy']);
    expect(plain).not.toHaveProperty('nearest');
    expect(plain.elementPresets ?? null).toBeNull(); // only for a request or effect in the anime pack
    const anime = jsonOf(await call('get_effect_catalogue', { request: 'an anime ice burst' }));
    expect(anime.elementPresets).toMatchObject({ pack: 'anime', named: 'ice' });
    expect(anime.elementPresets.elements[0]).toMatchObject({ id: 'ice', palette: 'anime_ice' });
    expect(anime.nearest[0]).toMatchObject({ name: 'anime__area_ice', style: 'anime' });
    const r = jsonOf(await call('get_effect_catalogue', { request: 'a cartoon poison cloud' }));
    expect(r.nearest).toHaveLength(3);
    expect(r.nearest[0]).toMatchObject({ name: 'stylized__poison_cloud', kind: 'poison_cloud', style: 'stylized', palette: null });
    expect(r.nearest[0].why).toContain('kind poison cloud (from "poison")');
    expect(r.nearest[0].card).toContain('Why it works');
    expect(r.nearest[0].score).toBeGreaterThan(r.nearest[1].score);
    const styled = jsonOf(await call('get_effect_catalogue', { request: 'a poison cloud', style: 'realistic' }));
    expect(styled.nearest[0].name).toBe('realistic__poison_cloud');
  });
});

describe('use_exemplar', () => {
  it('starts from the nearest exemplar to the effect\'s own description, keeping the name', async () => {
    const r = await call('use_exemplar', { effectId });
    expect(r.isError, textOf(r)).toBeFalsy();
    const head = jsonOf(r);
    expect(head).toMatchObject({ effectId, version: 2, exemplar: { name: 'realistic__area_ice' }, palette: 'frost' });
    expect(head.why).toContain('kind area ice');
    expect(textOf(r)).toContain('Why it works');
    const g = await graphOf();
    expect(g).toMatchObject({ name: 'Frost nova', style_pack: 'realistic', palette: 'frost' });
    expect(g.stage?.performer).toMatchObject({ animation: 'cast' });
  });

  it('takes an exemplar by name and the colour the words name', async () => {
    const head = jsonOf(await call('use_exemplar', { effectId, exemplar: 'stylized__projectile', request: 'a holy bolt' }));
    expect(head).toMatchObject({ exemplar: { name: 'stylized__projectile' }, palette: 'holy' });
    expect(head.why).toMatch(/^asked for by name/);
    expect((await graphOf()).palette).toBe('holy');
    const own = jsonOf(await call('use_exemplar', { effectId, exemplar: 'stylized__projectile', palette: 'shadow' }));
    expect(own.palette).toBe('shadow');
  });

  it('puts an exemplar in a style pack, and apply_style_pack switches the effect to another one', async () => {
    const id = (await env.tools.createEffect(env.user, { projectId, name: 'Pack test' })).effect.id;
    const head = jsonOf(await call('use_exemplar', { effectId: id, exemplar: 'stylized__projectile', stylePack: 'pixel' }));
    expect(head).toMatchObject({ stylePack: 'pixel', palette: 'retro' });
    const g = await graphOf(id);
    expect(g).toMatchObject({ style_pack: 'pixel', palette: 'retro' });
    expect(g.layers.filter((l) => l.type === 'stylize')).toHaveLength(1);
    const r = await call('apply_style_pack', { effectId: id, stylePack: 'dark_fantasy' });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(jsonOf(r)).toMatchObject({ stylePack: 'dark_fantasy', palette: 'soulfire' });
    const after = await graphOf(id);
    expect(after.style_pack).toBe('dark_fantasy');
    expect(after.layers.filter((l) => l.type === 'stylize')).toHaveLength(1);
    const bad = await call('apply_style_pack', { effectId: id, stylePack: 'vaporwave' });
    expect(textOf(bad)).toContain('Unknown style pack "vaporwave"');
  });

  it('refuses an unknown exemplar or palette', async () => {
    const a = await call('use_exemplar', { effectId, exemplar: 'nope' });
    expect(a.isError).toBe(true);
    expect(textOf(a)).toContain('Unknown exemplar "nope"');
    const b = await call('use_exemplar', { effectId, palette: 'plaid' });
    expect(b.isError).toBe(true);
    expect(textOf(b)).toContain('Unknown palette "plaid"');
  });
});

type L = { type: string; textures?: string[]; texture?: string; mode?: number };
const tex = (l: L) => [...(l.textures ?? []), ...(l.texture ? [l.texture] : [])].join(' ');
// an effect of its own, so the version numbers the render_clip test expects of effectId stay
let remixId: string;

describe('use_exemplar in another element', () => {
  beforeAll(async () => {
    remixId = (await env.tools.createEffect(env.user, { projectId, name: 'Slam', description: 'a slam' })).effect.id;
  });

  it('an icy slam gets ice shards and a frost mark from the frost kit, not only a blue tint', async () => {
    const head = jsonOf(await call('use_exemplar', { effectId: remixId, request: 'an icy heavy slam, realistic' }));
    expect(head).toMatchObject({ exemplar: { name: 'realistic__heavy_slam' }, palette: 'frost', kit: 'frost' });
    const layers = (await graphOf(remixId)).layers as L[];
    expect(layers.some((l) => /crystal|lib_shape_ice/.test(tex(l)))).toBe(true);
    expect(layers.find((l) => l.type === 'ground_mark')).toMatchObject({ mark: 'frost_pool', texture: 'lib_pt_frost_patch' });
    expect(layers.some((l) => /rock|dust/.test(tex(l)))).toBe(false);
  });

  it('kit false only recolours', async () => {
    const head = jsonOf(await call('use_exemplar', { effectId: remixId, request: 'an icy heavy slam, realistic', kit: false }));
    expect(head).not.toHaveProperty('kit');
    const layers = (await graphOf(remixId)).layers as L[];
    expect(layers.find((l) => l.type === 'ground_mark')).toMatchObject({ mark: 'molten' });
  });
});

describe('remix_effect', () => {
  it('makes three directions, ranks them by the rules without a judge, and saves the best', async () => {
    await call('use_exemplar', { effectId: remixId, exemplar: 'stylized__heavy_slam' });
    const r = await call('remix_effect', { effectId: remixId, changes: 'icier and bigger, less screen shake' });
    expect(r.isError, textOf(r)).toBeFalsy();
    const head = jsonOf(r);
    expect(head.rankedBy).toBe('rules');
    expect(head.read).toEqual(expect.arrayContaining(['bigger', 'less screen shake']));
    expect(head.directions.map((d: { direction: string }) => d.direction).sort()).toEqual(['bold', 'close', 'other']);
    expect(head.directions[0].rank).toBe(1);
    expect(head.saved).toBe(head.directions[0].direction);
    expect(head.directions[0].sound.cues).toContain('shatter');
    const g = await graphOf(remixId);
    expect(g.palette).toBe('frost');
    expect(g.scale).toBeGreaterThan(1.2);
    expect(g.layers.length).toBeLessThanOrEqual(14);
    expect(textOf(r)).toContain(`${APP_URL}/p/${projectId}/e/${remixId}`);
  });

  it('saves the direction asked for', async () => {
    await call('use_exemplar', { effectId: remixId, exemplar: 'realistic__dash' });
    const head = jsonOf(await call('remix_effect', { effectId: remixId, changes: 'fire', direction: 'other' }));
    expect(head.saved).toBe('other');
    const g = await graphOf(remixId);
    expect((g.layers as L[]).some((l) => /lib_sim_fire_body/.test(tex(l)))).toBe(true);
  });

  it('ranks by the judge when it can score', async () => {
    const env2 = await makeEnv();
    let n = 0;
    const scoreGraph = async () => {
      n++;
      // the third direction fits best
      return { match: { score: n === 3 ? 0.9 : 0.4, uncertainty: 0.1 }, quality: { score: 0.5, uncertainty: 0.1 }, gotStyle: { pack: 'stylized', detected: 'stylized', confidence: 1 }, rules: null } as never;
    };
    const server = createMcpServer({ tools: env2.tools, user: async () => env2.user, appUrl: APP_URL, judge: { scoreRender: async () => ({ available: false, reason: 'x' }) as never, scoreGraph } });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '1' });
    await Promise.all([server.connect(a), client.connect(b)]);
    const p = jsonOf(await call('create_project', { name: 'Judge' }, client)).id;
    const made = await env2.tools.createEffect(env2.user, { projectId: p, name: 'Slam', description: 'a slam' });
    await call('use_exemplar', { effectId: made.effect.id, exemplar: 'stylized__heavy_slam' }, client);
    const head = jsonOf(await call('remix_effect', { effectId: made.effect.id, changes: 'icier' }, client));
    expect(head.rankedBy).toBe('judge');
    expect(head.saved).toBe('other');
    expect(head.directions[0].match.score).toBe(0.9);
    await env2.close();
  });

  it('says what it cannot read', async () => {
    const r = await call('remix_effect', { effectId: remixId, changes: 'with a dragon' });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('Nothing in "with a dragon"');
  });
});

describe('render_clip', () => {
  it('says rendering is not set up without a renderer', async () => {
    const r = await call('render_clip', { effectId });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('GODOT_PATH');
  });

  it('renders evenly spaced moments as one strip, in a window when asked', async () => {
    const server = createMcpServer({ tools: env.tools, user: async () => env.user, appUrl: APP_URL, renderer: createStandInRenderer(), tmpDir: env.deps.tmpDir });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const c = new Client({ name: 'test', version: '1' });
    await Promise.all([server.connect(a), c.connect(b)]);
    const r = await call('render_clip', { effectId, frames: 8, from: 0.3, to: 1.0 }, c);
    expect(r.isError, textOf(r)).toBeFalsy();
    const head = jsonOf(r);
    expect(head.times).toEqual([0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]);
    expect(head.version).toBe(4);
    const img = r.content.find((x) => x.type === 'image') as { data: string; mimeType: string };
    expect(img.mimeType).toBe('image/png');
    const png = Buffer.from(img.data, 'base64');
    expect(png.readUInt32BE(16)).toBe(4 * 480); // four large frames a row
    expect(head.camera).toBe('three_quarter');
    // the timing of the whole effect, measured on every frame against the bare stage, and the critic's checks
    expect(head.timing.facts).toMatchObject({ empty: false });
    expect(head.timing.facts.impactFrame).toBeCloseTo(head.impact, 1);
    expect(head.timing.curve.energy.length).toBeGreaterThan(8);
    expect(head.timing.checks.map((x: { check: string }) => x.check)).toContain('impact_frame');
    expect(head.timing.checks.filter((x: { verdict: string }) => x.verdict === 'fail')).toEqual([]);
    expect(head.timing.exemplar).toMatchObject({ name: 'stylized__projectile' }); // the exemplar it was last set to above
    expect(typeof head.timing.verdict).toBe('string');
    const plain = jsonOf(await call('render_clip', { effectId, frames: 4, timing: false, camera: 'wide' }, c));
    expect(plain).not.toHaveProperty('timing');
    expect(plain.camera).toBe('wide');
    const bad = await call('render_clip', { effectId, from: 1, to: 0.5 }, c);
    expect(textOf(bad)).toContain('must be later than');
    await c.close();
  });
});
