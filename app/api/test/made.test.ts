import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assetUsesOf, checkShaderCode, type FxGraph } from '@fx/shared';
import { createStandInPerfMeter } from '../src/agent/perf';
import { openDatabase, type Database } from '../src/db';
import { createStandInForge, shaderErrors } from '../src/forge';
import { findMediaTools } from '../src/media';
import type { Pipeline } from '../src/pipeline';
import { LocalStorage } from '../src/storage';
import { createTools, ensureDevUser, type CurrentUser, type Tools } from '../src/tools';
import { effectsDir } from './helpers';

// Spec 92d: shader code, procedural meshes, simulated flipbooks and the perf meter, as the tools see them.

const INFO = { description: 'a ring of glyphs that turns slowly', tags: ['ring', 'glyph', 'procedural'] };
const SWIRL = `vec4 fx_code(vec2 uv, float time, float life, vec4 color, vec4 p) {
	vec2 q = fx_polar(uv);
	float n = 0.0;
	for (int i = 0; i < 4; i++) {
		n += fx_noise(vec2(q.x + float(i) * 0.25, q.y - time * 0.2)) * 0.25;
	}
	return vec4(fx_ramp(n), smoothstep(1.0, 0.6, q.y) * color.a);
}`;

describe('checkShaderCode', () => {
  it('takes a snippet of maths, helpers and a bounded loop, with a cost', () => {
    const r = checkShaderCode(SWIRL);
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.cost).toBeGreaterThan(0);
  });

  it('refuses what reaches outside the snippet or does not end', () => {
    const bad = (body: string) => checkShaderCode(`vec4 fx_code(vec2 uv, float time, float life, vec4 color, vec4 p) {\n${body}\n}`);
    expect(bad('while (true) {} return color;').errors.join(' ')).toMatch(/while/);
    expect(bad('return texture(SCREEN_TEXTURE, uv);').ok).toBe(false);
    expect(bad('vec4 c = color; for (int i = 0; i < 1000; i++) { c *= 0.9; } return c;').errors.join(' ')).toMatch(/at most 64/);
    expect(bad('vec4 c = color; for (int i = 0; i < n; i++) { c *= 0.9; } return c;').errors.join(' ')).toMatch(/literal bounds/);
    expect(bad('return vec4(UV, 0.0, 1.0);').errors.join(' ')).toMatch(/Unknown names: UV/);
    expect(checkShaderCode('vec4 main() { return vec4(1.0); }').errors.join(' ')).toMatch(/Define vec4 fx_code/);
    expect(checkShaderCode(`#define X 1\n${SWIRL}`).ok).toBe(false);
  });

  it('lets comments say anything', () => {
    expect(checkShaderCode(`// a while loop would read the texture of the screen\n${SWIRL}`).ok).toBe(true);
  });

  it('reads the compile errors the engine prints', () => {
    const out = 'E 126->  float v = fx_noise(uv) + nope;\nSHADER ERROR: Unknown identifier in expression: \'nope\'.\nE 126->  float v = fx_noise(uv) + nope;\nSHADER ERROR: Unknown identifier in expression: \'nope\'.';
    expect(shaderErrors(out)).toEqual(["Unknown identifier in expression: 'nope'. (at: float v = fx_noise(uv) + nope;)"]);
  });
});

describe('assetUsesOf', () => {
  it('tells textures, code and meshes apart by where they sit', () => {
    const a = '11111111-1111-4111-8111-111111111111';
    const b = '22222222-2222-4222-8222-222222222222';
    const c = '33333333-3333-4333-8333-333333333333';
    const uses = assetUsesOf({
      format: 'fxgraph',
      layers: [
        { type: 'shader', code: `asset:${a}` },
        { type: 'mesh', glb: `asset:${b}`, material: { code: { shader: `asset:${a}` }, base: { tex: `asset:${c}` } } },
        { type: 'debris', glb: `asset:${b}` },
      ],
    });
    expect([...uses.get(a)!]).toEqual(['code']);
    expect([...uses.get(b)!]).toEqual(['mesh']);
    expect([...uses.get(c)!]).toEqual(['texture']);
  });
});

