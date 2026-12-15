import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline as pipe } from 'node:stream/promises';
import sharp from 'sharp';
import {
  assetInfoInput,
  assetTexturesOf,
  convertAssetInput,
  editTextureInput,
  createFlipbookInput,
  FLIPBOOK_3D_KINDS,
  FLIPBOOK_KIND_LABELS,
  generateImageInput,
  makeSoundInput,
  makeTextureInput,
  userTextureInput,
  soundPrompt,
  soundSeconds,
  REFERENCE_IMAGE_USES,
  render3dFlipbookInput,
  type Asset,
  type AssetInfoInput,
  type AssetMadeFrom,
  type AssetMeta,
  type FlipbookKind,
  type IMAGE_SOURCE_CHOICES,
  type ImageSource,
  type McpImageEvent,
  type ReuseInfo,
  type TextureKind,
  type TextureLook,
  type TextureIssue,
  isTextureIssue,
  TEXTURE_ISSUE_NOTES,
} from '@fx/shared';

type ImageSourceChoice = (typeof IMAGE_SOURCE_CHOICES)[number];
import { desc } from 'drizzle-orm';
import { assets as assetRows, effectVersions } from '../db/schema';
import { ApiError, badRequest, notFound } from '../errors';
import { isId } from '../ids';
import { BAKE3D_INSTALL_HINT, type Bake3dDescription, type Pipeline } from '../pipeline';
import type { LibraryReuse } from '../library/reuse';
import { toAsset, type assetTools } from './assets';
import type { AiMade, generationTools, GenerateResult } from './generation';
import { isLibraryName, type libraryTools } from './library';
import { and, effectInProject, eq, ownedProject, type CurrentUser, type ToolDeps } from './context';
import { parseInput } from './input';
import { sniffType } from '../media';

type AssetTools = ReturnType<typeof assetTools>;
type GenerationTools = ReturnType<typeof generationTools>;

/** How long a 3D bake may take inside the request before it becomes a job (spec 10c). */
export const BAKE3D_SYNC_MS = 5_000;

/** Runs at most `n` tasks at once; the rest wait in order. */
function limiter(n: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= n) await new Promise<void>((go) => waiting.push(go));
    active += 1;
    try {
      return await fn();
    } finally {
      active -= 1;
      waiting.shift()?.();
    }
  };
}

/** The model that draws flipbook sheets best (it follows grid instructions), when the catalogue has it. */
export const SHEET_MODEL = 'fal-ai/nano-banana';
type Row = Awaited<ReturnType<AssetTools['ownedAssetRow']>>;

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

const stem = (fileName: string) => fileName.replace(/\.[a-z0-9]+$/i, '').slice(0, 80) || 'picture';

/**
 * Generation split by who asks (spec 13). References (the user's side): pictures and videos, `use` reference or
 * keyframe. AI assets (MCP, the effect agent, the internal routes): textures, flipbooks, sounds and the pictures they
 * are made from, stored with origin `ai`. Also the texture files an effect needs for a render.
 */
