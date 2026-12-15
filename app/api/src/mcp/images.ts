// Can the connected AI make pictures? (spec 95b)
//
// At initialize the client gives its name, version and capabilities. Clients known to read pictures but not make
// them (Claude in its apps and Claude Code) are "no" without asking. A client that offers sampling is asked once for
// a tiny picture: a picture back means "yes", text means "no", a refusal or no answer stays "unknown" (it is not asked
// again while it stays connected). Answers are kept per client name and version in DATA_DIR/mcp-images.json, so a
// client is asked once, not on every start.

import { existsSync, readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { McpImages, McpSampling } from '@fx/shared';
import type { SamplingRequest, SamplingResult } from './sampling';

export type ImageVerdict = { images: McpImages; note: string };

/** A picture a client made: base64 and its type. */
export type ClientPicture = { data: string; mimeType: string; model: string | null };

const CLAUDE = /^claude(?:[-_ ]|$)|claude[-_ ]?(?:code|desktop|ai)|anthropic/i;

/** What is known without asking: by the client's name, and by whether it can be asked at all. */
export function knownImages(name: string, sampling: McpSampling): ImageVerdict | null {
  if (CLAUDE.test(name)) {
    return { images: 'no', note: 'Claude reads pictures but does not make them. Textures come from your image key or are drawn here for free.' };
  }
  if (sampling === 'none') {
    return {
      images: 'unknown',
      note: 'It offers no sampling, so the studio cannot ask it for a picture. If it has an image tool, it can still paint one (get_texture_brief) and bring it in with import_image.',
    };
  }
  return null;
}

/** The first picture in a sampling answer, if any. */
export function pictureOf(result: SamplingResult): ClientPicture | null {
  const blocks = (Array.isArray(result.content) ? result.content : [result.content]) as { type?: string; data?: unknown; mimeType?: unknown }[];
  for (const b of blocks) {
    if (b?.type === 'image' && typeof b.data === 'string' && b.data.length > 16 && typeof b.mimeType === 'string' && /^image\//.test(b.mimeType)) {
      return { data: b.data, mimeType: b.mimeType, model: result.model || null };
    }
  }
  return null;
}

/** The sampling request for one picture: what to paint, and that the answer must be the picture itself. */
export function pictureRequest(prompt: string, maxTokens = 4000): SamplingRequest {
  return {
    messages: [{ role: 'user', content: { type: 'text', text: prompt } }],
    systemPrompt:
      'You are asked by PyroNudge for one picture. Answer with the picture itself as an image, nothing else. ' +
      'If you cannot make pictures, answer with the single word: no.',
    maxTokens,
    includeContext: 'none',
  };
}

export const PROBE_PROMPT = 'A tiny 64 x 64 picture: one soft white dot in the middle of a black square.';

type Send = (req: SamplingRequest, opts: { timeoutMs: number }) => Promise<SamplingResult>;

/** Asks once for a tiny picture. Never throws: a refusal or no answer is "unknown". */
export async function probeImages(send: Send, timeoutMs = 60_000): Promise<ImageVerdict> {
  try {
    const r = await send(pictureRequest(PROBE_PROMPT, 400), { timeoutMs });
    if (pictureOf(r)) return { images: 'yes', note: 'It answered a test request with a picture, so it paints textures itself (no image key needed).' };
    return { images: 'no', note: 'It answered a test request with text, not a picture. Textures come from your image key or are drawn here for free.' };
  } catch (err) {
    const why = err instanceof Error ? err.message : 'no answer';
    return { images: 'unknown', note: `It did not answer a test request for a picture (${why.slice(0, 120)}).` };
  }
}

/** Remembered answers per client name and version (yes and no only; unknown is asked again next time). */
export function createImageMemory(file: string | null) {
  let known: Record<string, ImageVerdict> = {};
  try {
    if (file && existsSync(file)) known = JSON.parse(readFileSync(file, 'utf8')) as Record<string, ImageVerdict>;
  } catch {
    known = {};
  }
  const key = (name: string, version: string) => `${name}@${version}`;
  return {
    get: (name: string, version: string): ImageVerdict | null => known[key(name, version)] ?? null,
    async set(name: string, version: string, v: ImageVerdict) {
      if (v.images === 'unknown') return;
      known = { ...known, [key(name, version)]: v };
      if (!file) return;
      try {
        await mkdir(dirname(file), { recursive: true });
        const tmp = `${file}.${process.pid}.tmp`;
        await writeFile(tmp, JSON.stringify(known, null, 2));
        await rename(tmp, file);
      } catch {
        // remembering is a convenience: the client is asked again next start
      }
    },
    forget(name: string, version: string) {
      const { [key(name, version)]: _gone, ...rest } = known;
      known = rest;
    },
  };
}
export type ImageMemory = ReturnType<typeof createImageMemory>;
