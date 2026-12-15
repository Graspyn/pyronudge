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

// edit_texture (plan workstream A): free local edits of a texture, and a paid image edit model with a prompt.

const flare = join(repo, 'app/fixtures/flare.png');
const edits: unknown[] = [];
const converted: unknown[] = [];
const pipeline: Pipeline = {
  texturePrompt: async (text) => ({ prompt: `TEX ${text}`, image_size: 'square_hd' }),
  flipbookPrompt: async (_k, _m, o) => ({ prompt: `FB ${o.story}` }),
  async texture(input, output, o) {
    converted.push(o);
    await sharp(input).resize(32, 32).greyscale().ensureAlpha().png().toFile(output);
    return { kind: o.kind, bg: o.kind === 'smoke' ? 'magenta' : 'black', vlo: 0, vhi: 0.36, width: 32, height: 32 };
  },
  async flipbook() {
    throw new Error('not here');
  },
  async edit(input, output, list) {
    edits.push(list);
    // a visible change: the picture flipped, like the real tool would make something new
    await sharp(input).flop().blur(1).png().toFile(output);
    return { width: 32, height: 32 };
  },
};

const sent: GenerateRequest[] = [];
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
      sent.push(req);
      // the edit model answers another picture than it got
      return { bytes: await sharp(flare).negate({ alpha: false }).png().toBuffer(), mime: 'image/png', cost: null };
    },
    submit: async () => ({ ref: {} }),
    poll: async () => ({ state: 'failed', error: 'no' }),
  },
]);

let env: TestEnv;
let mcp: Client;
let projectId: string;
let effectId: string;
let textureId: string;
const call = async (name: string, args: Record<string, unknown> = {}) => (await mcp.callTool({ name, arguments: args })) as CallToolResult;
const said = { description: 'thin soft smoke puff, neutral grey', tags: ['smoke', 'puff', 'thin'] };

beforeAll(async () => {
  env = await makeEnv({
    pipeline,
    images,
    library: { file: join(repo, 'effects/library/library.json'), texDir: join(repo, 'engine/tex') },
  });
  mcp = await env.connect();
  projectId = jsonOf(await call('create_project', { name: 'Edits' })).id;
  effectId = jsonOf(await call('compose_effect', { projectId, name: 'Puff', archetype: 'hero_frost_prison', element: 'frost' })).effectId;
  const r = await env.tools.importImage(env.user, {
    projectId, effectId, base64: (await readFile(flare)).toString('base64'), textureKind: 'smoke',
    description: 'round smoke puff, neutral grey', tags: ['smoke', 'puff'],
  });
  textureId = r.texture!.id;
});
afterAll(() => env.close());

describe('edit_texture', () => {
  it('runs free local edits in order into a new texture; the original stays', async () => {
    const before = (await env.tools.spendingLeft(env.user)).spentUsd;
    const list = [{ op: 'thinner', px: 3 }, { op: 'erode', amount: 0.4, seed: 2 }];
    const r = await call('edit_texture', { projectId, effectId, assetId: textureId, edits: list, ...said });
    expect(r.isError, textOf(r)).toBeFalsy();
    const out = jsonOf({ content: r.content.filter((c) => c.type === 'text') });
    expect(out).toMatchObject({ kind: 'texture', origin: 'ai', effectId, sourceAssetId: textureId, description: said.description });
    expect(edits.at(-1)).toEqual(list);
    const row = await env.tools.getAsset(env.user, { id: out.id });
    expect(row.madeFrom).toMatchObject({ tool: 'edit_texture', kind: 'smoke', sourceAssetId: textureId, edits: list });
    expect(row.meta?.texture?.kind).toBe('smoke');
    expect(textOf(r)).toContain(`"texture":"asset:${out.id}"`);
    expect(r.content.some((c) => c.type === 'image')).toBe(true);
    expect((await env.tools.getAsset(env.user, { id: textureId })).madeFrom?.tool).toBe('make_texture');
    expect((await env.tools.spendingLeft(env.user)).spentUsd).toBe(before);
  });

  it('edits a library texture by name and refuses library flipbooks', async () => {
    const r = await call('edit_texture', { projectId, assetId: 'lib_noise_smoke', edits: [{ op: 'tileable' }], description: 'cloudy noise, tileable', tags: ['noise', 'tileable'] });
    expect(r.isError, textOf(r)).toBeFalsy();
    const out = jsonOf({ content: r.content.filter((c) => c.type === 'text') });
    expect((await env.tools.getAsset(env.user, { id: out.id })).madeFrom).toMatchObject({ sourceAssetId: 'lib_noise_smoke' });
    const fb = await call('edit_texture', { projectId, assetId: 'lib_fb_smoke_soft', edits: [{ op: 'soften' }], ...said });
    expect(textOf(fb)).toContain('is a flipbook');
  });

  it('repaints with an image edit model first when a prompt is given, at its price', async () => {
    const before = (await env.tools.spendingLeft(env.user)).spentUsd;
    const r = await call('edit_texture', { projectId, effectId, assetId: textureId, prompt: 'same puff but more wisps', edits: [{ op: 'soften', px: 2 }], ...said });
    expect(r.isError, textOf(r)).toBeFalsy();
    const req = sent.at(-1)!;
    expect(req.image?.mime).toBe('image/png');
    expect(req.prompt).toMatch(/^same puff but more wisps\. Keep everything else the same.*magenta/);
    expect(converted.at(-1)).toMatchObject({ kind: 'smoke' });
    const out = jsonOf({ content: r.content.filter((c) => c.type === 'text') });
    const row = await env.tools.getAsset(env.user, { id: out.id });
    expect(row.madeFrom).toMatchObject({ tool: 'edit_texture', prompt: 'same puff but more wisps', model: 'fal-ai/nano-banana/edit' });
    expect((await env.tools.spendingLeft(env.user)).spentUsd).toBeCloseTo(before + 0.039, 6);
  });

  it('refuses unknown edit models, pictures that are no texture, and empty asks', async () => {
    expect(textOf(await call('edit_texture', { projectId, assetId: textureId, prompt: 'more wisps', model: 'some/other', ...said }))).toContain('not a known image edit model');
    const pic = (await env.tools.listAssets(env.user, { projectId, origin: 'ai', kind: 'generated' }))[0]!;
    expect(textOf(await call('edit_texture', { projectId, assetId: pic.id, edits: [{ op: 'soften' }], ...said }))).toContain('not a texture');
    expect(textOf(await call('edit_texture', { projectId, assetId: textureId, ...said }))).toContain('Send edits, a prompt, or both');
    expect((await call('edit_texture', { projectId, assetId: textureId, edits: [{ op: 'thinner', px: 99 }], ...said })).isError).toBe(true);
    expect((await call('edit_texture', { projectId, assetId: textureId, edits: [{ op: 'melt' }], ...said })).isError).toBe(true);
  });

  it('acts only in the caller\'s own projects', async () => {
    const other = await env.connect(await env.otherUser());
    const r = await other.callTool({ name: 'edit_texture', arguments: { projectId, assetId: textureId, edits: [{ op: 'soften' }], ...said } });
    expect(r.isError).toBe(true);
  });
});
