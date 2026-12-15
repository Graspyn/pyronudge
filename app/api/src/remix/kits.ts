// Element kits (plan workstream B): what an element brings to an effect beyond its colours. One file per composer
// element in effects/elements/<element>.json says which layers to add (parts), which textures and settings to swap,
// which ground mark it leaves, how its light sits on the ramp and which sound cues it wants. remix.ts applies them.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';

export const DEFAULT_ELEMENTS_DIR = resolve(import.meta.dirname, '../../../../effects/elements');

export const KIT_STYLES = ['realistic', 'stylized'] as const;
export type KitStyle = (typeof KIT_STYLES)[number];

/** A value that differs by style: `{ "realistic": a, "stylized": b }`, or the same for both. */
const styled = <T extends z.ZodType>(t: T) => z.union([t, z.strictObject({ realistic: t.nullable(), stylized: t.nullable() })]);

const params = z.record(z.string(), z.unknown());
const layer = params.refine((l) => typeof l.type === 'string', 'a layer needs a type');

/** Where an added layer sits: on the hit (the impact anchor) or on the ground under it. */
const PLACES = ['hit', 'ground'] as const;

/** What a layer shows, as the remix reads it from a graph (see `layerTags` in remix.ts). */
export const PART_TAGS = [
  'shards',
  'chunks',
  'mist',
  'puff',
  'flame',
  'embers',
  'ash',
  'arcs',
  'bolt',
  'glints',
  'flares',
  'rays',
  'runes',
  'wisps',
  'leaves',
  'petals',
  'spores',
  'droplets',
  'splats',
  'bubbles',
  'coins',
  'feathers',
  'haze',
  'ring',
] as const;
export type PartTag = (typeof PART_TAGS)[number];

const part = z.strictObject({
  /** A few words for the answer: "ice shards". */
  label: z.string().min(2),
  /** What it shows; a graph that already shows this keeps its own and the part is skipped. */
  tag: z.enum(PART_TAGS),
  place: z.enum(PLACES),
  /** The layer, without anchor and start_at (the remix sets them); null for a style that has no such part. */
  layer: styled(layer),
});

const swap = z.strictObject({
  /** What is swapped, for the answer: "dust to cold mist". */
  label: z.string().min(2),
  /** Regular expressions on texture names; a layer with a matching texture is swapped. */
  textures: z.array(z.string()).default([]),
  /** Layer types swapped whatever their textures (`smoke`, `debris`). */
  types: z.array(z.string()).default([]),
  /** The texture that takes the matched one's place (keeps the layer's other settings). */
  to: styled(z.string()).optional(),
  /** Settings to set on a swapped layer. */
  set: styled(params).optional(),
  /** Takes the layer out (crystals in a fire effect). */
  remove: z.boolean().default(false),
});

export const elementKitSchema = z.strictObject({
  format: z.literal('fxelementkit'),
  version: z.literal(1),
  element: z.string().min(1),
  /** The colour family it plays in (a composer element). */
  palette: z.string().min(1),
  title: z.string().min(1),
  /** Words of a request that name it (English and German): whole words, or word beginnings when they end in `*`. */
  words: z.array(z.string().min(2)).min(2),
  /**
   * Textures that belong to this element (regular expressions). Remixing into another element swaps them by kind:
   * a particle shape sheet to `replace.shape`, a flipbook to `replace.puff`, any other texture to `replace.single`.
   */
  signature: z.array(z.string()).default([]),
  /** Layer types that belong to it (crystals to frost): taken out when remixing into another element. */
  signature_types: z.array(z.string()).default([]),
  replace: z.strictObject({
    shape: styled(z.string()),
    puff: styled(z.string()),
    single: styled(z.string()),
  }),
  /** The ground mark: settings for a ground_mark layer and for a flat decal sprite (both include the texture). */
  mark: z.strictObject({
    ground_mark: styled(params),
    sprite: styled(params),
  }),
  /** Neutral textures and settings it changes (dust to mist, rocks to ice), in order. */
  swaps: z.array(swap).default([]),
  parts: z.record(z.string(), part),
  /** The light: where on the ramp its colour sits, and a flicker. */
  light: z.strictObject({ color_at: z.number().min(0).max(1).optional(), flicker: z.number().min(0).optional() }).default({}),
  /** Sound cue types (app/shared/src/sound.ts) it wants, the main one first, and its prompt words. */
  sound: z.strictObject({ cues: z.array(z.string()).min(1), words: z.string().min(2) }),
  /** The parts each direction adds, most important first (the budget drops from the end). */
  directions: z.strictObject({
    close: z.array(z.string()),
    bold: z.array(z.string()),
    other: z.strictObject({ label: z.string().min(2), parts: z.array(z.string()) }),
  }),
});
export type ElementKit = z.output<typeof elementKitSchema>;
export type KitPart = ElementKit['parts'][string];

/** Every kit of the folder, checked: a broken file is an error that names it. */
export function loadElementKits(dir: string = DEFAULT_ELEMENTS_DIR): Map<string, ElementKit> {
  const out = new Map<string, ElementKit>();
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    const where = `effects/elements/${f}`;
    const parsed = elementKitSchema.safeParse(JSON.parse(readFileSync(join(dir, f), 'utf8')));
    if (!parsed.success) throw new Error(`${where}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    const kit = parsed.data;
    if (`${kit.element}.json` !== f) throw new Error(`${where}: the element must be "${f.replace(/\.json$/, '')}"`);
    for (const name of [...kit.directions.close, ...kit.directions.bold, ...kit.directions.other.parts]) {
      if (!kit.parts[name]) throw new Error(`${where}: a direction names the part "${name}", which the kit does not have`);
    }
    out.set(kit.element, kit);
  }
  return out;
}

/** A styled value for one style (`null`: the style has none). Objects with exactly the two style keys are styled. */
export function forStyle<T>(value: T | { realistic: T | null; stylized: T | null }, style: KitStyle): T | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length === 2 && keys.includes('realistic') && keys.includes('stylized')) {
      return (value as { realistic: T | null; stylized: T | null })[style];
    }
  }
  return value as T;
}

/** The kit a request's words name, with the word; null when none does. */
export function kitInText(kits: Map<string, ElementKit>, text: string): { kit: ElementKit; from: string } | null {
  const t = text.toLowerCase();
  let best: { kit: ElementKit; from: string; at: number } | null = null;
  for (const kit of kits.values()) {
    for (const w of kit.words) {
      const prefix = w.endsWith('*');
      const plain = (prefix ? w.slice(0, -1) : w).replace(/[.+?^${}()|[\]\\]/g, '\\$&');
      const m = new RegExp(`(^|[^\\p{L}])(${plain}${prefix ? '\\p{L}*' : '(?!\\p{L})'})`, 'u').exec(t);
      if (m && (!best || m.index < best.at)) best = { kit, from: `"${m[2]}"`, at: m.index };
    }
  }
  return best ? { kit: best.kit, from: best.from } : null;
}
