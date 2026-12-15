// Bring your own image model: pictures the caller made elsewhere come into the project (import_image), and the form
// each texture and flipbook kind needs is told up front (get_texture_brief), so any image model hits it first time.

import { realpath, stat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { busOf, importSoundInput, importImageInput, textureBriefInput, type Asset } from '@fx/shared';
import { assets as assetRows } from '../db/schema';
import { toAsset } from './assets';
import { ApiError, badRequest } from '../errors';
import { fetchImageUrl, IMPORT_MAX_BYTES, type FetchedImage } from '../imports';
import { sniffType } from '../media';
import type { TextureBrief } from '../pipeline';
import type { assetTools } from './assets';
import { effectInProject, ownedProject, type CurrentUser, type ToolDeps } from './context';
import { parseInput } from './input';
import type { textureTools } from './textures';

/**
 * Which sources a caller may use. Paths only where the server runs on the caller's own computer (MCP over stdio),
 * optionally limited to some folders; URLs (public https only) unless switched off.
 */
export type ImportPolicy = { paths: boolean | string[]; urls: boolean };
export const NO_PATHS: ImportPolicy = { paths: false, urls: true };

export type ImportResult = { picture: Asset; created: boolean; texture?: Asset; flipbook?: Asset };
export type ImportSoundResult = { sound: Asset; created: boolean };

const SOUNDS = new Set(['audio/wav', 'audio/mpeg']);
const SOUND_EXT: Record<string, string> = { 'audio/wav': 'wav', 'audio/mpeg': 'mp3' };

const PICTURES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const tooLarge = () => new ApiError(413, 'file_too_large', 'Pictures can be up to 25 MB.');

function decodeBase64(text: string): Buffer {
  const body = text.replace(/^data:[\w/+.-]+;base64,/i, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(body)) throw badRequest('base64 is not valid base64.');
  if (Math.floor((body.length * 3) / 4) > IMPORT_MAX_BYTES + 3) throw tooLarge();
  return Buffer.from(body, body.includes('-') || body.includes('_') ? 'base64url' : 'base64');
}

const inside = (root: string, file: string) => {
  const rel = relative(root, file);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.startsWith(`..${sep}`));
};

export async function readPath(given: string, allowed: true | string[]): Promise<FetchedImage> {
  const expanded = given === '~' || given.startsWith('~/') || given.startsWith('~\\') ? join(homedir(), given.slice(1)) : given;
  if (!isAbsolute(expanded)) throw badRequest('path must be absolute (or start with ~/).');
  let file: string;
  try {
    file = await realpath(expanded);
  } catch {
    throw new ApiError(404, 'not_found', `There is no file at ${given}.`);
  }
  if (allowed !== true) {
    const roots = await Promise.all(allowed.map((r) => realpath(r).catch(() => null)));
    if (!roots.some((r) => r !== null && inside(r, file))) {
      throw new ApiError(403, 'path_refused', 'This server only imports pictures from the folders in IMPORT_IMAGE_DIRS.');
    }
  }
  const st = await stat(file);
  if (!st.isFile()) throw badRequest(`${given} is not a file.`);
  if (st.size > IMPORT_MAX_BYTES) throw tooLarge();
  return { bytes: await readFile(file), fileName: basename(file) };
}

