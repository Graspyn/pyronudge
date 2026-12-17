// Types and input schemas shared by the API and the web app.

import { z } from 'zod';
import type { CharacterInfo } from './character';
import { CUE_TYPE_NAMES, soundCueInput, type CueType } from './sound';
import type { SIM_KINDS } from './made';
import { studioFeedback } from './feedback';

export * from './fxgraph';
export * from './stage';
export * from './stage-edit';
export * from './character';
export * from './sound';
export * from './motion';
export * from './judge';
export * from './recipe';
export * from './library';
export * from './studio';
export * from './app-info';
export * from './made';
export * from './contribute';
export * from './feedback';
export * from './knowledge';
export * from './mcp-status';
export * from './keys';

export const ASSET_KINDS = ['picture', 'video', 'keyframe', 'texture', 'generated', 'sound', 'other', 'flipbook', 'character', 'shader', 'mesh'] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

/** Kinds a user can pick for an uploaded picture. Videos are always `video`. Textures are made by the AI only. */
export const PICTURE_KINDS = ['picture', 'keyframe'] as const satisfies readonly AssetKind[];

/**
 * Who made an asset (spec 13). `user`: references the user uploads or generates to show what they mean. `ai`: what
 * an effect is built from (textures, flipbooks, sounds and the pictures they were made from), made by the AI only.
 * The server sets it from the code path; a request can never choose it.
 */
export const ASSET_ORIGINS = ['user', 'ai'] as const;
export type AssetOrigin = (typeof ASSET_ORIGINS)[number];
/** Kinds that are always made by the AI. */
export const AI_ASSET_KINDS = ['texture', 'flipbook', 'sound', 'shader', 'mesh'] as const satisfies readonly AssetKind[];
/** Kinds the user's library shows (references). */
export const REFERENCE_KINDS = ['picture', 'video', 'keyframe', 'generated', 'character'] as const satisfies readonly AssetKind[];

export const MB = 1024 * 1024;

/** Accepted upload types. The real type is read from the first bytes of the file. */
export const UPLOAD_TYPES = {
  'image/png': { media: 'picture', ext: 'png', maxBytes: 25 * MB },
  'image/jpeg': { media: 'picture', ext: 'jpg', maxBytes: 25 * MB },
  'image/webp': { media: 'picture', ext: 'webp', maxBytes: 25 * MB },
  'video/mp4': { media: 'video', ext: 'mp4', maxBytes: 200 * MB },
  'video/webm': { media: 'video', ext: 'webm', maxBytes: 200 * MB },
  'video/quicktime': { media: 'video', ext: 'mov', maxBytes: 200 * MB },
  // sounds are only made by generation (ElevenLabs sound effects); uploads of them are not offered in the UI
  'audio/mpeg': { media: 'audio', ext: 'mp3', maxBytes: 25 * MB },
  // generated sounds are stored as WAV after trimming and normalising (spec 31): exact onsets, no encoder delay
  'audio/wav': { media: 'audio', ext: 'wav', maxBytes: 25 * MB },
  // characters (spec 30): glTF binary, checked by parsing (app/shared/src/character.ts); an FBX file is converted to
  // glTF binary on upload (engine/tools/fbx_to_glb.gd) and stored as one. FBX files are much larger than the .glb
  // they become (Mixamo often 50 to 150 MB). Both may be up to 200 MB on upload: textures are made smaller when the
  // file is over the 40 MB of a character (app/api/src/glb-fit.ts), and the stored .glb must fit the 40 MB
  'model/gltf-binary': { media: 'model', ext: 'glb', maxBytes: 200 * MB },
  'model/fbx': { media: 'model', ext: 'fbx', maxBytes: 200 * MB },
} as const;
export type UploadMime = keyof typeof UPLOAD_TYPES;
export const MAX_UPLOAD_BYTES = 200 * MB;

/** `ref` (spec 94d): on an unexpected server error, the key under which the server logged the details. */
export type ApiErrorBody = { error: { code: string; message: string; details?: string[]; ref?: string } };

export type User = { id: string; email: string; name: string; createdAt: string };

export type Project = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  effectCount: number;
  assetCount: number;
};

export type Asset = {
  id: string;
  projectId: string;
  kind: AssetKind;
  fileName: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  durationS: number | null;
  sha256: string;
  hasThumb: boolean;
  /** For generated pictures: the prompt as the user wrote it. */
  prompt: string | null;
  /** For generated assets: the model (catalogue id), its provider and what the generation cost. `local`: made on
   * this server (3D flipbooks), cost 0. `external`: made by the caller's own image model and imported (import_image),
   * cost 0 to the app. */
  model: string | null;
  provider: ModelProvider | 'local' | 'external' | null;
  costAmount: number | null;
  costCurrency: string | null;
  /** True when the cost is the app's estimate, not a figure the provider reported. */
  costEstimated: boolean;
  /** Textures and flipbooks made from another asset: that asset (the raw picture). */
  sourceAssetId: string | null;
  /** How a generated picture, texture or flipbook was made. */
  meta: AssetMeta | null;
  /** Flipbooks: a small looping animated WebP at /api/assets/:id/preview. */
  hasPreview: boolean;
  /** `user` for references, `ai` for what the AI made for an effect. */
  origin: AssetOrigin;
  /** AI assets: the effect they were made for. */
  effectId: string | null;
  /** AI assets: one sentence on what it shows or sounds like, written by the AI that made it. Empty on older assets. */
  description: string;
  /** AI assets: lower-case words to find it by. */
  tags: string[];
  /** AI assets: how it was made, so another run can judge and repeat it. Null on references. */
  madeFrom: AssetMadeFrom | null;
  createdAt: string;
};

/** How an AI asset was made (spec 24). */
export type AssetMadeFrom = {
  /** library: an entry of the bundled asset library (spec 80a), made by procedural, bake3d, sim3d, shapes or paint */
  tool: 'make_texture' | 'make_flipbook' | 'make_sound' | 'import_sound' | 'library' | 'global_library' | 'edit_texture' | 'make_shader' | 'make_mesh' | 'make_sim_flipbook';
  /** Flipbooks: paint, render3d or sim3d. */
  source?: FlipbookSource | 'sim3d';
  prompt?: string;
  model?: string;
  /** Texture kind or flipbook kind. */
  kind?: string;
  /** Paint flipbooks: sheet or animate. */
  mode?: string;
  seed?: number;
  params?: Record<string, number>;
  /** Textures made from a stored picture, and edited textures (their texture; a library name for library ones). */
  sourceAssetId?: string;
  /** global_library: the shared library entry this is a copy of, and how close it was to the request. */
  globalAssetId?: string;
  similarity?: number;
  /** edit_texture: the local edits, in order. */
  edits?: TextureEdit[];
  /** Where the picture came from (spec 95b): the connected AI over MCP, the image key (fal, Gemini or
   * OpenAI), or drawn here for free. */
  imageSource?: 'mcp' | 'fal' | 'local';
  /** The MCP client that made it or asked for it (its name from initialize). */
  client?: string;
};

