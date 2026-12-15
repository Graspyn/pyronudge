import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { and as dAnd, desc, eq as dEq, inArray, isNotNull, isNull as dIsNull, lte, or, sql } from 'drizzle-orm';
import sharp, { type Sharp } from 'sharp';
import {
  adminReviewInput,
  assetTexturesOf,
  keepPrivateInput,
  libraryConsentInput,
  LIBRARY_TERMS,
  LIBRARY_TERMS_VERSION,
  type AdminGlobalAsset,
  type AssetMadeFrom,
  type AssetMeta,
  type GlobalStatus,
  type LibrarySettings,
  type MyGlobalAsset,
  type SafetyFlags,
} from '@fx/shared';
import { agentRuns, assets, assetUses, effects, effectVersions, globalAssets, users } from '../db/schema';
import { ApiError, badRequest, notFound } from '../errors';
import { canonical } from '../judge';
import { isId, newId } from '../ids';
import { safeFileName } from '../storage';
import type { CurrentUser, ToolDeps } from '../tools/context';
import { parseInput } from '../tools/input';
import { defaultLibraryOptions, type LibraryOptions } from './config';
import { clipFlags, cosine, isFlagged, mergeFlags, SAFETY_SENTENCES, wordFlags } from './safety';

export { defaultLibraryOptions, libraryOptionsFromEnv, DEFAULT_SHAREABLE_MODELS, type LibraryOptions } from './config';

type AssetRow = typeof assets.$inferSelect;
type GlobalRow = typeof globalAssets.$inferSelect;

const SHAREABLE_KINDS = ['texture', 'flipbook'] as const;
const PLATE = { r: 28, g: 30, b: 38 };
/** Candidates looked at per tick; embedding is the slow part. */
const BATCH = 3;
/** After a failed attempt (the embedder did not run), the asset is tried again after this long. */
const RETRY_MS = 60_000;

/** A user id as the library stores it: not reversible, and not the judge's hash, so the two datasets cannot be joined. */
export const libraryHash = (userId: string) => createHash('sha256').update(`fx-library:${userId}`).digest('hex').slice(0, 32);

const isShareableKind = (k: string): k is (typeof SHAREABLE_KINDS)[number] => (SHAREABLE_KINDS as readonly string[]).includes(k);

const EMPTY_FLAGS: SafetyFlags = { text: false, logo: false, face: false, notes: [] };
const flagsOf = (r: GlobalRow): SafetyFlags => ({ ...EMPTY_FLAGS, ...(r.safety as Partial<SafetyFlags> | null) });

/** Why an asset cannot be shared, or null. */
export type Ineligible = 'user_upload' | 'from_library' | 'model_licence' | 'kind';

