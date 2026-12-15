import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assetTexturesOf } from '@fx/shared';
import { ApiError } from '../src/errors';
import { buildFalInput, createCatalogue, type GenerateRequest } from '../src/models';
import { createStandInProvider } from '../src/models/standin';
import { createPythonPipeline, DEFAULT_PIPELINE_DIR, type Pipeline } from '../src/pipeline';
import { createTools } from '../src/tools';
import { AI_TOKEN, asAi, fixture, makeApp, multipart, type TestApp } from './helpers';

const INFO = { description: 'a jagged shard, hard edge', tags: ['shard', 'hard-edge'] };

/** Stand-in for the Python pipeline: writes small real pictures and records what it was asked. */
function standIn() {
  const calls: { op: string; args: unknown }[] = [];
  let failNext: ApiError | null = null;
  // the output depends on the input and the options, like the real tools (the library keeps one asset per file)
  const seed = async (input: string, ...opts: unknown[]) =>
    [...(await readFile(input)).subarray(0, 4096), ...Buffer.from(JSON.stringify(opts))].reduce((a, b) => (a * 31 + b) % 251, 7);
  const pngOf = (w: number, h: number, grey: number) =>
    sharp({ create: { width: w, height: h, channels: 4, background: { r: grey, g: grey, b: grey, alpha: 0.8 } } }).png().toBuffer();
  const pipeline: Pipeline = {
    texturePrompt: async (text, kind) => (calls.push({ op: 'texturePrompt', args: { text, kind } }), {
      prompt: `TEX(${kind}) ${text}`,
      image_size: kind === 'strip' ? 'landscape_16_9' : 'square_hd',
    }),
    flipbookPrompt: async (kind, mode, o) => (calls.push({ op: 'flipbookPrompt', args: { kind, mode, ...o } }), {
      prompt: `FB(${kind},${mode}) ${o.story}`,
    }),
    async texture(input, output, o) {
      calls.push({ op: 'texture', args: { input, ...o } });
      if (failNext) {
        const e = failNext;
        failNext = null;
        throw e;
      }
      // different output per kind, so two kinds are two assets
      await writeFile(output, await pngOf(64, 32, await seed(input, o)));
      return { kind: o.kind, bg: 'black', vlo: o.vlo ?? 0.42, vhi: o.vhi ?? 1, width: 64, height: 32 };
    },
    async procedural(kind, output, o) {
      calls.push({ op: 'procedural', args: { kind, ...o } });
      await writeFile(output, await pngOf(64, 64, 40 + (o.seed ?? 1)));
      return { width: 64, height: 64 };
    },
    async flipbook(input, outDir, o) {
      calls.push({ op: 'flipbook', args: { input, ...o } });
      await writeFile(join(outDir, `${o.name}.png`), await pngOf(128, 128, await seed(input, o)));
      await writeFile(join(outDir, `${o.name}_preview.webp`), await sharp(await pngOf(16, 16, 9)).webp().toBuffer());
      return { name: o.name, grid: [8, 8], cells: 64, cell_px: 16, grid_found: '4x4 (gutters)', frames_drawn: 16 };
    },
  };
  return { pipeline, calls, fail: (e: ApiError) => (failNext = e) };
}

/** The generation stand-in's catalogue, recording what each picture was asked with. */
function fakeImages() {
  const asked: { model: string; req: GenerateRequest }[] = [];
  const provider = createStandInProvider();
  const recording = {
    ...provider,
    generate: (model: Parameters<typeof provider.generate>[0], req: GenerateRequest) => {
      asked.push({ model: model.id, req });
      return provider.generate(model, req);
    },
  };
  return { catalogue: createCatalogue([recording]), asked };
}

