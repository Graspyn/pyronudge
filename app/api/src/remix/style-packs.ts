// Style packs (workstream E): looks beyond realistic and stylized-mobile. Each pack in effects/style-packs/packs.json is
// a grade, a palette, a shading ramp (how toon layers step and outline) and an outline rule (ink edges from the
// `stylize` screen pass), on top of one of the two base looks: the stylized meadow or the realistic dark set (the engine
// gives the realistic-based packs the same glow, dark set and lit figure, fx_look.gd REALISTIC_BASED). applyStylePack
// puts an effect into a pack; the pack exemplars are effects made that way and then worked by hand. Pure: no database.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BACKDROPS, type FxGraph } from '@fx/shared';
import { z } from 'zod';
import { elementPresets } from './element-presets';

export const DEFAULT_PACKS_FILE = resolve(import.meta.dirname, '../../../../effects/style-packs/packs.json');

const vec3 = z.tuple([z.number(), z.number(), z.number()]);
const params = z.record(z.string(), z.unknown());

export const stylePackSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  title: z.string().min(1),
  description: z.string().min(1),
  /** The look underneath: the stylized meadow or the realistic dark set. */
  base: z.enum(['stylized', 'realistic']),
  target: z.enum(['mobile', 'desktop']),
  backdrop: z.enum(BACKDROPS),
  /** The pack's own palette (an engine ramp, engine/fx/fx_library.gd). */
  palette: z.string().min(1),
  /** The pack's palette for an effect's palette (anime: fire -> anime_fire); one not listed takes `palette`. */
  palettes: z.record(z.string(), z.string().min(1)).optional(),
  /** Words that ask for the pack (regular expressions, whole words, English and German). */
  words: z.array(z.string().min(1)).min(1),
  /** The pack this one is a variant of (anime_manga of anime): when the words ask for both, the variant wins. */
  variant_of: z.string().optional(),
  grade: z.strictObject({ lift: vec3, gamma: vec3, gain: vec3, saturation: z.number(), contrast: z.number() }),
  /**
   * The shading ramp, on the layers that are already toon: `outline` (the rim width in alpha; at 0.03 and below the
   * whole shape reads as rim and goes dark), and for smoke `toon_steps` and `toon_outline`.
   */
  shading: z.strictObject({
    outline: z.number().min(0.04).optional(),
    toon_steps: z.number().int().optional(),
    toon_outline: z.number().optional(),
  }),
  /**
   * Cel shading (spec 92a, the material stack's `cel` group): put on mesh layers (material.cel), blob3d and smoke layers
   * that have none, so volumes read in hard tone steps with a rim light and a hot core.
   */
  cel: params.optional(),
  /** The outline rule: ink lines from the stylize pass (`edges` 0: none). */
  outline: params,
  /** The rest of the stylize pass: pixel, paint, levels, dither, grain, boil, scanlines, flicker, tint. */
  stylize: params,
  /** Impact frames of style `from` become this style (an ink frame turns into a flat screen under paint or dither). */
  impact_frame: z.strictObject({ from: z.string(), style: z.string(), frames: z.number().int().min(1), strength: z.number().optional() }).optional(),
  /** What the pack's exemplars add by hand (for the docs and the cards). */
  motifs: z.array(z.string()),
});
export type StylePack = z.infer<typeof stylePackSchema>;

const packsFile = z.strictObject({ format: z.literal('fx-style-packs'), version: z.literal(1), packs: z.array(stylePackSchema) });

