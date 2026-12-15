import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// What the engine's composer can build today (effects/schema/composer.json). The planner may only pick from this.
const file = z.object({
  style_pack: z.string(),
  archetypes: z.record(z.string(), z.string()),
  elements: z.record(z.string(), z.string()),
  profile: z.object({
    weight: z.object({ min: z.number(), max: z.number() }),
    power: z.object({ min: z.number(), max: z.number() }),
    weapon: z.object({ choices: z.array(z.string()) }),
    size: z.object({ min: z.number(), max: z.number() }),
  }),
});

export type Catalogue = z.infer<typeof file>;

export const DEFAULT_CATALOGUE_PATH = fileURLToPath(new URL('../../../../effects/schema/composer.json', import.meta.url));

export function loadCatalogue(path = DEFAULT_CATALOGUE_PATH): Catalogue {
  return file.parse(JSON.parse(readFileSync(path, 'utf8')));
}

/** How well the catalogue covers what was asked. Shown to the user, so a weak match is not passed off as a good one. */
export const FITS = ['close', 'partial', 'poor'] as const;

/** The composer inputs for one effect, plus what the planner wants the user to know. */
export type Plan = {
  name: string;
  archetype: string;
  element: string;
  weight: number;
  power: number;
  weapon: string;
  size: number;
  seed: number;
  fit: (typeof FITS)[number];
  /** One or two sentences: what was built and what of the description it does not cover. */
  note: string;
  planner: 'model' | 'rules' | 'caller';
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Forces a plan into the catalogue: unknown names fall back, numbers are clamped. Returns what it had to change. */
export function fitPlan(cat: Catalogue, p: Plan): Plan {
  const archetype = p.archetype in cat.archetypes ? p.archetype : 'aoe_blast';
  const element = p.element in cat.elements ? p.element : 'team_blue';
  const changed = archetype !== p.archetype || element !== p.element;
  return {
    ...p,
    name: p.name.trim().slice(0, 120) || `${archetype} ${element}`,
    archetype,
    element,
    weight: Math.round(clamp(p.weight, cat.profile.weight.min, cat.profile.weight.max)),
    power: Math.round(clamp(p.power, cat.profile.power.min, cat.profile.power.max)),
    weapon: cat.profile.weapon.choices.includes(p.weapon) ? p.weapon : 'magic',
    size: Math.round(clamp(p.size, cat.profile.size.min, cat.profile.size.max) * 100) / 100,
    seed: Math.abs(Math.trunc(p.seed)) % 100000,
    fit: changed ? 'poor' : p.fit,
  };
}
