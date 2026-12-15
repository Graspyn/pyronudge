import { asc, inArray } from 'drizzle-orm';
import {
  assetTexturesOf,
  parseGraph,
  putEffectReferencesInput,
  setLayerTextureInput,
  textureParams,
  type EffectAsset,
  type EffectReference,
  type EffectReferences,
  type EffectVersion,
  type ReferenceRole,
} from '@fx/shared';
import { assets, effectReferences, effects } from '../db/schema';
import { ApiError, badRequest, notFound } from '../errors';
import { isId, newId } from '../ids';
import { toAsset } from './assets';
import type { effectTools } from './effects';
import { and, eq, isNull, ownedProject, touchProject, type CurrentUser, type ToolDeps } from './context';
import { parseInput } from './input';
import { isLibraryName, libraryTools } from './library';
import { assetUsers, useCountsOf } from './reuse';
import { referenceBlocks } from '../agent/references';

type EffectTools = ReturnType<typeof effectTools>;
type AssetRow = typeof assets.$inferSelect;

/** Which asset kinds each role takes. Keyframes are any picture: one moment of the effect. */
const ROLE_FITS: Record<ReferenceRole, { test: (a: AssetRow) => boolean; what: string }> = {
  style: { test: (a) => a.mime.startsWith('image/'), what: 'a picture' },
  motion: { test: (a) => a.mime.startsWith('video/'), what: 'a video' },
  keyframe: { test: (a) => a.mime.startsWith('image/'), what: 'a picture' },
};

/**
 * References of an effect (the user's pictures, videos, keyframes and description) and the assets the AI made for it
 * (spec 13).
 */
