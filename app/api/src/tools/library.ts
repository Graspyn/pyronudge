// The bundled asset library (spec 80a): textures and flipbooks made once and shipped with the app
// (effects/library/library.json, files in engine/tex/lib_*.png). A layer uses an entry by its plain name; find_assets
// lists them after the project's own assets, view_asset shows them, set_layer_texture puts them on a layer.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { LIBRARY_TEXTURE, libraryManifestSchema, type FoundAsset, type LibraryEntry, type LibraryStyle } from '@fx/shared';

export const DEFAULT_LIBRARY_FILE = resolve(import.meta.dirname, '../../../../effects/library/library.json');
export const DEFAULT_LIBRARY_TEX_DIR = resolve(import.meta.dirname, '../../../../engine/tex');

export type Library = {
  entries: LibraryEntry[];
  /** When the library was made (the manifest's `made`), for `createdAt`. */
  made: string;
  texDir: string;
};

/** Width and height from a PNG's header; null when the file is missing or not a PNG. */
function pngSize(file: string): [number, number] | null {
  if (!existsSync(file)) return null;
  const head = readFileSync(file).subarray(0, 24);
  if (head.length < 24 || head.readUInt32BE(12) !== 0x49484452) return null;
  return [head.readUInt32BE(16), head.readUInt32BE(20)];
}

/** Reads and checks the manifest; throws with the entry that does not fit. Entries without their file are left out. */
export function loadLibrary(file: string = DEFAULT_LIBRARY_FILE, texDir: string = DEFAULT_LIBRARY_TEX_DIR): Library {
  if (!existsSync(file)) return { entries: [], made: '', texDir };
  const parsed = libraryManifestSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) {
    throw new Error(`effects/library/library.json: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  const seen = new Set<string>();
  for (const e of parsed.data.entries) {
    if (seen.has(e.name)) throw new Error(`effects/library/library.json: ${e.name} is listed twice`);
    seen.add(e.name);
  }
  const entries = parsed.data.entries.filter((e) => existsSync(join(texDir, `${e.name}.png`)));
  return { entries, made: parsed.data.made ?? '', texDir };
}

/** The lower-case words of a text. */
const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * How well an entry matches the words of a query: each query word that starts a word of the name, description or tags
 * counts (tags and name twice). 0: no word matches.
 */
export function matchScore(e: LibraryEntry, query: string | undefined): number {
  const q = [...new Set(words(query ?? ''))].slice(0, 10);
  if (q.length === 0) return 1;
  const strong = [...words(e.name.replace(/^lib_/, '').replaceAll('_', ' ')), ...e.tags.flatMap(words)];
  const weak = words(e.description);
  let score = 0;
  for (const w of q) {
    if (strong.some((x) => x.startsWith(w))) score += 2;
    else if (weak.some((x) => x.startsWith(w))) score += 1;
  }
  return score;
}

export function toLibraryFound(lib: Library, e: LibraryEntry): FoundAsset {
  const size = pngSize(join(lib.texDir, `${e.name}.png`));
  const { tool, ...rest } = e.source;
  return {
    id: e.name,
    texture: e.name,
    kind: e.kind,
    fileName: `${e.name}.png`,
    width: size?.[0] ?? null,
    height: size?.[1] ?? null,
    durationS: null,
    // a particle shape sheet (texture with a grid) gives its grid too: the sparks layer's `cells`
    grid: e.kind === 'flipbook' ? (e.grid ?? [8, 8]) : (e.grid ?? null),
    frames: e.kind === 'flipbook' ? (e.frames ?? 64) : null,
    description: e.description,
    tags: e.tags,
    madeFrom: {
      tool: 'library',
      ...(typeof rest.kind === 'string'
        ? { kind: rest.kind }
        : typeof rest.recipe === 'string'
          ? { kind: rest.recipe }
          : typeof rest.shape === 'string'
            ? { kind: rest.shape }
            : {}),
      ...(typeof rest.seed === 'number' ? { seed: rest.seed } : {}),
      ...(typeof rest.prompt === 'string' ? { prompt: rest.prompt } : {}),
      ...(tool === 'bake3d' || tool === 'sim3d' ? { source: 'render3d' as const } : tool === 'paint' ? { source: 'paint' as const } : {}),
    },
    effectId: null,
    useCount: 0,
    thumb: `/api/library/${e.name}.png`,
    hasPreview: false,
    createdAt: lib.made,
    library: true,
    styles: e.styles,
  };
}

export type LibrarySearch = { query?: string | undefined; kind?: string | undefined; tags?: string[] | undefined; style?: LibraryStyle | undefined; limit: number };

/** Library entries for a search, best match first (then in manifest order). */
export function searchLibrary(lib: Library, req: LibrarySearch): FoundAsset[] {
  return lib.entries
    .filter((e) => !req.kind || e.kind === req.kind)
    .filter((e) => !req.tags?.length || req.tags.every((t) => e.tags.includes(t)))
    .filter((e) => !req.style || e.styles.includes(req.style))
    .map((e, i) => ({ e, i, s: matchScore(e, req.query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, req.limit)
    .map((x) => toLibraryFound(lib, x.e));
}

export const isLibraryName = (name: unknown): name is string => typeof name === 'string' && LIBRARY_TEXTURE.test(name);

export function libraryTools(file: string = DEFAULT_LIBRARY_FILE, texDir: string = DEFAULT_LIBRARY_TEX_DIR) {
  let cache: Library | null = null;
  const lib = () => (cache ??= loadLibrary(file, texDir));
  return {
    library: lib,
    /** One entry by name; undefined when the library has none of that name. */
    libraryEntry(name: string): LibraryEntry | undefined {
      return lib().entries.find((e) => e.name === name);
    },
    /** The file of an entry (PNG bytes); null when unknown. */
    libraryFile(name: string): Buffer | null {
      if (!isLibraryName(name)) return null;
      const e = lib().entries.find((x) => x.name === name);
      return e ? readFileSync(join(lib().texDir, `${e.name}.png`)) : null;
    },
  };
}