describe('pipeline routes', () => {
  let t: TestApp;
  let projectId: string;
  let pictureId: string;
  const s = standIn();
  const g = fakeImages();

  beforeAll(async () => {
    t = await makeApp({ pipeline: s.pipeline, catalogue: g.catalogue, aiTokens: [AI_TOKEN] });
    projectId = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id;
    const up = multipart('flare.png', await fixture('flare.png'), 'image/png');
    pictureId = (await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/assets`, ...up })).json().id;
  });
  afterAll(() => t.close());

  // the texture tools are the AI's: internal routes with the AI's token
  const post = (url: string, payload: object) =>
    t.app.inject({ method: 'POST', url: url.replace(/^\/api\//, '/api/internal/'), payload, headers: asAi });

  it('answers 403 on the internal routes for a normal request', async () => {
    for (const url of [
      `/api/internal/projects/${projectId}/assets/${pictureId}/convert`,
      `/api/internal/projects/${projectId}/flipbooks`,
      `/api/internal/projects/${projectId}/assets/generate`,
      `/api/internal/projects/${projectId}/sounds`,
    ]) {
      for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: AI_TOKEN }]) {
        const r = await t.app.inject({ method: 'POST', url, payload: { as: 'texture' }, headers });
        expect(r.statusCode, `${url} ${JSON.stringify(headers)}`).toBe(403);
        expect(r.json().error.code).toBe('ai_only');
      }
    }
    // the old public routes are gone
    expect((await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/assets/${pictureId}/convert`, payload: { as: 'texture' } })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/flipbooks`, payload: {} })).statusCode).toBe(404);
  });

  it('converts a picture into a texture linked to its source', async () => {
    const r = await post(`/api/projects/${projectId}/assets/${pictureId}/convert`, { as: 'texture', kind: 'smoke', vlo: 0.1 });
    expect(r.statusCode).toBe(201);
    const a = r.json();
    expect(a).toMatchObject({
      kind: 'texture',
      sourceAssetId: pictureId,
      mime: 'image/png',
      fileName: 'flare-smoke.png',
      meta: { texture: { kind: 'smoke', bg: 'black', vlo: 0.1, vhi: 1 } },
      origin: 'ai',
      effectId: null,
      duplicate: false,
    });
    const call = s.calls.findLast((c) => c.op === 'texture')!.args as { input: string; kind: string; vlo: number };
    expect(call).toMatchObject({ kind: 'smoke', vlo: 0.1 });
    expect(call.input).toMatch(/source\.png$/);
    // the same conversion again is the same file: the existing texture comes back
    const again = await post(`/api/projects/${projectId}/assets/${pictureId}/convert`, { as: 'texture', kind: 'smoke', vlo: 0.1 });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ id: a.id, duplicate: true });
    const textures = (await t.app.inject({ url: `/api/projects/${projectId}/assets?kind=texture&origin=ai` })).json().items;
    expect(textures.map((x: { id: string }) => x.id)).toEqual([a.id]);
    // the Library (references) does not list it
    const library = (await t.app.inject({ url: `/api/projects/${projectId}/assets` })).json().items;
    expect(library.map((x: { id: string }) => x.id)).toEqual([pictureId]);
  });

  it('refuses bad input, videos, flipbooks and assets of other projects', async () => {
    const url = `/api/projects/${projectId}/assets/${pictureId}/convert`;
    expect((await post(url, { as: 'texture', kind: 'plasma' })).statusCode).toBe(400);
    expect((await post(url, { as: 'video' })).statusCode).toBe(400);
    expect((await post(url, { as: 'texture', vlo: 0.8, vhi: 0.2 })).statusCode).toBe(400);
    expect((await post(url, { as: 'texture', size: 'huge' })).statusCode).toBe(400);
    const video = multipart('clip.mp4', await fixture('clip.mp4'), 'video/mp4');
    const vid = (await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/assets`, ...video })).json().id;
    const rv = await post(`/api/projects/${projectId}/assets/${vid}/convert`, { as: 'texture' });
    expect(rv.statusCode).toBe(400);
    expect(rv.json().error.message).toMatch(/not a picture/);
    const other = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Q' } })).json().id;
    expect((await post(`/api/projects/${other}/assets/${pictureId}/convert`, { as: 'texture' })).statusCode).toBe(404);
    expect((await post(`/api/projects/${projectId}/assets/not-an-id/convert`, { as: 'texture' })).statusCode).toBe(404);
  });

  it('passes a picture the tools cannot use on as 422 with their message', async () => {
    s.fail(new ApiError(422, 'convert_failed', 'nothing was left after removing the background'));
    const r = await post(`/api/projects/${projectId}/assets/${pictureId}/convert`, { as: 'texture', kind: 'decal' });
    expect(r.statusCode).toBe(422);
    expect(r.json().error).toMatchObject({ code: 'convert_failed', message: 'nothing was left after removing the background' });
  });

  it('generates a texture in one step and keeps the raw picture as its source', async () => {
    const r = await post(`/api/projects/${projectId}/assets/generate`, { prompt: 'A fast slash', use: 'texture', textureKind: 'strip', model: 'fal-ai/flux/dev' });
    expect(r.statusCode).toBe(201);
    const tex = r.json();
    expect(tex).toMatchObject({ kind: 'texture', meta: { texture: { kind: 'strip' } } });
    expect(g.asked.at(-1)).toMatchObject({ model: 'fal-ai/flux/dev', req: { prompt: 'TEX(strip) A fast slash', imageSize: 'landscape_16_9' } });
    const raw = (await t.app.inject({ url: `/api/assets/${tex.sourceAssetId}` })).json();
    expect(raw).toMatchObject({ kind: 'generated', origin: 'ai', prompt: 'A fast slash', model: 'fal-ai/flux/dev', provider: 'fal', costEstimated: true });
    expect(raw.costAmount).toBeGreaterThan(0);
    // the studio's own call takes the same path
    const one = await post(`/api/projects/${projectId}/assets/generate`, { prompt: 'A round flash', use: 'texture' });
    expect(one.json()).toMatchObject({ kind: 'texture', meta: { texture: { kind: 'glow' } } });
  });

  it('makes a flipbook sheet from a prompt with the sheet model and plays its preview', async () => {
    const r = await post(`/api/projects/${projectId}/flipbooks`, { ...INFO, prompt: 'a green poison burst', kind: 'burst', layout: '4x5', seed: 3 });
    expect(r.statusCode).toBe(201);
    const fb = r.json();
    expect(fb).toMatchObject({
      kind: 'flipbook',
      hasPreview: true,
      meta: {
        flipbook: { kind: 'burst', mode: 'sheet', grid: [8, 8], frames: 64, cellPx: 16, notes: { grid_found: '4x4 (gutters)' } },
      },
    });
    expect(s.calls.findLast((c) => c.op === 'flipbookPrompt')!.args).toMatchObject({
      kind: 'burst', mode: 'sheet', story: 'a green poison burst', layout: '4x5', seed: 3, variation: true,
    });
    expect(g.asked.at(-1)).toMatchObject({ model: 'fal-ai/nano-banana', req: { seed: 3 } });
    const raw = (await t.app.inject({ url: `/api/assets/${fb.sourceAssetId}` })).json();
    expect(raw).toMatchObject({ kind: 'generated', prompt: 'a green poison burst', model: 'fal-ai/nano-banana' });
    const pv = await t.app.inject({ url: `/api/assets/${fb.id}/preview` });
    expect(pv.statusCode).toBe(200);
    expect(pv.headers['content-type']).toBe('image/webp');
    expect((await t.app.inject({ url: `/api/assets/${pictureId}/preview` })).statusCode).toBe(404);
  });

  it('animates a still with the chosen model, and makes a flipbook from a library picture', async () => {
    const r = await post(`/api/projects/${projectId}/flipbooks`, { ...INFO, kind: 'puff', mode: 'animate', model: 'fal-ai/flux/dev' });
    expect(r.statusCode).toBe(201);
    expect(g.asked.at(-1)).toMatchObject({ model: 'fal-ai/flux/dev', req: { seed: 1 } });
    expect(s.calls.findLast((c) => c.op === 'flipbookPrompt')!.args).toMatchObject({ story: '', variation: false });
    expect((await t.app.inject({ url: `/api/assets/${r.json().sourceAssetId}` })).json().prompt).toBe('Smoke puff flipbook');

    const before = g.asked.length;
    const r2 = await post(`/api/projects/${projectId}/flipbooks`, { ...INFO, imageAssetId: pictureId, kind: 'magic', grid: '5x4' });
    expect(r2.statusCode).toBe(201);
    expect(g.asked.length).toBe(before); // nothing generated
    expect(r2.json()).toMatchObject({ sourceAssetId: pictureId, fileName: 'flare-flipbook.png' });
    expect(s.calls.findLast((c) => c.op === 'flipbook')!.args).toMatchObject({ kind: 'magic', mode: 'sheet', grid: '5x4' });
    // a flipbook sheet is not turned into another flipbook or a texture
    const fbId = r2.json().id;
    expect((await post(`/api/projects/${projectId}/flipbooks`, { ...INFO, imageAssetId: fbId })).statusCode).toBe(400);
    expect((await post(`/api/projects/${projectId}/assets/${fbId}/convert`, { as: 'texture' })).statusCode).toBe(400);
    expect((await post(`/api/projects/${projectId}/flipbooks`, { ...INFO, imageAssetId: pictureId, grid: 'lots' })).statusCode).toBe(400);
    expect((await post(`/api/projects/${projectId}/flipbooks`, { ...INFO, prompt: 'x', imageAssetId: pictureId })).statusCode).toBe(400);
  });

  it('writes the project textures an effect names into a render folder', async () => {
    const tex = (await t.app.inject({ url: `/api/projects/${projectId}/assets?kind=texture&origin=ai` })).json().items[0];
    const graph = { format: 'fxgraph', layers: [{ kind: 'sprite', textures: [`asset:${tex.id}`, 'glow'] }, { head_texture: `asset:${pictureId}` }] };
    expect(assetTexturesOf(graph).sort()).toEqual([tex.id, pictureId].sort());
    const dir = await mkdtemp(join(tmpdir(), 'fx-tex-'));
    const tools = createTools({ db: t.database.db, storage: t.storage, tmpDir: join(t.dir, 'tmp'), media: t.media });
    const names = await tools.writeEffectTextures(t.user, { graph, dir });
    expect(names.sort()).toEqual([`asset:${tex.id}`, `asset:${pictureId}`].sort());
    expect((await readdir(dir)).sort()).toEqual([`asset_${pictureId}.png`, `asset_${tex.id}.png`].sort());
    await expect(tools.writeEffectTextures(t.user, { graph: { t: 'asset:018f0000-0000-7000-8000-000000000000' }, dir })).rejects.toMatchObject({ status: 400 });
    await rm(dir, { recursive: true, force: true });
  });

  it('answers 503 without the pipeline, and without a picture model when the image key is asked for', async () => {
    const none = await makeApp({ aiTokens: [AI_TOKEN] });
    const p = (await none.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id;
    const up = multipart('flare.png', await fixture('flare.png'), 'image/png');
    const id = (await none.app.inject({ method: 'POST', url: `/api/projects/${p}/assets`, ...up })).json().id;
    const r = await none.app.inject({ method: 'POST', url: `/api/internal/projects/${p}/assets/${id}/convert`, payload: { as: 'texture' }, headers: asAi });
    expect(r.statusCode).toBe(503);
    expect(r.json().error.code).toBe('pipeline_unavailable');
    await none.close();
    const noKey = await makeApp({ pipeline: s.pipeline, aiTokens: [AI_TOKEN] });
    const q = (await noKey.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id;
    const r2 = await noKey.app.inject({ method: 'POST', url: `/api/internal/projects/${q}/flipbooks`, payload: { ...INFO, kind: 'burst', imageSource: 'fal' }, headers: asAi });
    expect(r2.json().error.code).toBe('generation_unavailable');
    // spec 95b: with no image model at all (auto) it is drawn here for free, a still animated in code
    const r3 = await noKey.app.inject({ method: 'POST', url: `/api/internal/projects/${q}/flipbooks`, payload: { ...INFO, kind: 'burst' }, headers: asAi });
    expect(r3.statusCode).toBe(201);
    expect(r3.json().madeFrom).toMatchObject({ imageSource: 'local', mode: 'animate', model: 'fxpipe procedural' });
    await noKey.close();
  });
});