export function referenceTools(deps: ToolDeps, effectsApi: EffectTools, library = libraryTools()) {
  const { db } = deps;

  /**
   * Puts a library entry (spec 80a) on a layer by its plain name. A flipbook on a sprite also sets the sprite's grid and
   * frames, so the sheet plays as frames instead of showing whole; a particle shape sheet on a sparks layer sets its
   * `cells`, so each particle shows one shape.
   */
  async function setLibraryTexture(
    user: CurrentUser,
    effectId: string,
    req: { layer: number; assetId: string; param?: string | undefined; add: boolean },
  ): Promise<EffectVersion> {
    const entry = library.libraryEntry(req.assetId);
    if (!entry) throw badRequest(`There is no library entry "${req.assetId}". find_assets with source "library" lists them.`);
    const latest = await effectsApi.getVersion(user, { effectId, number: 'latest' });
    const parsed = parseGraph(latest.graph);
    if (!parsed.ok) throw new ApiError(422, 'invalid_graph', 'The latest version is not a valid effect graph.');
    const layer = parsed.graph.layers[req.layer] as { type: string; [k: string]: unknown } | undefined;
    if (!layer) throw badRequest(`There is no layer ${req.layer}; the effect has ${parsed.graph.layers.length} layers.`);
    const params = textureParams(layer.type);
    if (params.length === 0) throw badRequest(`Layer ${req.layer} (${layer.type}) has no texture.`);
    const param = req.param
      ? params.find((p) => p.name === req.param)
      : (params.find((p) => p.name === 'textures') ?? params.find((p) => p.name === 'texture') ?? params[0]);
    if (!param) throw badRequest(`Layer ${req.layer} (${layer.type}) has no parameter ${req.param}. Its textures: ${params.map((p) => p.name).join(', ')}.`);
    let value: unknown = entry.name;
    if (param.list) {
      const now = Array.isArray(layer[param.name]) ? (layer[param.name] as unknown[]) : [];
      value = req.add ? [...now.filter((n) => n !== entry.name), entry.name] : [entry.name];
    }
    const edits: { op: 'set'; layer: number; param: string; value: unknown }[] = [{ op: 'set', layer: req.layer, param: param.name, value }];
    if (entry.kind === 'flipbook' && layer.type === 'sprite' && param.name === 'textures') {
      edits.push({ op: 'set', layer: req.layer, param: 'grid', value: entry.grid ?? [8, 8] });
      edits.push({ op: 'set', layer: req.layer, param: 'frames', value: entry.frames ?? 64 });
    }
    // a particle shape sheet (lib_shape_*, 4 x 4) on a sparks layer: each particle shows its own cell
    if (entry.kind === 'texture' && entry.grid && layer.type === 'sparks') {
      edits.push({ op: 'set', layer: req.layer, param: 'cells', value: entry.grid });
    }
    return effectsApi.updateEffectLayers(user, { effectId, edits, note: `Layer ${req.layer} ${param.name}: library ${entry.name}`.slice(0, 500) });
  }

  async function ownedEffect(user: CurrentUser, id: unknown) {
    if (!isId(id)) throw notFound('Effect');
    const [row] = await db
      .select()
      .from(effects)
      .where(and(eq(effects.id, id), eq(effects.ownerId, user.id), isNull(effects.deletedAt)));
    if (!row) throw notFound('Effect');
    return row;
  }

  async function read(effectId: string, description: string): Promise<EffectReferences> {
    const rows = await db
      .select({ ref: effectReferences, asset: assets })
      .from(effectReferences)
      .innerJoin(assets, eq(assets.id, effectReferences.assetId))
      .where(and(eq(effectReferences.effectId, effectId), isNull(assets.deletedAt)))
      .orderBy(asc(effectReferences.role), asc(effectReferences.position));
    // positions are counted again so a deleted asset leaves no gap
    const seen: Partial<Record<ReferenceRole, number>> = {};
    const references: EffectReference[] = rows.map(({ ref, asset }) => ({
      assetId: ref.assetId,
      role: ref.role,
      position: (seen[ref.role] = (seen[ref.role] ?? -1) + 1),
      time: ref.time,
      note: ref.note,
      startS: ref.startS,
      endS: ref.endS,
      asset: toAsset(asset),
    }));
    return { effectId, description, references };
  }

  return {
    /** The description and the attached references, ordered by role and position. */
    async getEffectReferences(user: CurrentUser, input: { effectId: string }): Promise<EffectReferences> {
      const effect = await ownedEffect(user, input.effectId);
      return read(effect.id, effect.description);
    },

    /**
     * One attached reference as the effect agent's view_reference shows it, by its number (from 1) in the order of
     * getEffectReferences: a picture, a keyframe with its time, or up to 12 frames of a video's marked part with their
     * times. The blocks are in the Claude API's tool result form; the MCP server turns them into its own.
     */
    async viewReference(user: CurrentUser, input: { effectId: string; number: number }) {
      const effect = await ownedEffect(user, input.effectId);
      const refs = await read(effect.id, effect.description);
      const ref = refs.references[input.number - 1];
      if (!ref) {
        throw badRequest(
          refs.references.length
            ? `There is no reference ${input.number}; they are numbered 1 to ${refs.references.length}.`
            : 'This effect has no references attached.',
        );
      }
      const [row] = await db.select({ storageKey: assets.storageKey }).from(assets).where(eq(assets.id, ref.assetId));
      if (!row) throw notFound('Asset');
      const keyframes = refs.references.filter((r) => r.role === 'keyframe').length;
      const blocks = await referenceBlocks({ storage: deps.storage, media: deps.media, tmpDir: deps.tmpDir }, { ...ref, storageKey: row.storageKey }, { keyframes });
      return { reference: ref, count: refs.references.length, blocks };
    },

    /**
     * Replaces the description and/or the whole set of references (what is sent; a field left out stays). Only
     * references (origin user) of the effect's project can be attached; the order of the list is the order per role.
     */
    async putEffectReferences(user: CurrentUser, input: { effectId: string } & Record<string, unknown>): Promise<EffectReferences> {
      const { effectId, ...rest } = input;
      const effect = await ownedEffect(user, effectId);
      await ownedProject(deps, user, effect.projectId, { forWriting: true });
      const body = parseInput(putEffectReferencesInput, rest);

      if (body.references) {
        const ids = [...new Set(body.references.map((r) => r.assetId))];
        if (ids.some((id) => !isId(id))) throw notFound('Asset');
        const found = ids.length
          ? await db
              .select()
              .from(assets)
              .where(and(inArray(assets.id, ids), eq(assets.ownerId, user.id), eq(assets.projectId, effect.projectId), isNull(assets.deletedAt)))
          : [];
        const byId = new Map(found.map((a) => [a.id, a]));
        const keys = new Set<string>();
        body.references.forEach((r, i) => {
          const a = byId.get(r.assetId);
          if (!a) throw notFound('Asset');
          if (a.origin !== 'user') {
            throw badRequest(`Reference ${i + 1}: ${a.fileName} was made by the AI. Only your own pictures, videos and keyframes can be references.`);
          }
          const fit = ROLE_FITS[r.role];
          if (!fit.test(a)) throw badRequest(`Reference ${i + 1}: a ${r.role} reference must be ${fit.what}; ${a.fileName} is not.`);
          const key = `${r.role}:${r.assetId}`;
          if (keys.has(key)) throw badRequest(`Reference ${i + 1}: ${a.fileName} is already attached as ${r.role}.`);
          keys.add(key);
          if (r.role === 'motion' && a.durationS !== null && r.startS != null && r.startS >= a.durationS) {
            throw badRequest(`Reference ${i + 1}: the trim starts after the end of ${a.fileName} (${a.durationS.toFixed(1)} s).`);
          }
        });
        const positions: Partial<Record<ReferenceRole, number>> = {};
        const rows = body.references.map((r) => ({
          id: newId(),
          effectId: effect.id,
          assetId: r.assetId,
          role: r.role,
          position: (positions[r.role] = (positions[r.role] ?? -1) + 1),
          time: r.role === 'keyframe' ? (r.time ?? null) : null,
          note: r.note ?? '',
          startS: r.role === 'motion' ? (r.startS ?? null) : null,
          endS: r.role === 'motion' ? (r.endS ?? null) : null,
        }));
        await db.transaction(async (tx) => {
          await tx.delete(effectReferences).where(eq(effectReferences.effectId, effect.id));
          if (rows.length) await tx.insert(effectReferences).values(rows);
        });
      }
      const description = body.description ?? effect.description;
      await db.update(effects).set({ description, updatedAt: new Date() }).where(eq(effects.id, effect.id));
      await touchProject(deps, effect.projectId);
      return read(effect.id, description);
    },

    /**
     * What the AI made for this effect (origin ai, made for it), plus any other asset its latest version uses as a
     * texture, each with the layers (numbers from 0) that use it and how many effects use the asset (spec 24).
     */
    async listEffectAssets(user: CurrentUser, input: { effectId: string }): Promise<{ assets: EffectAsset[]; usedBy: Record<string, number[]> }> {
      const effect = await ownedEffect(user, input.effectId);
      const version = await effectsApi.getVersion(user, { effectId: effect.id, number: 'latest' }).catch(() => null);
      const layers = ((version?.graph as { layers?: unknown[] } | undefined)?.layers ?? []) as unknown[];
      const usedBy: Record<string, number[]> = {};
      layers.forEach((layer, i) => {
        for (const id of assetTexturesOf(layer)) (usedBy[id] ??= []).push(i);
      });
      const used = Object.keys(usedBy).filter(isId);
      const rows = await db
        .select()
        .from(assets)
        .where(and(eq(assets.ownerId, user.id), eq(assets.projectId, effect.projectId), isNull(assets.deletedAt)))
        .orderBy(asc(assets.createdAt));
      const picked = rows.filter((a) => (a.origin === 'ai' && a.effectId === effect.id) || used.includes(a.id));
      const counts = useCountsOf(await assetUsers(db, picked.map((a) => a.id)));
      return { assets: picked.map((a) => ({ ...toAsset(a), useCount: counts.get(a.id) ?? 0 })), usedBy };
    },

    /**
     * Puts an AI texture or flipbook on a layer (`asset:<id>`) and saves the result as a new version. Lists
     * (`textures`) are replaced, or added to with `add`.
     */
    async setLayerTexture(user: CurrentUser, input: { effectId: string } & Record<string, unknown>): Promise<EffectVersion> {
      const { effectId, ...rest } = input;
      const effect = await ownedEffect(user, effectId);
      const req = parseInput(setLayerTextureInput, rest);
      if (isLibraryName(req.assetId)) return setLibraryTexture(user, effect.id, req);
      if (!isId(req.assetId)) throw notFound('Asset');
      const [asset] = await db
        .select()
        .from(assets)
        .where(and(eq(assets.id, req.assetId), eq(assets.ownerId, user.id), isNull(assets.deletedAt)));
      if (!asset || asset.projectId !== effect.projectId) throw notFound('Asset');
      if (asset.kind !== 'texture' && asset.kind !== 'flipbook') {
        throw badRequest(`${asset.fileName} is a ${asset.kind}. Make a texture from it first (make_texture).`);
      }
      const latest = await effectsApi.getVersion(user, { effectId: effect.id, number: 'latest' });
      const parsed = parseGraph(latest.graph);
      if (!parsed.ok) throw new ApiError(422, 'invalid_graph', 'The latest version is not a valid effect graph.');
      const layer = parsed.graph.layers[req.layer] as { type: string; [k: string]: unknown } | undefined;
      if (!layer) throw badRequest(`There is no layer ${req.layer}; the effect has ${parsed.graph.layers.length} layers.`);
      const params = textureParams(layer.type);
      if (params.length === 0) throw badRequest(`Layer ${req.layer} (${layer.type}) has no texture.`);
      const param = req.param
        ? params.find((p) => p.name === req.param)
        : (params.find((p) => p.name === 'textures') ?? params.find((p) => p.name === 'texture') ?? params[0]);
      if (!param) throw badRequest(`Layer ${req.layer} (${layer.type}) has no parameter ${req.param}. Its textures: ${params.map((p) => p.name).join(', ')}.`);
      const name = `asset:${asset.id}`;
      let value: unknown = name;
      if (param.list) {
        const now = Array.isArray(layer[param.name]) ? (layer[param.name] as unknown[]) : [];
        value = req.add ? [...now.filter((n) => n !== name), name] : [name];
      }
      return effectsApi.updateEffectLayers(user, {
        effectId: effect.id,
        edits: [{ op: 'set', layer: req.layer, param: param.name, value }],
        note: `Layer ${req.layer} ${param.name}: ${asset.fileName}`.slice(0, 500),
      });
    },
  };
}
