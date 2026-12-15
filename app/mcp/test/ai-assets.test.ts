import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pipeline } from '@fx/api/src/pipeline';
import { jsonOf, makeEnv, textOf, type TestEnv } from './helpers';

// Spec 13: an agent connected over MCP is "the AI": it reads the user's references and makes the effect's assets.

const asked: { op: string; args: unknown }[] = [];
const pipeline: Pipeline = {
  texturePrompt: async (text, kind) => (asked.push({ op: 'texturePrompt', args: { text, kind } }), { prompt: `TEX ${text}`, image_size: 'square_hd' }),
  flipbookPrompt: async (kind, mode, o) => (asked.push({ op: 'flipbookPrompt', args: { kind, mode, ...o } }), { prompt: `FB ${o.story}` }),
  async texture(input, output, o) {
    asked.push({ op: 'texture', args: o });
    // the output depends on the options, like the real tool
    const side = o.vlo === undefined ? 32 : 30;
    await sharp(input).resize(side, side).greyscale().ensureAlpha().png().toFile(output);
    return { kind: o.kind, bg: 'black', vlo: o.vlo ?? 0.42, vhi: o.vhi ?? 1, width: 32, height: 32 };
  },
  async flipbook(input, outDir, o) {
    asked.push({ op: 'flipbook', args: o });
    await sharp(input).resize(64, 64).png().toFile(join(outDir, `${o.name}.png`));
    await sharp(input).resize(16, 16).webp().toFile(join(outDir, `${o.name}_preview.webp`));
    return { name: o.name, grid: [8, 8], cells: 64, cell_px: 8 };
  },
};

let env: TestEnv;
let mcp: Client;
let projectId: string;
let effectId: string;
const call = async (name: string, args: Record<string, unknown> = {}) => (await mcp.callTool({ name, arguments: args })) as CallToolResult;

beforeAll(async () => {
  env = await makeEnv({ pipeline });
  mcp = await env.connect();
  projectId = jsonOf(await call('create_project', { name: 'Frost' })).id;
  effectId = jsonOf(await call('compose_effect', { projectId, name: 'Frost prison', archetype: 'hero_frost_prison', element: 'frost' })).effectId;
});
afterAll(() => env.close());

