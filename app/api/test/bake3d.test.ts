import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fxGraphSchema } from '@fx/shared';
import { ApiError } from '../src/errors';
import { BAKE3D_INSTALL_HINT, createPythonPipeline, DEFAULT_PIPELINE_DIR, type Bake3dOptions, type Pipeline } from '../src/pipeline';
import { AI_TOKEN, asAi, effectsDir, makeApp, type TestApp } from './helpers';

const INFO = { description: 'a jagged shard, hard edge', tags: ['shard', 'hard-edge'] };

// 3D flipbooks (spec 10c): make_flipbook with source render3d, the flipbook-kinds route, bakes as jobs.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Stand-in for the Python pipeline's 3D route: writes a small sheet per kind and seed, optionally slowly. */
function standIn(opts: { delayMs?: number; fail?: ApiError } = {}) {
  const calls: Bake3dOptions[] = [];
  let active = 0;
  let maxActive = 0;
  const pipeline: Pipeline = {
    texturePrompt: async () => ({ prompt: '', image_size: 'square_hd' }),
    flipbookPrompt: async () => ({ prompt: '' }),
    texture: async () => {
      throw new Error('not used');
    },
    flipbook: async () => {
      throw new Error('not used');
    },
    async bake3d(outDir, o) {
      calls.push(o);
      active += 1;
      maxActive = Math.max(maxActive, active);
      try {
        if (opts.delayMs) await sleep(opts.delayMs);
        if (opts.fail) throw opts.fail;
        const grey = (o.kind.length * 31 + o.seed * 7 + Object.keys(o.params ?? {}).length) % 250;
        await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: grey, g: grey, b: grey, alpha: 0.9 } } })
          .png()
          .toFile(join(outDir, 'flipbook.png'));
        await writeFile(join(outDir, 'flipbook_preview.webp'), await sharp({ create: { width: 8, height: 8, channels: 3, background: '#333' } }).webp().toBuffer());
        return {
          kind: o.kind, seed: o.seed, frames: 64, grid: 8, cell: 8,
          anchor: o.kind === 'dust' || o.kind === 'column' ? 'bottom' : 'center', ground: o.kind === 'ring',
          params: { lumps: 9, ...o.params }, seconds: 0.1,
        };
      } finally {
        active -= 1;
      }
    },
    describeBake3d: async () => ({ available: true, kinds: [], params: [{ name: 'lumps', min: 1, max: 32, type: 'int', what: 'x' }] }),
  };
  return { pipeline, calls, maxActive: () => maxActive };
}