/** The packs of the file, checked; a missing file is no packs. */
export function loadStylePacks(file: string = DEFAULT_PACKS_FILE): StylePack[] {
  if (!existsSync(file)) return [];
  const parsed = packsFile.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) throw new Error(`effects/style-packs/packs.json: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return parsed.data.packs;
}

let cached: StylePack[] | null = null;
/** The bundled packs, read once. */
export const stylePacks = () => (cached ??= loadStylePacks());

/** The pack a request's words ask for, with the word, or null. */
export function packInText(text: string, packs: StylePack[] = stylePacks()): { pack: StylePack; from: string } | null {
  const t = text.toLowerCase();
  const hits: { pack: StylePack; from: string }[] = [];
  for (const p of packs) {
    // longer words first, so "pixel art" is taken whole, not "pixel" with "art" left over
    for (const w of [...p.words].sort((a, b) => b.length - a.length)) {
      const m = new RegExp(`\\b(${w})\\b`, 'u').exec(t);
      if (m) {
        hits.push({ pack: p, from: `"${m[0]}"` });
        break;
      }
    }
  }
  // "a manga anime slash": the variant (anime_manga) over the pack it varies (anime); else the first pack in the file
  return hits.find((h) => h.pack.variant_of && hits.some((o) => o.pack.id === h.pack.variant_of)) ?? hits[0] ?? null;
}

/** The palettes of one pack: its own, the ones it maps element palettes to, and its element presets' (spec 92a). */
export function palettesOfPack(p: StylePack): string[] {
  return [...new Set([p.palette, ...Object.values(p.palettes ?? {}), ...(elementPresets(p.id)?.elements.map((e) => e.palette) ?? [])])];
}

/** Every palette a pack brings (its own and its element palettes): valid graph palettes next to the catalogue's. */
export function packPalettes(packs: StylePack[] = stylePacks()): string[] {
  return [...new Set(packs.flatMap(palettesOfPack))];
}

/** True when the style pack renders on the realistic look (realistic itself, or a pack built on it). */
export function isRealisticBased(stylePack: string | null | undefined, packs: StylePack[] = stylePacks()): boolean {
  const s = String(stylePack ?? '');
  if (s.startsWith('realistic')) return true;
  return packs.some((p) => p.id === s && p.base === 'realistic');
}

type Layer = Record<string, unknown> & { type: string };

/** The layers a pack sets for the whole effect: dropped first, so applying a pack twice is applying it once. */
const PACK_LAYERS = new Set(['grade', 'stylize']);
const PACK_FADE_OUT = 0.15;

/** Layers that take the pack's `cel` group, and where it goes on each. */
const CEL_ON: Record<string, (l: Layer, cel: Record<string, unknown>) => Layer> = {
  mesh: (l, cel) => {
    const m = (l.material ?? {}) as Record<string, unknown>;
    return m.cel ? l : { ...l, material: { ...m, cel: structuredClone(cel) } };
  },
  blob3d: (l, cel) => (l.cel && Object.keys(l.cel).length ? l : { ...l, cel: structuredClone(cel) }),
  smoke: (l, cel) => (l.cel && Object.keys(l.cel).length ? l : { ...l, cel: structuredClone(cel), ramp_lo: l.ramp_lo ?? 0.42, ramp_hi: l.ramp_hi ?? 0.82 }),
};

/** True when a stylize pass would do nothing (every part off): the pack then adds none. */
const stylizeIsEmpty = (o: Record<string, unknown>) => Object.entries(o).every(([k, v]) => (k === 'edge_threshold' || k === 'ink_from_palette' ? true : !v));

/**
 * The effect in a pack: style pack, target, the pack's palette (unless `palette` is given; a pack with element palettes
 * takes the one for the effect's palette), its backdrop, its shading ramp on the toon layers, its cel shading on the
 * volumes, and a grade and a stylize pass over the whole effect, last in the draw order (no stylize pass when every part
 * of it is off). The layers, timing and stage otherwise stay as they are.
 */
export function applyStylePack(graph: FxGraph, pack: StylePack, o: { palette?: string | undefined } = {}): FxGraph {
  const g = structuredClone(graph) as FxGraph;
  const length = Number(g.length ?? 2) || 2;
  const stage = { ...(g.stage ?? {}) } as Record<string, unknown>;
  if (pack.base === 'realistic' && pack.backdrop === 'dark') {
    // the dark set is the realistic look's default: leave the stage's backdrop out so it applies
    delete stage.backdrop;
    delete stage.ground;
  } else {
    stage.backdrop = pack.backdrop;
    stage.ground = pack.backdrop;
  }
  const layers = (g.layers as Layer[])
    .filter((l) => !PACK_LAYERS.has(l.type))
    .map((l) => {
      const f = pack.impact_frame;
      if (f && l.type === 'impact_frame' && (l.style ?? 'flash') === f.from) return { ...l, style: f.style, frames: f.frames, ...(f.strength !== undefined ? { strength: f.strength } : {}) };
      if (pack.cel && CEL_ON[l.type]) l = CEL_ON[l.type]!(l, pack.cel);
      if (l.toon !== true) return l;
      const s = pack.shading;
      const out: Layer = { ...l };
      if (s.outline !== undefined) out.outline = s.outline;
      if (l.type === 'smoke') {
        if (s.toon_steps !== undefined) out.toon_steps = s.toon_steps;
        if (s.toon_outline !== undefined) out.toon_outline = s.toon_outline;
      }
      return out;
    });
  // the look holds over the effect and eases off over its last 15 %, so the picture does not pop back on the last frame
  layers.push({ type: 'grade', ...structuredClone(pack.grade), amount: 1, fade_in: 0, fade_out: PACK_FADE_OUT, start: 0, life: length });
  const stylize = { ...structuredClone(pack.outline), ...structuredClone(pack.stylize) };
  if (!stylizeIsEmpty(stylize)) layers.push({ type: 'stylize', ...stylize, amount: 1, fade_in: 0, fade_out: PACK_FADE_OUT, start: 0, life: length });
  const own = String(g.palette ?? '');
  return {
    ...g,
    style_pack: pack.id,
    target: pack.target,
    palette: o.palette ? (pack.palettes?.[o.palette] ?? o.palette) : (pack.palettes?.[own] ?? (Object.values(pack.palettes ?? {}).includes(own) ? own : pack.palette)),
    stage: stage as FxGraph['stage'],
    layers: layers as FxGraph['layers'],
  };
}
