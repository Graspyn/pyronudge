import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { desc } from 'drizzle-orm';
import sharp from 'sharp';
import {
  AI_ASSET_KINDS,
  assetListQuery,
  characterPatchInput,
  CHARACTER_LIMITS,
  checkGlb,
  checkMapping,
  MB,
  REQUIRED_ANCHORS,
  PICTURE_KINDS,
  UPLOAD_TYPES,
  type Asset,
  type AssetKind,
  type AssetMadeFrom,
  type AssetMeta,
  type AssetOrigin,
  type UploadMime,
} from '@fx/shared';
import { ensureAssetCharacter, forgetAnalysis } from '../characters';
import { assets, characters } from '../db/schema';
import { ApiError, badRequest, notFound } from '../errors';
import { isId, newId } from '../ids';
import { decompressGlb } from '../glb-decompress';
import { fitGlb } from '../glb-fit';
import { pictureInfo, sniffType, SNIFF_BYTES, videoInfo } from '../media';
import { safeFileName, type ByteRange } from '../storage';
import { parseInput } from './input';
import { characterTools } from './characters';
import { assertAssetUnused } from './reuse';
import { and, eq, isNull, ownedProject, touchProject, type CurrentUser, type ToolDeps } from './context';

type Row = typeof assets.$inferSelect;

export const toAsset = (r: Row): Asset => ({
  id: r.id,
  projectId: r.projectId,
  kind: r.kind,
  fileName: r.fileName,
  mime: r.mime,
  bytes: r.bytes,
  width: r.width,
  height: r.height,
  durationS: r.durationS,
  sha256: r.sha256,
  hasThumb: r.thumbKey !== null,
  prompt: r.prompt,
  sourceAssetId: r.sourceAssetId,
  meta: (r.meta as AssetMeta | null) ?? null,
  hasPreview: r.previewKey !== null,
  origin: r.origin,
  effectId: r.effectId,
  description: r.description,
  tags: r.tags,
  madeFrom: (r.madeFrom as AssetMadeFrom | null) ?? null,
  model: r.model,
  provider: r.provider as Asset['provider'],
  costAmount: r.costAmount,
  costCurrency: r.costCurrency,
  costEstimated: r.costEstimated,
  createdAt: r.createdAt.toISOString(),
});

const ACCEPTED_TEXT = 'PNG, JPEG or WebP pictures up to 25 MB, MP4, WebM or MOV videos up to 200 MB, .glb or .fbx characters up to 40 MB';

const unsupported = (fileName: string) =>
  new ApiError(415, 'unsupported_type', `${fileName} is not a supported file. Upload ${ACCEPTED_TEXT}.`);

const tooLarge = (fileName: string, mime: UploadMime | null) => {
  const limit = mime ? UPLOAD_TYPES[mime].maxBytes / MB : 200;
  const media = mime ? UPLOAD_TYPES[mime].media : null;
  const what = media === 'picture' ? 'Pictures' : media === 'model' ? 'Characters' : media ? 'Videos' : 'Files';
  return new ApiError(413, 'file_too_large', `${fileName} is too large. ${what} can be up to ${limit} MB.`);
};

export type UploadInput = {
  projectId: string;
  fileName: string;
  /** The file's bytes. Read once, never held in memory as a whole. */
  stream: Readable;
  /** For pictures: picture (default), keyframe or texture. */
  kind?: string | undefined;
  /** True when the transport cut the file at its size limit (multipart). */
  truncated?: () => boolean;
  /** Set by generation: stored as kind "generated" (pictures), "video" or "sound", with prompt, model and cost. */
  generated?: GeneratedMeta | undefined;
  /** A texture or flipbook made by the pipeline, from another asset (or from nothing: 3D flipbooks). Always an AI asset. */
  derived?: { kind: 'texture' | 'flipbook'; sourceAssetId: string | null; meta: AssetMeta; preview?: Buffer | undefined } | undefined;
  /**
   * Set only by the AI's code paths (textures, flipbooks, sounds and the pictures they are made from): stored with
   * origin `ai`, for this effect when one is named. Never filled from a request; uploads are always references.
   */
  ai?: { effectId: string | null } | undefined;
};