export function createGlobalLibrary(deps: ToolDeps, opts: Partial<LibraryOptions> & { isAdmin?: (user: CurrentUser) => boolean } = {}) {
  const { db, storage } = deps;
  const o: LibraryOptions = { ...defaultLibraryOptions(), ...opts };
  const isAdmin = opts.isAdmin ?? (() => false);
  const retryAt = new Map<string, number>();

  async function bytesOf(key: string): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const c of await storage.get(key)) chunks.push(Buffer.from(c as Uint8Array));
    return Buffer.concat(chunks);
  }

  // CLIP is fetched by itself once someone switches sharing on (no `python -m fxjudge fetch` by hand)
  let fetching: Promise<void> | null = null;
  let fetchFailed: { at: number; error: string } | null = null;
  /** After a failed download, the next try waits this long. */
  const FETCH_RETRY_MS = 10 * 60_000;

  /** Starts getting CLIP in the background when the embedder can and it is missing. Answers whether it is under way. */
  function fetchClip(): boolean {
    const e = o.embedder;
    if (!e?.fetchModel) return false;
    if (fetching) return true;
    if (fetchFailed && o.now() - fetchFailed.at < FETCH_RETRY_MS) return false;
    fetchFailed = null;
    fetching = e
      .fetchModel()
      .catch((err: unknown) => {
        fetchFailed = { at: o.now(), error: err instanceof Error ? err.message : String(err) };
        console.warn('library: CLIP could not be downloaded:', fetchFailed.error);
      })
      .finally(() => {
        fetching = null;
      });
    return true;
  }

  /** Whether the embedder can do what the library needs (pictures and words in one space), and a sentence if not. */
  async function readiness(): Promise<{ ok: boolean; note: string | null; preparing: boolean }> {
    if (!o.embedder) return { ok: false, note: 'Sharing is off on this server: no embedder (JUDGE_EMBEDDER=off).', preparing: false };
    if (fetching) {
      return { ok: false, note: 'Setting up sharing: a one-time download of about 150 MB. It finishes by itself.', preparing: true };
    }
    const info = await o.embedder.describe();
    if (info.available && info.text) return { ok: true, note: null, preparing: false };
    if (fetchFailed) {
      return { ok: false, note: `Sharing could not be set up yet: the download failed (${fetchFailed.error}). It is tried again in a few minutes.`, preparing: false };
    }
    if (!info.available && !o.embedder.fetchModel) return { ok: false, note: `Sharing is off: the embedder does not run (${info.note}).`, preparing: false };
    return {
      ok: false,
      note: o.embedder.fetchModel
        ? 'Sharing is set up by itself (a one-time download) when you switch it on.'
        : 'Sharing is not available on this server: it needs CLIP (JUDGE_EMBEDDER is basic).',
      preparing: false,
    };
  }

  /** readiness(), and when the user shares but CLIP is missing, the download started first. */
  async function readyFor(sharing: boolean) {
    const r = await readiness();
    if (r.ok || !sharing || !fetchClip()) return r;
    return readiness();
  }

  async function userRow(id: string) {
    const [row] = await db.select().from(users).where(dEq(users.id, id));
    return row;
  }

  const termsCurrent = (u: { libraryTermsVersion: string | null } | undefined) => u?.libraryTermsVersion === LIBRARY_TERMS_VERSION;

  /**
   * Whether an asset may be shared at all: an AI texture or flipbook, made only from AI pictures (never from something
   * the user uploaded or from a library copy), and only by models on the list.
   */
  async function eligibility(row: AssetRow): Promise<{ ok: true } | { ok: false; reason: Ineligible }> {
    if (row.origin !== 'ai' || !isShareableKind(row.kind)) return { ok: false, reason: 'kind' };
    let cur: AssetRow | undefined = row;
    for (let depth = 0; cur && depth < 4; depth++) {
      if (cur.origin !== 'ai') return { ok: false, reason: 'user_upload' };
      const mf = cur.madeFrom as (AssetMadeFrom & { tool?: string }) | null;
      if (mf?.tool === 'library' || mf?.tool === ('global_library' as string)) return { ok: false, reason: 'from_library' };
      const model = mf?.model ?? cur.model;
      if (model && !o.models.includes(model)) return { ok: false, reason: 'model_licence' };
      const next: string | null = cur.sourceAssetId ?? mf?.sourceAssetId ?? null;
      if (!next) return { ok: true };
      [cur] = await db.select().from(assets).where(dEq(assets.id, next));
    }
    // a chain that ends in a missing row cannot be traced
    return cur ? { ok: true } : { ok: false, reason: 'user_upload' };
  }

  /** The picture CLIP looks at: a texture on the dark plate, a flipbook as three frames (mean of their vectors). */
  async function pictures(row: AssetRow, file: Buffer): Promise<Buffer[]> {
    const plate = (img: Sharp) => img.resize({ width: 224, height: 224, fit: 'contain', background: { ...PLATE, alpha: 1 } }).flatten({ background: PLATE }).png().toBuffer();
    const fb = (row.meta as AssetMeta | null)?.flipbook;
    if (row.kind !== 'flipbook' || !fb) return [await plate(sharp(file).rotate())];
    const [cols, rows] = fb.grid;
    const meta = await sharp(file).metadata();
    const w = Math.floor((meta.width ?? 0) / cols);
    const h = Math.floor((meta.height ?? 0) / rows);
    if (w < 1 || h < 1) return [await plate(sharp(file))];
    const total = Math.max(1, Math.min(fb.frames, cols * rows));
    const picks = [...new Set([0.25, 0.5, 0.75].map((p) => Math.min(total - 1, Math.floor(p * total))))];
    return Promise.all(
      picks.map((n) => plate(sharp(file).extract({ left: (n % cols) * w, top: Math.floor(n / cols) * h, width: w, height: h }))),
    );
  }

  /** The vector of an asset (mean over its pictures, unit length) and, in the same call, the vectors of `texts`. */
  async function embedAsset(row: AssetRow, file: Buffer, texts: string[]) {
    const embedder = o.embedder!;
    await mkdir(deps.tmpDir, { recursive: true });
    const dir = await mkdtemp(join(deps.tmpDir, 'lib-'));
    try {
      const shots = await pictures(row, file);
      const paths = await Promise.all(
        shots.map(async (b, i) => {
          const p = join(dir, `${i}.png`);
          await writeFile(p, b);
          return p;
        }),
      );
      const out = await embedder.embed({ images: paths, texts });
      const dim = out.dim;
      const mean = new Array<number>(dim).fill(0);
      for (const v of out.images) for (let i = 0; i < dim; i++) mean[i]! += v[i]! / out.images.length;
      const norm = Math.hypot(...mean) || 1;
      return { vec: mean.map((x) => x / norm), model: out.model, dim, texts: out.texts };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  async function removeFiles(r: Pick<GlobalRow, 'storageKey' | 'thumbKey' | 'previewKey'>) {
    await Promise.all([r.storageKey, r.thumbKey, r.previewKey].map((k) => (k ? storage.delete(k).catch(() => undefined) : null)));
  }

  /** The tombstone: file, prompt, words and vector are gone; the row and its counters stay. */
  async function tombstone(r: GlobalRow, status: 'withdrawn' | 'removed', by: string | null) {
    await removeFiles(r);
    await db
      .update(globalAssets)
      .set({
        status,
        storageKey: null,
        thumbKey: null,
        previewKey: null,
        prompt: null,
        description: '',
        tags: [],
        madeFrom: null,
        meta: null,
        embedding: null,
        ...(status === 'withdrawn' ? { withdrawnAt: new Date(o.now()) } : { reviewedAt: new Date(o.now()), reviewedBy: by }),
      })
      .where(dEq(globalAssets.id, r.id));
    // the original is never offered again
    await db
      .update(assets)
      .set({ libraryOutcome: status === 'withdrawn' ? 'withdrawn' : 'blocked', ...(status === 'withdrawn' ? { keepPrivate: true } : {}) })
      .where(dEq(assets.id, r.sourceAssetId));
  }

  async function ownGlobal(user: CurrentUser, id: unknown): Promise<GlobalRow> {
    if (!isId(id)) throw notFound('Library asset');
    const [row] = await db.select().from(globalAssets).where(dEq(globalAssets.id, id));
    if (!row || row.ownerHash !== libraryHash(user.id) || row.status === 'withdrawn') throw notFound('Library asset');
    return row;
  }

  const mine = (r: GlobalRow): MyGlobalAsset => ({
    id: r.id,
    kind: r.kind,
    description: r.description,
    tags: r.tags,
    prompt: r.prompt,
    status: r.status as GlobalStatus,
    safety: flagsOf(r),
    reuseCount: r.reuseCount,
    thumb: `/api/library/global/${r.id}/thumb`,
    createdAt: r.createdAt.toISOString(),
  });

  /** The live (approved or pending) vectors a new asset is compared with. */
  async function liveVectors(kind: GlobalRow['kind'], embedModel: string) {
    return db
      .select({ id: globalAssets.id, embedding: globalAssets.embedding })
      .from(globalAssets)
      .where(
        dAnd(
          inArray(globalAssets.status, ['approved', 'pending']),
          dEq(globalAssets.kind, kind),
          dEq(globalAssets.embedModel, embedModel),
          isNotNull(globalAssets.embedding),
        ),
      );
  }

  /** Looks at one candidate and stores what became of it: shared, duplicate or blocked. Throws when the embedder fails. */
  async function consider(row: AssetRow): Promise<'shared' | 'duplicate' | 'blocked' | 'skipped'> {
    const ok = await eligibility(row);
    if (!ok.ok) {
      await db.update(assets).set({ libraryOutcome: 'blocked' }).where(dEq(assets.id, row.id));
      return 'blocked';
    }
    const file = await bytesOf(row.storageKey);
    const emb = await embedAsset(row, file, SAFETY_SENTENCES);

    const same = (await liveVectors(row.kind, emb.model)).find((v) => v.embedding && cosine(v.embedding, emb.vec) >= o.duplicateSimilarity);
    if (same) {
      await db.update(assets).set({ libraryOutcome: 'duplicate' }).where(dEq(assets.id, row.id));
      return 'duplicate';
    }

    const mf = row.madeFrom as AssetMadeFrom | null;
    let flags = wordFlags([row.prompt, mf?.prompt, row.description, row.tags.join(' ')]);
    if (emb.texts) flags = mergeFlags(flags, clipFlags(emb.vec, emb.texts, o.safetyMargin));

    const id = newId();
    const dir = `library/${id}`;
    const storageKey = `${dir}/${safeFileName(row.fileName)}`;
    const thumbKey = row.thumbKey ? `${dir}/thumb-320.webp` : null;
    const previewKey = row.previewKey ? `${dir}/preview.webp` : null;
    await storage.put(storageKey, Readable.from(file), { contentType: row.mime, bytes: file.length });
    if (thumbKey) {
      const b = await bytesOf(row.thumbKey!);
      await storage.put(thumbKey, Readable.from(b), { contentType: 'image/webp', bytes: b.length });
    }
    if (previewKey) {
      const b = await bytesOf(row.previewKey!);
      await storage.put(previewKey, Readable.from(b), { contentType: 'image/webp', bytes: b.length });
    }
    const inserted = await db
      .insert(globalAssets)
      .values({
        id,
        kind: row.kind,
        ownerHash: libraryHash(row.ownerId),
        sourceAssetId: row.id,
        fileName: row.fileName,
        mime: row.mime,
        bytes: file.length,
        width: row.width,
        height: row.height,
        sha256: row.sha256,
        storageKey,
        thumbKey,
        previewKey,
        prompt: mf?.prompt ?? row.prompt,
        description: row.description,
        tags: row.tags,
        madeFrom: row.madeFrom,
        meta: row.meta,
        model: mf?.model ?? row.model,
        embedModel: emb.model,
        dim: emb.dim,
        embedding: emb.vec,
        status: isFlagged(flags) ? 'pending' : 'approved',
        safety: flags,
        qualityVia: row.goodVia,
        qualityScore: row.judgeScore,
      })
      .onConflictDoNothing()
      .returning({ id: globalAssets.id });
    if (inserted.length === 0) {
      await removeFiles({ storageKey, thumbKey, previewKey });
      return 'skipped';
    }
    await db.update(assets).set({ libraryOutcome: 'shared' }).where(dEq(assets.id, row.id));
    return 'shared';
  }

  /** Assets of opted-in users that passed the quality gate and have not been looked at. */
  async function candidates(): Promise<AssetRow[]> {
    const cutoff = new Date(o.now() - o.holdMinutes * 60_000);
    const rows = await db
      .select({ a: assets })
      .from(assets)
      .innerJoin(users, dEq(users.id, assets.ownerId))
      .where(
        dAnd(
          dEq(users.libraryContribute, true),
          dEq(users.libraryTermsVersion, LIBRARY_TERMS_VERSION),
          dEq(assets.origin, 'ai'),
          inArray(assets.kind, [...SHAREABLE_KINDS]),
          dIsNull(assets.deletedAt),
          dEq(assets.keepPrivate, false),
          dIsNull(assets.libraryOutcome),
          // judged good by itself, or kept/exported and not deleted for the hold time
          or(dEq(assets.goodVia, 'judge'), dAnd(isNotNull(assets.goodAt), lte(assets.goodAt, cutoff))),
        ),
      )
      .orderBy(assets.goodAt)
      .limit(BATCH * 4);
    return rows.map((r) => r.a).filter((a) => (retryAt.get(a.id) ?? 0) <= o.now()).slice(0, BATCH);
  }

  /** The judge's verdict on assets that have no other evidence: the latest version of an effect that uses them. */
  async function judgePass(): Promise<number> {
    const ask = o.qualityScore;
    if (!ask) return 0;
    const rows = await db
      .select({ a: assets })
      .from(assets)
      .innerJoin(users, dEq(users.id, assets.ownerId))
      .where(
        dAnd(
          dEq(users.libraryContribute, true),
          dEq(users.libraryTermsVersion, LIBRARY_TERMS_VERSION),
          dEq(assets.origin, 'ai'),
          inArray(assets.kind, [...SHAREABLE_KINDS]),
          dIsNull(assets.deletedAt),
          dEq(assets.keepPrivate, false),
          dIsNull(assets.libraryOutcome),
          dIsNull(assets.goodAt),
          dIsNull(assets.judgedAt),
          // only what some live effect uses can be judged
          sql`exists (select 1 from asset_uses u join effects e on e.id = u.effect_id and e.deleted_at is null where u.asset_id = ${assets.id})`,
        ),
      )
      .limit(BATCH);
    let n = 0;
    for (const { a } of rows) {
      // the live effects that use it now
      const users_ = await db
        .select({ effectId: effects.id })
        .from(assetUses)
        .innerJoin(effects, dAnd(dEq(effects.id, assetUses.effectId), dIsNull(effects.deletedAt)))
        .where(dEq(assetUses.assetId, a.id));
      if (users_.length === 0) continue; // not used by anything yet: asked again once it is
      let best: number | null = null;
      for (const u of users_) {
        const [v] = await db
          .select({ number: effectVersions.number })
          .from(effectVersions)
          .where(dEq(effectVersions.effectId, u.effectId))
          .orderBy(desc(effectVersions.number))
          .limit(1);
        if (!v) continue;
        const s = await ask(a.ownerId, u.effectId, v.number).catch(() => null);
        if (s !== null && (best === null || s > best)) best = s;
      }
      const good = best !== null && best >= o.qualityThreshold;
      await db
        .update(assets)
        .set({
          judgedAt: new Date(o.now()),
          ...(best !== null ? { judgeScore: best } : {}),
          ...(good ? { goodAt: new Date(o.now()), goodVia: 'judge' } : {}),
        })
        .where(dEq(assets.id, a.id));
      n += 1;
    }
    return n;
  }

  return {
    /** The terms and whether this server can share. */
    readiness,
    options: o,

    /** GET /api/me/library. */
    async settings(user: CurrentUser): Promise<LibrarySettings> {
      const u = await userRow(user.id);
      const ready = await readyFor(u?.libraryContribute ?? false);
      const rows = await db
        .select({ status: globalAssets.status, n: sql<number>`count(*)::int` })
        .from(globalAssets)
        .where(dEq(globalAssets.ownerHash, libraryHash(user.id)))
        .groupBy(globalAssets.status);
      const n = (s: string) => rows.find((r) => r.status === s)?.n ?? 0;
      return {
        contribute: u?.libraryContribute ?? false,
        termsAcceptedAt: termsCurrent(u) && u?.libraryTermsAt ? u.libraryTermsAt.toISOString() : null,
        termsVersion: LIBRARY_TERMS_VERSION,
        terms: LIBRARY_TERMS,
        available: ready.ok,
        note: ready.note,
        preparing: ready.preparing,
        shared: n('approved'),
        held: n('pending'),
        removed: n('removed'),
      };
    },

    /** PATCH /api/me/library: opt in (needs the terms accepted) or out. Opting out keeps what was shared until it is withdrawn. */
    async setSettings(user: CurrentUser, input: unknown): Promise<LibrarySettings> {
      const s = parseInput(libraryConsentInput, input);
      const u = await userRow(user.id);
      if (s.contribute) {
        if (!termsCurrent(u) && !s.acceptTerms) {
          throw new ApiError(400, 'terms_required', 'Read the terms and accept them (acceptTerms: true) to share what the AI makes for you.');
        }
        await db
          .update(users)
          .set({
            libraryContribute: true,
            ...(s.acceptTerms || !termsCurrent(u) ? { libraryTermsVersion: LIBRARY_TERMS_VERSION, libraryTermsAt: new Date(o.now()) } : {}),
          })
          .where(dEq(users.id, user.id));
      } else {
        await db.update(users).set({ libraryContribute: false }).where(dEq(users.id, user.id));
      }
      return this.settings(user);
    },

    /**
     * PATCH /api/assets/:id/private: keep one AI texture or flipbook out of the library. Turning it on also withdraws
     * the asset when it was shared.
     */
    async setKeepPrivate(user: CurrentUser, input: { assetId: string } & Record<string, unknown>): Promise<{ id: string; keepPrivate: boolean }> {
      const { assetId, ...rest } = input;
      const { private: priv } = parseInput(keepPrivateInput, rest);
      if (!isId(assetId)) throw notFound('Asset');
      const [row] = await db
        .select()
        .from(assets)
        .where(dAnd(dEq(assets.id, assetId), dEq(assets.ownerId, user.id), dIsNull(assets.deletedAt)));
      if (!row) throw notFound('Asset');
      if (row.origin !== 'ai' || !isShareableKind(row.kind)) throw badRequest('Only the textures and flipbooks the AI made can be shared, so only those have this switch.');
      await db.update(assets).set({ keepPrivate: priv }).where(dEq(assets.id, row.id));
      if (priv) await this.withdrawSource(user, row.id);
      else if (row.libraryOutcome === 'withdrawn') await db.update(assets).set({ libraryOutcome: null }).where(dEq(assets.id, row.id));
      return { id: row.id, keepPrivate: priv };
    },

    /** Withdraws the library copy of one of the user's assets, if there is one. */
    async withdrawSource(user: CurrentUser, assetId: string): Promise<number> {
      const rows = await db
        .select()
        .from(globalAssets)
        .where(dAnd(dEq(globalAssets.sourceAssetId, assetId), dEq(globalAssets.ownerHash, libraryHash(user.id)), inArray(globalAssets.status, ['approved', 'pending', 'removed'])));
      for (const r of rows) if (r.status !== 'removed') await tombstone(r, 'withdrawn', null);
      return rows.length;
    },

    /** GET /api/me/library/assets: what the user shared (and what is held or was removed). */
    async listMine(user: CurrentUser): Promise<MyGlobalAsset[]> {
      const rows = await db
        .select()
        .from(globalAssets)
        .where(dAnd(dEq(globalAssets.ownerHash, libraryHash(user.id)), inArray(globalAssets.status, ['approved', 'pending', 'removed'])))
        .orderBy(desc(globalAssets.createdAt));
      return rows.map(mine);
    },

    /** DELETE /api/me/library/assets/:id: the owner withdraws one contribution. */
    async withdraw(user: CurrentUser, input: { id: string }): Promise<{ id: string }> {
      const row = await ownGlobal(user, input.id);
      await tombstone(row, 'withdrawn', null);
      return { id: row.id };
    },

    /** DELETE /api/me/library/assets: withdraws everything the user shared. */
    async withdrawAll(user: CurrentUser): Promise<{ withdrawn: number }> {
      const rows = await db
        .select()
        .from(globalAssets)
        .where(dAnd(dEq(globalAssets.ownerHash, libraryHash(user.id)), inArray(globalAssets.status, ['approved', 'pending'])));
      for (const r of rows) await tombstone(r, 'withdrawn', null);
      return { withdrawn: rows.length };
    },

    /**
     * The user kept or exported an effect (the signal that its textures and flipbooks are good): stamps those assets.
     * The hold time starts now; a delete inside it takes the stamp back (`noteDeleted`).
     */
    async noteGood(user: CurrentUser, effectId: string, via: 'kept' | 'exported'): Promise<number> {
      const [eff] = await db.select().from(effects).where(dAnd(dEq(effects.id, effectId), dEq(effects.ownerId, user.id), dIsNull(effects.deletedAt)));
      if (!eff) return 0;
      const [v] = await db.select().from(effectVersions).where(dEq(effectVersions.effectId, eff.id)).orderBy(desc(effectVersions.number)).limit(1);
      const ids = v ? assetTexturesOf(v.graph) : [];
      if (ids.length === 0) return 0;
      const done = await db
        .update(assets)
        .set({ goodAt: new Date(o.now()), goodVia: via })
        .where(
          dAnd(
            inArray(assets.id, ids),
            dEq(assets.projectId, eff.projectId),
            dEq(assets.ownerId, user.id),
            dEq(assets.origin, 'ai'),
            inArray(assets.kind, [...SHAREABLE_KINDS]),
            dIsNull(assets.deletedAt),
            dIsNull(assets.goodAt),
          ),
        )
        .returning({ id: assets.id });
      return done.length;
    },

    /**
     * The user saved version `saved` of an effect. When it is the first save after an AI version and does not just go
     * back to the version before it, the user kept the AI's work: its textures and flipbooks count as good.
     */
    async noteKept(user: CurrentUser, effectId: string, saved: number): Promise<number> {
      const [run] = await db
        .select()
        .from(agentRuns)
        .where(dAnd(dEq(agentRuns.effectId, effectId), isNotNull(agentRuns.versionNumber)))
        .orderBy(desc(agentRuns.versionNumber))
        .limit(1);
      if (!run || run.versionNumber === null || saved !== run.versionNumber + 1) return 0;
      const version = (n: number) =>
        db.select().from(effectVersions).where(dAnd(dEq(effectVersions.effectId, effectId), dEq(effectVersions.number, n))).then(([r]) => r);
      const now = await version(saved);
      const before = run.versionNumber > 1 ? await version(run.versionNumber - 1) : undefined;
      if (!now || (before && canonical(before.graph) === canonical(now.graph))) return 0;
      return this.noteGood(user, effectId, 'kept');
    },

    /** An effect was deleted: assets it made good inside the hold time lose the stamp. */
    async noteDeleted(user: CurrentUser, effectId: string): Promise<number> {
      const [eff] = await db.select().from(effects).where(dAnd(dEq(effects.id, effectId), dEq(effects.ownerId, user.id)));
      if (!eff) return 0;
      const [v] = await db.select().from(effectVersions).where(dEq(effectVersions.effectId, eff.id)).orderBy(desc(effectVersions.number)).limit(1);
      const ids = v ? assetTexturesOf(v.graph) : [];
      if (ids.length === 0) return 0;
      const since = new Date(o.now() - o.holdMinutes * 60_000);
      const done = await db
        .update(assets)
        .set({ goodAt: null, goodVia: null })
        .where(
          dAnd(
            inArray(assets.id, ids),
            dEq(assets.ownerId, user.id),
            dIsNull(assets.libraryOutcome),
            sql`${assets.goodVia} in ('kept', 'exported')`,
            sql`${assets.goodAt} > ${since}`,
          ),
        )
        .returning({ id: assets.id });
      return done.length;
    },

    /** The user deleted an AI asset: its library copy goes with it. */
    async onAssetDeleted(user: CurrentUser, assetId: string): Promise<void> {
      await this.withdrawSource(user, assetId);
    },

    /** GET /api/library/global/:id/thumb: of an approved entry (anyone), or the owner's, or an admin's. */
    async thumb(user: CurrentUser, input: { id: string }): Promise<Buffer> {
      if (!isId(input.id)) throw notFound('Library asset');
      const [row] = await db.select().from(globalAssets).where(dEq(globalAssets.id, input.id));
      const allowed = row && row.thumbKey && (row.status === 'approved' || row.ownerHash === libraryHash(user.id) || isAdmin(user));
      if (!row || !allowed || !row.thumbKey) throw notFound('Library asset');
      return bytesOf(row.thumbKey);
    },

    /** The admin's review list, held entries first. */
    async adminList(user: CurrentUser, input: { status?: string | undefined } = {}): Promise<AdminGlobalAsset[]> {
      requireAdmin(user);
      const status = (['approved', 'pending', 'removed', 'withdrawn'] as const).find((s) => s === input.status);
      const rows = await db
        .select()
        .from(globalAssets)
        .where(status ? dEq(globalAssets.status, status) : inArray(globalAssets.status, ['pending', 'approved', 'removed']))
        .orderBy(sql`case when ${globalAssets.status} = 'pending' then 0 else 1 end`, desc(globalAssets.createdAt))
        .limit(200);
      return rows.map((r) => ({
        ...mine(r),
        ownerHash: r.ownerHash,
        model: r.model,
        qualityVia: r.qualityVia,
        qualityScore: r.qualityScore,
        madeFrom: (r.madeFrom as AssetMadeFrom | null) ?? null,
      }));
    },

    /** An admin approves a held entry or removes one (its file and vector are deleted). */
    async adminReview(user: CurrentUser, input: { id: string } & Record<string, unknown>): Promise<AdminGlobalAsset> {
      requireAdmin(user);
      const { id, ...rest } = input;
      const { action } = parseInput(adminReviewInput, rest);
      if (!isId(id)) throw notFound('Library asset');
      const [row] = await db.select().from(globalAssets).where(dEq(globalAssets.id, id));
      if (!row || row.status === 'withdrawn') throw notFound('Library asset');
      if (action === 'approve') {
        if (row.status === 'removed') throw new ApiError(409, 'removed', 'This entry was removed; its file is gone.');
        await db.update(globalAssets).set({ status: 'approved', reviewedAt: new Date(o.now()), reviewedBy: libraryHash(user.id) }).where(dEq(globalAssets.id, row.id));
      } else if (row.status !== 'removed') {
        await tombstone(row, 'removed', libraryHash(user.id));
      }
      const [after] = await db.select().from(globalAssets).where(dEq(globalAssets.id, row.id));
      const [item] = (await this.adminList(user, {})).filter((x) => x.id === after!.id);
      return item ?? { ...mine(after!), ownerHash: after!.ownerHash, model: after!.model, qualityVia: after!.qualityVia, qualityScore: after!.qualityScore, madeFrom: null };
    },

    /**
     * One round of the sharing job: the judge's verdicts on assets with no other evidence, then candidates that passed
     * the gate. Answers how many things it handled, so the loop knows whether to look again at once.
     */
    async tick(): Promise<number> {
      if (!(await readiness()).ok) {
        // someone shares but CLIP is missing (say, after a restart): get it in the background
        const [someone] = await db.select({ id: users.id }).from(users).where(dEq(users.libraryContribute, true)).limit(1);
        if (someone) fetchClip();
        return 0;
      }
      let n = await judgePass();
      for (const row of await candidates()) {
        try {
          await consider(row);
          n += 1;
        } catch {
          retryAt.set(row.id, o.now() + RETRY_MS);
        }
      }
      return n;
    },
  };

  function requireAdmin(user: CurrentUser) {
    if (!isAdmin(user)) throw new ApiError(403, 'admin_only', 'The library review is for admins (JUDGE_ADMIN_EMAILS).');
  }
}

export type GlobalLibrary = ReturnType<typeof createGlobalLibrary>;