/** An asset of an effect (`list_effect_assets`): the asset and how many effects use it. */
export type EffectAsset = Asset & { useCount: number };

/** An AI asset as `find_assets` and the studio's project list answer it. */
export type FoundAsset = {
  id: string;
  /** The name to put in a layer: `asset:<id>`. Sounds are not textures; they have none. */
  texture: string | null;
  kind: AssetKind;
  fileName: string;
  width: number | null;
  height: number | null;
  durationS: number | null;
  /** Flipbooks: cells per row and column, and frames. */
  grid: [number, number] | null;
  frames: number | null;
  description: string;
  tags: string[];
  madeFrom: AssetMadeFrom | null;
  /** The effect it was made for. */
  effectId: string | null;
  /** How many effects use it. */
  useCount: number;
  /** A path on the API: the thumbnail (a flipbook's preview is /api/assets/:id/preview). */
  thumb: string | null;
  hasPreview: boolean;
  createdAt: string;
  /** The user's own AI assets: kept out of the global library, and whether a copy is in it now. */
  keepPrivate?: boolean;
  shared?: boolean;
  /** A shared library entry (`id` is "global:<uuid>"; copy it into the project with use_shared_asset). */
  global?: boolean;
  /** Shared library entries: how close it is to the query (CLIP cosine). */
  similarity?: number;
  /** A bundled library entry (spec 80a): `texture` is its plain name (lib_...), not an asset of the project. */
  library?: boolean;
  /** Library entries: the style packs it was made for. */
  styles?: LibraryStyle[];
};

/** Texture kinds of the pipeline (pipeline/fxpipe). Each is painted on its own background and has its value range. */
export const TEXTURE_KINDS = ['glow', 'strip', 'smoke', 'opaque', 'decal', 'crescent'] as const;
export type TextureKind = (typeof TEXTURE_KINDS)[number];
export const TEXTURE_KIND_LABELS: Record<TextureKind, string> = {
  glow: 'Glow: flash, impact, flare, rune',
  strip: 'Strip: slash, trail, beam',
  smoke: 'Smoke: puff, dust, cloud',
  opaque: 'Opaque: debris, drop, shard',
  decal: 'Ground decal: crack, scorch',
  crescent: 'Crescent: curved slash',
};
/** How a texture is painted (pipeline prompts.json "looks"): hand-painted, realistic (soft volumetric) or cel (flat anime tones). */
export const TEXTURE_LOOKS = ['painted', 'realistic', 'cel'] as const;
export type TextureLook = (typeof TEXTURE_LOOKS)[number];
export const TEXTURE_LOOK_LABELS: Record<TextureLook, string> = {
  painted: 'Painted (stylized)',
  realistic: 'Realistic (soft, volumetric)',
  cel: 'Cel (flat anime tones)',
};
/** What the texture check (fxpipe check_texture) finds in a generated picture that is not a proper texture. */
export const TEXTURE_ISSUES = ['background', 'edge', 'colour', 'empty', 'full'] as const;
export type TextureIssue = (typeof TEXTURE_ISSUES)[number];
export const isTextureIssue = (v: unknown): v is TextureIssue => (TEXTURE_ISSUES as readonly unknown[]).includes(v);
/** What is still wrong after the second try, for the person. */
export const TEXTURE_ISSUE_NOTES: Record<TextureIssue, string> = {
  background: 'The background of the picture is not one flat colour, so some of it may show in the texture.',
  edge: 'The element touches the edge of the picture, so it may look cut off.',
  colour: 'The picture has colour; the texture uses only its brightness, the effect colours it.',
  empty: 'The picture has almost nothing on it.',
  full: 'The element fills most of the picture, so the texture may look like a square.',
};
export const FLIPBOOK_KINDS = ['burst', 'puff', 'flame', 'magic', 'splash'] as const;
export type FlipbookKind = (typeof FLIPBOOK_KINDS)[number];
export const FLIPBOOK_KIND_LABELS: Record<FlipbookKind, string> = {
  burst: 'Fire burst',
  puff: 'Smoke puff',
  flame: 'Flame',
  magic: 'Magic flash',
  splash: 'Splash',
};
/** sheet: the model draws the whole animation as a grid. animate: one still, animated in code. */
export const FLIPBOOK_MODES = ['sheet', 'animate'] as const;
export type FlipbookMode = (typeof FLIPBOOK_MODES)[number];
/**
 * Where a flipbook comes from. paint: a generated picture becomes the sheet (hand-drawn bursts, splashes, magic shapes).
 * render3d: animated 3D shapes rendered in Blender (volumetric bodies that must look solid and consistent).
 */
export const FLIPBOOK_SOURCES = ['paint', 'render3d'] as const;
export type FlipbookSource = (typeof FLIPBOOK_SOURCES)[number];
/** Kinds of the rendered route (pipeline/fxpipe/bake3d.py). */
export const FLIPBOOK_3D_KINDS = ['burst', 'puff', 'pop', 'cloud', 'dust', 'ring', 'column'] as const;
export type Flipbook3dKind = (typeof FLIPBOOK_3D_KINDS)[number];
export const FLIPBOOK_3D_KIND_LABELS: Record<Flipbook3dKind, string> = {
  burst: 'Fireball that cools to smoke and breaks apart',
  puff: 'Smoke poof without fire',
  pop: 'Small quick hit with a short hot flash',
  cloud: 'Warm flash, then billowing smoke',
  dust: 'Wide, low slam dust (anchored at the bottom)',
  ring: 'Dust ring seen from above (a ground sprite)',
  column: 'Rising pillar built bottom-up (anchored at the bottom)',
};