export function importTools(
  deps: ToolDeps,
  assets: ReturnType<typeof assetTools>,
  textures: ReturnType<typeof textureTools>,
) {
  const fetchUrl = deps.fetchImage ?? ((url: string) => fetchImageUrl(url));

  return {
    /**
     * import_image: a PNG, JPEG or WebP from a path (stdio only), base64 or a public https URL, stored as an AI
     * picture of the project (origin ai, for the effect when one is named, provider "external", no cost). With
     * textureKind or flipbookKind it is converted right away. The same file imported twice answers the stored one.
     */
    async importImage(
      user: CurrentUser,
      input: { projectId: string; effectId?: unknown } & Record<string, unknown>,
      policy: ImportPolicy = NO_PATHS,
    ): Promise<ImportResult> {
      const { projectId, effectId, ...rest } = input;
      await ownedProject(deps, user, projectId, { forWriting: true });
      const ai = { effectId: await effectInProject(deps, user, effectId, projectId) };
      const req = parseInput(importImageInput, rest);

      let got: FetchedImage;
      if (req.path !== undefined) {
        if (!policy.paths) {
          throw new ApiError(
            403,
            'paths_off',
            'Reading a file by path only works when the MCP server runs on your computer (stdio). Send the picture as base64 or an https URL.',
          );
        }
        got = await readPath(req.path, policy.paths);
      } else if (req.url !== undefined) {
        if (!policy.urls) throw new ApiError(403, 'urls_off', 'This server does not fetch URLs (IMPORT_IMAGE_URLS=off). Send base64.');
        got = await fetchUrl(req.url);
      } else {
        got = { bytes: decodeBase64(req.base64!), fileName: 'picture' };
      }

      const mime = sniffType(got.bytes.subarray(0, 4096));
      if (!mime || !PICTURES.has(mime)) {
        throw new ApiError(415, 'unsupported_type', 'This is not a PNG, JPEG or WebP picture.');
      }
      const stem = (req.fileName ?? got.fileName).replace(/\.[a-z0-9]{2,5}$/i, '') || 'picture';
      const { asset: picture, created } = await assets.uploadAsset(user, {
        projectId,
        fileName: `${stem}.${EXT[mime]}`,
        stream: Readable.from(got.bytes),
        generated: {
          prompt: req.prompt || `imported: ${stem}`,
          model: req.model || undefined,
          provider: 'external',
          cost: { amount: 0, currency: 'USD', estimated: false },
        },
        ai,
      });

      const info = { description: req.description, tags: req.tags };
      const out: ImportResult = { picture, created };
      // the connected AI made this picture (spec 95b): the studio shows it at once, marked with the client's name
      const client = deps.clientName?.(user) ?? null;
      const from = { imageSource: 'mcp' as const, client, eventId: randomUUID() };
      const event = (stage: 'made' | 'failed', o: { assetId: string | null; error?: string; kind?: string | undefined }) => {
        try {
          deps.onImageEvent?.(user.id, {
            id: from.eventId, stage, projectId, effectId: ai.effectId ?? null, client, source: 'mcp', kind: o.kind ?? null,
            subject: req.description ?? stem, brief: null, assetId: o.assetId, error: o.error ?? null, note: null, at: new Date().toISOString(),
          });
        } catch {
          // the live view never stops the import
        }
      };
      if (!req.textureKind && !req.flipbookKind) event('made', { assetId: picture.id });
      try {
        if (req.textureKind) {
          out.texture = await textures.makeTexture(user, {
            projectId, effectId: ai.effectId ?? undefined, sourceAssetId: picture.id, kind: req.textureKind, ...info,
          }, from);
        } else if (req.flipbookKind) {
          out.flipbook = await textures.createFlipbook(user, {
            projectId,
            effectId: ai.effectId ?? undefined,
            imageAssetId: picture.id,
            kind: req.flipbookKind,
            mode: req.mode ?? 'sheet',
            ...(req.grid ? { grid: req.grid } : {}),
            ...info,
          }, from);
        }
      } catch (err) {
        // createFlipbook says so itself; a texture's conversion is said here
        if (req.textureKind) event('failed', { assetId: picture.id, kind: req.textureKind, error: err instanceof Error ? err.message.slice(0, 300) : 'conversion failed' });
        throw err;
      }
      return out;
    },

    /**
     * import_sound: a WAV or MP3 from a path (stdio only), base64 or a public https URL, stored as an AI sound of the
     * project (provider "external", no cost), trimmed to its first transient and peak-normalised like a generated
     * sound when the server has the sound engine. Tagged with `cue` and its bus when given, so auto_sound uses it for
     * that cue type. The same file imported twice answers the stored one.
     */
    async importSound(
      user: CurrentUser,
      input: { projectId: string; effectId?: unknown } & Record<string, unknown>,
      policy: ImportPolicy = NO_PATHS,
    ): Promise<ImportSoundResult> {
      const { projectId, effectId, ...rest } = input;
      await ownedProject(deps, user, projectId, { forWriting: true });
      const ai = { effectId: await effectInProject(deps, user, effectId, projectId) };
      const req = parseInput(importSoundInput, rest);

      let got: FetchedImage;
      if (req.path !== undefined) {
        if (!policy.paths) {
          throw new ApiError(
            403,
            'paths_off',
            'Reading a file by path only works when the MCP server runs on your computer (stdio). Send the sound as base64 or an https URL.',
          );
        }
        got = await readPath(req.path, policy.paths);
      } else if (req.url !== undefined) {
        if (!policy.urls) throw new ApiError(403, 'urls_off', 'This server does not fetch URLs (IMPORT_IMAGE_URLS=off). Send base64.');
        got = await fetchUrl(req.url);
      } else {
        got = { bytes: decodeBase64(req.base64!), fileName: 'sound' };
      }

      let mime = sniffType(got.bytes.subarray(0, 4096));
      if (!mime || !SOUNDS.has(mime)) throw new ApiError(415, 'unsupported_type', 'This is not a WAV or MP3 sound.');
      let bytes = got.bytes;
      if (deps.sound) {
        try {
          const prepared = await deps.sound.prepare(bytes, mime);
          bytes = prepared.bytes;
          mime = prepared.mime;
        } catch (err) {
          if (err instanceof ApiError && err.code === 'engine_missing') {
            // no Python here: the sound is stored as it came
          } else {
            throw new ApiError(422, 'unreadable_file', 'The sound could not be read (or it is silent).');
          }
        }
      }
      const stem = (req.fileName ?? got.fileName).replace(/\.[a-z0-9]{2,5}$/i, '') || 'sound';
      const { asset, created } = await assets.uploadAsset(user, {
        projectId,
        fileName: `${stem}.${SOUND_EXT[mime]}`,
        stream: Readable.from(bytes),
        generated: {
          prompt: req.prompt || `imported: ${stem}`,
          model: req.model || undefined,
          provider: 'external',
          cost: { amount: 0, currency: 'USD', estimated: false },
        },
        ai,
      });
      const tags = req.cue ? [...new Set([req.cue, busOf(req.cue), ...req.tags])].slice(0, 8) : req.tags;
      const [row] = await deps.db
        .update(assetRows)
        .set({
          description: req.description,
          tags,
          madeFrom: { tool: 'import_sound', ...(req.prompt ? { prompt: req.prompt } : {}), ...(req.model ? { model: req.model } : {}), ...(req.cue ? { kind: req.cue } : {}) },
        })
        .where(and(eq(assetRows.id, asset.id), eq(assetRows.description, '')))
        .returning();
      return { sound: row ? toAsset(row) : asset, created };
    },

    /** get_texture_brief: canvas, background, colour and element rules, what to avoid and a prompt template per kind. */
    async getTextureBrief(user: CurrentUser, input: Record<string, unknown>): Promise<TextureBrief> {
      const { projectId, effectId, ...rest } = input as { projectId?: unknown; effectId?: unknown } & Record<string, unknown>;
      const req = parseInput(textureBriefInput, rest);
      const pl = deps.pipeline;
      if (!pl?.brief) throw new ApiError(503, 'pipeline_unavailable', 'The texture tools are not set up on this server.');
      const brief = await pl.brief(req.kind, { mode: req.mode, layout: req.layout, subject: req.subject });
      // the AI is about to paint (spec 95b): the open studio says so, with the brief
      if (user.via === 'mcp') {
        try {
          const b = brief as unknown as { canvas?: { width?: number; height?: number }; background?: { name?: string }; label?: string };
          deps.onImageEvent?.(user.id, {
            id: randomUUID(), stage: 'brief',
            projectId: typeof projectId === 'string' ? projectId : null,
            effectId: typeof effectId === 'string' ? effectId : null,
            client: deps.clientName?.(user) ?? null, source: 'mcp', kind: req.kind, subject: req.subject ?? b.label ?? req.kind,
            brief: [b.label, b.canvas?.width && b.canvas.height ? `${b.canvas.width} x ${b.canvas.height}` : null, b.background?.name ? `on flat ${b.background.name}` : null, 'greyscale']
              .filter(Boolean).join(', '),
            assetId: null, error: null, note: null, at: new Date().toISOString(),
          });
        } catch {
          // the live view never stops the brief
        }
      }
      return brief;
    },
  };
}