describe('fal request body', () => {
  const api = (props: Record<string, unknown>) =>
    ({ components: { schemas: { MInput: { type: 'object', properties: props } } } }) as Parameters<typeof buildFalInput>[0];

  it('asks for the texture shape as an aspect ratio or a size, and passes the seed', () => {
    const gemini = buildFalInput(
      api({ prompt: {}, aspect_ratio: { enum: ['1:1', '16:9'] }, num_images: {} }),
      'm',
      { kind: 'image', prompt: 'p', imageSize: 'landscape_16_9', seed: 4 },
      { sync: false },
    );
    expect(gemini.body).toEqual({ prompt: 'p', num_images: 1, aspect_ratio: '16:9' });
    const flux = buildFalInput(
      api({ prompt: {}, image_size: { anyOf: [{ enum: ['square_hd', 'landscape_16_9'] }] }, seed: {} }),
      'm',
      { kind: 'image', prompt: 'p', imageSize: 'landscape_16_9', seed: 4 },
      { sync: false },
    );
    expect(flux.body).toEqual({ prompt: 'p', image_size: 'landscape_16_9', seed: 4 });
    expect(buildFalInput(null, 'm', { kind: 'image', prompt: 'p' }, { sync: false }).body).toMatchObject({ image_size: 'square_hd' });
  });

  it('sends the picture to an image edit model (edit_texture)', () => {
    const image = { bytes: Buffer.from('png'), mime: 'image/png' };
    const uri = `data:image/png;base64,${Buffer.from('png').toString('base64')}`;
    const list = buildFalInput(api({ prompt: {}, image_urls: {} }), 'm', { kind: 'image', prompt: 'p', image }, { sync: false });
    expect(list.body).toEqual({ prompt: 'p', image_urls: [uri] });
    const one = buildFalInput(api({ prompt: {}, image_url: {} }), 'm', { kind: 'image', prompt: 'p', image }, { sync: false });
    expect(one.body).toEqual({ prompt: 'p', image_url: uri });
    expect(buildFalInput(null, 'm', { kind: 'image', prompt: 'p', image }, { sync: false }).body).toMatchObject({ image_urls: [uri] });
  });
});

