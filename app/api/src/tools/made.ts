// The AI's freer make tools (spec 92d): shader code snippets, procedural meshes, simulated flipbooks, and the perf
// meter. Each makes an AI asset of the effect (or measures a graph); the MCP server and the effect agent call these.

import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import {
  assetInfoInput,
  makeMeshInput,
  makeShaderInput,
  makeSimFlipbookInput,
  type Asset,
  type AssetInfoInput,
  type AssetMadeFrom,
  type FxGraph,
} from '@fx/shared';
import { and, eq } from 'drizzle-orm';
import { assets as assetRows } from '../db/schema';
import { ApiError, badRequest } from '../errors';
import type { Forge } from '../forge';
import { perfAnswer, perfReport, type PerfMeter, type PerfReport } from '../agent/perf';
import { spaceAnswer, spaceReport, type SpaceMeter, type SpaceReport } from '../agent/space';
import { effectInProject, ownedProject, type CurrentUser, type ToolDeps } from './context';
import { parseInput } from './input';
import { toAsset, type assetTools } from './assets';
import type { textureTools } from './textures';

type AssetTools = ReturnType<typeof assetTools>;
type TextureTools = ReturnType<typeof textureTools>;

/** A refusal the AI can act on: what is wrong, one reason per line. */
export class MakeRefused extends ApiError {
  constructor(message: string, details: string[]) {
    super(422, 'make_refused', message, details);
  }
}

