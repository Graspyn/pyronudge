// Recipes (spec 70): the layer stacks many effects need (effects/recipes/*.json), listed and added to an effect as a
// new version. The files are read once and checked with the zod schema; a broken file is a server error that names it.

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { applyRecipeInput, MAX_RECIPES, recipeLayers, recipeSchema, type EffectVersion, type Recipe } from '@fx/shared';
import { badRequest } from '../errors';
import { readStats } from '../knowledge/read';
import type { CurrentUser } from './context';
import type { effectTools } from './effects';
import { parseInput } from './input';

export const DEFAULT_RECIPES_DIR = resolve(import.meta.dirname, '../../../../effects/recipes');

/** Every recipe of a folder, checked; throws with the file name when one does not fit the schema. */
export function loadRecipes(dir = DEFAULT_RECIPES_DIR): Recipe[] {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  const recipes = files.map((f) => {
    const parsed = recipeSchema.safeParse(JSON.parse(readFileSync(join(dir, f), 'utf8')));
    if (!parsed.success) throw new Error(`effects/recipes/${f}: ${parsed.error.issues.map((i) => i.message).join('; ')}`);
    if (`${parsed.data.name}.json` !== f) throw new Error(`effects/recipes/${f}: the name must be the file name (${parsed.data.name})`);
    return parsed.data;
  });
  if (recipes.length > MAX_RECIPES) throw new Error(`effects/recipes holds ${recipes.length} recipes; at most ${MAX_RECIPES}.`);
  return recipes;
}

export function recipeTools(effects: ReturnType<typeof effectTools>, dir = DEFAULT_RECIPES_DIR, knowledgeDir?: string) {
  let cache: Recipe[] | null = null;
  const all = () => (cache ??= loadRecipes(dir));
  /**
   * How often effects with the recipe were kept (spec 94c, the knowledge pack's stats.json): retrieval lists the ones
   * people keep first. Recipes nobody has used yet keep their file order after them.
   */
  const kept = () => readStats(knowledgeDir).recipes;
  const keptText = (c: { kept: number; undone: number; rate: number } | undefined) =>
    c && c.kept + c.undone >= 3 ? `${Math.round(c.rate * 100)} % kept (${c.kept} kept, ${c.undone} undone)` : null;

  return {
    /** One recipe by name, whole (the in-app agent adds its layers to its working graph); undefined when unknown. */
    getRecipe(name: string): Recipe | undefined {
      return all().find((r) => r.name === name);
    },

    /** The recipes: name, what it looks like, when to use it, and its layers by type and start event. */
    listRecipes(_user: CurrentUser) {
      const stats = kept();
      const known = (r: Recipe) => {
        const c = stats[r.name];
        return c && c.kept + c.undone >= 3 ? c.rate : null;
      };
      return all()
        .map((r, i) => ({ r, i, rate: known(r) }))
        .sort((a, b) => (a.rate === null ? (b.rate === null ? a.i - b.i : 1) : b.rate === null ? -1 : b.rate - a.rate || a.i - b.i))
        .map(({ r }) => {
          const people = keptText(stats[r.name]);
          return {
            name: r.name,
            description: r.description,
            use: r.use,
            layers: r.layers.map((l) => `${l.type}${typeof l.start_at === 'string' ? ` @${l.start_at}${typeof l.start === 'number' && l.start ? `${l.start > 0 ? '+' : ''}${l.start}` : ''}` : ''}`),
            ...(people ? { kept: people } : {}),
          };
        });
    },

    /** Adds a recipe's layers to the latest version of an effect and saves a new version. */
    async applyRecipe(user: CurrentUser, input: { effectId: string } & Record<string, unknown>): Promise<{ version: EffectVersion; added: number[] }> {
      const { effectId, ...rest } = input;
      const o = parseInput(applyRecipeInput, rest);
      const recipe = all().find((r) => r.name === o.recipe);
      if (!recipe) throw badRequest(`Unknown recipe "${o.recipe}". Recipes: ${all().map((r) => r.name).join(', ')}.`);
      const before = (await effects.getVersion(user, { effectId, number: 'latest' })).graph as { layers: unknown[] };
      const at = o.at ?? before.layers.length;
      if (at > before.layers.length) throw badRequest(`at: the effect has ${before.layers.length} layers, so the last position is ${before.layers.length}.`);
      const layers = recipeLayers(recipe, o);
      const version = await effects.updateEffectLayers(user, {
        effectId,
        edits: layers.map((layer, i) => ({ op: 'add', layer, at: at + i })),
        note: `Recipe ${recipe.name}${o.anchor ? ` on ${o.anchor}` : ''}${o.event ? ` from ${o.event}` : ''}`,
      });
      return { version, added: layers.map((_, i) => at + i) };
    },
  };
}