export type AssetMeta = {
  /** Characters: what the file holds and how its bones map to the anchors (docs/fxgraph-0.2.md, section 7). */
  character?: CharacterInfo;
  texture?: { kind: TextureKind; bg: string; vlo: number; vhi: number; arc?: Record<string, unknown> };
  flipbook?: {
    /** Absent on flipbooks made before the rendered route: paint. sim3d: make_sim_flipbook (spec 92d). */
    source?: FlipbookSource | 'sim3d';
    /** A FlipbookKind for paint, a Flipbook3dKind for render3d, a SIM_KINDS kind for sim3d. */
    kind: FlipbookKind | Flipbook3dKind | (typeof SIM_KINDS)[number];
    /** sim3d: the companion sheets stored next to the sheet (motion vectors `mv`, normals `n`); the engine finds them as
     * asset:<id>_mv and asset:<id>_n. */
    companions?: ('mv' | 'n')[];
    /** sim3d: realistic or toon. */
    style?: string;
    /** paint only. */
    mode?: FlipbookMode;
    /** render3d: seed, the look parameters it was rendered with, where the shape sits in the cell, ground sprite. */
    seed?: number;
    params?: Record<string, number>;
    anchor?: 'center' | 'bottom';
    ground?: boolean;
    /** Cells per row and column of the sheet (8 x 8). */
    grid: [number, number];
    frames: number;
    cellPx: number;
    /** What the tool found in the picture (grid, frames drawn and kept). */
    notes?: Record<string, unknown>;
  };
  /** Shader code (make_shader, spec 92d): its per-pixel cost estimate and length. */
  shader?: { cost: number; chars: number };
  /** Meshes (make_mesh, spec 92d): triangles, pieces (fractured), size in metres, and the recipe it was built from. */
  mesh?: { triangles: number; pieces: number; size: [number, number, number]; recipe: unknown };
};

/** A texture name in an effect graph that points to a project asset instead of a texture of the engine. */
export const ASSET_TEXTURE_PREFIX = 'asset:';
const ASSET_TEXTURE = /^asset:([0-9a-f-]{36})$/i;
/** The asset ids an effect graph uses as textures (`textures: ["asset:<id>"]` and the single texture fields). */
export function assetTexturesOf(graph: unknown): string[] {
  // placed sounds (`sounds`, spec 31) name sound assets, not textures
  if (graph && typeof graph === 'object' && !Array.isArray(graph) && 'sounds' in graph) {
    const { sounds: _sounds, ...rest } = graph as Record<string, unknown>;
    graph = rest;
  }
  const found = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      const m = ASSET_TEXTURE.exec(v);
      if (m) found.add(m[1]!.toLowerCase());
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  // a whole graph: only its layers hold textures (`stage` names characters as asset:<id> too, section 3.1)
  const g = graph as { format?: unknown; layers?: unknown } | null;
  walk(g && typeof g === 'object' && g.format === 'fxgraph' && Array.isArray(g.layers) ? g.layers : graph);
  return [...found];
}

/** The character assets the stage of a graph names (`asset:<id>` as performer or target). */
export function assetCharactersOf(graph: unknown): string[] {
  const stage = (graph as { stage?: { performer?: { character?: unknown }; target?: { character?: unknown } } } | null)?.stage;
  const found = new Set<string>();
  for (const slot of [stage?.performer, stage?.target]) {
    const m = typeof slot?.character === 'string' ? ASSET_TEXTURE.exec(slot.character) : null;
    if (m) found.add(m[1]!.toLowerCase());
  }
  return [...found];
}

// ---- model catalogue (spec 10a) ----

export const MODEL_KINDS = ['image', 'video', 'sound'] as const;
export type ModelKind = (typeof MODEL_KINDS)[number];
export const MODEL_PROVIDERS = ['fal', 'elevenlabs', 'gemini', 'openai'] as const;
export type ModelProvider = (typeof MODEL_PROVIDERS)[number];

export type ModelPrice = { amount: number; unit: string; currency: string };

/** One generation model the user can pick, with what it costs. */
export type ModelInfo = {
  /** Catalogue id, unique across providers: the fal endpoint id, `elevenlabs/<model_id>`, `gemini-api/<model>` or
   * `openai-api/<model>`. */
  id: string;
  provider: ModelProvider;
  kind: ModelKind;
  name: string;
  description: string;
  /** The provider's price per unit, as the provider names the unit. Null when no price is known. */
  price: ModelPrice | null;
  /** The price in words, for example "$0.025 per megapixel, about $0.03". */
  priceText: string;
  /** Cost of one generation with the defaults (one 1024 x 1024 picture, one 5 second video). */
  estimate: { amount: number; currency: string } | null;
  licence: string;
  tags: string[];
  /** In the curated shortlist; `note` says what it is good at for effects work. */
  recommended: boolean;
  note?: string | undefined;
  /** The price is still being fetched from the provider. */
  pricePending?: boolean | undefined;
  /** Video models that need a start frame (image to video). */
  needsImage?: boolean | undefined;
};

export type ModelCatalogue = { kind: ModelKind; items: ModelInfo[]; warnings: string[] };

export const GENERATION_JOB_STATES = ['queued', 'running', 'done', 'failed'] as const;
export type GenerationJobState = (typeof GENERATION_JOB_STATES)[number];

/** A generation that takes minutes (video), or a 3D flipbook bake that takes more than a few seconds (kind flipbook,
 * provider local). */
