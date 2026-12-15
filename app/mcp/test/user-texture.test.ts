import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pipeline } from '@fx/api/src/pipeline';
import { jsonOf, makeEnv, type TestEnv } from './helpers';

// The user's New texture in the studio: the kind's form, a look, size and value range, the texture check, and one more
// try when the picture is not a texture.

const prompts: { text: string; kind: string; look?: string | undefined; fixes?: string[] | undefined }[] = [];
const converted: Record<string, unknown>[] = [];
/** The issues the texture check answers, one entry per conversion, in order. */
let checks: string[][] = [];
const pipeline: Pipeline = {
  texturePrompt: async (text, kind, o) => (prompts.push({ text, kind, look: o?.look, fixes: o?.fixes }), { prompt: `TEX ${text}`, image_size: 'square_hd' }),
  flipbookPrompt: async () => ({ prompt: '' }),
  async texture(input, output, o) {
    converted.push({ ...o });
    // another size per call, so every conversion is a new file (the same bytes would answer the stored asset)
    const side = 16 + converted.length;
    await sharp(input).resize(side, side).greyscale().ensureAlpha().png().toFile(output);
    return { kind: o.kind, bg: 'black', vlo: o.vlo ?? 0.42, vhi: o.vhi ?? 1, width: 32, height: 32, check: { issues: checks.shift() ?? [] } };
  },
  async flipbook() {
    throw new Error('not here');
  },
};

let env: TestEnv;
let projectId: string;
let effectId: string;

beforeAll(async () => {
  env = await makeEnv({ pipeline });
  const mcp = await env.connect();
  const call = async (name: string, args: Record<string, unknown>) => jsonOf(await mcp.callTool({ name, arguments: args }));
  projectId = (await call('create_project', { name: 'Textures' })).id;
  effectId = (await call('compose_effect', { projectId, name: 'Hit', archetype: 'hero_frost_prison', element: 'frost' })).effectId;
});
afterAll(() => env.close());

const textures = async () => (await env.tools.listEffectAssets(env.user, { effectId })).assets.filter((a) => a.kind === 'texture');

describe('a texture the user makes', () => {
  it('passes look, size and value range on, and keeps a good first picture', async () => {
    prompts.length = 0;
    converted.length = 0;
    checks = [[]];
    const t = await env.tools.makeUserTexture(env.user, {
      projectId, effectId, prompt: 'a star-shaped hit flash', kind: 'glow', look: 'realistic', size: '256x256', vlo: 0.2, vhi: 0.9,
    });
    expect(t).toMatchObject({ kind: 'texture', effectId });
    expect(t.notes ?? []).toEqual([]);
    expect(prompts).toEqual([{ text: 'a star-shaped hit flash', kind: 'glow', look: 'realistic', fixes: [] }]);
    expect(converted).toEqual([{ kind: 'glow', vlo: 0.2, vhi: 0.9, size: '256x256' }]);
    expect((await textures()).map((a) => a.id)).toContain(t.id);
  });

  it('asks once more with the fixes when the picture is not a texture, and keeps only the better one', async () => {
    prompts.length = 0;
    const before = (await textures()).length;
    checks = [['edge', 'background'], []];
    const t = await env.tools.makeUserTexture(env.user, { projectId, effectId, prompt: 'a scorch mark', kind: 'decal' });
    expect(prompts.map((p) => p.fixes)).toEqual([[], ['edge', 'background']]);
    expect(t.notes ?? []).toEqual([]);
    const now = await textures();
    expect(now).toHaveLength(before + 1);
    expect(now.map((a) => a.id)).toContain(t.id);
  });

  it('says what is still wrong after the second try; colour alone is no reason to ask again', async () => {
    prompts.length = 0;
    checks = [['edge'], ['edge']];
    const t = await env.tools.makeUserTexture(env.user, { projectId, effectId, prompt: 'a jagged shard', kind: 'opaque' });
    expect(prompts).toHaveLength(2);
    expect(t.notes).toEqual([expect.stringMatching(/touches the edge/)]);
    prompts.length = 0;
    checks = [['colour']];
    const c = await env.tools.makeUserTexture(env.user, { projectId, effectId, prompt: 'an orange puff', kind: 'smoke' });
    expect(prompts).toHaveLength(1);
    expect(c.notes).toEqual([expect.stringMatching(/uses only its brightness/)]);
  });

  it('refuses a range the wrong way round and unknown fields', async () => {
    await expect(env.tools.makeUserTexture(env.user, { projectId, effectId, prompt: 'a glow', vlo: 0.8, vhi: 0.2 })).rejects.toThrow(/dark end/);
    await expect(env.tools.makeUserTexture(env.user, { projectId, effectId, prompt: 'a glow', description: 'x' })).rejects.toThrow();
  });
});
