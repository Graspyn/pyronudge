import { desc, inArray, sql, type SQL } from 'drizzle-orm';
import sharp from 'sharp';
import {
  AI_ASSET_KINDS,
  assetTexturesOf,
  findAssetsInput,
  soundAssetIds,
  type FxGraph,
  type Asset,
  type AssetMadeFrom,
  type AssetMeta,
  type FoundAsset,
  type ReuseInfo,
  useSharedAssetInput,
} from '@fx/shared';
import type { Db } from '../db';
import { assets, assetUses, effects } from '../db/schema';
import { ApiError, badRequest, notFound } from '../errors';
import type { assetTools } from './assets';
import { isGlobalId, type LibraryReuse } from '../library/reuse';
import { and, effectInProject, eq, isNull, ownedProject, type CurrentUser, type ToolDeps } from './context';
import { parseInput } from './input';
import { isLibraryName, libraryTools, searchLibrary, toLibraryFound } from './library';

// Reusable AI assets (spec 24): what the AI made for one effect can be found and used for another in the same project.

type Row = typeof assets.$inferSelect;
type AssetTools = ReturnType<typeof assetTools>;

/** The kinds `find_assets` and the studio list: what an effect is built from. The raw pictures behind them are not. */
const REUSABLE = AI_ASSET_KINDS as readonly string[];

/** One effect that uses an asset, as its latest saved version has it. */
export type AssetUser = { assetId: string; effectId: string; effectName: string };

/**
 * Writes the `asset_uses` rows for a saved graph: one per AI asset of the effect's project that a layer points at.
 * Rows that exist stay (first use counts).
 */
export async function recordAssetUses(db: Db, effectId: string, graph: unknown): Promise<void> {
  // textures on layers and placed sounds (spec 31)
  const ids = [...new Set([...assetTexturesOf(graph), ...soundAssetIds((graph ?? {}) as Partial<FxGraph>)])];
  if (ids.length === 0) return;
  const [effect] = await db.select({ projectId: effects.projectId }).from(effects).where(eq(effects.id, effectId));
  if (!effect) return;
  const found = await db
    .select({ id: assets.id })
    .from(assets)
    .where(and(inArray(assets.id, ids), eq(assets.projectId, effect.projectId), eq(assets.origin, 'ai'), isNull(assets.deletedAt)));
  if (found.length === 0) return;
  await db
    .insert(assetUses)
    .values(found.map((a) => ({ assetId: a.id, effectId })))
    .onConflictDoNothing();
}

/**
 * The effects that use these assets now: live effects with a use row whose latest version still points at the asset.
 * (A use row records that an effect used the asset once; swapping the texture later ends the use.)
 */
export async function assetUsers(db: Db, ids: string[]): Promise<AssetUser[]> {
  if (ids.length === 0) return [];
  const list = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const res = await db.execute(sql`
    select u.asset_id as "assetId", e.id as "effectId", e.name as "effectName"
    from asset_uses u
    join effects e on e.id = u.effect_id and e.deleted_at is null
    where u.asset_id in (${list})
      and exists (
        select 1 from effect_versions v
        where v.effect_id = e.id
          and v.number = (select max(number) from effect_versions where effect_id = e.id)
          and position('asset:' || u.asset_id::text in lower(v.graph::text)) > 0
      )
    order by e.name, e.id
  `);
  return res.rows as AssetUser[];
}

export const useCountsOf = (users: AssetUser[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const u of users) counts.set(u.assetId, (counts.get(u.assetId) ?? 0) + 1);
  return counts;
};

/** The words of a search as a Postgres prefix query ("slash:* | arc:*"); null when there are none. */
function tsQuery(query: string | undefined): SQL | null {
  const words = [...new Set((query ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])].slice(0, 10);
  if (words.length === 0) return null;
  return sql`to_tsquery('simple', ${words.map((w) => `${w}:*`).join(' | ')})`;
}

const DOCUMENT = sql`to_tsvector('simple',
  coalesce(${assets.description}, '') || ' ' || array_to_string(${assets.tags}, ' ') || ' ' ||
  coalesce(${assets.prompt}, '') || ' ' || coalesce(${assets.madeFrom}->>'prompt', ''))`;

/**
 * Refuses to delete an AI asset that another effect still uses, naming those effects. The effect it was made for does
 * not count: its owner may remove what was made for it.
 */
export async function assertAssetUnused(db: Db, row: Row): Promise<void> {
  if (row.origin !== 'ai') return;
  const users = (await assetUsers(db, [row.id])).filter((u) => u.effectId !== row.effectId);
  if (users.length === 0) return;
  const names = users.map((u) => `"${u.effectName}"`).join(', ');
  throw new ApiError(
    409,
    'asset_in_use',
    `${row.fileName} is used by ${users.length === 1 ? 'the effect' : 'the effects'} ${names}. Take it off ${users.length === 1 ? 'its' : 'their'} layers first.`,
    users.map((u) => u.effectName),
  );
}