export type GenerationJob = {
  id: string;
  projectId: string;
  kind: ModelKind | 'flipbook';
  model: string;
  provider: ModelProvider | 'local';
  prompt: string;
  state: GenerationJobState;
  /** Set when the job is done. */
  asset: Asset | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Effect = {
  id: string;
  projectId: string;
  name: string;
  /** What the user wants, in their words (the References panel's Description). */
  description: string;
  stylePack: string;
  target: string;
  latestVersion: number;
  /** The character and move the effect is for (spec 50); null only in answers of an older server. */
  characterId: string | null;
  moveId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type EffectVersion = {
  id: string;
  effectId: string;
  number: number;
  graph: unknown;
  note: string;
  /** Who made it (spec 94a): a studio tab, an MCP client (also through sampling) or the in-app agent; null when unknown. */
  via?: 'studio' | 'mcp' | 'agent' | null;
  createdAt: string;
};

const name = z.string().trim().min(1, 'Name is empty').max(120, 'Name is longer than 120 characters');

export const createProjectInput = z.strictObject({ name });
export const patchProjectInput = z.strictObject({ name: name.optional(), archived: z.boolean().optional() });
export const createEffectInput = z.strictObject({
  name,
  stylePack: z.string().trim().min(1).max(80).default('stylized-mobile'),
  target: z.string().trim().min(1).max(40).default('mobile'),
  /** Left out: an empty but valid graph (no layers) is saved as version 1. */
  graph: z.unknown().optional(),
  /** The text the studio's Description section holds. */
  description: z.string().max(4000).default(''),
  note: z.string().max(500).default(''),
  /** The move the effect is made for: its stage, impact, length and phases follow the move's measured motion. */
  moveId: z.string().optional(),
});
export const patchEffectInput = z.strictObject({ name });
/** "Use on another character" (spec 50): the move of another character the copy is made for. */
export const retargetEffectInput = z.strictObject({ moveId: z.string().min(1) });
/** Detail levels an effect can be composed for. */
export const COMPOSE_TARGETS = ['mobile', 'standard', 'showcase'] as const;
/** Composer inputs chosen by the caller (an agent over MCP), instead of a description the app has to read itself. */
export const composeChoiceInput = z.strictObject({
  name: z.string().trim().min(1).max(120),
  archetype: z.string(),
  element: z.string(),
  weight: z.number().int().min(0).max(2).default(1),
  power: z.number().int().min(0).max(4).default(2),
  weapon: z.string().default('magic'),
  size: z.number().min(0.6).max(1.6).default(1),
  seed: z.number().int().min(0).max(99999).default(1),
});
/** Text to effect. `target` is the detail level the user asked for; only "mobile" is built today. */
export const composeEffectInput = z
  .strictObject({
    text: z.string().trim().min(3, 'Describe the effect in a few words.').max(2000).optional(),
    /** Skip the planner and build exactly these inputs. Names must come from the catalogue. */
    choice: composeChoiceInput.optional(),
    target: z.enum(COMPOSE_TARGETS).default('mobile'),
    /** false: only return the graph (the studio regenerating the effect that is open). */
    save: z.boolean().default(true),
  })
  .refine((v) => (v.text === undefined) !== (v.choice === undefined), 'Send either text or choice.');
export type ComposeEffectInput = z.input<typeof composeEffectInput>;
/** What the planner chose and how well it covers the description. */
export type ComposePlan = {
  name: string;
  archetype: string;
  element: string;
  weight: number;
  power: number;
  weapon: string;
  size: number;
  seed: number;
  fit: 'close' | 'partial' | 'poor';
  note: string;
  /** model: a model read the description. rules: keyword matching. caller: the caller chose the inputs. */
  planner: 'model' | 'rules' | 'caller';
};
/** In-app image generation. `use` says what the picture is for and sets the style it is asked for in. */
export const IMAGE_USES = ['reference', 'texture', 'keyframe'] as const;
/** The uses a user may ask for: references only. `texture` is for the AI (make_texture). */
export const REFERENCE_IMAGE_USES = ['reference', 'keyframe'] as const satisfies readonly (typeof IMAGE_USES)[number][];
export const generateImageInput = z.strictObject({
  prompt: z.string().trim().min(3, 'Describe the picture in a few words.').max(2000),
  use: z.enum(IMAGE_USES).default('reference'),
  /** image (default), video or sound. */
  kind: z.enum(MODEL_KINDS).default('image'),
  /** A catalogue id. Default: the first recommended model of that kind. */
  model: z.string().trim().min(1).max(200).optional(),
  /** Video and sound length in seconds. Default 5. */
  seconds: z.number().min(0.5).max(30).optional(),
  /** Video: a picture from the library as the start frame. */
  imageAssetId: z.string().optional(),
  /** use "texture" with kind "image": the texture kind. The picture is asked for in that kind's form, converted, and
   * the texture is answered; the raw picture stays in the library as its source. */
  textureKind: z.enum(TEXTURE_KINDS).default('glow'),
});
const ramp = z.number().min(0).max(1);
/** Turn a picture of the library into an engine texture. */
export const convertAssetInput = z
  .strictObject({
    as: z.literal('texture'),
    kind: z.enum(TEXTURE_KINDS).default('glow'),
    /** Ramp positions the picture's dark and bright end map to. Default: the kind's. */
    vlo: ramp.optional(),
    vhi: ramp.optional(),
    /** WxH, for example 512x512. Default: the kind's. */
    size: z.string().regex(/^\d{2,4}x\d{2,4}$/, 'size looks like 512x512').optional(),
  })
  .refine((v) => v.vlo === undefined || v.vhi === undefined || v.vlo < v.vhi, 'vlo must be below vhi.');
export type ConvertAssetInput = z.input<typeof convertAssetInput>;
/** Skip the shared library and make a new picture. */
const FRESH = z.boolean().optional().describe('true: make a new picture even when the shared library has a close match (default: reuse it, free)');
const grid = z.string().regex(/^\d{1,2}x\d{1,2}$/, 'grid looks like 4x4');
/** A flipbook from a prompt (generated, then turned into a sheet) or from a picture already in the library. */
/**
 * Who makes the picture of a texture or paint flipbook from a prompt (spec 95b). auto (default): the connected AI when
 * it can make pictures, else the image key (fal, Gemini or OpenAI), else a free local drawing. mcp, fal, local: only that one.
 */
export const IMAGE_SOURCE_CHOICES = ['auto', 'mcp', 'fal', 'local'] as const;
const IMAGE_SOURCE_FIELD = z
  .enum(IMAGE_SOURCE_CHOICES)
  .optional()
  .describe(
    'prompt only: who makes the picture. auto (default): your AI when it can make pictures (asked over MCP sampling), else the image key (fal, Gemini or OpenAI), else a free local drawing. mcp, fal or local: only that one',
  );

export const createFlipbookInput = z.union([
  z.strictObject({
    /** What happens in the animation. Empty: the kind's own story. */
    prompt: z.string().trim().max(2000).default(''),
    kind: z.enum(FLIPBOOK_KINDS).default('burst'),
    mode: z.enum(FLIPBOOK_MODES).default('sheet'),
    /** A picture model of the catalogue. Default: fal-ai/nano-banana for sheet (when offered), else the first recommended. */
    model: z.string().trim().min(1).max(200).optional(),
    fresh: FRESH,
    /** Grid the model is asked to draw, COLSxROWS. */
    layout: grid.default('4x4'),
    seed: z.number().int().min(0).max(99999).default(1),
    imageSource: IMAGE_SOURCE_FIELD,
  }),
  z.strictObject({
    imageAssetId: z.string(),
    kind: z.enum(FLIPBOOK_KINDS).default('burst'),
    mode: z.enum(FLIPBOOK_MODES).default('sheet'),
    /** The picture's grid when detection gets it wrong. */
    grid: grid.optional(),
    seed: z.number().int().min(0).max(99999).default(1),
  }),
]);
export type CreateFlipbookInput = z.input<typeof createFlipbookInput>;
/**
 * A rendered 3D flipbook (source render3d): kind and seed pick the shape, params override the kind's look parameters
 * (names and ranges: GET /api/internal/flipbook-kinds; the pipeline checks the ranges).
 */
export const render3dFlipbookInput = z.strictObject({
  source: z.literal('render3d'),
  kind: z.enum(FLIPBOOK_3D_KINDS).default('burst'),
  seed: z.number().int().min(0).max(99999).default(1),
  params: z.record(z.string(), z.number()).optional(),
  /** Frames rendered; the sheet holds 8 x 8 of them. */
  frames: z.number().int().min(1).max(10000).optional(),
  /** Cell size of the sheet in px (default 256: a 2048 px sheet). */
  cell: z.number().int().min(16).max(512).optional(),
  /** File name of the sheet, without extension. */
  name: z.string().trim().min(1).max(80).optional(),
});
export type Render3dFlipbookInput = z.input<typeof render3dFlipbookInput>;
export type GenerateImageInput = z.input<typeof generateImageInput>;

// ---- what the AI makes for an effect (spec 13): only the AI's code paths (MCP, the effect agent) use these ----

const TAG = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(32)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u, 'A tag is a word or two: letters, digits, hyphen');
/**
 * What the AI says about an asset it makes, so that another effect can find it (spec 24). Required on make_texture,
 * make_flipbook and make_sound.
 */
export const ASSET_INFO_HELP =
  'Say what it is, its shape, its motion and whether its colour is neutral, never the effect\'s name. ' +
  'Example description: "thick crescent slash, hard edge, fades at the tail", tags: slash, arc, crescent, hard-edge';
export const assetInfoShape = {
  description: z.string().trim().min(3, 'Describe what it shows or sounds like').max(300).describe(`One sentence on what it shows or sounds like. ${ASSET_INFO_HELP}`),
  tags: z
    .array(TAG)
    .transform((t) => [...new Set(t)])
    .pipe(z.array(z.string()).min(2, 'Send 2 to 8 different tags').max(8, 'Send 2 to 8 different tags'))
    .describe('2 to 8 lower-case words to find it by (what it is, shape, motion)'),
};
export const assetInfoInput = z.strictObject(assetInfoShape);
export type AssetInfoInput = z.output<typeof assetInfoInput>;

/**
 * import_image: a picture the caller made with its own image model (or found) into the project, as an AI picture.
 * Exactly one source; with textureKind or flipbookKind it is converted in the same call (then description and tags).
 */
export const importImageInput = z
  .strictObject({
    path: z.string().trim().min(1).max(4096).optional()
      .describe('An absolute path (or ~/...) of a PNG, JPEG or WebP on the computer the server runs on. Only over stdio'),
    base64: z.string().min(16).max(36_000_000).optional()
      .describe('The picture as base64, a data: URI is fine too. Up to 25 MB'),
    url: z.string().trim().max(4096).optional()
      .describe('An https URL of the picture. Public addresses only; up to 25 MB, 3 redirects'),
    fileName: z.string().trim().min(1).max(200).optional().describe('A name for the library; default from the path or URL'),
    prompt: z.string().trim().max(4000).optional().describe('The prompt the picture was made with, kept with it'),
    model: z.string().trim().max(200).optional().describe('Which model made it, kept with it (for example "gemini image via agy")'),
    textureKind: z.enum(TEXTURE_KINDS).optional()
      .describe('Also convert it to an engine texture of this kind right away (as make_texture with sourceAssetId)'),
    flipbookKind: z.enum(FLIPBOOK_KINDS).optional()
      .describe('Also make a paint flipbook of this kind right away (as make_flipbook with imageAssetId)'),
    mode: z.enum(FLIPBOOK_MODES).optional().describe('flipbookKind: sheet (a drawn grid, default) or animate (one still)'),
    grid: z.string().regex(/^\d{1,2}x\d{1,2}$/, 'grid looks like 4x4').optional()
      .describe('flipbookKind, sheet: the grid the picture was drawn in when detection gets it wrong'),
    description: assetInfoShape.description.optional(),
    tags: assetInfoShape.tags.optional(),
  })
  .refine((v) => [v.path, v.base64, v.url].filter((x) => x !== undefined).length === 1, 'Send exactly one of path, base64 or url.')
  .refine((v) => !(v.textureKind && v.flipbookKind), 'Send textureKind or flipbookKind, not both.')
  .refine(
    (v) => !(v.textureKind || v.flipbookKind) || (v.description !== undefined && v.tags !== undefined),
    `With textureKind or flipbookKind, description and tags are required: ${ASSET_INFO_HELP}.`,
  );
export type ImportImageInput = z.output<typeof importImageInput>;

/** One free local edit of a texture (pipeline/fxpipe/edit.py checks the same ranges). */
const seed = z.number().int().min(0).max(99999).optional();
export const textureEditSchema = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('thicker'), px: z.number().min(1).max(32).optional().describe('Grow the shape by this many pixels (default 2)') }),
  z.strictObject({ op: z.literal('thinner'), px: z.number().min(1).max(32).optional().describe('Shrink the shape by this many pixels (default 2)') }),
  z.strictObject({ op: z.literal('soften'), px: z.number().min(0.5).max(32).optional().describe('Blur radius in pixels (default 2)') }),
  z.strictObject({ op: z.literal('harden'), amount: z.number().min(1).max(8).optional().describe('Crisper edges, 1 = unchanged (default 2)') }),
  z.strictObject({ op: z.literal('contrast'), amount: z.number().min(0.2).max(4).optional().describe('Value contrast, 1 = unchanged (default 1.5)') }),
  z.strictObject({ op: z.literal('levels'), vlo: z.number().min(0).max(1).optional(), vhi: z.number().min(0).max(1).optional() })
    .describe('Remap the values to vlo..vhi on the colour ramp (smoke shades 0-0.33, deep colour 0.42, white-hot 1)'),
  z.strictObject({
    op: z.literal('warp'),
    amount: z.number().min(1).max(64).optional().describe('Displacement in pixels (default 6)'),
    scale: z.number().min(4).max(256).optional().describe('Size of the wobbles in pixels (default 32)'),
    seed,
  }),
  z.strictObject({
    op: z.literal('erode'),
    amount: z.number().min(0).max(1).optional().describe('How much breaks away, faint parts first (default 0.3)'),
    scale: z.number().min(2).max(256).optional().describe('Size of the holes in pixels (default 16)'),
    seed,
  }),
  z.strictObject({ op: z.literal('crop'), margin: z.number().min(0).max(0.4).optional().describe('Crop to the shape and fill the canvas, keeping this margin (default 0.06)') }),
  z.strictObject({ op: z.literal('tileable') }).describe('Make the texture repeat without seams (for scrolling noise and trails)'),
  z.strictObject({ op: z.literal('polar'), inner: z.number().min(0).max(0.9).optional().describe('Inner radius of the ring, 0..0.9 (default 0.35)') })
    .describe('Wrap a horizontal strip into a ring (left to right goes once around, the top is the outer edge)'),
  z.strictObject({ op: z.literal('flip'), axis: z.enum(['x', 'y']).optional().describe('x: mirror left-right (default), y: top-bottom') }),
  z.strictObject({ op: z.literal('rotate'), deg: z.number().min(-360).max(360).optional().describe('Degrees counter-clockwise (default 90)') }),
  z.strictObject({ op: z.literal('scale'), factor: z.number().min(0.25).max(4).optional().describe('Scale the shape inside the canvas (default 1)') }),
]);
export type TextureEdit = z.output<typeof textureEditSchema>;
/** Variants (plan workstream A): one call makes 2 to 4 of an asset with seeds seed, seed + 1, ... and one sheet. */
export const MAX_VARIANTS = 4;
export const variantsField = z.number().int().min(2).max(MAX_VARIANTS).optional()
  .describe('Make 2 to 4 variants with the seeds seed, seed + 1, ... and get them back on one numbered sheet to pick from. Paid sources cost each one');