export type GeneratedMeta = {
  prompt: string;
  model?: string | undefined;
  provider?: string | undefined;
  cost?: { amount: number; currency: string; estimated: boolean } | null | undefined;
  /** How a generated texture was made (kind, ramp range). */
  meta?: AssetMeta | undefined;
};

export type UploadResult = { asset: Asset; created: boolean };

export type AssetFile =
  | { redirect: string }
  | { stream: Readable; mime: string; size: number; range: ByteRange | null; fileName: string };

/** Where a companion sheet of a stored file lives: beside it, `sheet_<name>.png` (sim flipbooks: mv, n). */
export function companionKey(storageKey: string, name: string): string {
  return `${storageKey.slice(0, storageKey.lastIndexOf('/') + 1)}sheet_${name.replace(/[^a-z0-9]/gi, '')}.png`;
}

const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === '23505' || e?.cause?.code === '23505';
};

export function assetTools(deps: ToolDeps) {
  const { db, storage } = deps;

  /**
   * Measures a new character's moves and renders its turntable picture in the background; a failed measurement is
   * taken again on the next use, a missing picture leaves the card with a plain figure.
   */
  async function measureLater(characterId: string, user: CurrentUser) {
    const tools = characterTools(deps);
    try {
      await tools.analyseCharacter(user, { id: characterId });
    } catch {
      // measured again when the analysis is asked for
    }
    try {
      await tools.renderCharacterTurntable(user, { id: characterId });
    } catch {
      // the card shows a plain figure
    }
  }

  async function owned(user: CurrentUser, id: unknown): Promise<Row> {
    if (!isId(id)) throw notFound('Asset');
    const [row] = await db
      .select()
      .from(assets)
      .where(and(eq(assets.id, id), eq(assets.ownerId, user.id), isNull(assets.deletedAt)));
    if (!row) throw notFound('Asset');
    return row;
  }

  async function findDuplicate(projectId: string, origin: AssetOrigin, sha256: string): Promise<Row | undefined> {
    const [row] = await db
      .select()
      .from(assets)
      .where(and(eq(assets.projectId, projectId), eq(assets.origin, origin), eq(assets.sha256, sha256), isNull(assets.deletedAt)));
    return row;
  }

  /**
   * Writes the upload to a temporary file while hashing it and reading its real type from the first bytes. Stops
   * as soon as the type is not accepted or the file passes the size limit for its type.
   */
  async function receive(input: UploadInput, tmp: string) {
    const hash = createHash('sha256');
    let bytes = 0;
    let head = Buffer.alloc(0);
    let mime: UploadMime | null | undefined;
    const check = new Transform({
      transform(chunk: Buffer, _enc, done) {
        bytes += chunk.length;
        hash.update(chunk);
        if (mime === undefined) {
          head = Buffer.concat([head, chunk]);
          if (head.length >= SNIFF_BYTES) {
            mime = sniffType(head);
            if (!mime) return done(unsupported(input.fileName));
          }
        }
        if (mime && bytes > UPLOAD_TYPES[mime].maxBytes) return done(tooLarge(input.fileName, mime));
        done(null, chunk);
      },
      flush(done) {
        if (mime === undefined) {
          mime = head.length > 0 ? sniffType(head) : null;
          if (!mime) return done(unsupported(input.fileName));
          if (bytes > UPLOAD_TYPES[mime].maxBytes) return done(tooLarge(input.fileName, mime));
        }
        done();
      },
    });
    await pipeline(input.stream, check, createWriteStream(tmp));
    if (input.truncated?.()) throw tooLarge(input.fileName, mime ?? null);
    if (!mime) throw unsupported(input.fileName);
    return { mime, bytes, sha256: hash.digest('hex') };
  }

  const tools = {
    /** The library of a project: references (origin user, the default) or what the AI made (origin ai). */
    async listAssets(
      user: CurrentUser,
      input: { projectId: string; kind?: string | undefined; origin?: string | undefined },
    ): Promise<Asset[]> {
      const project = await ownedProject(deps, user, input.projectId);
      const { kind, origin } = parseInput(assetListQuery, {
        ...(input.kind ? { kind: input.kind } : {}),
        ...(input.origin ? { origin: input.origin } : {}),
      });
      const rows = await db
        .select()
        .from(assets)
        .where(
          and(
            eq(assets.projectId, project.id),
            eq(assets.ownerId, user.id),
            isNull(assets.deletedAt),
            eq(assets.origin, origin),
            kind ? eq(assets.kind, kind) : undefined,
          ),
        )
        .orderBy(desc(assets.createdAt), desc(assets.id));
      return rows.map(toAsset);
    },

    getAsset: async (user: CurrentUser, input: { id: string }): Promise<Asset> => toAsset(await owned(user, input.id)),

    /** The stored row, for tools that read the file (texture conversion, flipbooks). */
    ownedAssetRow: owned,

    /**
     * Stores an uploaded picture or video. The same file (same SHA-256) uploaded again into the same project returns
     * the existing asset with `created: false`.
     */
    async uploadAsset(user: CurrentUser, input: UploadInput): Promise<UploadResult> {
      let project;
      try {
        project = await ownedProject(deps, user, input.projectId, { forWriting: true });
      } catch (err) {
        input.stream.resume(); // let the rest of the request drain
        throw err;
      }
      let fileName = (input.fileName || 'file').trim().slice(0, 255);
      await mkdir(deps.tmpDir, { recursive: true });
      const tmp = join(deps.tmpDir, `${newId()}.upload`);
      try {
        const received = await receive({ ...input, fileName }, tmp);
        const { sha256 } = received;
        let { mime } = received;
        let { bytes } = received;
        const media = UPLOAD_TYPES[mime].media;

        if (media === 'audio' && !input.generated) throw unsupported(fileName);
        if (media === 'model' && (input.ai || input.derived || input.generated)) throw unsupported(fileName);
        let kind: AssetKind = media === 'video' ? 'video' : media === 'audio' ? 'sound' : media === 'model' ? 'character' : 'picture';
        if (input.derived && media === 'picture') {
          kind = input.derived.kind;
        } else if (input.generated && media === 'picture') {
          kind = 'generated';
        } else if (input.kind && input.kind !== kind) {
          if ((AI_ASSET_KINDS as readonly string[]).includes(input.kind)) {
            throw badRequest(
              `Uploads are references: a ${media} can be stored as ${media === 'picture' ? '"picture" or "keyframe"' : `"${kind}"`}. ` +
                `${input.kind === 'texture' ? 'Textures' : input.kind === 'flipbook' ? 'Flipbooks' : 'Sounds'} are made by the AI.`,
            );
          }
          if (media !== 'picture' || !(PICTURE_KINDS as readonly string[]).includes(input.kind)) {
            throw badRequest(`A ${media} cannot be stored as kind "${input.kind}".`);
          }
          kind = input.kind as AssetKind;
        }

        const origin: AssetOrigin = input.ai || input.derived ? 'ai' : 'user';
        const existing = await findDuplicate(project.id, origin, sha256);
        if (existing) return { asset: toAsset(existing), created: false };

        let info: { width: number | null; height: number | null; durationS: number | null; thumb: Buffer | null };
        let characterMeta: AssetMeta | null = null;
        if (media === 'model') {
          // the file is parsed, never trusted by its name: limits, extensions, references (spec 30)
          // Draco / meshopt meshes are unpacked here: the player cannot decode them (the stored file is the plain one;
          // the duplicate check above still uses the hash of the file as uploaded)
          let glb: Uint8Array = new Uint8Array(await readFile(tmp));
          // an FBX file is converted to .glb by the engine and stored as one (the name ends in .glb then)
          if (mime === 'model/fbx') {
            if (!deps.fbx) {
              throw new ApiError(503, 'engine_missing', `${fileName}: FBX files are converted by Godot, which is not set up here. Export the model as .glb.`);
            }
            const converted = await deps.fbx(Buffer.from(glb), fileName.replace(/\.fbx$/i, ''));
            glb = new Uint8Array(converted);
            bytes = converted.byteLength;
            await writeFile(tmp, converted);
            mime = 'model/gltf-binary';
            fileName = fileName.replace(/\.fbx$/i, '') + '.glb';
          }
          let plain: Uint8Array | null;
          try {
            plain = await decompressGlb(glb);
          } catch (err) {
            throw new ApiError(422, 'character_refused', `${fileName}: ${err instanceof Error ? err.message : String(err)}`);
          }
          if (plain) {
            glb = plain;
            bytes = plain.byteLength;
            await writeFile(tmp, plain);
          }
          // over the size limit: textures made smaller first (most of a large character is its pictures)
          const fitted = await fitGlb(glb, CHARACTER_LIMITS.bytes);
          if (fitted) {
            glb = fitted.bytes;
            bytes = fitted.bytes.byteLength;
            await writeFile(tmp, fitted.bytes);
          }
          const check = checkGlb(glb);
          if (!check.ok) throw new ApiError(422, 'character_refused', `${fileName}: ${check.errors[0]}`, check.errors);
          if (fitted) check.info.warnings.unshift(fitted.note);
          characterMeta = { character: check.info };
          info = { width: null, height: null, durationS: null, thumb: null };
        } else if (media === 'picture') {
          try {
            info = { ...(await pictureInfo(tmp)), durationS: null };
          } catch {
            throw new ApiError(415, 'unreadable_file', `${fileName} could not be read as a picture.`);
          }
        } else {
          info = await videoInfo(tmp, deps.media);
          if (media === 'audio') info = { ...info, width: null, height: null, thumb: null };
        }

        const id = newId();
        const dir = `${user.id}/${project.id}/${id}`;
        let name = safeFileName(fileName);
        if (name === 'thumb-320.webp') name = `file-${name}`;
        const storageKey = `${dir}/${name}`;
        const thumbKey = info.thumb ? `${dir}/thumb-320.webp` : null;
        const preview = input.derived?.preview;
        const previewKey = preview ? `${dir}/preview.webp` : null;

        await storage.put(storageKey, createReadStream(tmp), { contentType: mime, bytes });
        if (info.thumb && thumbKey) {
          await storage.put(thumbKey, Readable.from(info.thumb), { contentType: 'image/webp', bytes: info.thumb.length });
        }
        if (preview && previewKey) {
          await storage.put(previewKey, Readable.from(preview), { contentType: 'image/webp', bytes: preview.length });
        }

        try {
          const [row] = await db
            .insert(assets)
            .values({
              id,
              ownerId: user.id,
              projectId: project.id,
              kind,
              fileName,
              mime,
              bytes,
              width: info.width,
              height: info.height,
              durationS: info.durationS,
              sha256,
              storageKey,
              thumbKey,
              prompt: input.generated?.prompt ?? null,
              sourceAssetId: input.derived?.sourceAssetId ?? null,
              meta: characterMeta ?? input.derived?.meta ?? input.generated?.meta ?? null,
              previewKey,
              origin,
              effectId: input.ai?.effectId ?? null,
              model: input.generated?.model ?? null,
              provider: input.generated?.provider ?? null,
              costAmount: input.generated?.cost?.amount ?? null,
              costCurrency: input.generated?.cost?.currency ?? null,
              costEstimated: input.generated?.cost?.estimated ?? false,
            })
            .returning();
          if (kind === 'character') {
            // a character of the project with one move per animation (spec 50); the engine measures them now if it can
            const c = await ensureAssetCharacter(db, row!);
            if (c && deps.motion) void measureLater(c.id, user);
          }
          await touchProject(deps, project.id);
          return { asset: toAsset(row!), created: true };
        } catch (err) {
          // the same file arrived twice at the same moment: keep the first one
          if (!isUniqueViolation(err)) throw err;
          await Promise.all([
            storage.delete(storageKey),
            thumbKey ? storage.delete(thumbKey) : null,
            previewKey ? storage.delete(previewKey) : null,
          ]);
          const first = await findDuplicate(project.id, origin, sha256);
          if (!first) throw err;
          return { asset: toAsset(first), created: false };
        }
      } finally {
        await rm(tmp, { force: true });
      }
    },

    /**
     * A file the AI made that is no upload (spec 92d): shader code (`shader`), a procedural mesh (`mesh`), or a
     * simulated flipbook sheet with its companion sheets (`flipbook`, stored as `<dir>/sheet_<name>.png` beside it).
     * Always an AI asset of the effect. The same bytes again answer the stored asset.
     */
    async storeMade(
      user: CurrentUser,
      input: {
        projectId: string;
        kind: 'shader' | 'mesh' | 'flipbook';
        fileName: string;
        mime: string;
        bytes: Buffer;
        /** A PNG to show it by (thumbnail; also the animated preview's still for flipbooks). */
        preview?: Buffer | null | undefined;
        /** flipbooks: the looping preview (WebP). */
        previewWebp?: Buffer | null | undefined;
        companions?: Record<string, Buffer> | undefined;
        meta: AssetMeta;
        ai: { effectId: string | null };
        generated?: GeneratedMeta | undefined;
        width?: number | null | undefined;
        height?: number | null | undefined;
      },
    ): Promise<UploadResult> {
      const project = await ownedProject(deps, user, input.projectId, { forWriting: true });
      const sha256 = createHash('sha256').update(input.bytes).digest('hex');
      const existing = await findDuplicate(project.id, 'ai', sha256);
      if (existing) return { asset: toAsset(existing), created: false };
      const id = newId();
      const dir = `${user.id}/${project.id}/${id}`;
      let name = safeFileName(input.fileName.trim().slice(0, 255) || 'file');
      if (name === 'thumb-320.webp') name = `file-${name}`;
      const storageKey = `${dir}/${name}`;
      const thumb = input.preview
        ? await sharp(input.preview).resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer()
        : null;
      const thumbKey = thumb ? `${dir}/thumb-320.webp` : null;
      const previewKey = input.previewWebp ? `${dir}/preview.webp` : null;
      await storage.put(storageKey, Readable.from(input.bytes), { contentType: input.mime, bytes: input.bytes.length });
      if (thumb && thumbKey) await storage.put(thumbKey, Readable.from(thumb), { contentType: 'image/webp', bytes: thumb.length });
      if (input.previewWebp && previewKey) {
        await storage.put(previewKey, Readable.from(input.previewWebp), { contentType: 'image/webp', bytes: input.previewWebp.length });
      }
      for (const [c, bytes] of Object.entries(input.companions ?? {})) {
        await storage.put(companionKey(storageKey, c), Readable.from(bytes), { contentType: 'image/png', bytes: bytes.length });
      }
      try {
        const [row] = await db
          .insert(assets)
          .values({
            id,
            ownerId: user.id,
            projectId: project.id,
            kind: input.kind,
            fileName: input.fileName.trim().slice(0, 255) || 'file',
            mime: input.mime,
            bytes: input.bytes.length,
            width: input.width ?? null,
            height: input.height ?? null,
            durationS: null,
            sha256,
            storageKey,
            thumbKey,
            prompt: input.generated?.prompt ?? null,
            sourceAssetId: null,
            meta: input.meta,
            previewKey,
            origin: 'ai',
            effectId: input.ai.effectId,
            model: input.generated?.model ?? null,
            provider: input.generated?.provider ?? null,
            costAmount: input.generated?.cost?.amount ?? null,
            costCurrency: input.generated?.cost?.currency ?? null,
            costEstimated: input.generated?.cost?.estimated ?? false,
          })
          .returning();
        await touchProject(deps, project.id);
        return { asset: toAsset(row!), created: true };
      } catch (err) {
        if (!isUniqueViolation(err)) throw err;
        const first = await findDuplicate(project.id, 'ai', sha256);
        if (!first) throw err;
        return { asset: toAsset(first), created: false };
      }
    },

    /** The stored bytes of an asset (or of one of its companion sheets), whole. */
    async readAssetBytes(user: CurrentUser, input: { id: string; companion?: string | undefined }): Promise<Buffer> {
      const row = await owned(user, input.id);
      const key = input.companion ? companionKey(row.storageKey, input.companion) : row.storageKey;
      const chunks: Buffer[] = [];
      for await (const chunk of await storage.get(key)) chunks.push(Buffer.from(chunk as Uint8Array));
      return Buffer.concat(chunks);
    },

    /**
     * The anchor mapping and animation events of a character, as the user confirms them in the Library (mapping
     * screen, events). The mapping must name existing bones and cover the required anchors.
     */
    async setCharacter(user: CurrentUser, input: { id: string; body: unknown }): Promise<Asset> {
      const row = await owned(user, input.id);
      const meta = row.meta as AssetMeta | null;
      if (row.kind !== 'character' || !meta?.character) throw badRequest('Only a character has a mapping and animation events.');
      const patch = parseInput(characterPatchInput, input.body);
      const info = structuredClone(meta.character);
      if (patch.mapping) {
        const errors = checkMapping(info, patch.mapping);
        if (errors.length > 0) throw new ApiError(422, 'invalid_mapping', `The mapping is not complete: ${errors[0]}`, errors);
        info.mapping = patch.mapping;
        info.mappedBy = 'user';
        info.missing = REQUIRED_ANCHORS.filter((a) => !info.mapping[a]);
      }
      for (const [name, events] of Object.entries(patch.events ?? {})) {
        const anim = info.animations.find((a) => a.name === name);
        if (!anim) throw badRequest(`The character has no animation "${name}".`);
        for (const [e, t] of Object.entries(events)) {
          if (t > anim.length + 1e-6) throw badRequest(`${name}: the event ${e} at ${t} s is after the end (${anim.length} s).`);
        }
        anim.events = events;
      }
      for (const [name, loop] of Object.entries(patch.loop ?? {})) {
        const anim = info.animations.find((a) => a.name === name);
        if (!anim) throw badRequest(`The character has no animation "${name}".`);
        anim.loop = loop;
      }
      const [updated] = await db
        .update(assets)
        .set({ meta: { ...meta, character: info } })
        .where(eq(assets.id, row.id))
        .returning();
      // other bones or events: the moves are measured again on their next use
      if (patch.mapping || patch.events || patch.loop) await forgetAnalysis(db, row.id);
      await touchProject(deps, row.projectId);
      return toAsset(updated!);
    },

    /** Soft delete: the row and the file stay, the asset no longer shows. */
    async deleteAsset(user: CurrentUser, input: { id: string }): Promise<{ id: string }> {
      const row = await owned(user, input.id);
      await assertAssetUnused(db, row);
      await db.update(assets).set({ deletedAt: new Date() }).where(eq(assets.id, row.id));
      if (row.kind === 'character') {
        await db
          .update(characters)
          .set({ archivedAt: new Date() })
          .where(and(eq(characters.projectId, row.projectId), eq(characters.source, `asset:${row.id}`)));
      }
      await touchProject(deps, row.projectId);
      return { id: row.id };
    },

    /** The 320 px WebP thumbnail (or video poster) as bytes; null when the asset has none. */
    async readAssetThumbnail(user: CurrentUser, input: { id: string }): Promise<Buffer | null> {
      const row = await owned(user, input.id);
      if (!row.thumbKey) return null;
      const chunks: Buffer[] = [];
      for await (const chunk of await storage.get(row.thumbKey)) chunks.push(Buffer.from(chunk as Uint8Array));
      return Buffer.concat(chunks);
    },

    /**
     * The file or its thumbnail: a signed link when the storage serves files itself (S3), a stream otherwise.
     * `range` is an HTTP Range header value; one range is supported, which is what video players ask for.
     */
    async readAssetFile(
      user: CurrentUser,
      input: { id: string; which: 'file' | 'thumb' | 'preview'; range?: string | undefined },
    ): Promise<AssetFile> {
      const row = await owned(user, input.id);
      const key = input.which === 'thumb' ? row.thumbKey : input.which === 'preview' ? row.previewKey : row.storageKey;
      if (!key) throw new ApiError(404, 'not_found', `This asset has no ${input.which === 'preview' ? 'preview' : 'thumbnail'}`);
      const fileName =
        input.which === 'file' ? row.fileName : `${row.fileName}.${input.which === 'thumb' ? 'thumb' : 'preview'}.webp`;
      if (storage.prefersSignedUrls) return { redirect: await storage.signedUrl(key, { expiresInS: 600, fileName }) };
      const mime = input.which === 'file' ? row.mime : 'image/webp';
      if (input.which !== 'file') {
        const stream = await storage.get(key);
        return { stream, mime, size: -1, range: null, fileName };
      }
      const range = parseRange(input.range, row.bytes);
      if (range === 'unsatisfiable') {
        throw new ApiError(416, 'range_not_satisfiable', `The file has ${row.bytes} bytes`);
      }
      const stream = await storage.get(key, range ?? undefined);
      return { stream, mime, size: row.bytes, range, fileName };
    },
  };
  return tools;
}

/** Parses `bytes=start-end`, `bytes=start-` and `bytes=-suffix`. Null when absent or not a single byte range. */
export function parseRange(header: string | undefined, size: number): ByteRange | null | 'unsatisfiable' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (suffix === 0) return 'unsatisfiable';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return 'unsatisfiable';
  return { start, end };
}
