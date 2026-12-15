import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCatalogue } from '@fx/api/src/models';
import type { GenerateRequest } from '@fx/api/src/models/types';
import type { Pipeline } from '@fx/api/src/pipeline';
import { jsonOf, makeEnv, repo, textOf, type TestEnv } from './helpers';

// Variants (plan workstream A): 2 to 4 of an asset with seeds seed, seed + 1, ... on one numbered sheet.

const flare = join(repo, 'app/fixtures/flare.png');
const editSeeds: unknown[] = [];
const pipeline: Pipeline = {
  texturePrompt: async (text) => ({ prompt: `TEX ${text}`, image_size: 'square_hd' }),
  flipbookPrompt: async (_k, _m, o) => ({ prompt: `FB ${o.story}` }),
  async texture(input, output, o) {
    await sharp(input).resize(32, 32).greyscale().ensureAlpha().png().toFile(output);
    return { kind: o.kind, bg: 'black', vlo: 0.42, vhi: 1, width: 32, height: 32 };
  },
  async flipbook(input, outDir, o) {
    await sharp(input).resize(64, 64).modulate({ brightness: 1 + (o.seed ?? 1) / 10 }).png().toFile(join(outDir, `${o.name}.png`));
    await sharp(input).resize(16, 16).webp().toFile(join(outDir, `${o.name}_preview.webp`));
    return { name: o.name, grid: [8, 8], cells: 64, cell_px: 8 };
  },
  async edit(input, output, list) {
    editSeeds.push(list.map((e) => ('seed' in e ? e.seed : null)));
    const seed = list.find((e) => 'seed' in e && e.seed !== undefined) as { seed: number } | undefined;
    await sharp(input).rotate((seed?.seed ?? 0) * 7, { background: '#0000' }).resize(32, 32).png().toFile(output);
    return { width: 32, height: 32 };
  },
};

const prompts: GenerateRequest[] = [];
let failFrom = Infinity;
const images = createCatalogue([
  {
    id: 'fal',
    label: 'test',
    listModels: async (kind) =>
      kind === 'image'
        ? [{
            id: 'test/model', provider: 'fal', kind, name: 'Test', description: '', licence: 'commercial', tags: [],
            price: { amount: 0.04, unit: 'images', currency: 'USD' }, priceText: '$0.04', estimate: { amount: 0.04, currency: 'USD' },
          }]
        : [],
    generate: async (_m, req) => {
      prompts.push(req);
      if (prompts.length >= failFrom) throw new Error('provider down');
      // another picture per seed, like a real model
      const bytes = await sharp(flare).modulate({ hue: (req.seed ?? 0) * 40 }).png().toBuffer();
      return { bytes, mime: 'image/png', cost: null };
    },
    submit: async () => ({ ref: {} }),
    poll: async () => ({ state: 'failed', error: 'no' }),
  },
]);

let env: TestEnv;
let mcp: Client;
let projectId: string;
let effectId: string;
const call = async (name: string, args: Record<string, unknown> = {}) => (await mcp.callTool({ name, arguments: args })) as CallToolResult;
const said = { description: 'jagged ice shard, hard edge, neutral grey', tags: ['ice', 'shard'] };

beforeAll(async () => {
  env = await makeEnv({ pipeline, images });
  mcp = await env.connect();
  projectId = jsonOf(await call('create_project', { name: 'Variants' })).id;
  effectId = jsonOf(await call('compose_effect', { projectId, name: 'Shard', archetype: 'hero_frost_prison', element: 'frost' })).effectId;
});
afterAll(() => env.close());

describe('variants', () => {
  it('make_texture: three seeds, three textures, one sheet', async () => {
    const before = (await env.tools.spendingLeft(env.user)).spentUsd;
    prompts.length = 0;
    const r = await call('make_texture', { projectId, effectId, prompt: 'a jagged ice shard', kind: 'opaque', seed: 5, variants: 3, ...said });
    expect(r.isError, textOf(r)).toBeFalsy();
    const out = jsonOf(r);
    expect(out.variants.map((v: { n: number; seed: number }) => [v.n, v.seed])).toEqual([[1, 5], [2, 6], [3, 7]]);
    expect(new Set(out.variants.map((v: { id: string }) => v.id)).size).toBe(3);
    expect(prompts.map((p) => p.seed)).toEqual([5, 6, 7]);
    const sheet = r.content.find((c) => c.type === 'image') as { data: string };
    const meta = await sharp(Buffer.from(sheet.data, 'base64')).metadata();
    expect([meta.width, meta.height]).toEqual([1024, 2 * (512 + 36)]);
    expect((await env.tools.spendingLeft(env.user)).spentUsd).toBeCloseTo(before + 0.12, 6);
    const row = await env.tools.getAsset(env.user, { id: out.variants[1].id });
    expect(row.madeFrom).toMatchObject({ tool: 'make_texture', seed: 6 });
  });

  it('a model without seeds is asked for another variation in words', async () => {
    prompts.length = 0;
    await env.tools.makeTexture(env.user, { projectId, prompt: 'a frost ring', kind: 'glow', seed: 9, ...said });
    expect(prompts[0]!.prompt).toMatch(/\(variation 9\)$/);
  });

  it('stops at a failure after the first variant and answers what it made', async () => {
    prompts.length = 0;
    failFrom = 3;
    const r = await call('make_texture', { projectId, prompt: 'a cracked ice shard', kind: 'opaque', seed: 20, variants: 4, ...said });
    failFrom = Infinity;
    expect(r.isError, textOf(r)).toBeFalsy();
    const out = jsonOf(r);
    expect(out.variants).toHaveLength(2);
    expect(out.stopped).toMatch(/^Stopped after 2 of 4/);
  });

  it('edit_texture: the seeded edits change per variant, at no cost', async () => {
    const tex = await env.tools.importImage(env.user, {
      projectId, base64: (await readFile(flare)).toString('base64'), textureKind: 'glow', ...said,
    });
    const before = (await env.tools.spendingLeft(env.user)).spentUsd;
    editSeeds.length = 0;
    const r = await call('edit_texture', {
      projectId, assetId: tex.texture!.id, edits: [{ op: 'warp', amount: 6 }, { op: 'soften' }, { op: 'erode', amount: 0.3 }],
      seed: 10, variants: 2, ...said,
    });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(editSeeds).toEqual([[10, null, 11], [11, null, 12]]);
    expect(jsonOf(r).variants).toHaveLength(2);
    expect((await env.tools.spendingLeft(env.user)).spentUsd).toBe(before);
  });

  it('make_flipbook: variants of a picture with mode animate', async () => {
    const pic = (await env.tools.importImage(env.user, { projectId, base64: (await readFile(flare)).toString('base64') })).picture;
    const r = await call('make_flipbook', { projectId, imageAssetId: pic.id, kind: 'magic', mode: 'animate', variants: 2, description: 'a magic flash', tags: ['magic', 'flash'] });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(jsonOf(r).variants).toEqual([
      expect.objectContaining({ n: 1, seed: 1, grid: [8, 8], frames: 64 }),
      expect.objectContaining({ n: 2, seed: 2 }),
    ]);
  });

  it('refuses variants of a converted picture and out-of-range counts', async () => {
    const pic = (await env.tools.listAssets(env.user, { projectId, origin: 'ai', kind: 'generated' }))[0]!;
    expect(textOf(await call('make_texture', { projectId, sourceAssetId: pic.id, variants: 2, ...said }))).toContain('need a prompt');
    expect((await call('make_texture', { projectId, prompt: 'x shard', variants: 5, ...said })).isError).toBe(true);
  });
});