async function setup(t: TestApp) {
  const projectId = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id as string;
  const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
  const effectId = (await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Hit', graph } })).json()
    .effect.id as string;
  const sprite = (graph.layers as { type: string }[]).findIndex((l) => l.type === 'sprite');
  return { projectId, effectId, sprite };
}

const post = (t: TestApp, url: string, payload: object) => t.app.inject({ method: 'POST', url, payload, headers: asAi });

async function untilDone(t: TestApp, jobId: string, ms = 120_000) {
  const end = Date.now() + ms;
  for (;;) {
    const j = (await t.app.inject({ url: `/api/jobs/${jobId}` })).json();
    if (j.state === 'done' || j.state === 'failed' || Date.now() > end) return j;
    await sleep(200);
  }
}

describe('render3d flipbooks (stand-in pipeline)', () => {
  let t: TestApp;
  let ids: Awaited<ReturnType<typeof setup>>;
  const s = standIn();

  beforeAll(async () => {
    t = await makeApp({ pipeline: s.pipeline, aiTokens: [AI_TOKEN] });
    ids = await setup(t);
  });
  afterAll(() => t.close());

  it('makes a 3D flipbook for an effect: an AI flipbook with cost 0, provider local, and its texture name', async () => {
    const r = await post(t, `/api/internal/projects/${ids.projectId}/flipbooks`, { ...INFO,
      effectId: ids.effectId, source: 'render3d', kind: 'dust', seed: 4, params: { lumps: 12 },
    });
    expect(r.statusCode, r.body).toBe(201);
    const a = r.json();
    expect(a).toMatchObject({
      kind: 'flipbook', origin: 'ai', effectId: ids.effectId, sourceAssetId: null, provider: 'local', model: 'blender-bake3d',
      costAmount: 0, costEstimated: false, hasPreview: true, texture: `asset:${a.id}`, fileName: 'dust-3d-seed4.png',
      meta: { flipbook: { source: 'render3d', kind: 'dust', seed: 4, grid: [8, 8], frames: 64, anchor: 'bottom', ground: false, params: { lumps: 12 } } },
    });
    expect(s.calls.at(-1)).toMatchObject({ kind: 'dust', seed: 4, params: { lumps: 12 }, timeoutS: 120 });
    // not in the Library, but made for the effect
    const library = (await t.app.inject({ url: `/api/projects/${ids.projectId}/assets` })).json().items;
    expect(library.map((x: { id: string }) => x.id)).not.toContain(a.id);
    const made = (await t.app.inject({ url: `/api/effects/${ids.effectId}/assets` })).json();
    expect(made.assets.map((x: { id: string }) => x.id)).toContain(a.id);
    // on a sprite layer; the stored graph is still a valid effect graph
    const v = await post(t, `/api/internal/effects/${ids.effectId}/layer-texture`, { layer: ids.sprite, assetId: a.id });
    expect(v.statusCode, v.body).toBe(201);
    const graph = v.json().graph;
    expect(graph.layers[ids.sprite].textures).toEqual([`asset:${a.id}`]);
    expect(() => fxGraphSchema.parse(graph)).not.toThrow();
    // a ring is a ground sprite
    const ring = await post(t, `/api/internal/projects/${ids.projectId}/flipbooks`, { ...INFO, effectId: ids.effectId, source: 'render3d', kind: 'ring' });
    expect(ring.json().meta.flipbook).toMatchObject({ ground: true, anchor: 'center' });
  });

  it('keeps paint as the default source and refuses bad input', async () => {
    const url = `/api/internal/projects/${ids.projectId}/flipbooks`;
    expect((await post(t, url, { ...INFO, source: 'render3d', kind: 'flame' })).statusCode).toBe(400); // a paint kind
    expect((await post(t, url, { ...INFO, source: 'render3d', mode: 'sheet' })).statusCode).toBe(400);
    expect((await post(t, url, { ...INFO, source: 'clay' })).statusCode).toBe(400);
    expect((await post(t, url, { ...INFO, source: 'render3d', seed: -1 })).statusCode).toBe(400);
    // no source: the painted route, which needs a picture model here
    const paint = await post(t, url, { ...INFO, prompt: 'a burst' });
    expect(paint.json().error.code).toBe('generation_unavailable');
    expect((await post(t, url, { ...INFO, source: 'paint', prompt: 'a burst' })).json().error.code).toBe('generation_unavailable');
    // the 3D route is the AI's too
    expect((await t.app.inject({ method: 'POST', url, payload: { source: 'render3d' } })).statusCode).toBe(403);
  });

  it('describes the kinds on the internal route', async () => {
    const r = await t.app.inject({ url: '/api/internal/flipbook-kinds', headers: asAi });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ available: true, params: [{ name: 'lumps' }] });
    expect((await t.app.inject({ url: '/api/internal/flipbook-kinds' })).statusCode).toBe(403);
  });
});

