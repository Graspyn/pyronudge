import { readFileSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { libraryManifestSchema, libraryTexturesOf } from '@fx/shared';
import { DEFAULT_LIBRARY_FILE, DEFAULT_LIBRARY_TEX_DIR, loadLibrary, matchScore } from '../src/tools/library';
import { AI_TOKEN, asAi, effectsDir, makeApp, type TestApp } from './helpers';

// Spec 80a: the bundled asset library. Entries ship as engine textures (lib_*.png) listed in a manifest; find_assets
// lists them after the project's own assets, view_asset shows them, set_layer_texture puts them on a layer by name.

const repo = join(import.meta.dirname, '../../..');

let t: TestApp;
let projectId: string;
let effectId: string;
const get = (url: string) => t.app.inject({ url, headers: asAi });
const post = (url: string, payload: object) => t.app.inject({ method: 'POST', url, payload, headers: asAi });
const find = async (qs: string) => (await get(`/api/internal/projects/${projectId}/assets/find${qs}`)).json().items as Record<string, unknown>[];

beforeAll(async () => {
  // the library lives in a folder of its own: a smoke flipbook (8 x 8) and a ring texture
  const dir = await mkdtemp(join(tmpdir(), 'fx-library-test-'));
  const texDir = join(dir, 'tex');
  await mkdir(texDir, { recursive: true });
  const sheet = await sharp({ create: { width: 128, height: 128, channels: 4, background: { r: 120, g: 120, b: 120, alpha: 1 } } }).png().toBuffer();
  await writeFile(join(texDir, 'lib_fb_smoke_test.png'), sheet);
  await copyFile(join(repo, 'app/fixtures/flare.png'), join(texDir, 'lib_ring_test.png'));
  await copyFile(join(repo, 'app/fixtures/flare.png'), join(texDir, 'lib_shape_test.png'));
  const file = join(dir, 'library.json');
  await writeFile(
    file,
    JSON.stringify({
      format: 'fx-library',
      version: 1,
      made: '2026-11-21',
      entries: [
        {
          name: 'lib_fb_smoke_test',
          kind: 'flipbook',
          grid: [8, 8],
          frames: 64,
          description: 'soft lit smoke puff that swells and thins out',
          tags: ['smoke', 'puff', 'soft'],
          styles: ['realistic'],
          source: { tool: 'bake3d', kind: 'puff', seed: 3, params: { soft: 1 } },
        },
        {
          name: 'lib_ring_test',
          kind: 'texture',
          description: 'shock ring from above with a sharp bright edge',
          tags: ['ring', 'shockwave', 'ground'],
          styles: ['realistic', 'stylized'],
          source: { tool: 'procedural', recipe: 'ring_shock', seed: 1 },
        },
        {
          name: 'lib_shape_test',
          kind: 'texture',
          grid: [4, 4],
          description: 'sixteen glass shards, one per particle',
          tags: ['shard', 'glass', 'shape'],
          styles: ['realistic'],
          source: { tool: 'shapes', shape: 'glass', seed: 1, cells: 'variants' },
        },
        {
          name: 'lib_missing_file',
          kind: 'texture',
          description: 'listed, but its file is not there',
          tags: ['ring', 'missing'],
          styles: ['stylized'],
          source: { tool: 'procedural', recipe: 'ring_rough' },
        },
      ],
    }),
  );
  t = await makeApp({ aiTokens: [AI_TOKEN], library: { file, texDir } });
  projectId = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id;
  const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
  effectId = (await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Hit', graph } })).json().effect.id;
});
afterAll(() => t.close());

describe('the bundled asset library', () => {
  it('finds library entries by words, tags, kind and style, after the project and only with files', async () => {
    const smoke = await find('?query=smoke');
    expect(smoke.map((a) => a.id)).toEqual(['lib_fb_smoke_test']);
    expect(smoke[0]).toMatchObject({ texture: 'lib_fb_smoke_test', library: true, kind: 'flipbook', grid: [8, 8], frames: 64, styles: ['realistic'] });
    expect(smoke[0]!.madeFrom).toMatchObject({ tool: 'library', source: 'render3d', kind: 'puff', seed: 3 });
    expect((await find('?query=ring')).map((a) => a.id)).toEqual(['lib_ring_test']);
    expect((await find('?tags=ring,shockwave')).map((a) => a.id)).toEqual(['lib_ring_test']);
    expect((await find('?kind=flipbook')).map((a) => a.id)).toEqual(['lib_fb_smoke_test']);
    const shard = await find('?query=shard');
    expect(shard[0]).toMatchObject({ id: 'lib_shape_test', kind: 'texture', grid: [4, 4], frames: null });
    expect(shard[0]!.madeFrom).toMatchObject({ tool: 'library', kind: 'glass' });
    expect((await find('?kind=sound')).length).toBe(0);
    expect((await find('?style=stylized')).map((a) => a.id)).toEqual(['lib_ring_test']);
    expect((await find('?source=project')).length).toBe(0);
    expect((await find('?source=library&limit=1')).length).toBe(1);
    expect((await find('?query=nothingmatches')).length).toBe(0);
  });

  it('ranks a name or tag match over a description match', () => {
    const e = libraryManifestSchema.parse({
      format: 'fx-library',
      version: 1,
      entries: [{ name: 'lib_a', kind: 'texture', description: 'soft ring', tags: ['smoke', 'puff'], styles: ['realistic'], source: { tool: 'procedural' } }],
    }).entries[0]!;
    expect(matchScore(e, 'smoke')).toBe(2);
    expect(matchScore(e, 'ring')).toBe(1);
    expect(matchScore(e, 'smo rin')).toBe(3);
    expect(matchScore(e, 'fire')).toBe(0);
  });

  it('shows an entry: a texture on the plate, a flipbook as a contact sheet', async () => {
    const tex = await get('/api/internal/assets/lib_ring_test/view');
    expect(tex.statusCode).toBe(200);
    expect(tex.headers['content-type']).toContain('image/png');
    const fb = await get('/api/internal/assets/lib_fb_smoke_test/view');
    expect(fb.statusCode).toBe(200);
    const meta = await sharp(fb.rawPayload).metadata();
    expect(meta.width).toBe(4 * 192);
    expect((await get('/api/internal/assets/lib_nope/view')).statusCode).toBe(404);
  });

  it('serves entry files for the web player and 404 for others', async () => {
    const res = await t.app.inject({ url: '/api/library/lib_ring_test.png' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect((await t.app.inject({ url: '/api/library/lib_missing_file.png' })).statusCode).toBe(404);
    expect((await t.app.inject({ url: '/api/library/..%2Fpainted.png' })).statusCode).toBe(404);
  });

  it('puts an entry on a layer by name; a flipbook on a sprite gets its grid and frames', async () => {
    const graph = (await t.app.inject({ url: `/api/effects/${effectId}/versions/latest` })).json().graph as { layers: { type: string }[] };
    const sprite = graph.layers.findIndex((l) => l.type === 'sprite');
    expect(sprite).toBeGreaterThanOrEqual(0);
    const res = await post(`/api/internal/effects/${effectId}/layer-texture`, { layer: sprite, assetId: 'lib_fb_smoke_test' });
    expect(res.statusCode).toBe(201);
    const after = (await t.app.inject({ url: `/api/effects/${effectId}/versions/latest` })).json().graph;
    expect(after.layers[sprite]).toMatchObject({ textures: ['lib_fb_smoke_test'], grid: [8, 8], frames: 64 });
    expect(libraryTexturesOf(after)).toContain('lib_fb_smoke_test');
    const bad = await post(`/api/internal/effects/${effectId}/layer-texture`, { layer: sprite, assetId: 'lib_nope' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toContain('find_assets');
  });

  it('puts a particle shape sheet on a sparks layer with its cells', async () => {
    const before = (await t.app.inject({ url: `/api/effects/${effectId}/versions/latest` })).json().graph as { layers: { type: string }[] };
    const graph = { ...before, layers: [...before.layers, { type: 'sparks' }] };
    const v = await t.app.inject({ method: 'POST', url: `/api/effects/${effectId}/versions`, payload: { graph } });
    expect(v.statusCode).toBe(201);
    const layer = graph.layers.length - 1;
    const res = await post(`/api/internal/effects/${effectId}/layer-texture`, { layer, assetId: 'lib_shape_test' });
    expect(res.statusCode).toBe(201);
    const after = (await t.app.inject({ url: `/api/effects/${effectId}/versions/latest` })).json().graph;
    expect(after.layers[layer]).toMatchObject({ textures: ['lib_shape_test'], cells: [4, 4] });
    const view = await get('/api/internal/assets/lib_shape_test/view');
    expect(view.statusCode).toBe(200);
  });
});

describe("the repository's library", () => {
  it('loads, every entry has its file, and paid generation stays under the cap', () => {
    const raw = libraryManifestSchema.parse(JSON.parse(readFileSync(DEFAULT_LIBRARY_FILE, 'utf8')));
    const lib = loadLibrary(DEFAULT_LIBRARY_FILE, DEFAULT_LIBRARY_TEX_DIR);
    expect(lib.entries.map((e) => e.name)).toEqual(raw.entries.map((e) => e.name));
    expect(raw.entries.filter((e) => e.source.tool === 'paint').length).toBeLessThanOrEqual(40);
    const paid = raw.entries.reduce((sum, e) => sum + (e.source.costUsd ?? 0), 0);
    expect(paid).toBeLessThan(5);
    for (const style of ['realistic', 'stylized'] as const) expect(lib.entries.some((e) => e.styles.includes(style))).toBe(true);
  });
});