describe('make tools (stand-in engine)', () => {
  let database: Database;
  let dir: string;
  let tools: Tools;
  let user: CurrentUser;
  let projectId: string;
  let effectId: string;
  let graph: FxGraph;
  const sims: unknown[] = [];

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fx-made-'));
    database = await openDatabase({});
    user = await ensureDevUser(database.db);
    const pipeline = {
      async sim3d(outDir: string, o: { kind: string; style: string; seed: number }) {
        sims.push(o);
        for (const f of ['sim.png', 'sim_n.png', 'sim_mv.png', 'sim_preview.png']) {
          await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 200, g: 120, b: 40, alpha: 0.8 } } }).png().toFile(join(outDir, f));
        }
        return { kind: o.kind, style: o.style, seed: o.seed, frames: 64, params: { steps: 120 }, sim_s: 1.5 };
      },
    } as unknown as Pipeline;
    tools = createTools({
      db: database.db,
      storage: new LocalStorage(join(dir, 'storage'), 'secret'),
      tmpDir: join(dir, 'tmp'),
      media: await findMediaTools('ffmpeg', 'ffprobe'),
      pipeline,
      forge: createStandInForge(),
      perf: createStandInPerfMeter(),
      libraryFile: join(dir, 'no-library.json'),
      libraryTexDir: join(dir, 'tex'),
    });
    projectId = (await tools.createProject(user, { name: 'P' })).id;
    graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8')) as FxGraph;
    effectId = (await tools.createEffectWithGraph(user, { projectId, name: 'Hit', note: 'test', graph })).effect.id;
  });
  afterAll(async () => {
    await database.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('make_shader stores a checked snippet as shader code of the effect; a bad one is refused with reasons', async () => {
    const a = await tools.makeShader(user, { projectId, effectId, code: SWIRL, ...INFO });
    expect(a).toMatchObject({ kind: 'shader', origin: 'ai', effectId, hasThumb: true, meta: { shader: { chars: SWIRL.length } } });
    expect(await tools.readShaderCode(user, { id: a.id })).toBe(SWIRL);
    // the same snippet again is the same asset
    expect((await tools.makeShader(user, { projectId, effectId, code: SWIRL, ...INFO })).id).toBe(a.id);
    await expect(tools.makeShader(user, { projectId, effectId, code: SWIRL.replace('i < 4', 'i < n'), ...INFO })).rejects.toMatchObject({
      code: 'make_refused',
    });
  });

  it('make_mesh stores a .glb with its triangles, pieces and recipe; a bad recipe is refused by the schema', async () => {
    const recipe = { parts: [{ shape: 'rock', radius: 0.5 }], deform: [{ op: 'displace', amount: 0.2 }], fracture: { pieces: 6 }, shading: 'flat' };
    const a = await tools.makeMesh(user, { projectId, effectId, recipe, description: 'a cracked boulder in six pieces', tags: ['rock', 'fractured'] });
    expect(a).toMatchObject({ kind: 'mesh', mime: 'model/gltf-binary', meta: { mesh: { pieces: 6, recipe } } });
    await expect(tools.makeMesh(user, { projectId, effectId, recipe: { parts: [{ shape: 'teapot' }] }, ...INFO })).rejects.toMatchObject({ status: 400 });
  });

  it('make_sim_flipbook stores the sheet with its motion and normal sheets, and a render gets all three', async () => {
    const a = await tools.makeSimFlipbook(user, { projectId, effectId, kind: 'fire_body', style: 'toon', seed: 3, ...INFO });
    expect(a).toMatchObject({ kind: 'flipbook', meta: { flipbook: { source: 'sim3d', kind: 'fire_body', style: 'toon', companions: ['mv', 'n'] } } });
    expect(sims.at(-1)).toMatchObject({ kind: 'fire_body', style: 'toon', seed: 3, grid: 96, frames: 64, cell: 256 });
  });

  it('writeEffectTextures writes code, meshes and companion sheets beside the textures', async () => {
    const shader = (await tools.findAssets(user, { projectId, kind: 'shader' }))[0]!;
    const mesh = (await tools.findAssets(user, { projectId, kind: 'mesh' }))[0]!;
    const sim = (await tools.findAssets(user, { projectId, kind: 'flipbook' }))[0]!;
    const g = {
      ...graph,
      layers: [
        { type: 'shader', code: `asset:${shader.id}` },
        { type: 'debris', glb: `asset:${mesh.id}` },
        { type: 'sprite', textures: [`asset:${sim.id}`], motion: 1 },
      ],
    };
    const out = join(dir, 'render-tex');
    await tools.writeEffectTextures(user, { graph: g, dir: out });
    expect((await readdir(out)).sort()).toEqual(
      [`asset_${shader.id}.fxcode`, `asset_${mesh.id}.glb`, `asset_${sim.id}.png`, `asset_${sim.id}_mv.png`, `asset_${sim.id}_n.png`].sort(),
    );
    expect(await readFile(join(out, `asset_${shader.id}.fxcode`), 'utf8')).toBe(SWIRL);
  });

  it('measure_perf checks a graph against the budget of its style and says what to do', async () => {
    const dense = { ...graph, layers: [...graph.layers, { type: 'sparks', count: 400 }] } as FxGraph;
    const { report, answer } = await tools.measurePerf(user, { graph: dense });
    expect(report.style).toBe('stylized');
    expect(report.verdict).toBe('over');
    expect(answer.checks?.map((c) => c.metric)).toContain('cpuParticles');
    expect(answer.advice?.join(' ')).toMatch(/gpu/);
    const light = await tools.measurePerf(user, { graph: { ...graph, layers: graph.layers.slice(0, 2) } as FxGraph });
    expect(light.report.verdict).not.toBe('over');
  });
});

describe('the stand-in forge', () => {
  it('answers a glb-shaped buffer and the shared checks', async () => {
    const f = createStandInForge();
    const m = await f.makeMesh({ parts: [{ shape: 'sphere' }] });
    expect(m.ok && m.glb.subarray(0, 4).toString('ascii')).toBe('glTF');
    expect((await f.checkCode('vec4 nope() {}')).ok).toBe(false);
    const p = join(tmpdir(), `fx-forge-${Date.now()}.png`);
    await writeFile(p, (await f.checkCode(SWIRL)).preview!);
    expect((await sharp(p).metadata()).width).toBe(64);
    await rm(p);
  });
});