describe('render3d bakes as jobs', () => {
  it('answers a job when the bake takes longer, runs at most BAKE3D_CONCURRENCY at once, keeps it out of the user\'s jobs', async () => {
    const s = standIn({ delayMs: 300 });
    const t = await makeApp({ pipeline: s.pipeline, aiTokens: [AI_TOKEN], bake3d: { syncMs: 50, concurrency: 2 } });
    try {
      const ids = await setup(t);
      const url = `/api/internal/projects/${ids.projectId}/flipbooks`;
      const rs = await Promise.all([1, 2, 3].map((seed) => post(t, url, { ...INFO, effectId: ids.effectId, source: 'render3d', kind: 'puff', seed })));
      for (const r of rs) {
        expect(r.statusCode, r.body).toBe(202);
        expect(r.json()).toMatchObject({ kind: 'flipbook', provider: 'local', model: 'blender-bake3d', state: 'running', asset: null });
      }
      const done = await Promise.all(rs.map((r) => untilDone(t, r.json().id)));
      for (const j of done) expect(j).toMatchObject({ state: 'done', asset: { kind: 'flipbook', origin: 'ai', effectId: ids.effectId } });
      expect(s.maxActive()).toBe(2);
      expect((await t.app.inject({ url: `/api/projects/${ids.projectId}/jobs` })).json().items).toEqual([]);
    } finally {
      await t.close();
    }
  });

  it('marks the job failed with the pipeline\'s message', async () => {
    const msg = 'the 3D bake took longer than 3 seconds and was stopped (5000 frames at 512 px; use fewer frames or a smaller size)';
    const s = standIn({ delayMs: 100, fail: new ApiError(422, 'bake3d_failed', msg) });
    const t = await makeApp({ pipeline: s.pipeline, aiTokens: [AI_TOKEN], bake3d: { syncMs: 20 } });
    try {
      const ids = await setup(t);
      const r = await post(t, `/api/internal/projects/${ids.projectId}/flipbooks`, { ...INFO, source: 'render3d', frames: 5000 });
      expect(r.statusCode).toBe(202);
      expect(await untilDone(t, r.json().id)).toMatchObject({ state: 'failed', error: msg, asset: null });
      // a fast failure is answered directly
      const t2 = await makeApp({ pipeline: standIn({ fail: new ApiError(422, 'bake3d_failed', 'lumps is 40, outside its range of 1 to 32') }).pipeline, aiTokens: [AI_TOKEN] });
      const ids2 = await setup(t2);
      const r2 = await post(t2, `/api/internal/projects/${ids2.projectId}/flipbooks`, { ...INFO, source: 'render3d', params: { lumps: 40 } });
      expect(r2.statusCode).toBe(422);
      expect(r2.json().error.message).toContain('lumps is 40, outside its range of 1 to 32');
      await t2.close();
    } finally {
      await t.close();
    }
  });

  it('answers 503 bake3d_unavailable when the server has no 3D route', async () => {
    const { bake3d: _b, describeBake3d: _d, ...painted } = standIn().pipeline;
    const t = await makeApp({ pipeline: painted, aiTokens: [AI_TOKEN] });
    try {
      const ids = await setup(t);
      const r = await post(t, `/api/internal/projects/${ids.projectId}/flipbooks`, { ...INFO, effectId: ids.effectId, source: 'render3d' });
      expect(r.statusCode).toBe(503);
      expect(r.json().error).toMatchObject({ code: 'bake3d_unavailable', message: BAKE3D_INSTALL_HINT });
      const d = (await t.app.inject({ url: '/api/internal/flipbook-kinds', headers: asAi })).json();
      expect(d).toMatchObject({ available: false, hint: BAKE3D_INSTALL_HINT });
      expect(d.kinds.map((k: { kind: string }) => k.kind)).toEqual(['burst', 'puff', 'pop', 'cloud', 'dust', 'ring', 'column']);
    } finally {
      await t.close();
    }
  });
});