export const TEXTURE_EDIT_OPS = ['thicker', 'thinner', 'soften', 'harden', 'contrast', 'levels', 'warp', 'erode', 'crop', 'tileable', 'polar', 'flip', 'rotate', 'scale'] as const;

/**
 * edit_texture: a new texture from a texture of the project (or a library texture): free local edits in order, and
 * optionally first a paid image edit model with a prompt ("same flame, more wisps").
 */
export const editTextureInput = z
  .strictObject({
    assetId: z.string().describe('The texture: an asset id from an earlier result, or a library texture name (lib_...)'),
    edits: z.array(textureEditSchema).max(12).optional().describe('Free local edits, applied in order'),
    prompt: z.string().trim().min(3).max(2000).optional()
      .describe('Paid: what to change, for an image edit model ("same flame but more wisps"); runs before the edits'),
    model: z.string().trim().min(1).max(200).optional().describe('prompt only: the image edit model (default fal-ai/nano-banana/edit; gemini-api/... and openai-api/... picture models edit too)'),
    seed: z.number().int().min(0).max(99999).optional()
      .describe('Replaces the seed of the warp and erode edits (the second one gets seed + 1, ...); with a prompt it asks for another variation'),
    ...assetInfoShape,
  })
  .refine((v) => (v.edits?.length ?? 0) > 0 || v.prompt !== undefined, 'Send edits, a prompt, or both.')
  .refine((v) => v.model === undefined || v.prompt !== undefined, 'model is for prompt edits.');