// The real package, when this machine has its Python dependencies (pip install -r pipeline/requirements.txt).
const hasPython = (() => {
  try {
    execFileSync('python3', ['-c', 'import numpy, scipy, PIL'], { cwd: DEFAULT_PIPELINE_DIR, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasPython)('python pipeline', () => {
  const pl = createPythonPipeline({ pythonPath: 'python3', pipelineDir: DEFAULT_PIPELINE_DIR });
  const raw = join(DEFAULT_PIPELINE_DIR, 'tests/fixtures/raw');

  it('converts a fixture and reports the encoding', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fx-py-'));
    const info = await pl.texture(join(raw, 'glow_impact.jpg'), join(dir, 't.png'), { kind: 'glow', size: '256x256' });
    expect(info).toMatchObject({ kind: 'glow', bg: 'black', vlo: 0.42, vhi: 1, width: 256, height: 256 });
    expect((await sharp(join(dir, 't.png')).metadata()).channels).toBe(4);
    await rm(dir, { recursive: true, force: true });
  });

  it('builds prompts, also for text that starts with a dash', async () => {
    expect((await pl.texturePrompt('-a dash first', 'smoke')).prompt).toMatch(/^-a dash first\..*magenta/);
    const fb = await pl.flipbookPrompt('flame', 'sheet', { story: '', layout: '3x3', seed: 2, variation: true });
    expect(fb.prompt).toContain('exactly 3 columns and 3 rows');
  });

  it('gives the brief for an outside image model (get_texture_brief)', async () => {
    const b = await pl.brief!('decal', { subject: '-a frost crack' });
    expect(b).toMatchObject({ for: 'texture', kind: 'decal', background: { colour: '#FF00FF' } });
    expect(b.prompt).toMatch(/^-a frost crack\./);
    const f = await pl.brief!('splash', { mode: 'sheet', layout: '3x3' });
    expect(f).toMatchObject({ for: 'flipbook', grid: { cols: 3, rows: 3 } });
  });

  it('turns an empty picture into a 422 with the message of the tools', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fx-py-'));
    await sharp({ create: { width: 64, height: 64, channels: 3, background: '#000' } }).png().toFile(join(dir, 'black.png'));
    await expect(pl.texture(join(dir, 'black.png'), join(dir, 'o.png'), { kind: 'glow' })).rejects.toMatchObject({
      status: 422,
      code: 'convert_failed',
    });
    await rm(dir, { recursive: true, force: true });
  });

  it('answers 503 when Python is missing', async () => {
    const none = createPythonPipeline({ pythonPath: '/no/such/python', pipelineDir: DEFAULT_PIPELINE_DIR });
    await expect(none.texture('a', 'b', { kind: 'glow' })).rejects.toMatchObject({ status: 503, code: 'pipeline_missing' });
  });

  it('makes a flipbook with a playing preview', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fx-py-'));
    const info = await pl.flipbook(join(raw, 'still_puff.jpg'), dir, { name: 'fb', kind: 'puff', mode: 'animate', seed: 2 });
    expect(info).toMatchObject({ grid: [8, 8], cells: 64, cell_px: 256 });
    expect(existsSync(join(dir, 'fb.png'))).toBe(true);
    expect((await sharp(await readFile(join(dir, 'fb_preview.webp')), { animated: true }).metadata()).pages).toBe(32);
    await rm(dir, { recursive: true, force: true });
  }, 30_000);
});
