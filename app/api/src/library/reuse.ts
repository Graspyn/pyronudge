import { and as dAnd, desc, eq as dEq, inArray, isNotNull, sql } from 'drizzle-orm';
import { Readable } from 'node:stream';
import type { Asset, AssetMadeFrom, AssetMeta, FoundAsset, LibrarySavings, LibraryStats, ReuseInfo } from '@fx/shared';
import { assets, globalAssets, librarySavings } from '../db/schema';
import { notFound } from '../errors';
import { isId, newId } from '../ids';
import type { assetTools } from '../tools/assets';
import type { CurrentUser, ToolDeps } from '../tools/context';
import { defaultLibraryOptions, type LibraryOptions } from './config';
import { cosine } from './safety';

// The reading side of the global library: find entries by meaning (the request's words against the CLIP vectors of the
// pictures), copy one into a project instead of generating a new paid picture, and keep the books on what that saved.

type GlobalRow = typeof globalAssets.$inferSelect;
export type AssetApi = ReturnType<typeof assetTools>;

export const GLOBAL_PREFIX = 'global:';
export const isGlobalId = (id: unknown): id is string => typeof id === 'string' && id.startsWith(GLOBAL_PREFIX);

export type ReuseSearch = {
  /** What is wanted, in words (description and tags of the asset the AI is about to make). */
  query: string;
  kind?: 'texture' | 'flipbook' | undefined;
  /** The texture or flipbook kind (glow, strip, burst, ...): an entry of another kind does not fit. */
  subKind?: string | undefined;
  limit?: number | undefined;
  /** Default: the library's reuseSimilarity. */
  minSimilarity?: number | undefined;
};

export type ReuseHit = { row: GlobalRow; similarity: number };

const roundTo = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