// The real package. PYTHON_PATH picks the Python (the app's setting); its modules decide which checks run.
const PY = process.env.PYTHON_PATH || 'python3';
const has = (code: string) => {
  try {
    execFileSync(PY, ['-c', code], { cwd: DEFAULT_PIPELINE_DIR, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};
const hasPipeline = has('import numpy, scipy, PIL');
const hasBpy = hasPipeline && has('import importlib.util, sys; sys.exit(importlib.util.find_spec("bpy") is None)');

describe.skipIf(!hasPipeline || hasBpy)('python pipeline without Blender', () => {
  it('answers 503 with the install hint, and the kinds say available: false', async () => {
    const t = await makeApp({ pipeline: createPythonPipeline({ pythonPath: PY, pipelineDir: DEFAULT_PIPELINE_DIR }), aiTokens: [AI_TOKEN] });
    try {
      const ids = await setup(t);
      const r = await post(t, `/api/internal/projects/${ids.projectId}/flipbooks`, { ...INFO, effectId: ids.effectId, source: 'render3d' });
      expect(r.statusCode).toBe(503);
      expect(r.json().error).toMatchObject({ code: 'bake3d_unavailable', message: BAKE3D_INSTALL_HINT });
      const d = (await t.app.inject({ url: '/api/internal/flipbook-kinds', headers: asAi })).json();
      expect(d).toMatchObject({ available: false, hint: BAKE3D_INSTALL_HINT });
      expect(d.params.length).toBeGreaterThan(5);
    } finally {
      await t.close();
    }
  });
});

describe.skipIf(!hasBpy)('python pipeline with Blender', () => {
  const pipeline = () => createPythonPipeline({ pythonPath: PY, pipelineDir: DEFAULT_PIPELINE_DIR });

  it('makes a burst for an effect, puts it on a sprite layer, and the graph stays valid', async () => {
    const t = await makeApp({ pipeline: pipeline(), aiTokens: [AI_TOKEN] });
    try {
      const ids = await setup(t);
      const kinds = (await t.app.inject({ url: '/api/internal/flipbook-kinds', headers: asAi })).json();
      expect(kinds.available).toBe(true);
      const r = await post(t, `/api/internal/projects/${ids.projectId}/flipbooks`, { ...INFO,
        effectId: ids.effectId, source: 'render3d', kind: 'burst', seed: 1, frames: 16, cell: 64,
      });
      expect([201, 202]).toContain(r.statusCode);
      const a = r.statusCode === 201 ? r.json() : (await untilDone(t, r.json().id)).asset;
      expect(a).toMatchObject({
        kind: 'flipbook', origin: 'ai', effectId: ids.effectId, width: 512, height: 512, hasPreview: true,
        meta: { flipbook: { source: 'render3d', kind: 'burst', grid: [8, 8], frames: 16, cellPx: 64, anchor: 'center', ground: false } },
      });
      const v = await post(t, `/api/internal/effects/${ids.effectId}/layer-texture`, { layer: ids.sprite, assetId: a.id });
      expect(v.statusCode, v.body).toBe(201);
      expect(() => fxGraphSchema.parse(v.json().graph)).not.toThrow();
      const library = (await t.app.inject({ url: `/api/projects/${ids.projectId}/assets` })).json().items;
      expect(library.map((x: { id: string }) => x.id)).not.toContain(a.id);
    } finally {
      await t.close();
    }
  }, 120_000);

  it('cannot hang the server: an absurd frame count is stopped at the timeout and the job fails', async () => {
    const t = await makeApp({ pipeline: pipeline(), aiTokens: [AI_TOKEN], bake3d: { timeoutS: 4, syncMs: 500 } });
    try {
      const ids = await setup(t);
      const r = await post(t, `/api/internal/projects/${ids.projectId}/flipbooks`, { ...INFO, source: 'render3d', frames: 5000 });
      expect(r.statusCode).toBe(202);
      const j = await untilDone(t, r.json().id, 60_000);
      expect(j).toMatchObject({ state: 'failed', asset: null });
      expect(j.error).toMatch(/longer than 4 seconds and was stopped/);
    } finally {
      await t.close();
    }
  }, 90_000);
});