export function madeTools(deps: ToolDeps & { forge?: Forge | undefined; perf?: PerfMeter | undefined; space?: SpaceMeter | undefined }, assets: AssetTools, textures: TextureTools) {
  const needForge = (): Forge => {
    if (!deps.forge) throw new ApiError(503, 'forge_unavailable', 'The engine tools (Godot) are not set up on this server.');
    return deps.forge;
  };
  const target = async (user: CurrentUser, projectId: string, effectId: unknown) => {
    await ownedProject(deps, user, projectId, { forWriting: true });
    return { effectId: await effectInProject(deps, user, effectId, projectId) };
  };
  const split = (input: Record<string, unknown>): { info: AssetInfoInput; rest: Record<string, unknown> } => {
    const { description, tags, ...rest } = input;
    return { info: parseInput(assetInfoInput, { description, tags }), rest };
  };
  /** What the AI said about it and how it was made; the first writer wins (as textures.ts annotate). */
  async function annotate(asset: Asset, info: AssetInfoInput, madeFrom: AssetMadeFrom): Promise<Asset> {
    const clean = Object.fromEntries(Object.entries(madeFrom).filter(([, v]) => v !== undefined)) as AssetMadeFrom;
    const [row] = await deps.db
      .update(assetRows)
      .set({ description: info.description, tags: info.tags, madeFrom: clean })
      .where(and(eq(assetRows.id, asset.id), eq(assetRows.description, '')))
      .returning();
    return row ? toAsset(row) : asset;
  }
  const stem = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'made';

  return {
    /**
     * make_shader: a code snippet for the shader layer or a material's code group. Checked (allowed calls, bounded
     * loops), compiled in the engine's material stack and drawn at three moments of its life; a snippet that does
     * not compile is refused with the engine's errors. Free.
     */
    async makeShader(user: CurrentUser, input: { projectId: string; effectId?: unknown } & Record<string, unknown>): Promise<Asset & { cost: number }> {
      const { projectId, effectId, ...withInfo } = input;
      const { info, rest } = split(withInfo);
      const ai = await target(user, projectId, effectId);
      const req = parseInput(makeShaderInput, rest);
      const check = await needForge().checkCode(req.code, { palette: req.palette });
      if (!check.ok) throw new MakeRefused(`The snippet was not stored: ${check.errors[0]}`, check.errors);
      const { asset } = await assets.storeMade(user, {
        projectId,
        kind: 'shader',
        fileName: `${stem(info.description)}.fxcode`,
        mime: 'text/plain',
        bytes: Buffer.from(req.code, 'utf8'),
        preview: check.preview,
        meta: { shader: { cost: check.cost, chars: req.code.length } },
        ai,
        generated: { prompt: info.description, model: 'fx-code', provider: 'local', cost: { amount: 0, currency: 'USD', estimated: false } },
      });
      return { ...(await annotate(asset, info, { tool: 'make_shader' })), cost: check.cost };
    },

    /** The text of a shader asset (for the AI to change it into a new one). */
    async readShaderCode(user: CurrentUser, input: { id: string }): Promise<string> {
      const row = await assets.ownedAssetRow(user, input.id);
      if (row.kind !== 'shader') throw badRequest('This asset is not shader code.');
      return (await assets.readAssetBytes(user, { id: input.id })).toString('utf8');
    },

    /**
     * make_mesh: a procedural mesh from a recipe (parts, booleans, deformers, fracture), built in the engine and
     * stored as .glb for a mesh layer's or a debris layer's `glb`. Free.
     */
    async makeMesh(user: CurrentUser, input: { projectId: string; effectId?: unknown } & Record<string, unknown>): Promise<Asset> {
      const { projectId, effectId, ...withInfo } = input;
      const { info, rest } = split(withInfo);
      const ai = await target(user, projectId, effectId);
      const req = parseInput(makeMeshInput, rest);
      const made = await needForge().makeMesh(req.recipe);
      if (!made.ok) throw new MakeRefused(`The mesh was not made: ${made.why}`, [made.why]);
      const { asset } = await assets.storeMade(user, {
        projectId,
        kind: 'mesh',
        fileName: `${stem(info.description)}.glb`,
        mime: 'model/gltf-binary',
        bytes: made.glb,
        preview: made.preview,
        meta: { mesh: { triangles: made.info.triangles, pieces: made.info.pieces, size: made.info.size, recipe: req.recipe } },
        ai,
        generated: { prompt: info.description, model: 'fx-mesh', provider: 'local', cost: { amount: 0, currency: 'USD', estimated: false } },
      });
      return annotate(asset, info, { tool: 'make_mesh' });
    },

    /** The simulated flipbook kinds, styles and parameters (fxpipe sim3d --describe). */
    async describeSims(_user: CurrentUser) {
      const pl = deps.pipeline;
      if (!pl?.describeSim3d) throw new ApiError(503, 'sim3d_unavailable', 'Simulated flipbooks are not set up on this server.');
      return pl.describeSim3d();
    },

    /**
     * make_sim_flipbook: a fluid (fire, smoke, dust, wisp, explosion) or splash simulated on this server with the
     * parameters the AI picks, packed as an 8 x 8 sheet with motion-vector and normal sheets beside it (sprites and
     * smoke play it smooth with `motion`, smoke lights it with `normal_map`). Free; seconds to a minute.
     */
    async makeSimFlipbook(user: CurrentUser, input: { projectId: string; effectId?: unknown } & Record<string, unknown>): Promise<Asset> {
      const { projectId, effectId, ...withInfo } = input;
      const { info, rest } = split(withInfo);
      const ai = await target(user, projectId, effectId);
      const req = parseInput(makeSimFlipbookInput, rest);
      const pl = deps.pipeline;
      if (!pl?.sim3d) throw new ApiError(503, 'sim3d_unavailable', 'Simulated flipbooks are not set up on this server.');
      await mkdir(deps.tmpDir, { recursive: true });
      const dir = await mkdtemp(join(deps.tmpDir, 'sim-'));
      try {
        const out = await pl.sim3d(dir, { kind: req.kind, style: req.style, seed: req.seed, params: req.params, grid: req.grid, frames: req.frames, cell: req.cell });
        const sheet = await readFile(join(dir, 'sim.png'));
        const companions: Record<string, Buffer> = {};
        for (const c of ['mv', 'n'] as const) if (existsSync(join(dir, `sim_${c}.png`))) companions[c] = await readFile(join(dir, `sim_${c}.png`));
        const strip = existsSync(join(dir, 'sim_preview.png')) ? await readFile(join(dir, 'sim_preview.png')) : null;
        const size = await sharp(sheet).metadata();
        const { asset } = await assets.storeMade(user, {
          projectId,
          kind: 'flipbook',
          fileName: `${req.kind}-${req.style}-seed${req.seed}.png`,
          mime: 'image/png',
          bytes: sheet,
          preview: strip ?? sheet,
          companions,
          width: size.width ?? null,
          height: size.height ?? null,
          meta: {
            flipbook: {
              source: 'sim3d',
              kind: req.kind,
              style: req.style,
              grid: [8, 8],
              frames: req.frames,
              cellPx: req.cell,
              seed: req.seed,
              params: (out.params as Record<string, number> | undefined) ?? req.params ?? {},
              companions: Object.keys(companions) as ('mv' | 'n')[],
              notes: Object.fromEntries(Object.entries(out).filter(([k, v]) => typeof v === 'number' && !['seed', 'frames'].includes(k))),
            },
          },
          ai,
          generated: { prompt: `simulation: ${req.kind}, ${req.style}, seed ${req.seed}`, model: 'fxpipe-sim3d', provider: 'local', cost: { amount: 0, currency: 'USD', estimated: false } },
        });
        return annotate(asset, info, { tool: 'make_sim_flipbook', source: 'sim3d', kind: req.kind, seed: req.seed, ...(req.params ? { params: req.params } : {}) });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },

    /** Where the bar's calibration from the owner's picks is kept (spec 92e), or null. */
    barOverrideFile(): string | null {
      return deps.barFile ?? null;
    },

    /** Where the look check's answers are kept (spec 96b), or null. */
    lookCheckDir(): string | null {
      return deps.lookCheckDir ?? null;
    },

    /**
     * measure_perf: the graph played in the engine at 1280 x 720, frame by frame: particles alive (CPU and GPU), draw
     * calls, overdraw and fill estimates, shader cost, script time per layer; checked against the budget of its style
     * and class. With `web` also the web player's frame time. Free.
     */
    /**
     * measure_space: the graph played in the engine, frame by frame, without a picture: where each layer is in 3D
     * (metres), when it is on stage and biggest, how far it travels, and the share of the screen it covers from every
     * named camera; checks for parts that read from one side only. Free.
     */
    async measureSpace(user: CurrentUser, input: { graph: FxGraph; signal?: AbortSignal | undefined }): Promise<SpaceReport> {
      if (!deps.space) throw new ApiError(503, 'space_unavailable', 'The space meter (Godot) is not set up on this server.');
      await mkdir(deps.tmpDir, { recursive: true });
      const dir = await mkdtemp(join(deps.tmpDir, 'space-'));
      try {
        await textures.writeEffectTextures(user, { graph: input.graph, dir });
        return spaceReport(await deps.space.measure(input.graph, { texDir: dir, signal: input.signal }), input.graph);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },

    /** measure_space's answer for a model (MCP and the agent), with the change against another measure. */
    spaceAnswer,

    async measurePerf(user: CurrentUser, input: { graph: FxGraph; web?: boolean | undefined; signal?: AbortSignal | undefined }): Promise<{ report: PerfReport; answer: ReturnType<typeof perfAnswer> }> {
      if (!deps.perf) throw new ApiError(503, 'perf_unavailable', 'The perf meter (Godot) is not set up on this server.');
      await mkdir(deps.tmpDir, { recursive: true });
      const dir = await mkdtemp(join(deps.tmpDir, 'perf-'));
      try {
        await textures.writeEffectTextures(user, { graph: input.graph, dir });
        const m = await deps.perf.measure(input.graph, { texDir: dir, signal: input.signal, web: input.web });
        const report = perfReport(m.engine, { graph: input.graph, ...(m.web ? { web: m.web } : {}) });
        return { report, answer: perfAnswer(report) };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
