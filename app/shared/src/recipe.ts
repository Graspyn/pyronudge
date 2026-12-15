import { z } from 'zod';
import { parseGraph } from './fxgraph';

// Recipes (spec 70): small stacks of layers that many effects need in the same form (the hit moment, a shock ring, a
// weapon trail, a charge-up), stored as graph fragments in effects/recipes/<name>.json and added to an effect with
// apply_recipe. Times count from an event (`start_at`, usually impact), so a recipe lands where the effect needs it.

const vec3 = z.tuple([z.number(), z.number(), z.number()]);

export const MAX_RECIPES = 8;

export const recipeSchema = z
  .strictObject({
    name: z.string().regex(/^[a-z][a-z0-9_]*$/, 'lower case letters, digits and _'),
    /** What it looks like, in one or two sentences. */
    description: z.string().min(10).max(400),
    /** When to use it. */
    use: z.string().min(10).max(300),
    /** The point the layers are built around; with an anchor the layers sit on the anchor instead. */
    origin: vec3.default([0, 0, 0]),
    layers: z.array(z.looseObject({ type: z.string().min(1) })).min(1).max(12),
  })
  .superRefine((r, ctx) => {
    const parsed = parseGraph({ format: 'fxgraph', version: '0.2', layers: r.layers });
    if (!parsed.ok) for (const issue of parsed.issues) ctx.addIssue({ code: 'custom', path: ['layers'], message: issue });
  });
export type Recipe = z.output<typeof recipeSchema>;

export const applyRecipeInput = z.strictObject({
  recipe: z.string().min(1).describe('A recipe name from list_recipes'),
  anchor: z
    .string()
    .optional()
    .describe('Put every layer on this anchor (weapon_tip, hand_r, chest, root, target:chest ...); the layers then sit on it instead of the recipe\'s own point'),
  event: z
    .string()
    .optional()
    .describe('The event the times count from instead of the recipe\'s (impact, windup, contact, release, target:contact ...)'),
  delay: z.number().min(-3).max(5).default(0).describe('Seconds added to every start'),
  size: z.number().min(0.3).max(3).default(1).describe('Multiplies sizes and radii'),
  offset: vec3.optional().describe('Moves every layer by this much, in metres (x, y up, z)'),
  at: z.number().int().min(0).optional().describe('Layer position to insert at; default at the end'),
});
export type ApplyRecipeInput = z.input<typeof applyRecipeInput>;

/** Parameters that hold a position: moved by `offset`, and made relative to the anchor. */
const POSITION_PARAMS = ['offset', 'origin', 'center'] as const;
/** Parameters that hold a size: multiplied by `size`. */
const SIZE_PARAMS = ['size_from', 'size_to', 'radius', 'width', 'head_size', 'trail_width', 'height'] as const;

const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** The recipe's layers as the options ask: anchor, event, delay, size and offset applied. */
export function recipeLayers(recipe: Recipe, o: z.output<typeof applyRecipeInput>): Record<string, unknown>[] {
  return recipe.layers.map((src) => {
    const l: Record<string, unknown> = structuredClone(src);
    for (const p of POSITION_PARAMS) {
      const v = l[p];
      if (!Array.isArray(v) || v.length !== 3) continue;
      const base = o.anchor ? (v as number[]).map((x, i) => x - recipe.origin[i]!) : (v as number[]);
      l[p] = base.map((x, i) => round3(x + (o.offset?.[i] ?? 0)));
    }
    // a ring of bolts is placed by `from`
    if (l.type === 'lightning2' && l.mode === 'ring' && Array.isArray(l.from)) {
      l.from = (l.from as number[]).map((x, i) => round3(x - (o.anchor ? recipe.origin[i]! : 0) + (o.offset?.[i] ?? 0)));
    }
    if (o.size !== 1) for (const p of SIZE_PARAMS) if (typeof l[p] === 'number') l[p] = round3((l[p] as number) * o.size);
    if (o.anchor && l.type !== 'hitflash' && l.type !== 'shake') l.anchor = o.anchor;
    if (o.event && typeof l.start_at === 'string') l.start_at = o.event;
    if (o.delay) l.start = round3((typeof l.start === 'number' ? l.start : 0) + o.delay);
    return l;
  });
}