export function toFound(r: Row, useCount: number): FoundAsset {
  const fb = (r.meta as { flipbook?: { grid: [number, number]; frames: number } } | null)?.flipbook;
  return {
    id: r.id,
    texture: r.kind === 'texture' || r.kind === 'flipbook' ? `asset:${r.id}` : null,
    kind: r.kind,
    fileName: r.fileName,
    width: r.width,
    height: r.height,
    durationS: r.durationS,
    grid: fb?.grid ?? null,
    frames: fb?.frames ?? null,
    description: r.description,
    tags: r.tags,
    madeFrom: (r.madeFrom as AssetMadeFrom | null) ?? null,
    effectId: r.effectId,
    useCount,
    thumb: r.thumbKey ? `/api/assets/${r.id}/thumb` : null,
    hasPreview: r.previewKey !== null,
    createdAt: r.createdAt.toISOString(),
    keepPrivate: r.keepPrivate,
    shared: r.libraryOutcome === 'shared',
  };
}

const SHEET_FRAMES = 8;
const SHEET_CELL = 192;
const PLATE = { r: 28, g: 30, b: 38 };

export function reuseTools(
  deps: ToolDeps,
  assetsApi: AssetTools,
  library = libraryTools(),
  libraryReuse?: LibraryReuse,
  imageEstimate?: (model?: string) => Promise<number | null>,
) {
  const { db } = deps;

  async function bytesOf(key: string): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const c of await deps.storage.get(key)) chunks.push(Buffer.from(c as Uint8Array));
    return Buffer.concat(chunks);
  }

  /** The AI asset `id` of the user, any project; 404 otherwise. Raw pictures and references are not reusable. */
  async function reusable(user: CurrentUser, id: unknown): Promise<Row> {
    const row = await assetsApi.ownedAssetRow(user, id);
    if (row.origin !== 'ai' || !REUSABLE.includes(row.kind)) throw notFound('Asset');
    return row;
  }

  return {
    /**
     * The AI assets of a whole project, newest first. `query` matches words (and word beginnings) in description,
     * tags and prompt; `tags` keeps assets that have all of them.
     */
    async findAssets(user: CurrentUser, input: { projectId: string } & Record<string, unknown>): Promise<FoundAsset[]> {
      const { projectId, ...rest } = input;
      const project = await ownedProject(deps, user, projectId);
      const req = parseInput(findAssetsInput, rest);
      // the bundled and the shared library hold pictures only (no sounds, shader code or meshes)
      const picturesOnly = req.kind === 'sound' || req.kind === 'shader' || req.kind === 'mesh';
      const fromLibrary = () => (picturesOnly ? [] : searchLibrary(library.library(), req));
      // what other users shared, matched to the words by meaning (nothing without words or without CLIP)
      const fromGlobal = async (limit: number): Promise<FoundAsset[]> => {
        const words = [req.query, ...(req.tags ?? [])].filter(Boolean).join(', ');
        if (!libraryReuse || !words || picturesOnly) return [];
        const hits = await libraryReuse.search({ query: words, kind: req.kind as 'texture' | 'flipbook' | undefined, limit }).catch(() => []);
        return hits.filter((h) => !req.tags?.length || req.tags.every((t) => h.row.tags.includes(t))).map((h) => libraryReuse.toFound(h));
      };
      if (req.source === 'library') return fromLibrary();
      if (req.source === 'global') return fromGlobal(req.limit);
      const q = tsQuery(req.query);
      const rows = await db
        .select()
        .from(assets)
        .where(
          and(
            eq(assets.projectId, project.id),
            eq(assets.ownerId, user.id),
            isNull(assets.deletedAt),
            eq(assets.origin, 'ai'),
            req.kind ? eq(assets.kind, req.kind) : inArray(assets.kind, AI_ASSET_KINDS as unknown as (typeof AI_ASSET_KINDS)[number][]),
            req.tags?.length ? sql`${assets.tags} @> ${sql`ARRAY[${sql.join(req.tags.map((t) => sql`${t}`), sql`, `)}]::text[]`}` : undefined,
            q ? sql`${DOCUMENT} @@ ${q}` : undefined,
          ),
        )
        .orderBy(desc(assets.createdAt), desc(assets.id))
        .limit(req.limit);
      const counts = useCountsOf(await assetUsers(db, rows.map((r) => r.id)));
      const own = rows.map((r) => toFound(r, counts.get(r.id) ?? 0));
      if (req.source === 'project' || own.length >= req.limit) return own;
      const withLibrary = [...own, ...fromLibrary().slice(0, req.limit - own.length)];
      if (withLibrary.length >= req.limit) return withLibrary;
      return [...withLibrary, ...(await fromGlobal(req.limit - withLibrary.length))];
    },

    /**
     * What the AI looks at before it reuses an asset: a texture or a flipbook's thumbnail-size picture, a flipbook as a
     * contact sheet of 8 frames (numbered, on a dark plate). Sounds have no picture. Makes no generation.
     */
    async viewAsset(user: CurrentUser, input: { assetId: string }): Promise<{ asset: FoundAsset; image: Buffer | null; users: AssetUser[] }> {
      if (isGlobalId(input.assetId)) {
        if (!libraryReuse) throw notFound('Shared asset');
        const { row, file } = await libraryReuse.entry(input.assetId);
        const asset = libraryReuse.toFound({ row, similarity: 0 });
        const { similarity: _similarity, ...plain } = asset;
        const fb = (row.meta as AssetMeta | null)?.flipbook;
        const image = row.kind === 'flipbook' && fb ? await contactSheet(file, fb.grid, fb.frames) : await onPlate(file, 768);
        return { asset: plain, image, users: [] };
      }
      if (isLibraryName(input.assetId)) {
        const entry = library.libraryEntry(input.assetId);
        const file = entry && library.libraryFile(entry.name);
        if (!entry || !file) throw notFound('Library entry');
        const asset = toLibraryFound(library.library(), entry);
        const image = asset.grid
          ? await contactSheet(file, asset.grid, asset.frames ?? asset.grid[0] * asset.grid[1])
          : await onPlate(file, 768);
        return { asset, image, users: [] };
      }
      const row = await reusable(user, input.assetId);
      const users = await assetUsers(db, [row.id]);
      const asset = toFound(row, users.length);
      if (row.kind === 'sound') return { asset, image: null, users };
      const file = await bytesOf(row.storageKey);
      if (row.kind === 'texture') return { asset, image: await onPlate(file, 768), users };
      const fb = (row.meta as { flipbook?: { grid: [number, number]; frames: number } } | null)?.flipbook;
      if (!fb) return { asset, image: await onPlate(file, 768), users };
      return { asset, image: await contactSheet(file, fb.grid, fb.frames), users };
    },

    /**
     * use_shared_asset: copies an entry of the shared library (find_assets lists them as `global:<id>`) into the project
     * for an effect, so a layer can use it as `asset:<id>`. Books the saving of the picture that was not made.
     */
    async useSharedAsset(
      user: CurrentUser,
      input: { projectId: string; effectId?: unknown } & Record<string, unknown>,
    ): Promise<{ asset: Asset; reuse: ReuseInfo }> {
      const { projectId, effectId, ...rest } = input;
      const { globalId } = parseInput(useSharedAssetInput, rest);
      if (!libraryReuse || !isGlobalId(globalId)) throw notFound('Shared asset');
      await ownedProject(deps, user, projectId, { forWriting: true });
      const effect = await effectInProject(deps, user, effectId, projectId as string);
      const { row } = await libraryReuse.entry(globalId);
      const savedUsd = (await imageEstimate?.()) ?? 0;
      const made = await libraryReuse.reuse(user, { projectId: projectId as string, effectId: effect, id: row.id, via: 'use_shared_asset', similarity: 0, savedUsd });
      return { asset: made.asset, reuse: made.info };
    },

    /** Checks an id from a URL belongs to a reusable AI asset of the user (404 otherwise). */
    reusableAsset: reusable,
  };
}

