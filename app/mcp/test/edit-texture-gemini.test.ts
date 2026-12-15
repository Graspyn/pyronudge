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

// edit_texture with only a Google Gemini key (no fal): a prompt edit goes to the Gemini picture model, at its price.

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
    id: 'gemini',
    label: 'Google Gemini (test)',
    listModels: async (kind) =>
      kind === 'image'
        ? [{
            id: 'gemini-api/gemini-nano-banana-2.1', provider: 'gemini', kind, name: 'Nano Banana 2.1', description: '', licence: 'commercial', tags: [],
            price: { amount: 0.0336, unit: 'images', currency: 'USD' }, priceText: '$0.0336', estimate: { amount: 0.0336, currency: 'USD' },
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
let textureId: string;
const call = async (name: string, args: Record<string, unknown> = {}) => (await mcp.callTool({ name, arguments: args })) as CallToolResult;
const said = { description: 'thin soft smoke puff, neutral grey', tags: ['smoke', 'puff', 'thin'] };

beforeAll(async () => {
  env = await makeEnv({ pipeline, images, library: { file: join(repo, 'effects/library/library.json'), texDir: join(repo, 'engine/tex') } });
  mcp = await env.connect();
  projectId = jsonOf(await call('create_project', { name: 'Gemini edits' })).id;
  const r = await env.tools.importImage(env.user, {
    projectId, base64: (await readFile(flare)).toString('base64'), textureKind: 'smoke',
    description: 'round smoke puff, neutral grey', tags: ['smoke', 'puff'],
  });
  textureId = r.texture!.id;
});
afterAll(() => env.close());

describe('edit_texture with a Gemini key only', () => {
  it('repaints with the Gemini picture model when no model is named', async () => {
    const before = (await env.tools.spendingLeft(env.user)).spentUsd;
    const r = await call('edit_texture', { projectId, assetId: textureId, prompt: 'more wisps', ...said });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(sent.at(-1)!.image?.mime).toBe('image/png');
    const out = jsonOf({ content: r.content.filter((c) => c.type === 'text') });
    const row = await env.tools.getAsset(env.user, { id: out.id });
    expect(row.madeFrom).toMatchObject({ tool: 'edit_texture', model: 'gemini-api/gemini-nano-banana-2.1' });
    expect((await env.tools.spendingLeft(env.user)).spentUsd).toBeCloseTo(before + 0.0336, 6);
  });

  it('takes a named Gemini model, and says fal edit models need a fal key', async () => {
    expect((await call('edit_texture', { projectId, assetId: textureId, prompt: 'cracks', model: 'gemini-api/gemini-nano-banana-2.1', ...said })).isError).toBeFalsy();
    expect(textOf(await call('edit_texture', { projectId, assetId: textureId, prompt: 'cracks', model: 'fal-ai/nano-banana/edit', ...said }))).toMatch(/fal, Gemini or OpenAI key/);
  });
});