/** get_texture_brief: the form an outside image model must paint for a texture kind or a paint flipbook kind. */
export const textureBriefInput = z.strictObject({
  kind: z.enum([...TEXTURE_KINDS, ...FLIPBOOK_KINDS]).describe(
    `Texture kinds: ${TEXTURE_KINDS.join(', ')}. Paint flipbook kinds: ${FLIPBOOK_KINDS.join(', ')}`,
  ),
  mode: z.enum(FLIPBOOK_MODES).optional().describe('Flipbook kinds: sheet (the model draws a grid, default) or animate (one still)'),
  layout: z.string().regex(/^\d{1,2}x\d{1,2}$/, 'layout looks like 4x4').optional()
    .describe('Flipbook sheet: the grid to ask for, COLSxROWS, default 4x4'),
  subject: z.string().trim().max(2000).optional().describe('What to paint; the answer then carries the filled prompt'),
});

/** A texture: from a prompt (generated in the kind's form, then converted) or from a picture already stored. */
export const makeTextureInput = z
  .strictObject({
    prompt: z.string().trim().min(3).max(2000).optional().describe('What the texture shows. Send this or sourceAssetId'),
    sourceAssetId: z.string().optional().describe('A stored picture (a reference or an AI picture) to convert instead of generating one'),
    kind: z.enum(TEXTURE_KINDS).default('glow'),
    look: z.enum(TEXTURE_LOOKS).default('painted').describe('prompt only: painted (stylized, default), realistic (soft volumetric) or cel (flat anime tones)'),
    model: z.string().trim().min(1).max(200).optional().describe('A picture model id; default: the first recommended'),
    fresh: FRESH,
    vlo: ramp.optional(),
    vhi: ramp.optional(),
    size: z.string().regex(/^\d{2,4}x\d{2,4}$/, 'size looks like 512x512').optional(),
    seed: z.number().int().min(0).max(99999).optional().describe('prompt only: another seed gives another picture'),
    imageSource: IMAGE_SOURCE_FIELD,
    ...assetInfoShape,
  })
  .refine((v) => (v.prompt === undefined) !== (v.sourceAssetId === undefined), 'Send either prompt or sourceAssetId.');
/**
 * A texture the user makes in the studio for the open effect (POST /api/projects/:id/effects/:effectId/textures): the
 * same pipeline as make_texture (the kind's form, the texture check and one more try when the picture is not a
 * texture), always a new picture. Description and tags are made from the prompt.
 */
export const userTextureInput = z.strictObject({
  prompt: z.string().trim().min(3, 'Describe the texture in a few words.').max(2000),
  kind: z.enum(TEXTURE_KINDS).default('glow'),
  look: z.enum(TEXTURE_LOOKS).default('painted'),
  model: z.string().trim().min(1).max(200).optional(),
  vlo: ramp.optional(),
  vhi: ramp.optional(),
  size: z.string().regex(/^\d{2,4}x\d{2,4}$/, 'size looks like 512x512').optional(),
  imageSource: z.enum(IMAGE_SOURCE_CHOICES).optional(),
});
export type UserTextureInput = z.input<typeof userTextureInput>;
/** A sound effect (ElevenLabs), stored as an AI asset. */
export const makeSoundInput = z.strictObject({
  prompt: z.string().trim().min(3).max(2000).describe('What the sound is, e.g. "a short icy crack with a glassy ring"'),
  seconds: z.number().min(0.5).max(30).optional().describe('Length; default 5 (with a cue: from the cue)'),
  cue: soundCueInput
    .optional()
    .describe('The cue the sound is for (from get_sound_cues). The prompt is then built from the cue type, the element of the effect and your prompt'),
  length_s: z.number().min(0.5).max(30).optional().describe('Length in seconds; wins over seconds'),
  model: z.string().trim().min(1).max(200).optional().describe('A sound model id; default: the first recommended'),
  ...assetInfoShape,
});
/**
 * import_sound: a sound the caller made with its own sound model (or found, with a licence that allows it) into the
 * project, as an AI sound. Exactly one source. description and tags are required so auto_sound and find_assets find it;
 * with `cue` it is tagged with the cue type and its bus, so auto_sound uses it for that type.
 */
