import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fxGraphSchema } from '@fx/shared';
import { createPythonPipeline, DEFAULT_PIPELINE_DIR, type Pipeline } from '@fx/api/src/pipeline';
import { jsonOf, makeEnv, textOf } from './helpers';

// Spec 10c over MCP: make_flipbook with source render3d, and describe_flipbook_kinds.

const standIn: Pipeline = {
  texturePrompt: async () => ({ prompt: '', image_size: 'square_hd' }),
  flipbookPrompt: async () => ({ prompt: '' }),
  texture: async () => {
    throw new Error('not used');
  },
  flipbook: async () => {
    throw new Error('not used');
  },
  async bake3d(outDir, o) {
    await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 90, g: 90, b: 90, alpha: 1 } } }).png().toFile(join(outDir, 'flipbook.png'));
    await sharp({ create: { width: 8, height: 8, channels: 3, background: '#222' } }).webp().toFile(join(outDir, 'flipbook_preview.webp'));
    return { kind: o.kind, seed: o.seed, frames: 64, grid: 8, cell: 8, anchor: 'bottom', ground: false, params: { lumps: 14 }, seconds: 0.1 };
  },
  describeBake3d: async () => ({ available: true, kinds: [], params: [] }),
};

async function session(pipeline: Pipeline) {
  const env = await makeEnv({ pipeline });
  const mcp = await env.connect();
  const call = async (name: string, args: Record<string, unknown> = {}) => (await mcp.callTool({ name, arguments: args })) as CallToolResult;
  const projectId = jsonOf(await call('create_project', { name: 'Dust' })).id as string;
  const effectId = jsonOf(await call('compose_effect', { projectId, name: 'Slam', archetype: 'hero_frost_prison', element: 'frost' })).effectId as string;
  const graph = jsonOf(await call('get_effect', { effectId })).graph as { layers: { type: string }[] };
  return { env, mcp, call, projectId, effectId, sprite: graph.layers.findIndex((l) => l.type === 'sprite') };
}

/** make_flipbook render3d, then set_layer_texture on the sprite layer; the stored graph must pass the schema. */
async function makeAndPlace(s: Awaited<ReturnType<typeof session>>, args: Record<string, unknown>) {
  const r = await s.call('make_flipbook', { projectId: s.projectId, effectId: s.effectId, source: 'render3d', description: 'a rendered cloud of dust', tags: ['dust', 'cloud'], ...args });
  expect(r.isError, textOf(r)).toBeFalsy();
  const a = jsonOf(r);
  expect(a).toMatchObject({ kind: 'flipbook', origin: 'ai', effectId: s.effectId });
  const facts = JSON.parse(textOf(r).split('\n')[1]!);
  expect(facts).toMatchObject({ texture: `asset:${a.id}`, grid: [8, 8] });
  const v = await s.call('set_layer_texture', { effectId: s.effectId, layer: s.sprite, assetId: a.id });
  expect(v.isError, textOf(v)).toBeFalsy();
  const graph = jsonOf(await s.call('get_effect', { effectId: s.effectId })).graph;
  expect(graph.layers[s.sprite].textures).toEqual([`asset:${a.id}`]);
  expect(() => fxGraphSchema.parse(graph)).not.toThrow();
  const lib = jsonOf(await s.call('list_assets', { projectId: s.projectId }));
  expect(lib.map((x: { id: string }) => x.id)).not.toContain(a.id);
  return { asset: a, facts };
}

describe('render3d over MCP (stand-in)', () => {
  let s: Awaited<ReturnType<typeof session>>;
  beforeAll(async () => (s = await session(standIn)));
  afterAll(() => s.env.close());

  it('makes a 3D flipbook, reports anchor and ground, and puts it on a sprite', async () => {
    const { facts } = await makeAndPlace(s, { kind: 'dust', seed: 3, params: { lumps: 14 } });
    expect(facts).toMatchObject({ frames: 64, anchor: 'bottom', ground: false });
  });

  it('describes the kinds, and refuses a paint kind for render3d', async () => {
    const d = await s.call('describe_flipbook_kinds');
    expect(jsonOf(d)).toMatchObject({ available: true });
    const bad = await s.call('make_flipbook', { projectId: s.projectId, source: 'render3d', kind: 'splash', description: 'a splash', tags: ['splash', 'water'] });
    expect(bad.isError).toBe(true);
  });
});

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
const real = () => createPythonPipeline({ pythonPath: PY, pipelineDir: DEFAULT_PIPELINE_DIR });

describe.skipIf(!hasPipeline || hasBpy)('render3d over MCP without Blender', () => {
  it('says available: false and make_flipbook answers the install hint', async () => {
    const s = await session(real());
    try {
      expect(jsonOf(await s.call('describe_flipbook_kinds'))).toMatchObject({ available: false });
      const r = await s.call('make_flipbook', { projectId: s.projectId, effectId: s.effectId, source: 'render3d', description: 'a rendered cloud of dust', tags: ['dust', 'cloud'] });
      expect(r.isError).toBe(true);
      expect(textOf(r)).toContain('Install pipeline/requirements-3d.txt');
    } finally {
      await s.env.close();
    }
  });
});

describe.skipIf(!hasBpy)('render3d over MCP with Blender', () => {
  it('bakes a burst, puts it on a sprite layer, and the graph stays valid', async () => {
    const s = await session(real());
    try {
      expect(jsonOf(await s.call('describe_flipbook_kinds'))).toMatchObject({ available: true });
      const { asset, facts } = await makeAndPlace(s, { kind: 'burst', seed: 1, frames: 16, cell: 64 });
      expect(asset).toMatchObject({ width: 512, height: 512 });
      expect(facts).toMatchObject({ frames: 16, anchor: 'center', ground: false });
    } finally {
      await s.env.close();
    }
  }, 120_000);
});