export function createLibraryReuse(deps: ToolDeps, assetsApi: AssetApi, opts: Partial<LibraryOptions> = {}) {
  const { db, storage } = deps;
  const o: LibraryOptions = { ...defaultLibraryOptions(), ...opts };
  const queryCache = new Map<string, { vec: number[]; model: string }>();

  async function ready(): Promise<boolean> {
    if (!o.embedder) return false;
    try {
      const info = await o.embedder.describe();
      return info.available && info.text;
    } catch {
      return false;
    }
  }

  async function queryVector(text: string): Promise<{ vec: number[]; model: string } | null> {
    const key = text.toLowerCase().trim().slice(0, 300);
    if (!key) return null;
    const hit = queryCache.get(key);
    if (hit) return hit;
    const out = await o.embedder!.embed({ images: [], texts: [key] });
    const vec = out.texts?.[0];
    if (!vec) return null;
    if (queryCache.size > 200) queryCache.delete(queryCache.keys().next().value!);
    const entry = { vec, model: out.model };
    queryCache.set(key, entry);
    return entry;
  }

  async function bytesOf(key: string): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const c of await storage.get(key)) chunks.push(Buffer.from(c as Uint8Array));
    return Buffer.concat(chunks);
  }

  const api = {
    /** Whether this server can search the library (CLIP with a text side). */
    available: ready,
    minSimilarity: o.reuseSimilarity,

    /** Approved entries whose picture is close to the words, best first. Empty when the server cannot search. */
    async search(req: ReuseSearch): Promise<ReuseHit[]> {
      if (!(await ready())) return [];
      const q = await queryVector(req.query);
      if (!q) return [];
      const min = req.minSimilarity ?? o.reuseSimilarity;
      const rows = await db
        .select()
        .from(globalAssets)
        .where(
          dAnd(
            dEq(globalAssets.status, 'approved'),
            isNotNull(globalAssets.embedding),
            dEq(globalAssets.embedModel, q.model),
            req.kind ? dEq(globalAssets.kind, req.kind) : inArray(globalAssets.kind, ['texture', 'flipbook']),
          ),
        );
      return rows
        .map((row) => ({ row, similarity: cosine(row.embedding!, q.vec) }))
        .filter((h) => h.similarity >= min)
        .filter((h) => {
          const k = (h.row.madeFrom as AssetMadeFrom | null)?.kind;
          return !req.subKind || !k || k === req.subKind;
        })
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, req.limit ?? 5);
    },

    /** A hit as find_assets lists it. */
    toFound({ row, similarity }: ReuseHit): FoundAsset {
      const fb = (row.meta as AssetMeta | null)?.flipbook;
      return {
        id: `${GLOBAL_PREFIX}${row.id}`,
        texture: null,
        kind: row.kind,
        fileName: row.fileName,
        width: row.width,
        height: row.height,
        durationS: null,
        grid: fb?.grid ?? null,
        frames: fb?.frames ?? null,
        description: row.description,
        tags: row.tags,
        madeFrom: (row.madeFrom as AssetMadeFrom | null) ?? null,
        effectId: null,
        useCount: row.reuseCount,
        thumb: row.thumbKey ? `/api/library/global/${row.id}/thumb` : null,
        hasPreview: false,
        createdAt: row.createdAt.toISOString(),
        global: true,
        similarity: roundTo(similarity, 3),
      };
    },

    /** One approved entry (the picture bytes, for view_asset). 404 for anything else. */
    async entry(id: unknown): Promise<{ row: GlobalRow; file: Buffer }> {
      const raw = isGlobalId(id) ? id.slice(GLOBAL_PREFIX.length) : id;
      if (!isId(raw)) throw notFound('Shared asset');
      const [row] = await db.select().from(globalAssets).where(dEq(globalAssets.id, raw));
      if (!row || row.status !== 'approved' || !row.storageKey) throw notFound('Shared asset');
      return { row, file: await bytesOf(row.storageKey) };
    },

    /**
     * Copies an entry into the user's project as an AI asset (for `effectId`), books the saving and counts the reuse.
     * The copy carries no cost, and it is never offered back to the library (`global_library`).
     */
    async reuse(
      user: CurrentUser,
      input: { projectId: string; effectId: string | null; id: string; via: 'make_texture' | 'make_flipbook' | 'use_shared_asset'; similarity: number; savedUsd: number },
    ): Promise<{ asset: Asset; info: ReuseInfo }> {
      const { row, file } = await api.entry(input.id);
      const preview = row.previewKey ? await bytesOf(row.previewKey).catch(() => undefined) : undefined;
      const mf = (row.madeFrom as AssetMadeFrom | null) ?? null;
      const { asset, created } = await assetsApi.uploadAsset(user, {
        projectId: input.projectId,
        fileName: row.fileName,
        stream: Readable.from(file),
        derived: { kind: row.kind as 'texture' | 'flipbook', sourceAssetId: null, meta: (row.meta as AssetMeta | null) ?? {}, preview },
        ai: { effectId: input.effectId },
      });
      const madeFrom: AssetMadeFrom = {
        tool: 'global_library',
        ...(mf?.kind ? { kind: mf.kind } : {}),
        ...(mf?.source ? { source: mf.source } : {}),
        ...(mf?.mode ? { mode: mf.mode } : {}),
        ...(mf?.prompt ? { prompt: mf.prompt } : {}),
        globalAssetId: row.id,
        similarity: roundTo(input.similarity, 3),
      };
      // the same file already in the project keeps the description it has
      const [stored] = await db
        .update(assets)
        .set({ description: row.description, tags: row.tags, madeFrom })
        .where(dAnd(dEq(assets.id, asset.id), dEq(assets.description, '')))
        .returning();
      // taking the same entry into the same project again saves nothing new; a make tool that asks again does
      const nothingNew = input.via === 'use_shared_asset' && !created;
      const savedUsd = nothingNew ? 0 : input.savedUsd;
      if (!nothingNew) {
        await db.insert(librarySavings).values({
          id: newId(),
          userId: user.id,
          globalAssetId: row.id,
          projectId: input.projectId,
          effectId: input.effectId,
          assetId: asset.id,
          via: input.via,
          savedUsd,
          similarity: input.similarity,
        });
        await db.update(globalAssets).set({ reuseCount: sql`${globalAssets.reuseCount} + 1` }).where(dEq(globalAssets.id, row.id));
      }
      const what = row.kind === 'flipbook' ? 'flipbook' : 'texture';
      const saved = savedUsd > 0 ? ` It saved about $${savedUsd.toFixed(savedUsd < 0.1 ? 3 : 2)}.` : '';
      const info: ReuseInfo = {
        reused: true,
        globalAssetId: row.id,
        similarity: roundTo(input.similarity, 3),
        savedUsd,
        message:
          `Reused a ${what} from the shared library${input.similarity > 0 ? ` (similarity ${input.similarity.toFixed(2)})` : ''} instead of generating a new picture.${saved}` +
          (input.via === 'use_shared_asset' ? '' : ' Pass fresh: true to make a new one.'),
      };
      return { asset: stored ? { ...asset, description: stored.description, tags: stored.tags, madeFrom } : asset, info };
    },

    /** What reuse saved this user. */
    async savingsOf(user: CurrentUser): Promise<LibrarySavings> {
      const [r] = await db
        .select({ n: sql<number>`count(*)::int`, usd: sql<number>`coalesce(sum(${librarySavings.savedUsd}), 0)` })
        .from(librarySavings)
        .where(dEq(librarySavings.userId, user.id));
      return { reuses: r?.n ?? 0, savedUsd: roundTo(Number(r?.usd ?? 0), 4) };
    },

    /** What reuse saved everyone, with counts only (no names, no ids). */
    async stats(): Promise<LibraryStats> {
      const [r] = await db
        .select({ n: sql<number>`count(*)::int`, usd: sql<number>`coalesce(sum(${librarySavings.savedUsd}), 0)` })
        .from(librarySavings);
      const [e] = await db
        .select({ n: sql<number>`count(*)::int`, owners: sql<number>`count(distinct ${globalAssets.ownerHash})::int` })
        .from(globalAssets)
        .where(dEq(globalAssets.status, 'approved'));
      return { reuses: r?.n ?? 0, savedUsd: roundTo(Number(r?.usd ?? 0), 4), entries: e?.n ?? 0, contributors: e?.owners ?? 0 };
    },

    /** Recent reuses of a user, newest first (for the savings list). */
    async recent(user: CurrentUser, limit = 20) {
      return db.select().from(librarySavings).where(dEq(librarySavings.userId, user.id)).orderBy(desc(librarySavings.createdAt)).limit(limit);
    },
  };
  return api;
}

export type LibraryReuse = ReturnType<typeof createLibraryReuse>;
