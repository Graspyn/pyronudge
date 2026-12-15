// Element presets of a style pack (spec 92a): for the anime look, each of the seven elements (fire, water, ice,
// lightning, wind, earth, nature) as data the agent reads: its palette, how it looks and moves, its vocabulary and ready
// layer fragments (effects/style-packs/anime-elements.json). get_effect_catalogue hands them out when the request or
// the effect is in that pack. Pure: no database.

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fxLayerSchema } from '@fx/shared';
import { z } from 'zod';

export const DEFAULT_ANIME_ELEMENTS_FILE = resolve(import.meta.dirname, '../../../../effects/style-packs/anime-elements.json');

export const elementPresetSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  palette: z.string().min(1),
  /** Words that name the element in a request (English and German). */
  words: z.array(z.string().min(1)).min(1),
  look: z.string().min(1),
  motion: z.string().min(1),
  vocabulary: z.record(z.string(), z.string()),
  /** Layers that carry the element, each with its job in two or three words. */
  fragments: z.array(z.strictObject({ job: z.string().min(1), layer: fxLayerSchema })).min(1),
});
export type ElementPreset = z.infer<typeof elementPresetSchema>;

const presetsFile = z.strictObject({
  format: z.literal('fx-element-presets'),
  version: z.literal(1),
  pack: z.string().min(1),
  about: z.string(),
  rules: z.array(z.string()),
  elements: z.array(elementPresetSchema).min(1),
});
export type ElementPresets = z.infer<typeof presetsFile>;

/** The presets of a file, checked; a missing file is null. */
export function loadElementPresets(file: string = DEFAULT_ANIME_ELEMENTS_FILE): ElementPresets | null {
  if (!existsSync(file)) return null;
  const parsed = presetsFile.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) throw new Error(`${file}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return parsed.data;
}

let cached: ElementPresets | null | undefined;
/** The bundled presets of a pack (only the anime pack has them), read once. */
export function elementPresets(pack: string | null | undefined): ElementPresets | null {
  if (pack !== 'anime') return null;
  if (cached === undefined) cached = loadElementPresets();
  return cached;
}

/** The element a request names (its first word hit), or null. */
export function elementInText(text: string, presets: ElementPresets): ElementPreset | null {
  const t = text.toLowerCase();
  return presets.elements.find((e) => e.words.some((w) => new RegExp(`\\b${w}`, 'u').test(t))) ?? null;
}