export const importSoundInput = z
  .strictObject({
    path: z.string().trim().min(1).max(4096).optional()
      .describe('An absolute path (or ~/...) of a WAV or MP3 on the computer the server runs on. Only over stdio'),
    base64: z.string().min(16).max(36_000_000).optional().describe('The sound as base64, a data: URI is fine too. Up to 25 MB'),
    url: z.string().trim().max(4096).optional().describe('An https URL of the sound. Public addresses only; up to 25 MB, 3 redirects'),
    fileName: z.string().trim().min(1).max(200).optional().describe('A name for the library; default from the path or URL'),
    cue: z.enum(CUE_TYPE_NAMES as [CueType, ...CueType[]]).optional()
      .describe('The cue type it is for (from get_sound_cues): it is tagged with it, so auto_sound uses it for that type'),
    prompt: z.string().trim().max(4000).optional().describe('The prompt the sound was made with, kept with it'),
    model: z.string().trim().max(200).optional().describe('Which model made it, or where it came from, kept with it'),
    ...assetInfoShape,
  })
  .refine((v) => [v.path, v.base64, v.url].filter((x) => x !== undefined).length === 1, 'Send exactly one of path, base64 or url.');
export type ImportSoundInput = z.output<typeof importSoundInput>;

/** Puts an AI texture or flipbook on a layer as `asset:<id>` and saves a new version. */
/** The style packs the bundled asset library (spec 80a) tags its entries with. */
export const LIBRARY_STYLES = ['realistic', 'stylized'] as const;
export type LibraryStyle = (typeof LIBRARY_STYLES)[number];
/** A texture of the bundled asset library: a file of the engine (engine/tex/lib_*.png), used by its plain name. */
export const LIBRARY_TEXTURE = /^lib_[a-z0-9_]+$/;
/** One entry of effects/library/library.json. */
export const libraryEntrySchema = z.object({
  name: z.string().regex(LIBRARY_TEXTURE),
  kind: z.enum(['texture', 'flipbook']),
  description: z.string().min(1).max(300),
  tags: z.array(z.string().min(1).max(32)).min(2).max(8),
  styles: z.array(z.enum(LIBRARY_STYLES)).min(1),
  grid: z.tuple([z.number().int().min(1), z.number().int().min(1)]).optional(),
  frames: z.number().int().min(1).optional(),
  anchor: z.enum(['center', 'bottom']).optional(),
  /** Companion sheets of a simulated flipbook: <name>_n.png (normals), <name>_mv.png (motion vectors) and
   *  <name>_6a.png + <name>_6b.png (six-way light). */
  companions: z.array(z.enum(['normals', 'motion', 'sixway'])).optional(),
  source: z.looseObject({
    tool: z.enum(['procedural', 'bake3d', 'sim3d', 'shapes', 'paint', 'decal', 'celfb']),
    costUsd: z.number().min(0).optional(),
  }),
});
export type LibraryEntry = z.infer<typeof libraryEntrySchema>;
export const libraryManifestSchema = z.object({
  format: z.literal('fx-library'),
  version: z.number().int(),
  made: z.string().optional(),
  entries: z.array(libraryEntrySchema),
});
/** The library textures an effect graph uses (`lib_<name>` in its layers). */
export function libraryTexturesOf(graph: unknown): string[] {
  const found = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      if (LIBRARY_TEXTURE.test(v)) found.add(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  const g = graph as { format?: unknown; layers?: unknown } | null;
  walk(g && typeof g === 'object' && g.format === 'fxgraph' && Array.isArray(g.layers) ? g.layers : graph);
  return [...found].sort();
}

export const setLayerTextureInput = z.strictObject({
  layer: z.number().int().min(0).describe('Layer number, from 0'),
  assetId: z.string().describe('The texture or flipbook asset id, or a library entry by name (lib_..., from find_assets)'),
  param: z
    .string()
    .optional()
    .describe('The texture parameter; default: "textures" when the layer has it, else "texture". Projectiles: head_texture, trail_texture, puff_texture'),
  add: z.boolean().default(false).describe('Lists (textures): add to the list instead of replacing it'),
});
/** find_assets: the AI assets of a whole project (spec 24), and the bundled asset library (spec 80a). */
export const findAssetsInput = z.strictObject({
  query: z.string().trim().max(200).optional().describe('Words to look for in descriptions, tags and prompts'),
  kind: z.enum(AI_ASSET_KINDS).optional().describe('texture, flipbook or sound'),
  tags: z.array(z.string().trim().toLowerCase().min(1).max(32)).max(8).optional().describe('Only assets that have all of these tags'),
  limit: z.number().int().min(1).max(50).default(20),
  source: z
    .enum(['all', 'project', 'library', 'global'])
    .default('all')
    .describe('project: what the AI made for this project; library: the textures and flipbooks that ship with the app; global: good textures and flipbooks other users shared, matched to the query by meaning; all (default): the project first, then the bundled library, then the shared one'),
  style: z.enum(LIBRARY_STYLES).optional().describe('Library entries made for this style pack (realistic or stylized)'),
});
export type FindAssetsInput = z.input<typeof findAssetsInput>;
export const createVersionInput = z.strictObject({ graph: z.unknown(), note: z.string().max(500).default('') });
/**
 * Small edits to the layers of an effect, applied in order to the latest version and saved as a new version. Layer
 * numbers start at 0 and refer to the layer list as it is when that edit runs (after the edits before it).
 */
export const layerEditInput = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('set'),
    layer: z.number().int().min(0).describe('Layer number, from 0'),
    param: z.string().min(1).describe('Parameter name, as listed in the layer schema'),
    value: z.unknown().describe('New value; null removes the parameter so the engine default applies'),
  }),
  z.strictObject({
    op: z.literal('add'),
    layer: z
      .looseObject({ type: z.string().min(1) })
      .describe('The new layer: its type and the parameters that differ from the defaults'),
    at: z.number().int().min(0).optional().describe('Position of the new layer; default: at the end'),
  }),
  z.strictObject({ op: z.literal('remove'), layer: z.number().int().min(0).describe('Layer number, from 0') }),
  z.strictObject({
    op: z.literal('move'),
    layer: z.number().int().min(0).describe('Layer number, from 0'),
    to: z.number().int().min(0).describe('Its new position'),
  }),
]);
export type LayerEdit = z.output<typeof layerEditInput>;
/**
 * Graph-level fields an edit can change next to the layers (spec 70): the same as the effect agent's update_layers,
 * plus `shift`, which moves the whole effect in time (to make room for a charge-up before the impact).
 */