describe('what the AI makes', () => {
  let textureId: string;
  let referenceId: string;

  it('reads the references the user attached, with thumbnails', async () => {
    referenceId = jsonOf({ content: (await call('generate_image', { projectId, prompt: 'blue ice' })).content.filter((c) => c.type === 'text') }).id;
    await env.tools.putEffectReferences(env.user, {
      effectId,
      description: 'An ice cage that shatters',
      references: [{ assetId: referenceId, role: 'style', note: 'these blues' }],
    });
    const r = await call('get_effect_references', { effectId });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(jsonOf(r)).toEqual({
      description: 'An ice cage that shatters',
      references: [expect.objectContaining({ assetId: referenceId, role: 'style', position: 0, note: 'these blues', kind: 'generated' })],
    });
    expect(r.content.filter((c) => c.type === 'image')).toHaveLength(1);
  });

  it('makes a texture from a prompt for the effect', async () => {
    const r = await call('make_texture', { projectId, effectId, prompt: 'a jagged ice shard', kind: 'opaque', description: 'one jagged ice shard, hard edge, neutral grey', tags: ['ice', 'shard', 'jagged'] });
    expect(r.isError, textOf(r)).toBeFalsy();
    const tex = jsonOf({ content: r.content.filter((c) => c.type === 'text') });
    expect(tex).toMatchObject({ kind: 'texture', origin: 'ai', effectId });
    textureId = tex.id;
    expect(asked.find((a) => a.op === 'texturePrompt')!.args).toEqual({ text: 'a jagged ice shard', kind: 'opaque' });
    expect(textOf(r)).toContain(`/e/${effectId}`);
  });

  it('makes a texture from a reference picture, which stays a reference', async () => {
    const r = await call('make_texture', { projectId, effectId, sourceAssetId: referenceId, kind: 'glow', vlo: 0.3, description: 'soft round glow', tags: ['glow', 'round'] });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(jsonOf({ content: r.content.filter((c) => c.type === 'text') })).toMatchObject({ origin: 'ai', sourceAssetId: referenceId });
    expect((await env.tools.getAsset(env.user, { id: referenceId })).origin).toBe('user');
    const both = await call('make_texture', { projectId, prompt: 'x shard', sourceAssetId: referenceId, description: 'a shard', tags: ['a', 'b'] });
    expect(both.isError).toBe(true);
    expect(textOf(both)).toContain('either prompt or sourceAssetId');
  });

  it('makes a flipbook from a prompt and from a picture', async () => {
    const r = await call('make_flipbook', { projectId, effectId, prompt: 'ice shards burst outwards', kind: 'burst', layout: '4x4', description: 'ice shards bursting outwards', tags: ['ice', 'burst'] });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(jsonOf({ content: r.content.filter((c) => c.type === 'text') })).toMatchObject({ kind: 'flipbook', origin: 'ai', effectId });
    const r2 = await call('make_flipbook', { projectId, effectId, imageAssetId: referenceId, kind: 'magic', mode: 'animate', description: 'a magic flash', tags: ['magic', 'flash'] });
    expect(r2.isError, textOf(r2)).toBeFalsy();
  });

  it('makes a sound for the effect', async () => {
    const r = await call('make_sound', { projectId, effectId, prompt: 'a short icy crack', seconds: 2, description: 'short icy crack, glassy ring', tags: ['crack', 'ice'] });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(jsonOf(r)).toMatchObject({ kind: 'sound', origin: 'ai', effectId, mime: 'audio/mpeg' });
  });

  it('puts the texture on a layer and lists what was made, with the layers that use it', async () => {
    const r = await call('set_layer_texture', { effectId, layer: 0, assetId: textureId });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(jsonOf(r).version).toBe(2);
    const g = jsonOf(await call('get_effect', { effectId })).graph;
    expect(g.layers[0].textures).toEqual([`asset:${textureId}`]);
    // a layer without textures and a reference that is no texture are refused with a reason
    const flash = await call('set_layer_texture', { effectId, layer: 5, assetId: textureId });
    expect(textOf(flash)).toContain('has no texture');
    expect(textOf(await call('set_layer_texture', { effectId, layer: 0, assetId: referenceId }))).toContain('make_texture');

    const made = jsonOf(await call('list_effect_assets', { effectId }));
    expect(made.find((a: { id: string }) => a.id === textureId)).toMatchObject({ kind: 'texture', usedBy: [0] });
    expect(made.map((a: { kind: string }) => a.kind).sort()).toEqual(
      expect.arrayContaining(['flipbook', 'flipbook', 'sound', 'texture', 'texture']),
    );
    expect(made.every((a: { origin: string }) => a.origin === 'ai')).toBe(true);
    // the Library side stays references only
    const lib = jsonOf(await call('list_assets', { projectId }));
    expect(lib.map((a: { id: string }) => a.id)).toEqual([referenceId]);
  });

  it('needs a description and 2 to 8 tags on every make tool', async () => {
    for (const [name, args] of [
      ['make_texture', { projectId, effectId, prompt: 'a shard', kind: 'opaque' }],
      ['make_texture', { projectId, effectId, prompt: 'a shard', description: 'a shard', tags: ['one'] }],
      ['make_flipbook', { projectId, effectId, source: 'render3d', kind: 'puff' }],
      ['make_sound', { projectId, effectId, prompt: 'a short icy crack' }],
    ] as const) {
      const r = await call(name, args);
      expect(r.isError, name).toBe(true);
      expect(textOf(r), name).toMatch(/description|tags/);
    }
    const listed = (await mcp.listTools()).tools;
    for (const name of ['make_texture', 'make_flipbook', 'make_sound']) {
      const t = listed.find((x) => x.name === name)!;
      expect(t.inputSchema.required, name).toEqual(expect.arrayContaining(['description', 'tags']));
      expect(t.description, name).toContain('find_assets');
    }
  });

  it('finds what was made for another effect, looks at it, and uses it again', async () => {
    const other = jsonOf(await call('compose_effect', { projectId, name: 'Frost nova', archetype: 'hero_frost_prison', element: 'frost' })).effectId;
    // by a word of the description, by a tag, and as the texture name to put on a layer
    for (const args of [{ query: 'shard' }, { tags: ['jagged', 'ice'] }, { query: 'jag', kind: 'texture' }]) {
      const r = await call('find_assets', { projectId, ...args });
      expect(r.isError, textOf(r)).toBeFalsy();
      const hit = jsonOf(r).find((a: { id: string }) => a.id === textureId);
      expect(hit, JSON.stringify(args)).toMatchObject({
        texture: `asset:${textureId}`,
        kind: 'texture',
        effectId,
        description: 'one jagged ice shard, hard edge, neutral grey',
        tags: ['ice', 'shard', 'jagged'],
        thumb: expect.stringContaining(`/api/assets/${textureId}/thumb`),
      });
    }
    expect(jsonOf(await call('find_assets', { projectId, query: 'volcano' }))).toEqual([]);
    expect(textOf(await call('find_assets', { projectId, kind: 'picture' }))).toMatch(/kind/);

    const seen = await call('view_asset', { assetId: textureId });
    expect(seen.isError, textOf(seen)).toBeFalsy();
    expect(seen.content.map((c) => c.type)).toEqual(['text', 'image']);

    const flipbook = jsonOf(await call('find_assets', { projectId, kind: 'flipbook' }))[0];
    const sheet = await call('view_asset', { assetId: flipbook.id });
    expect(sheet.content.map((c) => c.type)).toEqual(['text', 'image']);

    const before = jsonOf(await call('find_assets', { projectId })).length;
    const v = await call('set_layer_texture', { effectId: other, layer: 0, assetId: textureId });
    expect(v.isError, textOf(v)).toBeFalsy();
    // nothing was made, and the asset is now used by the effect it was made for and by this one
    expect(jsonOf(await call('find_assets', { projectId })).length).toBe(before);
    const again = jsonOf(await call('find_assets', { projectId, query: 'shard' })).find((a: { id: string }) => a.id === textureId);
    expect(again.useCount).toBe(2);
    expect(jsonOf(await call('list_effect_assets', { effectId: other })).find((a: { id: string }) => a.id === textureId)).toMatchObject({
      usedByEffects: 2,
      description: 'one jagged ice shard, hard edge, neutral grey',
    });
    // deleting is refused while another effect uses it; the effect names come back
    await expect(env.tools.deleteAsset(env.user, { id: textureId })).rejects.toMatchObject({ status: 409, code: 'asset_in_use' });
  });

  it('answers "not found" for another user', async () => {
    const other = await env.connect(await env.otherUser());
    for (const [name, args] of [
      ['get_effect_references', { effectId }],
      ['list_effect_assets', { effectId }],
      ['find_assets', { projectId }],
      ['view_asset', { assetId: textureId }],
      ['make_texture', { projectId, prompt: 'a shard', description: 'a shard', tags: ['a', 'b'] }],
      ['make_sound', { projectId, prompt: 'a crack', description: 'a crack', tags: ['a', 'b'] }],
      ['set_layer_texture', { effectId, layer: 0, assetId: textureId }],
    ] as const) {
      const r = (await other.callTool({ name, arguments: args })) as CallToolResult;
      expect(r.isError, name).toBe(true);
      expect(textOf(r), name).toMatch(/not found/);
    }
  });
});

describe('the shared library over MCP', () => {
  it('lists no shared entries on a server without CLIP, and refuses to use one that does not exist', async () => {
    expect(jsonOf(await call('find_assets', { projectId, query: 'shard', source: 'global' }))).toEqual([]);
    const missing = await call('use_shared_asset', { projectId, effectId, globalId: 'global:01a20527-b89a-709c-97b4-5fea2f573a12' });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toMatch(/not found/i);
    const plain = await call('use_shared_asset', { projectId, effectId, globalId: 'abc' });
    expect(plain.isError).toBe(true);
  });

  it('says in the tool descriptions that a close match is reused and how to skip it', async () => {
    const tools = (await mcp.listTools()).tools;
    const text = (n: string) => tools.find((x) => x.name === n)!.description!;
    expect(text('make_texture')).toMatch(/shared library/);
    expect(text('make_texture')).toMatch(/fresh: true/);
    expect(text('find_assets')).toMatch(/use_shared_asset/);
    expect(JSON.stringify(tools.find((x) => x.name === 'make_flipbook')!.inputSchema)).toContain('fresh');
  });
});