export function textureTools(
  deps: ToolDeps,
  assets: AssetTools,
  generation: GenerationTools,
  libraryReuse?: LibraryReuse,
  library?: ReturnType<typeof libraryTools>,
) {
  const needPipeline = (): Pipeline => {
    if (!deps.pipeline) {
      throw new ApiError(503, 'pipeline_unavailable', 'The texture tools are not set up on this server.');
    }
    return deps.pipeline;
  };
  const bakeSlots = limiter(Math.max(1, Math.floor(deps.bake3d?.concurrency ?? 2)));
  const bakeTimeoutS = deps.bake3d?.timeoutS ?? 120;
  const bakeSyncMs = deps.bake3d?.syncMs ?? BAKE3D_SYNC_MS;

  /** A temporary folder for one job, removed afterwards. */
  async function withTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
    await mkdir(deps.tmpDir, { recursive: true });
    const dir = await mkdtemp(join(deps.tmpDir, 'pipe-'));
    try {
      return await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** One picture being made, live in the studio (spec 95b). Never throws: the stream is a view, not the work. */
  function imageEvent(user: CurrentUser, e: Omit<McpImageEvent, 'at' | 'client'> & { client?: string | null }) {
    try {
      deps.onImageEvent?.(user.id, { ...e, client: e.client ?? deps.clientName?.(user) ?? null, at: new Date().toISOString() });
    } catch {
      // a closed stream never stops the work
    }
  }

  /**
   * The raw picture for a texture or paint flipbook from a prompt (spec 95b), from the first source that can make
   * it: the connected AI when it can paint (asked over MCP sampling), then the image key (fal), then a free drawing
   * made here. `source` other than auto asks only that one. A source that fails hands over to the next one with a
   * note; the last failure is the answer.
   */
  async function rawPicture(
    user: CurrentUser,
    projectId: string,
    req: {
      prompt: string;
      label: string;
      kind: TextureKind | FlipbookKind;
      model?: string | undefined;
      imageSize?: string | undefined;
      seed?: number | undefined;
      source?: ImageSourceChoice | undefined;
      /** The caller named the model: only the image key can use it. */
      pinnedModel?: boolean | undefined;
      eventId: string;
    },
    ai: AiMade,
  ): Promise<{ raw: Asset; model: string | null; imageSource: ImageSource; client: string | null; notes: string[] }> {
    const choice = req.source ?? 'auto';
    // a model named by the caller is a catalogue model: that is the image key
    const order: ImageSource[] = choice !== 'auto' ? [choice] : req.pinnedModel ? ['fal'] : ['mcp', 'fal', 'local'];
    const notes: string[] = [];
    let lastError: unknown = null;
    const base = { id: req.eventId, projectId, effectId: ai.effectId ?? null, kind: req.kind, subject: req.label, brief: null, assetId: null, error: null };
    for (const source of order) {
      try {
        if (source === 'mcp') {
          const maker = deps.pictureMaker?.(user) ?? null;
          if (!maker) {
            if (choice === 'mcp') throw new ApiError(409, 'client_cannot_paint', 'Your connected AI cannot make pictures over MCP (or none is connected). Paint it yourself with get_texture_brief and import_image, or use imageSource auto.');
            continue;
          }
          imageEvent(user, { ...base, stage: 'making', source, client: maker.name, note: `${maker.name} is painting it.` });
          const pic = await maker.make(req.prompt);
          const bytes = Buffer.from(pic.data, 'base64');
          const mime = sniffType(bytes.subarray(0, 4096));
          if (!mime || !EXT[mime]) throw new ApiError(502, 'client_picture_invalid', `${maker.name} sent something that is not a PNG, JPEG or WebP picture.`);
          const { asset } = await assets.uploadAsset(user, {
            projectId,
            fileName: `${stem(req.label.replace(/[^\w -]+/g, ' ').trim().slice(0, 60) || 'picture')}.${EXT[mime]}`,
            stream: Readable.from(bytes),
            generated: { prompt: req.prompt, model: pic.model ?? maker.name, provider: 'external', cost: { amount: 0, currency: 'USD', estimated: false } },
            ai,
          });
          return { raw: asset, model: pic.model ?? maker.name, imageSource: 'mcp', client: maker.name, notes };
        }
        if (source === 'fal') {
          if (!(await generation.canPaint())) {
            if (choice !== 'auto' || req.pinnedModel) throw new ApiError(503, 'generation_unavailable', 'No image key is set. Add a fal, Gemini or OpenAI key in Settings > Keys, or set FAL_KEY, GEMINI_API_KEY or OPENAI_API_KEY.');
            continue;
          }
          imageEvent(user, { ...base, stage: 'making', source, client: null, note: 'Painting it with your image key.' });
          const raw = await generation.generatePicture(user, projectId, { prompt: req.prompt, label: req.label, model: req.model, imageSize: req.imageSize, seed: req.seed }, ai);
          return { raw, model: raw.model, imageSource: 'fal', client: null, notes };
        }
        // local: drawn here, free
        const pl = needPipeline();
        if (!pl.procedural) {
          throw choice === 'auto'
            ? new ApiError(503, 'generation_unavailable', 'No way to make a picture here: your AI cannot paint over MCP, no image key is set (fal, Gemini or OpenAI in Settings > Keys), and the free local drawing is not installed.')
            : new ApiError(503, 'pipeline_unavailable', 'The free local drawing is not available on this server.');
        }
        imageEvent(user, { ...base, stage: 'making', source, client: null, note: 'Drawing it here, free (no image model at hand).' });
        const raw = await withTmp(async (dir) => {
          const out = join(dir, 'procedural.png');
          await pl.procedural!(req.kind, out, { seed: req.seed ?? 1, text: req.label });
          const { asset } = await assets.uploadAsset(user, {
            projectId,
            fileName: `${stem(req.label.replace(/[^\w -]+/g, ' ').trim().slice(0, 60) || 'picture')}-local.png`,
            stream: Readable.from(await readFile(out)),
            generated: { prompt: req.label, model: 'fxpipe procedural', provider: 'external', cost: { amount: 0, currency: 'USD', estimated: false } },
            ai,
          });
          return asset;
        });
        if (choice === 'auto') {
          notes.push(
            'No image model was at hand, so this was drawn here for free (a simple shape). For a painted one: if you can make pictures, paint it with get_texture_brief and bring it in with import_image; or add an image key in Settings > Keys.',
          );
        }
        return { raw, model: 'fxpipe procedural', imageSource: 'local', client: null, notes };
      } catch (err) {
        lastError = err;
        const why = err instanceof Error ? err.message : String(err);
        if (choice !== 'auto' || source === order[order.length - 1]) break;
        notes.push(`${source === 'mcp' ? 'Your AI' : 'The image key'} did not make it (${why.slice(0, 160)}); the next way was used.`);
        imageEvent(user, { ...base, stage: 'making', source, client: null, note: `That did not work (${why.slice(0, 120)}); trying the next way.` });
      }
    }
    const why = lastError instanceof Error ? lastError.message : 'no way to make a picture';
    imageEvent(user, { ...base, stage: 'failed', source: null, client: null, error: why.slice(0, 300), note: null });
    throw lastError ?? new ApiError(503, 'no_picture_source', 'No way to make a picture here.');
  }

  /**
   * Stores what the AI said about an asset it made (description, tags) and how it was made. The first writer wins: the
   * same file made again answers the stored asset with its own description.
   */
  async function annotate(asset: Asset, info: AssetInfoInput, madeFrom: AssetMadeFrom): Promise<Asset> {
    const clean = Object.fromEntries(Object.entries(madeFrom).filter(([, v]) => v !== undefined)) as AssetMadeFrom;
    const [row] = await deps.db
      .update(assetRows)
      .set({ description: info.description, tags: info.tags, madeFrom: clean })
      .where(and(eq(assetRows.id, asset.id), eq(assetRows.description, '')))
      .returning();
    return row ? toAsset(row) : asset;
  }

  /** `description` and `tags` out of the input of a make tool; the rest goes on to the tool's own schema. */
  function takeInfo(input: Record<string, unknown>): { info: AssetInfoInput; rest: Record<string, unknown> } {
    const { description, tags, ...rest } = input;
    return { info: parseInput(assetInfoInput, { description, tags }), rest };
  }

  /** The picture asset of this project, written to `dir`. */
  async function pictureFile(user: CurrentUser, projectId: string, assetId: unknown, dir: string): Promise<{ row: Row; path: string }> {
    const row = await assets.ownedAssetRow(user, assetId);
    if (row.projectId !== projectId) throw notFound('Asset');
    const ext = EXT[row.mime];
    if (!ext) throw badRequest(`${row.fileName} is not a picture. Textures and flipbooks are made from pictures.`);
    const path = join(dir, `source.${ext}`);
    await pipe(await deps.storage.get(row.storageKey), createWriteStream(path));
    return { row, path };
  }

  async function convert(
    user: CurrentUser,
    projectId: string,
    assetId: unknown,
    opts: { kind: TextureKind; vlo?: number | undefined; vhi?: number | undefined; size?: string | undefined },
    ai: AiMade,
  ) {
    const pl = needPipeline();
    return withTmp(async (dir) => {
      const { row, path } = await pictureFile(user, projectId, assetId, dir);
      if (row.kind === 'flipbook') throw badRequest('This is already a flipbook sheet.');
      const out = join(dir, 'texture.png');
      const info = await pl.texture(path, out, opts);
      const meta: AssetMeta = {
        texture: { kind: opts.kind, bg: info.bg, vlo: info.vlo, vhi: info.vhi, ...(info.arc ? { arc: info.arc } : {}) },
      };
      const made = await assets.uploadAsset(user, {
        projectId,
        fileName: `${stem(row.fileName)}-${opts.kind}.png`,
        stream: Readable.from(await readFile(out)),
        derived: { kind: 'texture', sourceAssetId: row.id, meta },
        ai,
      });
      return { ...made, issues: (info.check?.issues ?? []).filter(isTextureIssue) };
    });
  }

  /**
   * A picture asked for in the texture kind's form (its rules, background and shape), converted with the pipeline.
   * The texture is answered; the raw picture is kept as its source (an AI asset too).
   */
  async function textureFromPrompt(
    user: CurrentUser,
    projectId: string,
    req: {
      prompt: string;
      kind: TextureKind;
      look?: TextureLook | undefined;
      model?: string | undefined;
      seed?: number | undefined;
      source?: ImageSourceChoice | undefined;
      vlo?: number | undefined;
      vhi?: number | undefined;
      size?: string | undefined;
    },
    ai: AiMade,
  ): Promise<{ asset: Asset; model: string | null; imageSource: ImageSource; client: string | null; notes: string[]; eventId: string; issues: TextureIssue[] }> {
    const pl = needPipeline();
    // models without a seed parameter would answer the same picture for another seed
    const variation = req.seed !== undefined && (!req.model || /nano-banana|gemini/.test(req.model)) ? ` (variation ${req.seed})` : '';
    const eventId = randomUUID();
    const conv = { kind: req.kind, vlo: req.vlo, vhi: req.vhi, size: req.size };
    const attempt = async (fixes: TextureIssue[]) => {
      const tp = await pl.texturePrompt(req.prompt, req.kind, { look: req.look, fixes });
      const pic = await rawPicture(
        user,
        projectId,
        {
          prompt: tp.prompt + variation, label: req.prompt, kind: req.kind, model: req.model, imageSize: tp.image_size, seed: req.seed, source: req.source,
          pinnedModel: req.model !== undefined, eventId,
        },
        ai,
      );
      try {
        const { asset, created, issues } = await convert(user, projectId, pic.raw.id, conv, ai);
        return { pic, asset, created, issues };
      } catch (err) {
        imageEvent(user, {
          id: eventId, stage: 'failed', projectId, effectId: ai.effectId ?? null, kind: req.kind, subject: req.prompt, brief: null,
          assetId: pic.raw.id, source: pic.imageSource, client: pic.client, error: err instanceof Error ? err.message.slice(0, 300) : 'conversion failed', note: null,
        });
        throw err;
      }
    };
    let best = await attempt([]);
    // The texture check (fxpipe check_texture) found that the model did not paint a texture: ask once more with the
    // fix sentences. Colour alone is no reason: the texture is made from the brightness either way. The free local
    // drawing is always right, so it is not asked again.
    const redo = best.issues.filter((i) => i !== 'colour');
    if (redo.length && best.pic.imageSource !== 'local') {
      const second = await attempt(best.issues).catch(() => null);
      if (second) {
        const keepSecond = second.issues.length <= best.issues.length;
        const worse = keepSecond ? best : second;
        if (keepSecond) best = second;
        // the texture that lost goes, so the effect's list shows one (its picture stays as a hidden source). Not when
        // both are the same file, or it was there before (an upload of the same bytes answers the stored asset).
        if (worse.created && worse.asset.id !== best.asset.id) await assets.deleteAsset(user, { id: worse.asset.id }).catch(() => undefined);
      }
    }
    const notes = [...best.pic.notes, ...best.issues.map((i) => TEXTURE_ISSUE_NOTES[i])];
    return { asset: best.asset, model: best.pic.model, imageSource: best.pic.imageSource, client: best.pic.client, notes, eventId, issues: best.issues };
  }

  /** The texture or flipbook arrived (spec 95b): the studio shows it at once. */
  function madeEvent(user: CurrentUser, a: Asset, o: { eventId: string; kind: string; subject: string; imageSource: ImageSource; client: string | null; notes?: string[] }) {
    imageEvent(user, {
      id: o.eventId, stage: 'made', projectId: a.projectId, effectId: a.effectId ?? null, kind: o.kind, subject: o.subject, brief: null,
      assetId: a.id, source: o.imageSource, client: o.client, error: null, note: o.notes?.length ? o.notes.join(' ') : null,
    });
  }

  /**
   * Before a paid picture: a close match in the shared library stands in for it. The words searched are the AI's own
   * description and tags (what the finished asset would be called). Null: nothing close, or the library cannot be
   * searched; a failure of the search never stops the generation.
   */
  async function tryReuse(
    user: CurrentUser,
    projectId: string,
    ai: AiMade,
    o: { via: 'make_texture' | 'make_flipbook'; kind: 'texture' | 'flipbook'; subKind: string; info: AssetInfoInput; model?: string | undefined },
  ): Promise<(Asset & { reuse: ReuseInfo }) | null> {
    if (!libraryReuse) return null;
    try {
      const query = [o.info.description, ...o.info.tags].join(', ');
      const [hit] = await libraryReuse.search({ query, kind: o.kind, subKind: o.subKind, limit: 1 });
      if (!hit) return null;
      const savedUsd = (await generation.imageEstimate(o.model)) ?? 0;
      const { asset, info } = await libraryReuse.reuse(user, {
        projectId, effectId: ai.effectId, id: hit.row.id, via: o.via, similarity: hit.similarity, savedUsd,
      });
      return { ...asset, reuse: info };
    } catch {
      return null;
    }
  }

  /** The project (for writing) and the effect an AI asset is made for. */
  /** The palette (element) of an effect's latest version, for the sound prompt. */
  async function paletteOf(effectId: string): Promise<string | undefined> {
    const [v] = await deps.db
      .select({ graph: effectVersions.graph })
      .from(effectVersions)
      .where(eq(effectVersions.effectId, effectId))
      .orderBy(desc(effectVersions.number))
      .limit(1);
    const p = (v?.graph as { palette?: unknown } | undefined)?.palette;
    return typeof p === 'string' ? p : undefined;
  }

  async function aiTarget(user: CurrentUser, projectId: string, effectId: unknown): Promise<AiMade> {
    await ownedProject(deps, user, projectId, { forWriting: true });
    return { effectId: await effectInProject(deps, user, effectId, projectId) };
  }

  /** The user's side: pictures (use reference or keyframe) and videos. Textures and sounds are refused. */
  function checkReference(input: Record<string, unknown>) {
    const kind = input.kind ?? 'image';
    if (kind === 'sound') throw badRequest('Sounds are made by the AI for an effect. Generate pictures or videos as references.');
    if (kind === 'image' && input.use !== undefined && !(REFERENCE_IMAGE_USES as readonly unknown[]).includes(input.use)) {
      throw badRequest(
        `A generated picture is a reference: use "reference" or "keyframe". ${input.use === 'texture' ? 'Textures are made by the AI.' : ''}`.trim(),
      );
    }
    if ('textureKind' in input) throw badRequest('textureKind is for textures, which are made by the AI.');
  }

  const api = {
    /**
     * The user's generate (POST /api/projects/:id/assets/generate): a reference picture (use reference or keyframe)
     * or a reference video. The result is a reference (origin user).
     */
    async generateReference(user: CurrentUser, input: { projectId: string } & Record<string, unknown>): Promise<GenerateResult> {
      checkReference(input);
      return generation.generate(user, input);
    },

    /** One reference picture, as the MCP tool generate_image asks for it: `{ prompt, use?, model? }`. */
    async generateImage(user: CurrentUser, input: { projectId: string } & Record<string, unknown>): Promise<Asset> {
      checkReference({ ...input, kind: 'image' });
      const made = await generation.generate(user, { ...input, kind: 'image' });
      if (!made.asset) throw new ApiError(500, 'internal', 'A picture generation answered a job.');
      return made.asset;
    },

    /**
     * The AI's generate (internal route): a picture (`use: "texture"` comes back as a converted texture) or a sound,
     * stored as an AI asset, for `effectId` when it is named. Videos are references and are refused here.
     */
    async generate(user: CurrentUser, input: { projectId: string; effectId?: unknown } & Record<string, unknown>): Promise<GenerateResult> {
      const { effectId, ...rest } = input;
      const ai = await aiTarget(user, rest.projectId, effectId);
      if (rest.use === 'texture' && (rest.kind === undefined || rest.kind === 'image')) {
        const { projectId, ...body } = rest;
        const req = parseInput(generateImageInput, { ...body, kind: 'image' });
        return { asset: (await textureFromPrompt(user, projectId, { prompt: req.prompt, kind: req.textureKind, model: req.model }, ai)).asset };
      }
      return generation.generate(user, rest, ai);
    },

    /** make_texture: a texture from a prompt or from a stored picture, for an effect. */
    async makeTexture(
      user: CurrentUser,
      input: { projectId: string; effectId?: unknown } & Record<string, unknown>,
      /** import_image: the picture came from the connected AI (spec 95b), so the texture says so. */
      from?: { imageSource: ImageSource; client: string | null; eventId: string },
    ): Promise<Asset & { reuse?: ReuseInfo; notes?: string[] }> {
      const { projectId, effectId, ...rest } = input;
      const ai = await aiTarget(user, projectId, effectId);
      const req = parseInput(makeTextureInput, rest);
      if (req.vlo !== undefined && req.vhi !== undefined && req.vlo >= req.vhi) throw badRequest('vlo must be below vhi.');
      const { description, tags } = req;
      const made: AssetMadeFrom = { tool: 'make_texture', kind: req.kind };
      if (req.prompt !== undefined) {
        const reused = req.fresh ? null : await tryReuse(user, projectId, ai, { via: 'make_texture', kind: 'texture', subKind: req.kind, info: { description, tags }, model: req.model });
        if (reused) return reused;
        const t = await textureFromPrompt(
          user,
          projectId,
          { prompt: req.prompt, kind: req.kind, look: req.look, model: req.model, seed: req.seed, source: req.imageSource, vlo: req.vlo, vhi: req.vhi, size: req.size },
          ai,
        );
        const a = await annotate(t.asset, { description, tags }, {
          ...made, prompt: req.prompt, ...(t.model ? { model: t.model } : {}), ...(req.seed !== undefined ? { seed: req.seed } : {}),
          imageSource: t.imageSource, ...(t.client ? { client: t.client } : {}),
        });
        madeEvent(user, a, { eventId: t.eventId, kind: req.kind, subject: req.prompt, imageSource: t.imageSource, client: t.client, notes: t.notes });
        return t.notes.length ? { ...a, notes: t.notes } : a;
      }
      const converted = (await convert(user, projectId, req.sourceAssetId, { kind: req.kind, vlo: req.vlo, vhi: req.vhi, size: req.size }, ai)).asset;
      const a = await annotate(converted, { description, tags }, {
        ...made, sourceAssetId: req.sourceAssetId, ...(from ? { imageSource: from.imageSource, ...(from.client ? { client: from.client } : {}) } : {}),
      });
      if (from) madeEvent(user, a, { eventId: from.eventId, kind: req.kind, subject: description, imageSource: from.imageSource, client: from.client });
      return a;
    },

    /**
     * The user's texture for the open effect (studio, "Made for this effect"): make_texture with a new picture and
     * description and tags made from the prompt, so find_assets finds it later.
     */
    async makeUserTexture(
      user: CurrentUser,
      input: { projectId: string; effectId: string } & Record<string, unknown>,
    ): Promise<Asset & { notes?: string[] }> {
      const { projectId, effectId, ...rest } = input;
      const req = parseInput(userTextureInput, rest);
      if (req.vlo !== undefined && req.vhi !== undefined && req.vlo >= req.vhi) throw badRequest('The dark end must be below the bright end.');
      const words = req.prompt.toLowerCase().match(/[a-z][a-z-]{2,}/g) ?? [];
      const tags = [...new Set([req.kind, req.look, ...words])].slice(0, 8);
      if (tags.length < 2) tags.push('texture');
      const description = req.prompt.length >= 3 ? req.prompt.slice(0, 300) : `${req.kind} texture`;
      return api.makeTexture(user, { ...req, projectId, effectId, fresh: true, description, tags });
    },

    /**
     * make_sound: a sound effect for an effect, stored as an AI asset (trimmed to its first transient and peak-normalised
     * to -3 dBFS when the server has the sound engine). With `cue` the prompt is built from the cue type's fixed words,
     * the element of the effect (its palette, or `palette` from the caller) and the caller's prompt (spec 31).
     */
    async makeSound(
      user: CurrentUser,
      input: { projectId: string; effectId?: unknown; palette?: string | undefined } & Record<string, unknown>,
    ): Promise<Asset> {
      const { projectId, effectId, palette: given, ...rest } = input;
      const ai = await aiTarget(user, projectId, effectId);
      const req = parseInput(makeSoundInput, rest);
      let prompt = req.prompt;
      let seconds = req.length_s ?? req.seconds ?? 5;
      if (req.cue) {
        const palette = given ?? (ai.effectId ? await paletteOf(ai.effectId) : undefined);
        prompt = soundPrompt(req.cue.type, palette, req.prompt);
        seconds = soundSeconds(req.cue.type, req.cue.duration, req.length_s ?? req.seconds);
      }
      const made = await generation.generate(user, { projectId, kind: 'sound', prompt, seconds, model: req.model }, ai);
      if (!made.asset) throw new ApiError(500, 'internal', 'A sound generation answered a job.');
      return annotate(
        made.asset,
        { description: req.description, tags: req.tags },
        {
          tool: 'make_sound',
          prompt,
          ...(made.asset.model ? { model: made.asset.model } : {}),
          ...(req.cue ? { kind: req.cue.type } : {}),
          params: { seconds, ...(req.cue ? { strength: req.cue.strength, duration: req.cue.duration } : {}) },
        },
      );
    },

    /**
     * The AI's tool: a stored picture becomes an engine texture (RGB = ramp value, A = alpha), linked to its source,
     * stored as an AI asset for `effectId` when it is named.
     */
    async convertAsset(
      user: CurrentUser,
      input: { projectId: string; assetId: string; effectId?: unknown } & Record<string, unknown>,
    ): Promise<{ asset: Asset; created: boolean }> {
      const { projectId, assetId, effectId, ...rest } = input;
      const ai = await aiTarget(user, projectId, effectId);
      const { kind, vlo, vhi, size } = parseInput(convertAssetInput, rest);
      return convert(user, projectId, assetId, { kind, vlo, vhi, size }, ai);
    },

    /**
     * The AI's tool: a flipbook sheet (8 x 8 cells of 256 px) from a prompt or from a stored picture, stored as an AI
     * asset. A prompt is generated
     * first (a drawn grid for `sheet`, one still for `animate`) and that picture is kept as the flipbook's source.
     */
    async createFlipbook(
      user: CurrentUser,
      input: { projectId: string; effectId?: unknown } & Record<string, unknown>,
      /** import_image: the picture came from the connected AI (spec 95b), so the flipbook says so. */
      from?: { imageSource: ImageSource; client: string | null; eventId: string },
    ): Promise<Asset & { reuse?: ReuseInfo; notes?: string[] }> {
      const { projectId, effectId, ...withInfo } = input;
      const { info: said, rest } = takeInfo(withInfo);
      const ai = await aiTarget(user, projectId, effectId);
      const req = parseInput(createFlipbookInput, rest);
      const pl = needPipeline();
      let sourceId: string;
      let sourceModel: string | undefined;
      let mode = req.mode;
      let picked: { imageSource: ImageSource; client: string | null; eventId: string; notes: string[] } | null = from ? { ...from, notes: [] } : null;
      if ('imageAssetId' in req) {
        sourceId = req.imageAssetId;
      } else {
        const reused = req.fresh ? null : await tryReuse(user, projectId, ai, { via: 'make_flipbook', kind: 'flipbook', subKind: req.kind, info: said, model: req.model ?? (req.mode === 'sheet' ? SHEET_MODEL : undefined) });
        if (reused) return reused;
        const model = req.model ?? (req.mode === 'sheet' && (await generation.hasImageModel(SHEET_MODEL)) ? SHEET_MODEL : undefined);
        const { prompt } = await pl.flipbookPrompt(req.kind, req.mode, {
          story: req.prompt,
          layout: req.layout,
          seed: req.seed,
          // models without a seed parameter would answer the same picture twice
          variation: !model || /nano-banana|gemini/.test(model),
        });
        const eventId = randomUUID();
        const pic = await rawPicture(user, projectId, {
          prompt,
          label: req.prompt || `${FLIPBOOK_KIND_LABELS[req.kind]} flipbook`,
          kind: req.kind,
          model,
          seed: req.seed,
          source: req.imageSource,
          pinnedModel: req.model !== undefined,
          eventId,
        }, ai);
        sourceId = pic.raw.id;
        sourceModel = pic.model ?? undefined;
        // the free drawing is one still: it is animated in code
        if (pic.imageSource === 'local') mode = 'animate';
        picked = { imageSource: pic.imageSource, client: pic.client, eventId, notes: pic.notes };
      }
      const made = await withTmp(async (dir) => {
        const { row, path } = await pictureFile(user, projectId, sourceId, dir);
        if (row.kind === 'flipbook') throw badRequest('This is already a flipbook sheet.');
        const info = await pl.flipbook(path, dir, {
          name: 'flipbook',
          kind: req.kind,
          mode,
          grid: 'grid' in req ? req.grid : undefined,
          seed: req.seed,
        });
        const { grid, cells, cell_px: cellPx, ...notes } = info;
        for (const k of ['name', 'sheet', 'preview', 'webp', 'kind', 'mode', 'seed']) delete notes[k];
        const meta: AssetMeta = {
          flipbook: { kind: req.kind, mode, grid, frames: cells, cellPx, notes },
        };
        const { asset } = await assets.uploadAsset(user, {
          projectId,
          fileName: `${stem(row.fileName)}-flipbook.png`,
          stream: Readable.from(await readFile(join(dir, 'flipbook.png'))),
          derived: { kind: 'flipbook', sourceAssetId: row.id, meta, preview: await readFile(join(dir, 'flipbook_preview.webp')) },
          ai,
        });
        return annotate(asset, said, {
          tool: 'make_flipbook',
          source: 'paint',
          kind: req.kind,
          mode,
          seed: req.seed,
          ...('prompt' in req && req.prompt ? { prompt: req.prompt } : {}),
          ...(sourceModel ? { model: sourceModel } : {}),
          ...('imageAssetId' in req ? { sourceAssetId: req.imageAssetId } : {}),
          ...(picked ? { imageSource: picked.imageSource, ...(picked.client ? { client: picked.client } : {}) } : {}),
        });
      }).catch((err: unknown) => {
        if (picked) {
          imageEvent(user, {
            id: picked.eventId, stage: 'failed', projectId, effectId: ai.effectId ?? null, kind: req.kind, subject: said.description, brief: null,
            assetId: null, source: picked.imageSource, client: picked.client, error: err instanceof Error ? err.message.slice(0, 300) : 'failed', note: null,
          });
        }
        throw err;
      });
      if (picked) madeEvent(user, made, { eventId: picked.eventId, kind: req.kind, subject: said.description, imageSource: picked.imageSource, client: picked.client, notes: picked.notes });
      return picked?.notes.length ? { ...made, notes: picked.notes } : made;
    },

    /**
     * make_flipbook with its two sources (spec 10c). `paint` (default) is createFlipbook. `render3d` renders animated
     * 3D shapes in Blender and stores the sheet as an AI flipbook (cost 0, provider local), no picture is generated.
     * A bake that takes longer than 5 seconds answers a job (generation_jobs) instead of the asset, unless `wait` is
     * set (MCP and the effect agent wait for it; the job is kept either way).
     */
    async makeFlipbook(
      user: CurrentUser,
      input: { projectId: string; effectId?: unknown } & Record<string, unknown>,
      opts: { wait?: boolean } = {},
    ): Promise<GenerateResult> {
      const { source, ...rest } = input;
      if (source === undefined || source === 'paint') return { asset: await api.createFlipbook(user, rest) };
      if (source !== 'render3d') throw badRequest('source is "paint" or "render3d".');
      const { projectId, effectId, ...withInfo } = rest;
      const { info: said, rest: body } = takeInfo(withInfo);
      const ai = await aiTarget(user, projectId, effectId);
      const req = parseInput(render3dFlipbookInput, { source, ...body });
      const pl = needPipeline();
      if (!pl.bake3d) throw new ApiError(503, 'bake3d_unavailable', BAKE3D_INSTALL_HINT);
      const bake = pl.bake3d.bind(pl);
      const name = (req.name ?? `${req.kind}-3d-seed${req.seed}`).replace(/[^\w.-]+/g, '-');
      const work = bakeSlots(() =>
        withTmp(async (dir) => {
          const info = await bake(dir, {
            kind: req.kind, seed: req.seed, params: req.params, frames: req.frames, cell: req.cell, timeoutS: bakeTimeoutS,
          });
          const meta: AssetMeta = {
            flipbook: {
              source: 'render3d',
              kind: req.kind,
              grid: [info.grid, info.grid],
              frames: info.frames,
              cellPx: info.cell,
              seed: info.seed,
              params: info.params,
              anchor: info.anchor,
              ground: info.ground,
              notes: { seconds: info.seconds },
            },
          };
          const { asset } = await assets.uploadAsset(user, {
            projectId,
            fileName: `${name}.png`,
            stream: Readable.from(await readFile(join(dir, 'flipbook.png'))),
            derived: { kind: 'flipbook', sourceAssetId: null, meta, preview: await readFile(join(dir, 'flipbook_preview.webp')) },
            generated: {
              prompt: `3D render: ${req.kind}, seed ${req.seed}`,
              model: 'blender-bake3d',
              provider: 'local',
              cost: { amount: 0, currency: 'USD', estimated: false },
            },
            ai,
          });
          return annotate(asset, said, {
            tool: 'make_flipbook',
            source: 'render3d',
            kind: req.kind,
            seed: info.seed,
            params: info.params,
            model: 'blender-bake3d',
          });
        }),
      );
      let timer: NodeJS.Timeout | undefined;
      const quick = await Promise.race([
        work.then((asset) => ({ asset })),
        new Promise<null>((done) => (timer = setTimeout(() => done(null), bakeSyncMs))),
      ]).finally(() => clearTimeout(timer));
      if (quick) return quick;
      const job = await generation.startLocalJob(
        user,
        projectId,
        { kind: 'flipbook', model: 'blender-bake3d', prompt: `3D render: ${req.kind}, seed ${req.seed}` },
        work,
      );
      if (opts.wait) return { asset: await work };
      return { job };
    },

    /**
     * edit_texture: a new texture from a texture of the project or the library. With a prompt an image edit model
     * (paid) first repaints the texture's source picture (or the texture on its background), which is converted in
     * the texture's kind; then the local edits run in order (free). The original stays as it is.
     */
    async editTexture(user: CurrentUser, input: { projectId: string; effectId?: unknown } & Record<string, unknown>): Promise<Asset> {
      const { projectId, effectId, ...rest } = input;
      const ai = await aiTarget(user, projectId, effectId);
      const req = parseInput(editTextureInput, rest);
      const pl = needPipeline();
      if (!pl.edit) throw new ApiError(503, 'pipeline_unavailable', 'The texture tools on this server cannot edit textures.');
      const edit = pl.edit.bind(pl);

      // the texture: an asset of this project, or a library texture by name
      let row: Row | null = null;
      let bytes: Buffer;
      let meta: AssetMeta = {};
      let name: string;
      if (isLibraryName(req.assetId)) {
        const entry = library?.libraryEntry(req.assetId);
        const file = library?.libraryFile(req.assetId);
        if (!entry || !file) throw notFound('Library texture');
        if (entry.kind !== 'texture') throw badRequest(`${req.assetId} is a flipbook. edit_texture edits still textures.`);
        bytes = file;
        name = req.assetId;
      } else {
        row = await assets.ownedAssetRow(user, req.assetId);
        if (row.projectId !== projectId) throw notFound('Asset');
        if (row.kind !== 'texture') {
          throw badRequest(
            row.kind === 'flipbook' ? 'This is a flipbook. edit_texture edits still textures.'
              : 'This is not a texture. Make one with make_texture (sourceAssetId) first.',
          );
        }
        const chunks: Buffer[] = [];
        for await (const c of await deps.storage.get(row.storageKey)) chunks.push(Buffer.from(c as Buffer));
        bytes = Buffer.concat(chunks);
        meta = (row.meta as AssetMeta | null) ?? {};
        name = stem(row.fileName);
      }
      const kind: TextureKind = meta.texture?.kind ?? 'glow';
      const bg = meta.texture?.bg === 'magenta' ? 'magenta' : 'black';

      return withTmp(async (dir) => {
        let current = join(dir, 'in.png');
        await writeFile(current, await sharp(bytes).png().toBuffer());
        let painted: Asset | null = null;
        if (req.prompt !== undefined) {
          // the picture the model changes: the raw picture the texture was made from, when there is one
          let image: { bytes: Buffer; mime: string } | null = null;
          if (row?.sourceAssetId) {
            const src = await assets.ownedAssetRow(user, row.sourceAssetId).catch(() => null);
            if (src && EXT[src.mime] && src.kind !== 'texture' && src.kind !== 'flipbook') {
              const chunks: Buffer[] = [];
              for await (const c of await deps.storage.get(src.storageKey)) chunks.push(Buffer.from(c as Buffer));
              image = { bytes: Buffer.concat(chunks), mime: src.mime };
            }
          }
          if (!image) {
            // the texture itself, its values on its flat background
            const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
            const out = Buffer.alloc(info.width * info.height * 3);
            const key = bg === 'magenta' ? [255, 0, 255] : [0, 0, 0];
            for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
              const a = data[i + 3]! / 255;
              for (let c = 0; c < 3; c++) out[j + c] = Math.round(data[i]! * a + key[c]! * (1 - a));
            }
            image = { bytes: await sharp(out, { raw: { width: info.width, height: info.height, channels: 3 } }).png().toBuffer(), mime: 'image/png' };
          }
          const prompt =
            `${req.prompt.replace(/[.\s]+$/, '')}. Keep everything else the same: one greyscale element (white = hottest) ` +
            `on a flat pure ${bg} background, nothing touching the borders, no text.` +
            (req.seed !== undefined ? ` (variation ${req.seed})` : '');
          painted = await generation.editPicture(user, projectId, { prompt, label: req.prompt, image, model: req.model }, ai);
          const rawPath = join(dir, `painted.${EXT[painted.mime] ?? 'png'}`);
          await pipe(await deps.storage.get((await assets.ownedAssetRow(user, painted.id)).storageKey), createWriteStream(rawPath));
          const converted = join(dir, 'painted-texture.png');
          const info = await pl.texture(rawPath, converted, { kind, size: row?.width && row.height ? `${row.width}x${row.height}` : undefined });
          meta = { ...meta, texture: { kind, bg: info.bg, vlo: info.vlo, vhi: info.vhi, ...(info.arc ? { arc: info.arc } : {}) } };
          current = converted;
        }
        let list = req.edits ?? [];
        if (req.seed !== undefined) {
          let k = 0;
          list = list.map((e) => (e.op === 'warp' || e.op === 'erode' ? { ...e, seed: (req.seed! + k++) % 100000 } : e));
        }
        if (list.length) {
          const out = join(dir, 'edited.png');
          await edit(current, out, list);
          current = out;
        }
        const { asset } = await assets.uploadAsset(user, {
          projectId,
          fileName: `${name}-edit.png`,
          stream: Readable.from(await readFile(current)),
          derived: { kind: 'texture', sourceAssetId: row?.id ?? null, meta },
          ai,
        });
        return annotate(
          asset,
          { description: req.description, tags: req.tags },
          {
            tool: 'edit_texture',
            kind,
            sourceAssetId: row?.id ?? req.assetId,
            ...(list.length ? { edits: list } : {}),
            ...(req.seed !== undefined ? { seed: req.seed } : {}),
            ...(req.prompt !== undefined ? { prompt: req.prompt } : {}),
            ...(painted?.model ? { model: painted.model } : {}),
          },
        );
      });
    },

    /** The 3D flipbook kinds and look parameters (fxpipe bake3d --describe); `available: false` without Blender. */
    async describeFlipbookKinds(_user: CurrentUser): Promise<Bake3dDescription> {
      const missing = (): Bake3dDescription => ({
        available: false,
        hint: BAKE3D_INSTALL_HINT,
        kinds: FLIPBOOK_3D_KINDS.map((kind) => ({ kind, what: '', anchor: kind === 'dust' || kind === 'column' ? 'bottom' : 'center', ground: kind === 'ring', defaults: {} })),
        params: [],
      });
      const pl = deps.pipeline;
      if (!pl?.describeBake3d) return missing();
      try {
        return await pl.describeBake3d();
      } catch {
        return missing();
      }
    },

    /**
     * Writes the project textures an effect graph names (`asset:<id>`) into `dir` as `asset_<id>.png`, the per-job
     * texture folder a headless render reads through FX_TEX_DIR. Returns the names written.
     */
    async writeEffectTextures(user: CurrentUser, input: { graph: unknown; dir: string }): Promise<string[]> {
      const ids = assetTexturesOf(input.graph);
      await mkdir(input.dir, { recursive: true });
      for (const id of ids) {
        if (!isId(id)) continue;
        let row: Row;
        try {
          row = await assets.ownedAssetRow(user, id);
        } catch {
          throw badRequest(`The effect uses texture asset:${id}, which is not in the library.`);
        }
        // shader code and meshes (spec 92d) go beside the textures, where the engine looks for them too
        if (row.kind === 'shader' || row.kind === 'mesh') {
          await writeFile(join(input.dir, `asset_${id}.${row.kind === 'shader' ? 'fxcode' : 'glb'}`), await assets.readAssetBytes(user, { id }));
          continue;
        }
        if (!EXT[row.mime]) throw badRequest(`asset:${id} is not a picture.`);
        const chunks: Buffer[] = [];
        for await (const c of await deps.storage.get(row.storageKey)) chunks.push(c as Buffer);
        const bytes = Buffer.concat(chunks);
        await writeFile(join(input.dir, `asset_${id}.png`), row.mime === 'image/png' ? bytes : await sharp(bytes).png().toBuffer());
        // a simulated flipbook's motion and normal sheets: asset:<id>_mv and asset:<id>_n for the engine
        for (const c of (row.meta as AssetMeta | null)?.flipbook?.companions ?? []) {
          const sheet = await assets.readAssetBytes(user, { id, companion: c }).catch(() => null);
          if (sheet) await writeFile(join(input.dir, `asset_${id}_${c}.png`), sheet);
        }
      }
      return ids.map((id) => `asset:${id}`);
    },
  };
  return api;
}