export const graphFieldsInput = z.strictObject({
  length: z.number().min(0.1).max(10).optional(),
  impact: z.number().min(0).max(10).optional(),
  palette: z.string().optional().describe('A palette name: an element of the catalogue'),
  scale: z.number().min(0.2).max(4).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  class: z
    .enum(['tick', 'light', 'medium', 'hero'])
    .optional()
    .describe('The perf class (its budget): an exemplar keeps its own, so a big effect built on a small one (a fountain on a pickup) moves up a class'),
  finish: z
    .union([z.boolean(), z.record(z.string(), z.unknown())])
    .optional()
    .describe('Finishing passes (docs/finishing.md): true = the look\'s hit-stop, camera punch, hit reaction, light on the characters, secondary motion, dissolve endings and grade; an object turns passes off or changes them'),
  shift: z
    .number()
    .min(-5)
    .max(5)
    .optional()
    .describe('Seconds to move the whole effect later (or earlier, negative): impact, length and every layer start in plain seconds'),
});
export type GraphFields = z.output<typeof graphFieldsInput>;
export const editLayersInput = z
  .strictObject({
    edits: z.array(layerEditInput).max(200).default([]),
    graph: graphFieldsInput.optional().describe('Graph-level fields to change: length, impact, palette, scale, name, class, finish, shift'),
    note: z.string().max(500).optional(),
    /**
     * Apply the edits to this saved version instead of the latest (the result is still the next version). With no
     * edits it brings that version back as the next one. Used to build variants from one base.
     */
    fromVersion: z.number().int().min(1).optional(),
  })
  .refine((v) => v.edits.length > 0 || v.graph !== undefined || v.fromVersion !== undefined, 'Send at least one edit or a graph field.');
export type EditLayersInput = z.input<typeof editLayersInput>;
export const assetListQuery = z.strictObject({
  kind: z.enum(ASSET_KINDS).optional(),
  /** user: the references (the Library, the default). ai: what the AI made. */
  origin: z.enum(ASSET_ORIGINS).default('user'),
});

// ---- references of an effect (spec 13) ----

/** What a reference is for: style (pictures), motion (video), keyframe (one moment of the effect). */
export const REFERENCE_ROLES = ['style', 'motion', 'keyframe'] as const;
export type ReferenceRole = (typeof REFERENCE_ROLES)[number];
export const MAX_REFERENCES = 60;

export const effectReferenceInput = z
  .strictObject({
    assetId: z.string(),
    role: z.enum(REFERENCE_ROLES),
    /** Keyframes: when in the effect, 0 (start) to 1 (end). */
    time: z.number().min(0).max(1).nullable().optional(),
    /** What the user wants taken from it ("the colours", "this motion"). */
    note: z.string().trim().max(200).optional(),
    /** Video: the part that matters, in seconds. */
    startS: z.number().min(0).nullable().optional(),
    endS: z.number().min(0).nullable().optional(),
  })
  .refine((r) => r.role === 'keyframe' || r.time === undefined || r.time === null, 'Only keyframes have a time.')
  .refine((r) => r.role === 'motion' || ((r.startS ?? null) === null && (r.endS ?? null) === null), 'Only a video can be trimmed.')
  .refine((r) => r.startS == null || r.endS == null || r.startS < r.endS, 'The start of a trim must be before its end.');
/** PUT /api/effects/:id/references: the whole set, in order (order counts per role). */
export const putEffectReferencesInput = z.strictObject({
  description: z.string().max(4000).optional(),
  references: z.array(effectReferenceInput).max(MAX_REFERENCES, `An effect can have up to ${MAX_REFERENCES} references.`).optional(),
});
export type PutEffectReferencesInput = z.input<typeof putEffectReferencesInput>;

export type EffectReference = {
  assetId: string;
  role: ReferenceRole;
  /** Order within its role, from 0. */
  position: number;
  time: number | null;
  note: string;
  startS: number | null;
  endS: number | null;
  asset: Asset;
};
export type EffectReferences = { effectId: string; description: string; references: EffectReference[] };
export const modelListQuery = z.strictObject({ kind: z.enum(MODEL_KINDS).default('image') });

/** PATCH /api/assets/:id/character: the mapping the user confirmed and the events of animations. */
export const characterPatchInput = z.strictObject({
  mapping: z.record(z.string(), z.string().min(1)).optional(),
  events: z.record(z.string(), z.record(z.string().regex(/^[a-z][a-z0-9_]*$/), z.number().min(0))).optional(),
  /** which animations loop (glTF has no flag for it) */
  loop: z.record(z.string(), z.boolean()).optional(),
});
export type CharacterPatchInput = z.input<typeof characterPatchInput>;

export type CreateProjectInput = z.input<typeof createProjectInput>;
export type PatchProjectInput = z.input<typeof patchProjectInput>;
/** The graph a new effect starts with: valid, and no layers yet. */
export const emptyGraph = (): { format: 'fxgraph'; version: '0.2'; length: number; impact: number; layers: never[] } => ({
  format: 'fxgraph',
  version: '0.2',
  length: 1.0,
  impact: 0.3,
  layers: [],
});
export type CreateEffectInput = z.input<typeof createEffectInput>;
export type PatchEffectInput = z.input<typeof patchEffectInput>;
export type CreateVersionInput = z.input<typeof createVersionInput>;

// ---- the effect agent (spec 14) ----

/** A run of the effect agent. `running` until it saves (`done`), fails or is cancelled. */
export const AGENT_RUN_STATES = ['running', 'done', 'failed', 'cancelled'] as const;
export type AgentRunState = (typeof AGENT_RUN_STATES)[number];

/** One step of a run in plain words ("Looking at 2 pictures", "Rendering"). */
export type AgentStep = { at: string; text: string };

/** A run of the effect agent, the job behind POST /api/effects/:id/generate. */
export type AgentRun = {
  id: string;
  /** Tells an agent run apart from a generation job at GET /api/jobs/:id. */
  type: 'agent';
  projectId: string;
  effectId: string;
  /** The user's sentence from the change prompt; null: make the effect from its references. */
  task: string | null;
  state: AgentRunState;
  steps: AgentStep[];
  /** Model tokens plus the pictures and sounds made in this run, in USD. */
  costUsd: number;
  /** The run's cost ceiling (AGENT_LIMIT_USD_PER_RUN). */
  limitUsd: number;
  toolCalls: number;
  /** The version the run saved. */
  version: number | null;
  /** What the agent built and what it could not match, for the user. */
  note: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

/** What GET /api/jobs/:id/events sends, one server-sent event each. */
export type AgentEvent =
  | { type: 'snapshot'; run: AgentRun }
  | { type: 'step'; step: AgentStep }
  | { type: 'cost'; costUsd: number; toolCalls: number }
  /** The working graph changed (built, edited or rendered): the studio previews it. Not saved yet. */
  | { type: 'graph'; graph: unknown; reason: 'compose' | 'edit' | 'render' }
  | { type: 'end'; run: AgentRun };

/** POST /api/effects/:id/generate. Without a task the agent makes the effect from its description and references. */
export const generateEffectInput = z.strictObject({
  task: z.string().trim().min(3, 'Say in a few words what to change.').max(2000).optional(),
  /** Feedback on layers or the effect (spec 97a); without a task its request text becomes the task. */
  feedback: studioFeedback.optional(),
});
export type GenerateEffectInput = z.input<typeof generateEffectInput>;