/** A picture over the dark plate, longest side at most `px`, so alpha and value show. */
async function onPlate(bytes: Buffer, px: number): Promise<Buffer> {
  return sharp(bytes)
    .rotate()
    .resize({ width: px, height: px, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: PLATE })
    .png()
    .toBuffer();
}

/** 8 frames spread over the sheet, 4 x 2, each on the dark plate with its frame number. */
export async function contactSheet(sheet: Buffer, grid: [number, number], frames: number): Promise<Buffer> {
  const [cols, rows] = grid;
  if (!cols || !rows) throw badRequest('This flipbook has no grid.');
  const meta = await sharp(sheet).metadata();
  const w = Math.floor((meta.width ?? 0) / cols);
  const h = Math.floor((meta.height ?? 0) / rows);
  if (w < 1 || h < 1) throw badRequest('This flipbook sheet cannot be read.');
  const total = Math.max(1, Math.min(frames, cols * rows));
  const picks = Array.from({ length: Math.min(SHEET_FRAMES, total) }, (_, k) =>
    Math.round((k * (total - 1)) / Math.max(1, Math.min(SHEET_FRAMES, total) - 1)),
  );
  const perRow = 4;
  const lines = Math.ceil(picks.length / perRow);
  const layers = await Promise.all(
    picks.map(async (n, k) => {
      const cell = await sharp(sheet)
        .extract({ left: (n % cols) * w, top: Math.floor(n / cols) * h, width: w, height: h })
        .resize(SHEET_CELL, SHEET_CELL, { fit: 'contain', background: { ...PLATE, alpha: 1 } })
        .flatten({ background: PLATE })
        .composite([{ input: Buffer.from(label(n + 1)), top: 4, left: 4 }])
        .png()
        .toBuffer();
      return { input: cell, left: (k % perRow) * SHEET_CELL, top: Math.floor(k / perRow) * SHEET_CELL };
    }),
  );
  return sharp({
    create: { width: perRow * SHEET_CELL, height: lines * SHEET_CELL, channels: 3, background: PLATE },
  })
    .composite(layers)
    .png()
    .toBuffer();
}

const label = (n: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="26"><rect width="64" height="26" rx="5" fill="#000" fill-opacity=".6"/>` +
  `<text x="8" y="19" font-family="sans-serif" font-size="16" fill="#fff">${n}</text></svg>`;
