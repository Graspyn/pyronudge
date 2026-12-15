// The bar of each look (spec 92e): a rubric per style family that the critic and the judge score an effect by, from the
// looks of spec 92 (anime, semi-real, stylized), described as looks and never by any other work's name.
//
// Six criteria per look: shape language, palette, timing, density, readability from the look's main camera, and the
// perf budget. Each criterion is a few measured parts, every part 0 to 1 with one sentence on what to change; a
// criterion is the mean of its parts pulled towards the weakest one, on a 0 to 10 scale, and the effect's bar score is
// the weighted geometric mean of the six (one weak criterion is not bought back by the others).
// What is measured:
// - the graph (which layers and fields it uses: the look's vocabulary, the materials, the bouncy envelope, ...),
// - the timing facts of the critic's probe (three-quarter camera, every frame, against the bare stage),
// - the screen of the look's main camera (a small probe against the bare stage: coverage, contrast, colour),
// - the perf report of measure_perf.
// Every input but the graph is optional; a criterion without its measurements says so and is left out of the mean.
// The weights per look start from DEFAULT_BAR_WEIGHTS; the owner's picks on the rating page fit them (calibrateBar).

import sharp from 'sharp';
import type { FxGraph } from '@fx/shared';
import { perfStyleOf, type PerfReport, type PerfStyle } from './perf';
import type { TimingFacts } from './timing';
import { isShower, PIXEL_DIFF } from './timing';
import type { ViewName } from './render';

/** The three looks of spec 92: the same families as the perf budgets (anime_manga is the anime family). */
export const LOOKS = ['anime', 'semi_real', 'stylized'] as const;
export type Look = PerfStyle;
export const lookOf = (stylePack: unknown): Look => perfStyleOf(stylePack);

export const CRITERIA = ['shape', 'palette', 'timing', 'density', 'readability', 'perf'] as const;
export type Criterion = (typeof CRITERIA)[number];

export const CRITERION_LABELS: Record<Criterion, string> = {
  shape: 'shape language',
  palette: 'palette',
  timing: 'timing',
  density: 'density',
  readability: 'readability from the main camera',
  perf: 'perf budget',
};

/**
 * The camera each look is judged from first (its game's camera), and the second one every check also looks from.
 * Semi-real reads from the high isometric camera; the stylized mobile look from the high game camera, where the
 * figures are small; the anime look from the close three-quarter camera of an action game.
 */
export const MAIN_VIEW: Record<Look, ViewName> = { anime: 'three_quarter', semi_real: 'iso', stylized: 'game' };
export const SECOND_VIEW: Record<Look, ViewName> = { anime: 'side', semi_real: 'side', stylized: 'three_quarter' };

/** The looks in words (spec 92), for the playbook, check_bar and the report. */
export const LOOK_TEXT: Record<Look, { title: string; bar: string; criteria: Record<Criterion, string> }> = {
  anime: {
    title: 'Anime: a polished cel-shaded fantasy action game',
    bar: 'Clean, elegant, flowing shapes with a white-hot core grading into one saturated element colour; a crisp hit with a short hold, then a slower, graceful dissipation.',
    criteria: {
      shape: 'Crescent slashes, petals, feathers, crystal shards, glyph circles, thin arcs and star glints; volumes in 2 or 3 hard tone steps with a soft rim. Big readable silhouettes with fine detail at the edges. No comic speed lines or inked starbursts (those are the manga variant).',
      palette: 'A white-hot core that grades into a saturated elemental colour (one element family per effect); soft bloom on cores only, never a washed-out screen.',
      timing: 'Quick anticipation, a crisp impact with 1 to 3 hold frames, then a graceful, slower dissipation: ribbons fade, sparkles linger.',
      density: 'Medium: a clear core, a body and fine sparkle detail that lingers; elegant curves, not explosions of noise.',
      readability: 'Reads from the close three-quarter camera: a big clear silhouette, no screen-filling flood.',
      perf: 'Medium budget: one hero effect at a time.',
    },
  },
  semi_real: {
    title: 'Semi-real: a dark isometric action RPG',
    bar: 'Dense, gritty and lit: simulated fire and smoke, lit debris, motion-blurred sparks, glowing ground cracks, embers, heat distortion and dust; dark desaturated grounds with saturated accents.',
    criteria: {
      shape: 'Many layers of grit: lit simulated flipbooks, lit debris chunks, motion-blurred sparks, ground decals with glowing cracks, embers, heat distortion and dust. Panning, erosion and dissolve on materials; nothing toon-outlined.',
      palette: 'Dark and desaturated grounds and smoke with saturated accents (molten orange, toxic green, cold blue, blood red, chaos purple); no burnt-out white.',
      timing: 'A hard impact, then a long tail: smoke rolls on, embers and marks cool down.',
      density: 'Dense: many layers and many small pieces, cheap ones (GPU particles), so many effects can play at once.',
      readability: 'Reads from the high isometric camera first, then holds up from the side.',
      perf: 'Low per effect: dense GPU particles are fine, CPU pieces and fill are not.',
    },
  },
  stylized: {
    title: 'Stylized: a bright mobile strategy game',
    bar: 'Chunky 3D shapes (puffy toon smoke, chunky rocks, coins and stars) in bright saturated colour under a soft warm key light; bouncy, playful timing; few, large pieces.',
    criteria: {
      shape: 'Chunky 3D shapes: puffy toon smoke balls with a stepped ramp and outline, chunky rocks, wood, coins and stars; big soft gradients. Not flat 2D starbursts and rings on their own.',
      palette: 'Bright and saturated, a soft warm key light; readable at small size on a phone; never muddy or dark.',
      timing: 'Bouncy squash and stretch, overshoot, pops; snappy and playful, then it settles.',
      density: 'Few, large particles and few layers.',
      readability: 'Reads from the high game camera where the figures are small: a clear, big enough shape.',
      perf: 'Strict: a mid phone, few draw calls.',
    },
  },
};

/** The weight of each criterion in the bar score, per look (they sum to 1); the owner's picks refit them. */
export const DEFAULT_BAR_WEIGHTS: Record<Look, Record<Criterion, number>> = {
  anime: { shape: 0.22, palette: 0.18, timing: 0.2, density: 0.1, readability: 0.15, perf: 0.15 },
  semi_real: { shape: 0.22, palette: 0.15, timing: 0.15, density: 0.18, readability: 0.15, perf: 0.15 },
  stylized: { shape: 0.2, palette: 0.15, timing: 0.2, density: 0.1, readability: 0.15, perf: 0.2 },
};

/** At the bar: a score of this or more with no criterion under BAR_FLOOR. Near: NEAR_BAR or more. */
export const AT_BAR = 7.5;
export const NEAR_BAR = 6;
export const BAR_FLOOR = 5;
/** A criterion under this fails: finish holds the effect back once, and the effect is below the bar (spec 95b). */
export const BAR_FAIL = 4;
/** The most the shape criterion scores when the stream or the column the name asks for has no body (spec 95b). */
export const BODY_CAP = 3;
/** The most the shape criterion scores when a body does not read as its material, or a prop does not do its action on
 * screen (spec 96a): just under the floor, so the effect is near the bar at best, however well the rest is made (the eye
 * put every semi-real 95c rerun whose stream read as a ribbon, column as glow or fire as dust near, not at). */
export const MATERIAL_CAP = 4.9;

// ------------------------------------------------------------------------------------------------ the graph

/** What the graph is built from, as far as the rubric cares. */
export type GraphFeatures = {
  stylePack: string;
  /** Layers that draw (not shake, grade, stylize). */
  visual: number;
  kinds: Record<string, number>;
  /** Anime vocabulary: slash, glint, glyph, petal/leaf/feather sprites, cel volumes, cel flipbooks, sharp lightning. */
  animeVocab: string[];
  /** Manga markers: speed lines, ink bursts, flat comic starbursts, inked impact frames, the stylize pass. */
  manga: string[];
  /** Flat 2D starburst and ring cards. */
  flatBursts: number;
  /** Flares whose light streak runs past the effect (longer than WIDE_STREAK m or 2.5 x the flash): the thin
   * lens line across the whole screen that reads cheap (spec 93a). */
  wideFlares: number;
  /** Semi-real grit families present. */
  grit: string[];
  /** Toon markers (puffs, toon debris, outlines, cel): out of place in the semi-real look. */
  toon: string[];
  /** Chunky 3D volumes: puffs, toon or lit debris, meshes, blobs, crystals. */
  chunky: string[];
  /** No single hit by design (spec 93d): a role that swells or hangs (buff, aura), or a shower of staggered landings. */
  swells: boolean;
  /** Layers with the bouncy envelope or their own pops and squashes. */
  bouncy: number;
  /** Small detail pieces: glints, sparks, embers, spark fields, crystals, petals. */
  detail: number;
  /** Sparks or spark fields on the GPU. */
  gpu: number;
  /** Sum of the counts of the particle-like layers (a rough piece count when perf is not measured). */
  pieces: number;
  /** Impact frames that take over the whole screen: inked, inverted, chroma or burst frames, and strong flashes
   * (strength over SUBTLE_FLASH or longer than one frame). A manga device: wrong in the stylized look (spec 93d). */
  screenFrames: string[];
  /** A hit stop or a slash hold: the hold frames of the anime hit. */
  holdFrames: boolean;
  outline: boolean;
  /** What the effect's name asks for that needs a body (spec 95b): a stream of liquid or a column of fire or light, and
   * whether the graph has one (a lit tube, a water body; a tall mesh or sweep with moving fire noise, a column flipbook). */
  body: { asked: 'stream' | 'column' | null; has: boolean; found: string[] };
  /** Flat cards that can stand up as a wall from the side (spec 95b): a ribbon or blade laid along the ground in its
   * curve's own frame, a trail in a fixed plane, an upright quad or disc, each without the edge-on fade. */
  walls: string[];
  /** Props built with make_mesh (mesh layers on an asset:<id> glb) that do not read as props (spec 95b): a lid or a door
   * swapped between two posed layers instead of swinging on a hinge, a prop in the palette's dark tones instead of its
   * own material colour. Empty without props. */
  props: { meshes: number; issues: string[] };
  /** Whether the bodies the name asks for read as their material (spec 96a): a stream as wet liquid (the liquid
   * material), a fire column with flame tongues licking up it (the flame material), fire on the ground as fire rather
   * than dust (lit fire sheets that burn: smoke `fire`, a strong sheet_glow). 0 to 1 each. */
  materials: { body: string; material: string; reads: number; value: string }[];
  /** A prop that does not do its action on screen (spec 96a): a chest that spills before its lid is open, a bomb that
   * slides instead of rolling. */
  acts: string[];
  /** The named bodies the brief asks for (arrows, bomb, glove, rocket, chest; spec 96a), whose size at the main camera
   * check_bar measures. */
  named: NamedBody[];
};

/** A named body's own size at the main camera (spec 96a): its peak coverage alone, against the bare stage. */
export type BodySize = { body: string; coverage: number; view: ViewName };

/** A body the brief names, and the layers (indices into the graph's layers) that draw it. */
export type NamedBody = { body: string; layers: number[] };

// ------------------------------------------------------------------------------------------------ bodies (spec 95b)

const STREAM_RE = /\b(streams?|siphon\w*|drain\w*|pour\w*|gush\w*|torrents?|jets?|spouts?|spray(s|ing)?|flows?|rivers?)\b|drawn out/i;
const LIQUID_RE = /\b(blood\w*|water|acid\w*|lava|magma|venom\w*|ichor|liquid|ooze|slime|poison|honey|oil|bile)\b|\bsiphon|\bdrain/i;
const COLUMN_RE = /\b(pillars?|columns?|towers? of|spires? of|geysers?|erupts? upward)\b/i;
const BLAZE_RE = /\b(fire|flames?|flaming|blaze|inferno|holy|light|radiant|lava|magma|plasma|sun\w*|divine)\b/i;

/** What the name (and tags) of an effect asks for that needs a body: a stream of liquid, a column of fire or light. */
export function bodyAsked(graph: FxGraph, text?: string): 'stream' | 'column' | null {
  const words = [graph.name, (graph as { description?: unknown }).description, text].filter((x): x is string => typeof x === 'string').join(' ');
  if (!words) return null;
  if (COLUMN_RE.test(words) && BLAZE_RE.test(words)) return 'column';
  if (STREAM_RE.test(words) && LIQUID_RE.test(words)) return 'stream';
  return null;
}

const sizeY = (v: unknown) => (Array.isArray(v) ? num(v[1]) : typeof v === 'number' ? v : 1);
const moving = (m: unknown): boolean => {
  if (!m || typeof m !== 'object') return false;
  const g = m as Record<string, Record<string, unknown> | undefined>;
  const nz = (v: unknown) => Array.isArray(v) && v.some((x) => num(x) !== 0);
  return nz(g.base?.scroll) || (num(g.distort?.amount) > 0 && nz(g.distort?.scroll)) || num(g.erode?.amount) > 0 || Boolean((g as { keys?: unknown }).keys);
};
const nearGround = (p: unknown) =>
  (Array.isArray(p) && num(p[1]) < 0.35) || (typeof p === 'string' && /ground|foot/.test(p)) || (!!p && typeof p === 'object' && /ground|foot/.test(String((p as { anchor?: unknown }).anchor ?? '')));

/** The layers that make the body the name asks for. */
function bodyLayers(layers: Record<string, unknown>[], asked: 'stream' | 'column'): string[] {
  const out: string[] = [];
  for (const l of layers) {
    const type = String(l.type);
    const tex = texturesOf(l).map((t) => t.toLowerCase());
    if (asked === 'stream') {
      // a solid tube lit by the stage (wet volume), or a water body; a flat unshaded ribbon is not one
      if ((type === 'sweep' || type === 'tendril') && (l.shading ?? 'lit') === 'lit' && num(l.width ?? 0.12) >= 0.05) out.push(`${type} (lit, ${num(l.width ?? 0.12)} m)`);
      if (type === 'water') out.push('water');
    } else {
      // a tall shape with fire noise moving through it, a lathe sweep with it, or a column flipbook
      const tall = ['cylinder', 'cone', 'tornado', 'beam'].includes(String(l.shape ?? 'crescent')) || typeof l.glb === 'string';
      if (type === 'mesh' && tall && sizeY(l.size) >= 1.2 && moving(l.material)) out.push(`mesh ${String(l.shape ?? l.glb)}`);
      if (type === 'sweep' && num(l.width ?? 0.12) >= 0.15 && moving(l.material)) out.push('sweep column');
      if ((type === 'sprite' || type === 'smoke') && tex.some((t) => /fire_column|pillar/.test(t))) out.push('column flipbook');
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ materials that read (spec 96a)

/** Fire that should burn on the ground: a fiery landing, a meteor, lava along a fissure. */
const FIRE_GROUND_RE = /\b(lava|magma|molten|fissures?|meteors?|fiery|burning (rocks?|ground|pool|stones?)|lands? in flames|fire (rains?|falls?|pours?))\b/i;
const groupOf = (l: Record<string, unknown>, g: string) => {
  const m = l.material as Record<string, Record<string, unknown> | undefined> | undefined;
  return m && typeof m === 'object' ? m[g] : undefined;
};
const FIRE_SHEET = /^lib_lit_(fire_loop|fire_burst|explosion)$/;

/** How far the bodies the name asks for read as their material: 1 reads, below 0.5 does not (spec 96a). */
function materialReads(layers: Record<string, unknown>[], asked: 'stream' | 'column' | null, look: Look, words: string): GraphFeatures['materials'] {
  const out: GraphFeatures['materials'] = [];
  if (asked === 'stream') {
    const wet = layers.filter((l) => (l.type === 'sweep' || l.type === 'tendril') && (l.shading ?? 'lit') === 'lit' && num(groupOf(l, 'liquid')?.amount) > 0);
    const water = layers.some((l) => l.type === 'water');
    out.push({ body: 'the stream', material: 'wet liquid', reads: wet.length || water ? 1 : 0.3,
      value: wet.length ? 'lit sweep with the liquid material' : water ? 'water layer' : 'a plain lit tube (reads as a ribbon)' });
  }
  if (asked === 'column') {
    const tongues = layers.filter((l) => (l.type === 'mesh' || l.type === 'sweep') && num(groupOf(l, 'flame')?.amount) > 0);
    out.push({ body: 'the column', material: 'fire', reads: tongues.length ? 1 : 0.35,
      value: tongues.length ? `${tongues.length} layers with flame tongues` : 'glow without flame tongues' });
  }
  if (look === 'semi_real' && FIRE_GROUND_RE.test(words)) {
    const sheets = layers.filter((l) => l.type === 'smoke' && typeof l.texture === 'string' && FIRE_SHEET.test(l.texture));
    const burning = sheets.filter((l) => num(l.fire) >= 0.5 && num(l.sheet_glow) >= 2.5);
    const strong = sheets.filter((l) => num(l.sheet_glow) >= 2.5);
    const loops = burning.filter((l) => l.texture === 'lib_lit_fire_loop');
    const reads = loops.length ? 1 : burning.length ? 0.7 : strong.length ? 0.45 : sheets.length ? 0.3 : 0.2;
    out.push({ body: 'the fire on the ground', material: 'fire', reads,
      value: loops.length ? 'fire_loop flames that keep burning' : burning.length ? 'burning fire sheets, none that keeps burning' : strong.length ? 'glowing fire sheets lit like smoke' : sheets.length ? 'faint fire sheets (they read as dust)' : 'no fire sheets' });
  }
  return out;
}

const CHEST_RE = /\b(chest|crate|box|truhe|kiste)\b/i;
const ROLL_RE = /\b(rolls?|rolling|rollt)\b/i;
const SPILL_TYPES = new Set(['debris', 'sparks', 'spark_field', 'puff', 'smoke', 'blobs']);

/** The share of the life at which a rotate_keys swing reaches its largest turn. */
function swingEnd(keys: unknown[]): number | null {
  let best = 0;
  let at: number | null = null;
  for (const k of keys) {
    if (!Array.isArray(k) || k.length < 2 || !Array.isArray(k[1])) continue;
    const deg = Math.max(...(k[1] as unknown[]).map((x) => Math.abs(num(x))));
    if (deg > best + 1e-6) {
      best = deg;
      at = num(k[0]);
    }
  }
  return best >= 45 ? at : null;
}

/** Props that do not do their action on screen (spec 96a). */
function propActs(layers: Record<string, unknown>[], words: string): string[] {
  const out: string[] = [];
  if (CHEST_RE.test(words)) {
    const meshes = layers.filter((l) => l.type === 'mesh' && typeof l.glb === 'string');
    if (meshes.length) {
      const lids = meshes.filter((l) => Array.isArray(l.rotate_keys) && l.rotate_keys.length);
      const open = lids.map((l) => {
        const e = swingEnd(l.rotate_keys as unknown[]);
        return e === null ? null : num(l.start) + e * (typeof l.life === 'number' ? l.life : 1);
      }).filter((x): x is number => x !== null);
      if (!open.length) out.push('the lid never swings open');
      else {
        const opened = Math.min(...open);
        const spill = layers.filter((l) => SPILL_TYPES.has(String(l.type)) && num(l.start) > 0).map((l) => num(l.start));
        const first = spill.length ? Math.min(...spill) : null;
        if (first !== null && first < opened + 0.05) out.push(`the spill starts at ${first.toFixed(2)} s, before the lid is open at ${opened.toFixed(2)} s`);
      }
    }
  }
  if (ROLL_RE.test(words)) {
    const spins = (l: Record<string, unknown>) =>
      (Array.isArray(l.spin) && (l.spin as unknown[]).some((x) => Math.abs(num(x)) > 0)) || (Array.isArray(l.rotate_keys) && l.rotate_keys.length > 1) || num(l.body_spin) !== 0 || num(l.roll) !== 0;
    const movers = layers.filter((l) => l.type === 'projectile' || ((l.type === 'instances' || l.type === 'mesh') && (Array.isArray(l.curves) || Boolean(l.scatter_center) || Array.isArray(l.move_keys))));
    if (movers.length && !movers.some((l) => l.type === 'projectile' || spins(l))) out.push('the body slides instead of rolling (no spin as it travels)');
  }
  return out;
}

/** The named bodies of spec 96a and the words that ask for them. */
export const NAMED_BODIES: { body: string; words: RegExp; match: RegExp }[] = [
  { body: 'arrows', words: /\b(arrows?|volley|bolts? rain)\b/i, match: /arrow|bolt/i },
  { body: 'bomb', words: /\b(bombs?|grenades?)\b/i, match: /bomb|grenade|ball/i },
  { body: 'glove', words: /\b(gloves?|fist|boxing)\b/i, match: /glove|fist/i },
  { body: 'rocket', words: /\b(rockets?|fireworks?)\b/i, match: /rocket|firework/i },
  { body: 'chest', words: /\b(chest|crate|treasure box)\b/i, match: /chest|crate|lid|box/i },
];

/** The layers that draw the bodies the brief names (spec 96a): by their id or asset name, else the props of their kind
 * (a projectile for a bomb or rocket, make_mesh props and instances for the rest). */
export function namedBodies(layers: Record<string, unknown>[], words: string): NamedBody[] {
  const out: NamedBody[] = [];
  for (const nb of NAMED_BODIES) {
    if (!nb.words.test(words)) continue;
    const named = layers.map((l, i) => [l, i] as const).filter(([l]) => nb.match.test(`${String(l.id ?? '')} ${String(l.glb ?? '')} ${texturesOf(l).join(' ')}`));
    const props = layers.map((l, i) => [l, i] as const).filter(([l]) =>
      (typeof l.glb === 'string' && (l.type === 'mesh' || l.type === 'instances')) || (l.type === 'projectile' && /bomb|rocket|arrows/.test(nb.body)));
    const pick = named.length ? named : props;
    if (pick.length) out.push({ body: nb.body, layers: pick.map(([, i]) => i) });
  }
  return out;
}

/** Props from make_mesh that do not read as props (spec 95b). */
function propIssues(layers: Record<string, unknown>[]): { meshes: number; issues: string[] } {
  const props = layers.filter((l) => l.type === 'mesh' && typeof l.glb === 'string' && l.glb.startsWith('asset:'));
  const issues: string[] = [];
  const byGlb = new Map<string, Record<string, unknown>[]>();
  for (const l of props) byGlb.set(String(l.glb), [...(byGlb.get(String(l.glb)) ?? []), l]);
  for (const ls of byGlb.values()) {
    const poses = new Set(ls.map((l) => JSON.stringify(l.rotate_deg ?? [0, 0, 0])));
    if (ls.length > 1 && poses.size > 1 && !ls.some((l) => Array.isArray(l.rotate_keys) && l.rotate_keys.length)) {
      issues.push('a part swapped between two poses (it snaps instead of swinging on a hinge)');
      break;
    }
  }
  const tinted = (l: Record<string, unknown>) => num((l.material as { tint?: { amount?: unknown } } | undefined)?.tint?.amount) > 0;
  if (props.some((l) => !tinted(l) && num(l.ramp_hi ?? 1) <= 0.35)) issues.push('coloured by the dark end of the palette, not its own material');
  return { meshes: props.length, issues };
}

/** Flat cards that stand up as a wall from the side, without the edge-on fade (spec 95b). */
function wallCards(layers: Record<string, unknown>[]): string[] {
  const out: string[] = [];
  const faded = (l: Record<string, unknown>) => {
    const m = l.material as { view?: { fade?: unknown } } | undefined;
    return num(m?.view?.fade) > 0;
  };
  for (const l of layers) {
    const type = String(l.type);
    if (faded(l)) continue;
    if (type === 'sweep' && ['ribbon', 'blade'].includes(String(l.profile ?? 'circle')) && (l.face ?? 'curve') === 'curve') {
      const curves = Array.isArray(l.curves) ? (l.curves as Record<string, unknown>[]) : [];
      const onGround = curves.some((c) => {
        const pts = Array.isArray(c.points) ? c.points : [c.from, c.to];
        return pts.length > 0 && pts.every((p) => p !== undefined && nearGround(p));
      });
      if (onGround) out.push(`${String(l.profile)} sweep along the ground`);
    }
    if (type === 'trail' && l.facing === 'plane') out.push('trail in a fixed plane');
    if (type === 'mesh' && ['quad', 'disc'].includes(String(l.shape)) && (l.face ?? 'none') === 'none' && !l.aim) {
      const r = Array.isArray(l.rotate_deg) ? (l.rotate_deg as unknown[]).map(num) : [0, 0, 0];
      // the quad and the disc stand upright unless tilted flat (about X) or turned to the camera
      if (Math.abs(Math.abs(r[0]!) - 90) > 20 && Math.max(num(Array.isArray(l.size) ? l.size[0] : l.size ?? 1), num(Array.isArray(l.size) ? l.size[1] : l.size ?? 1)) >= 0.6)
        out.push(`upright ${String(l.shape)}`);
    }
  }
  return out;
}

const NOT_VISUAL = new Set(['shake', 'grade', 'stylize']);
/** The strongest one-frame impact flash that still reads as a lift of the scene, not a white or inverted screen. */
export const SUBTLE_FLASH = 0.4;
/** The longest light streak of a flare that stays on the effect from the looks' main cameras (m). */
export const WIDE_STREAK = 3;
const PARTICLE_KINDS = new Set(['sparks', 'spark_field', 'embers', 'glint', 'crystals', 'debris', 'puff', 'smoke', 'blobs']);
const BOUNCY_EASES = new Set(['back', 'elastic', 'bounce', 'pop']);

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const texturesOf = (l: Record<string, unknown>): string[] =>
  [...(Array.isArray(l.textures) ? l.textures : []), l.texture, l.streak_tex].filter((t): t is string => typeof t === 'string');

function celSteps(l: Record<string, unknown>): number {
  const own = l.cel && typeof l.cel === 'object' ? num((l.cel as Record<string, unknown>).steps) : 0;
  const mat = l.material && typeof l.material === 'object' ? (l.material as Record<string, unknown>).cel : null;
  return Math.max(own, mat && typeof mat === 'object' ? num((mat as Record<string, unknown>).steps) : 0);
}

export function graphFeatures(graph: FxGraph, text?: string): GraphFeatures {
  const layers = graph.layers as Record<string, unknown>[];
  const asked = bodyAsked(graph, text);
  const words = [graph.name, (graph as { description?: unknown }).description, text].filter((x): x is string => typeof x === 'string').join(' ');
  const found = asked ? bodyLayers(layers, asked) : [];
  const kinds: Record<string, number> = {};
  const vocab = new Set<string>();
  const manga = new Set<string>();
  const grit = new Set<string>();
  const toon = new Set<string>();
  const chunky = new Set<string>();
  let flatBursts = 0;
  let wideFlares = 0;
  let bouncy = 0;
  let detail = 0;
  let gpu = 0;
  let pieces = 0;
  let holdFrames = false;
  let outline = false;
  const screenFrames: string[] = [];
  for (const l of layers) {
    const type = String(l.type);
    kinds[type] = (kinds[type] ?? 0) + 1;
    const tex = texturesOf(l).map((t) => t.toLowerCase());
    const has = (re: RegExp) => tex.some((t) => re.test(t));
    const cel = celSteps(l);
    // anime vocabulary
    if (type === 'slash') vocab.add('crescent slash');
    if (type === 'glint') vocab.add('star glints');
    if (type === 'glyph' || has(/glyph|pt_circle|rune_circle/)) vocab.add('glyph circle');
    if (has(/petal|leaf|feather/)) vocab.add('petals or feathers');
    if (type === 'crystals' || has(/anime_shard/)) vocab.add('crystal shards');
    if (cel >= 2) vocab.add('cel volumes');
    // the hand-drawn cel flipbooks (spec 93b): fire, water, wind, smoke, electric bursts in flat hard tones
    if ((type === 'sprite' || type === 'smoke') && has(/^lib_cel_/)) vocab.add('cel flipbooks');
    if (type === 'lightning2') vocab.add('sharp arcs');
    if (type === 'sweep' || type === 'tendril') vocab.add('flowing ribbons');
    // manga markers
    if (has(/speed_lines|speedline/)) manga.add('speed lines');
    if (has(/ink_burst|ink_splat/)) manga.add('ink bursts');
    if (type === 'impact_frame' && l.style === 'ink') manga.add('inked impact frame');
    if (type === 'impact_frame') {
      const style = typeof l.style === 'string' ? l.style : 'flash';
      const strength = typeof l.strength === 'number' ? l.strength : 1;
      const frames = typeof l.frames === 'number' ? l.frames : 2;
      if (['ink', 'invert', 'chroma', 'burst'].includes(style)) screenFrames.push(`${style} impact frame`);
      else if (style === 'flash' && (strength > SUBTLE_FLASH + 1e-6 || frames > 1)) screenFrames.push(`full-screen flash (strength ${strength}, ${frames} frames)`);
    }
    if (type === 'stylize') manga.add('posterize/ink pass');
    if (has(/^impact[0-3]$|starburst|comic/)) manga.add('comic starburst');
    // flat cards: 2D starbursts and rings
    if (type === 'sprite' && has(/^impact[0-3]$|starburst|^ring|ring_ck|shock_ck|^star/)) flatBursts += 1;
    if (type === 'flare' && num(l.streak) > Math.min(WIDE_STREAK, 2.5 * (typeof l.size === 'number' ? l.size : 1.6)) + 1e-6) wideFlares += 1;
    // semi-real grit
    if (type === 'smoke' && (num(l.six_way) > 0 || has(/lib_lit_/))) grit.add('lit smoke');
    if ((type === 'smoke' || type === 'sprite') && (num(l.motion) > 0 || has(/lib_lit_|sim_|_sim|flip/))) grit.add('simulated flipbook');
    if (type === 'ground_mark') grit.add('ground decal');
    if (type === 'debris' && (typeof l.chunk === 'string' || typeof l.glb === 'string') && !l.toon) grit.add('lit debris');
    if ((type === 'sparks' && num(l.stretch) > 0) || type === 'spark_field') grit.add('motion-blurred sparks');
    if (type === 'embers') grit.add('embers');
    if (type === 'distort') grit.add('heat distortion');
    if (type === 'light') grit.add('dynamic light');
    if ((type === 'smoke' || type === 'sprite') && has(/dust/)) grit.add('dust');
    if (type === 'shader' || (l.material && typeof l.material === 'object' && ('erode' in (l.material as object) || 'pan' in (l.material as object)))) grit.add('material motion');
    // toon markers
    if (type === 'puff') toon.add('toon puffs');
    if (type === 'debris' && l.toon) toon.add('toon debris');
    if (cel >= 2) toon.add('cel shading');
    if (num(l.outline) > 0 || num(l.outline_width) > 0) toon.add('outlines');
    if (type === 'stylize') toon.add('stylize pass');
    // chunky volumes
    if (type === 'puff') chunky.add('toon puffs');
    // a smoke layer playing a toon flipbook (lib_sim_smoke_puff_toon, lib_sim_explosion_toon) is toon smoke volume too
    if (type === 'smoke' && has(/_toon/)) chunky.add('toon smoke');
    if (type === 'sprite' && has(/^lib_sim_\w+_toon$/)) chunky.add('toon smoke');
    if (type === 'debris') chunky.add(l.toon ? 'toon chunks' : 'chunks');
    if (type === 'mesh' || type === 'sweep') chunky.add('meshes');
    if (type === 'blob3d' || type === 'blobs') chunky.add('blobs');
    if (type === 'crystals') chunky.add('crystals');
    // bounce
    if (
      num(l.pop_in) > 0 ||
      BOUNCY_EASES.has(String(l.pop_ease)) ||
      num(l.squash) > 0 ||
      num(l.squash_impact) > 0 ||
      num(l.puff_squash) > 0 ||
      num(l.puff_overshoot) > 0 ||
      num(l.spawn_pop) > 0 ||
      num(l.land_squash) > 0 ||
      num(l.pop_out) > 0
    )
      bouncy += 1;
    if (['glint', 'sparks', 'embers', 'spark_field', 'crystals'].includes(type) || (type === 'sprite' && has(/petal|leaf|feather|sparkle/))) detail += 1;
    if ((type === 'sparks' && (l.gpu === 'on' || l.gpu === 'auto')) || type === 'spark_field' || type === 'embers') gpu += 1;
    if (PARTICLE_KINDS.has(type)) pieces += Math.max(1, num(l.count) || 1);
    if (num(l.hitstop) > 0 || (type === 'slash' && num(l.hold) > 0)) holdFrames = true;
    if (num(l.outline) > 0 || num(l.outline_width) > 0 || (type === 'puff' && l.outline !== 0)) outline = true;
    // toon smoke flipbooks carry their own dark edge (toon_outline, default 0.04)
    if (type === 'smoke' && has(/_toon/) && (l.toon_outline === undefined || num(l.toon_outline) > 0)) outline = true;
  }
  return {
    stylePack: typeof graph.style_pack === 'string' ? graph.style_pack : '',
    visual: layers.filter((l) => !NOT_VISUAL.has(String(l.type))).length,
    kinds,
    animeVocab: [...vocab],
    manga: [...manga],
    flatBursts,
    wideFlares,
    grit: [...grit],
    toon: [...toon],
    chunky: [...chunky],
    bouncy,
    detail,
    gpu,
    pieces,
    screenFrames,
    swells: graph.role === 'buff' || isShower(graph),
    holdFrames,
    outline,
    body: { asked, has: found.length > 0, found },
    walls: wallCards(layers),
    props: propIssues(layers),
    materials: materialReads(layers, asked, lookOf(graph.style_pack), words),
    acts: propActs(layers, words),
    named: namedBodies(layers, words),
  };
}

// ------------------------------------------------------------------------------------------------ the screen

/** What the look's main camera shows, measured against the bare stage (each 0 to 1 unless named otherwise). */
export type ScreenStats = {
  view: ViewName;
  /** Share of the screen the effect changes at its peak, and on average while it shows. */
  peakCoverage: number;
  meanCoverage: number;
  /** Mean brightness difference of the effect's pixels from the bare stage at the peak. */
  contrast: number;
  /** Seconds with more than 1 % of the screen changed. */
  visibleS: number;
  /** Colour of the effect's pixels around the peak (HSV). */
  saturation: number;
  value: number;
  /** Share of the effect's pixels that are white-hot (bright, barely coloured). */
  white: number;
  /** Share of the effect's pixels that are dark (value under 0.35). */
  dark: number;
  /** The 90th percentile of saturation among the bright pixels: the accent. */
  accent: number;
  /** Hue spread among the coloured pixels, degrees (0 = one hue). */
  hueSpread: number;
  /** Share of the coloured pixels that are warm (reds, oranges, yellows). */
  warm: number;
  /** Share of the whole screen burnt to near white at the peak. */
  washed: number;
  /** Share of the effect's pixels that are pale: bright but with little colour (a grey, lilac or cream wash; spec 95b).
   * Absent in measurements from before spec 95. */
  pale?: number | undefined;
  /** Share of the frame's outer border (the outer 4 % on each side) the effect changes at its peak: an effect cut
   * by the frame (spec 95b). Absent in measurements from before spec 95. */
  border?: number | undefined;
  /** Share of the whole frame covered at the peak by saturated colour the effect put there (spec 96a): a floor disc or
   * a glow of colour that floods the view, which the white-only flood frames of the timing probe miss. Absent in
   * measurements from before spec 96. */
  colourFlood?: number | undefined;
};

function hsv(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

/**
 * The main camera's numbers from frames of the effect and the same moments of the bare stage. The colour is read on
 * the frames around the peak (the peak and its neighbours with at least 60 % of its coverage).
 */
/** How much a border pixel must change to count as the effect itself, not the spill of its light (spec 95b). */
const BORDER_DIFF = 3 * PIXEL_DIFF;

export async function screenStats(view: ViewName, frames: Buffer[], baseline: Buffer[], times: number[]): Promise<ScreenStats> {
  if (frames.length !== baseline.length || !frames.length) throw new Error('The frames and the bare stage need the same moments.');
  const meta = await sharp(frames[0]!).metadata();
  const w = Math.min(meta.width ?? 0, 240);
  const h = Math.max(1, Math.round((w * (meta.height ?? 0)) / Math.max(1, meta.width ?? 1)));
  const raw = (b: Buffer) => sharp(b).resize(w, h, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const px = w * h;
  const pairs = await Promise.all(frames.map(async (f, k) => [await raw(f), await raw(baseline[k]!)] as const));
  const cover = pairs.map(([a, b]) => {
    let n = 0;
    for (let i = 0; i < px; i++) {
      const d = (Math.abs(a[i * 3]! - b[i * 3]!) + Math.abs(a[i * 3 + 1]! - b[i * 3 + 1]!) + Math.abs(a[i * 3 + 2]! - b[i * 3 + 2]!)) / 3;
      if (d > PIXEL_DIFF) n += 1;
    }
    return n / px;
  });
  const peakK = cover.reduce((m, c, k) => (c > cover[m]! ? k : m), 0);
  const peak = cover[peakK]!;
  const step = times.length > 1 ? (times[times.length - 1]! - times[0]!) / (times.length - 1) : 0;
  const shown = cover.filter((c) => c > 0.01);
  const around = cover.map((c, k) => k).filter((k) => Math.abs(k - peakK) <= 3 && cover[k]! >= peak * 0.6);
  let n = 0;
  let sat = 0;
  let val = 0;
  let white = 0;
  let dark = 0;
  let contrast = 0;
  let washed = 0;
  let warm = 0;
  let coloured = 0;
  let hx = 0;
  let hy = 0;
  let hw = 0;
  let pale = 0;
  let colourFlood = 0;
  const brightSat: number[] = [];
  // the outer border of the frame at the peak: an effect that runs off the frame there is cut by the camera (a strong
  // change only, so the soft spill of a light on the floor does not count as the effect)
  const bx = Math.max(1, Math.round(w * 0.04));
  const by = Math.max(1, Math.round(h * 0.04));
  let borderN = 0;
  let borderHit = 0;
  {
    const [a, b] = pairs[peakK]!;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (x >= bx && x < w - bx && y >= by && y < h - by) continue;
        borderN += 1;
        const i = y * w + x;
        const d = (Math.abs(a[i * 3]! - b[i * 3]!) + Math.abs(a[i * 3 + 1]! - b[i * 3 + 1]!) + Math.abs(a[i * 3 + 2]! - b[i * 3 + 2]!)) / 3;
        if (d > BORDER_DIFF) borderHit += 1;
      }
    }
  }
  for (const k of around) {
    const [a, b] = pairs[k]!;
    for (let i = 0; i < px; i++) {
      const r = a[i * 3]!;
      const g = a[i * 3 + 1]!;
      const bl = a[i * 3 + 2]!;
      const d = (Math.abs(r - b[i * 3]!) + Math.abs(g - b[i * 3 + 1]!) + Math.abs(bl - b[i * 3 + 2]!)) / 3;
      const [hh, s, v] = hsv(r / 255, g / 255, bl / 255);
      if (k === peakK && v > 0.94 && s < 0.12) washed += 1;
      if (d <= PIXEL_DIFF) continue;
      if (k === peakK && s > 0.35 && v > 0.3) colourFlood += 1;
      n += 1;
      sat += s;
      val += v;
      contrast += d / 255;
      if (v > 0.9 && s < 0.22) white += 1;
      else if (v > 0.6 && s < 0.28) pale += 1;
      if (v < 0.35) dark += 1;
      if (v > 0.5) brightSat.push(s);
      if (s > 0.3 && v > 0.3) {
        coloured += 1;
        const wgt = s * v;
        hx += Math.cos((hh * Math.PI) / 180) * wgt;
        hy += Math.sin((hh * Math.PI) / 180) * wgt;
        hw += wgt;
        if (hh < 70 || hh >= 330) warm += 1;
      }
    }
  }
  // circular spread of the hue: 0 for one hue, up to ~180 for colours all round the wheel
  let hueSpread = 180;
  if (hw > 0) {
    // the circular standard deviation of the hue, weighted by saturation times value
    const rlen = Math.min(1, Math.hypot(hx, hy) / hw);
    hueSpread = Math.min(180, Math.round((Math.sqrt(Math.max(0, -2 * Math.log(Math.max(rlen, 1e-6)))) * 180) / Math.PI));
  }
  brightSat.sort((x, y) => x - y);
  const r3 = (x: number) => Math.round(x * 1000) / 1000;
  return {
    view,
    peakCoverage: r3(peak),
    meanCoverage: r3(shown.length ? shown.reduce((a, c) => a + c, 0) / shown.length : 0),
    contrast: r3(n ? contrast / n : 0),
    visibleS: r3(shown.length * step),
    saturation: r3(n ? sat / n : 0),
    value: r3(n ? val / n : 0),
    white: r3(n ? white / n : 0),
    dark: r3(n ? dark / n : 0),
    accent: r3(brightSat.length ? brightSat[Math.floor(brightSat.length * 0.9)]! : 0),
    hueSpread,
    warm: r3(coloured ? warm / coloured : 0),
    washed: r3(washed / px),
    pale: r3(n ? pale / n : 0),
    border: r3(borderN ? borderHit / borderN : 0),
    colourFlood: r3(colourFlood / px),
  };
}

// ------------------------------------------------------------------------------------------------ the scoring

export type BarPart = { part: string; score: number; value: string; say: string | null };
export type BarCriterion = {
  criterion: Criterion;
  /** 0 to 10, null when nothing of it was measured. */
  score: number | null;
  verdict: 'ok' | 'warn' | 'fail' | 'n/a';
  parts: BarPart[];
  /** What the bar asks for here, in words. */
  bar: string;
};
export type BarReport = {
  look: Look;
  title: string;
  /** Weighted mean of the measured criteria, 0 to 10. */
  score: number;
  verdict: 'at the bar' | 'near the bar' | 'below the bar';
  criteria: BarCriterion[];
  /** The parts to fix first: the lowest, with what to change. */
  fix: string[];
  /** The camera the readability and the colour were measured from. */
  mainView: ViewName;
  weights: Record<Criterion, number>;
  /** One line. */
  summary: string;
};

export type BarInputs = {
  graph: FxGraph;
  timing?: TimingFacts | null | undefined;
  screen?: ScreenStats | null | undefined;
  /** The same numbers from the look's second view (spec 95b), when measured. */
  side?: ScreenStats | null | undefined;
  /** What was asked for in words (the request), read with the graph's name for a stream or a column (spec 95b). */
  text?: string | undefined;
  perf?: PerfReport | null | undefined;
  /** The named bodies' own sizes at the main camera (spec 96a), when measured. */
  bodies?: BodySize[] | null | undefined;
  /** The median peak coverage of the look's north stars from the same camera (check_bar): an effect far smaller than
   * them reads weak next to them even when it clears the look's floor (spec 93d). */
  starCoverage?: number | null | undefined;
};

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
/** 1 at `good` or more, 0 at `bad` or less, linear between. */
const atLeast = (x: number, good: number, bad: number) => clamp01((x - bad) / (good - bad));
/** 1 at `good` or less, 0 at `bad` or more. */
const atMost = (x: number, good: number, bad: number) => clamp01((bad - x) / (bad - good));
/** 1 inside lo..hi, falling to 0 at softLo and softHi. */
const band = (x: number, lo: number, hi: number, softLo: number, softHi: number) => (x < lo ? atLeast(x, lo, softLo) : x > hi ? atMost(x, hi, softHi) : 1);
const pc = (x: number) => `${Math.round(x * 100)} %`;
const s2 = (x: number) => `${x.toFixed(2)} s`;

/** A part with its sentence only when it falls short (under 0.7). */
function part(name: string, score: number, value: string, say: string): BarPart {
  const s = Math.round(clamp01(score) * 100) / 100;
  return { part: name, score: s, value, say: s < 0.7 ? say : null };
}

/** Every look: a flare's light streak stays on the effect (spec 93a). */
function flareParts(f: GraphFeatures): BarPart[] {
  if (!f.kinds.flare) return [];
  return [
    part('flares bound to the effect', f.wideFlares === 0 ? 1 : f.wideFlares === 1 ? 0.4 : 0, f.wideFlares ? `${f.wideFlares} flare streaks run past the effect` : 'yes',
      `A flare streak across the screen reads as a cheap lens line: keep streak at most ${WIDE_STREAK} m and 2.5 x the flare's size, or leave it out.`),
  ];
}

/** Every look (spec 95b): a stream or a column the name asks for has a body; flat cards do not stand up as walls. */
function bodyParts(f: GraphFeatures): BarPart[] {
  const out: BarPart[] = [];
  if (f.body.asked === 'stream') {
    out.push(part('a body for the stream', f.body.has ? 1 : 0, f.body.has ? f.body.found.join(', ') : 'thin or flat strands only',
      'A stream needs a body of liquid: a thick lit sweep along the path (shading lit, width 0.06 to 0.1, pulse bulges running along it, a scrolling noise in base) with droplets breaking off at its end, a splash where it lands and a wet decal (the liquid_stream shape recipe).'));
  }
  if (f.body.asked === 'column') {
    out.push(part('a body for the column', f.body.has ? 1 : 0, f.body.has ? f.body.found.join(', ') : 'puffs or sparks only',
      'A column needs a solid body: nested cylinders (mesh cylinder, size about [0.5, 3, 0.5]) with fire noise panning up through them (base scroll, distort, erode by_v), soft edges (fresnel invert, edges v0 and v1), flame flipbooks licking up the outside and dark smoke rolling off the top, and from above a white-hot core disc on the ground under it and thick streaks rising inside it, or the high camera sees only a ring (the fire_column shape recipe).'));
  }
  if (f.props.meshes && f.props.issues.length) {
    out.push(part('props read as props', f.props.issues.length === 1 ? 0.4 : 0, f.props.issues.join('; '),
      'Make the prop read as an object: one lid or door layer that swings about its hinge (mesh pivot at the hinge edge, rotate_keys with a "back" ease) instead of two posed copies, and its own colours (make_mesh part color with material tint vertex 1, or tint color and amount) instead of the palette\'s dark end.'));
  }
  for (const m of f.materials) {
    out.push(part(`${m.body} reads as ${m.material}`, m.reads, m.value, MATERIAL_SAY[m.material] ?? 'Give the body the material it is made of.'));
  }
  if (f.acts.length) {
    out.push(part('props do their action on screen', 0.3, f.acts.join('; '),
      'Show the prop doing its action before what follows it: a chest lid swings fully open (rotate_keys reaching about -110 degrees, hinge at the back so the opening faces the camera) and the spill starts 0.1 s or more after that, from inside the box, clear of the lid; a bomb that rolls spins about its axle as it travels (instances spin, or a projectile) on the ground and in the frame.'));
  }
  if (f.walls.length) {
    out.push(part('no edge-on walls', f.walls.length === 1 ? 0.3 : 0, f.walls.join(', '),
      'A flat card on the ground stands up as a wall from the side: lay a ribbon flat (sweep face up) or turn it to the camera (face camera), and fade flat cards seen edge-on (material view fade 0.3).'));
  }
  return out;
}

const MATERIAL_SAY: Record<string, string> = {
  'wet liquid': 'The stream reads as a ribbon: give its lit sweep the liquid material (material liquid {amount 1, core 0.6 to 0.7, rim 0.8, streaks 1, speed 2 to 3, breakup 0.2 to 0.35}: a dark deep core, a bright rim, specular streaks sliding along the flow, droplets breaking off at the tip) and keep the ramp in the dark end of the liquid colour (the liquid_stream shape recipe).',
  fire: 'It reads as glow or dust, not fire: a column gets flame tongues licking up its cylinders (material flame {amount 1, tongues 7 or 8, height 0.9}, the fire_column recipe); fire on the ground burns as lib_lit_fire_loop flames (smoke fire 1, sheet_glow 3 to 3.5, glow_lo about 0.42, emit disc for a pool or line along a fissure, upright, depth_fade 0.05) under a low orange light, not lit fire bursts alone (the fiery_landing and lava_fissure recipes).',
};

function shapeParts(look: Look, f: GraphFeatures): BarPart[] {
  return [...lookShapeParts(look, f), ...flareParts(f), ...bodyParts(f)];
}

function lookShapeParts(look: Look, f: GraphFeatures): BarPart[] {
  if (look === 'anime') {
    const manga = f.stylePack === 'anime_manga';
    return [
      part('anime vocabulary', atLeast(f.animeVocab.length, 3, 0), f.animeVocab.join(', ') || 'none',
        'Build the shapes from the look\'s vocabulary: crescent slashes (slash), star glints (glint), a glyph circle (glyph), petal or feather sprites (lib_anime_*), cel volumes (cel steps 2 to 3 on mesh, blob3d, smoke), cel flipbooks (lib_cel_*).'),
      ...(manga
        ? []
        : [part('no manga markers', f.manga.length === 0 ? 1 : f.manga.length === 1 ? 0.4 : 0, f.manga.join(', ') || 'none',
          'Leave out speed lines, ink bursts, comic starbursts and inked impact frames: they belong to the anime_manga variant, not this look.')]),
      part('few flat bursts', atMost(f.flatBursts, 1, 4), `${f.flatBursts} flat starburst or ring cards`,
        'Swap flat starburst and ring cards for thin arcs, glints and cel volumes: big silhouettes with fine detail at the edges.'),
    ];
  }
  if (look === 'semi_real') {
    return [
      part('layers of grit', atLeast(f.grit.length, 5, 1), f.grit.join(', ') || 'none',
        'Add the semi-real layers of grit: lit simulated smoke or fire (smoke with six_way, lib_lit_*), lit debris chunks (debris chunk rock/ice/bone/metal), motion-blurred sparks (stretch), a ground decal with glowing cracks (ground_mark), embers, heat distortion (distort), dust.'),
      part('no toon markers', f.toon.length === 0 ? 1 : f.toon.length === 1 ? 0.5 : 0.1, f.toon.join(', ') || 'none',
        'Drop toon parts (puffs, toon debris, outlines, cel steps): the semi-real look is lit and gritty.'),
    ];
  }
  return [
    part('chunky volumes', atLeast(f.chunky.length, 2, 0), f.chunky.join(', ') || 'none',
      'Give it chunky 3D volume: toon puffs (puff) for smoke, dust and fire balls, toon debris (debris toon: rock, wood, coin, star), meshes.'),
    part('outlined toon shapes', f.outline || f.kinds.puff ? 1 : 0.4, f.outline || f.kinds.puff ? 'yes' : 'no outline',
      'Outline the main shapes (puffs have one; debris outline_width, sprite toon with outline) so they read at small size.'),
    part('not only flat bursts', f.chunky.length > 0 ? 1 : atMost(f.flatBursts, 1, 3), `${f.flatBursts} flat starburst or ring cards, ${f.chunky.length} volumes`,
      'Flat 2D starbursts and rings alone look cheap here: put puffs or chunks under them.'),
    // spec 93d: an inked or inverted frame (and a strong full-screen flash) is a manga device; the stylized hit reads
    // from the pop of its own shapes, a squash and a short hit stop
    part('no full-screen impact frame', f.screenFrames.length === 0 ? 1 : 0, f.screenFrames.join(', ') || 'none',
      `Remove the impact_frame: an inked, inverted or full-screen frame is a manga device, not this look. The hit reads from the pop of the shapes (pop_in, squash_impact, a star or puff burst) and a short hit stop; a lift of the scene at most (impact_frame style flash, frames 1, strength ${SUBTLE_FLASH} or less).`),
  ];
}

/**
 * Every look (spec 95b): the colour holds from the main camera and from the side. A body that greys, lilacs or creams
 * out (a holy pillar washed to pale puffs, eruption smoke gone pale grey-white) reads cheap however saturated its sparks
 * are. Measured as the share of the effect's bright pixels with little colour, the worse of the two views.
 */
export const PALE = { good: 0.2, bad: 0.45 };
function washParts(s: ScreenStats, side: ScreenStats | null | undefined): BarPart[] {
  const views = [s, side].filter((v): v is ScreenStats => !!v && typeof v.pale === 'number');
  if (!views.length) return [];
  const worst = views.reduce((m, v) => (v.pale! > m.pale! ? v : m));
  return [
    part('colour holds from every side', atMost(worst.pale!, PALE.good, PALE.bad), `${pc(worst.pale!)} of the effect pale from the ${worst.view} view`,
      `It washes out to a pale grey, lilac or cream from the ${worst.view} view: lower ramp_hi and the additive cards' intensity on the body, keep white for a small core, use the look's saturated palette (the semi-real holy is gold, not lilac) and darker smoke.`),
  ];
}

/**
 * The body colours (the third to fifth entries: the element colour to its light end) of the palettes the anime look
 * draws with, as engine/fx/fx_library.gd defines them (a test keeps the two in step). Spec 96a: a pale palette by design
 * (sakura, holy) is judged against its own ramp, not the raw saturation of a fire.
 */
export const PALETTE_BODY: Record<string, string[]> = {
  anime_fire: ['c4122a', 'ff5a14', 'ffc23a'],
  anime_water: ['0a3ac0', '168cff', '7ae0ff'],
  anime_ice: ['2a5ad8', '5ab8ff', 'c0f2ff'],
  anime_lightning: ['5a14d8', '9a50ff', 'dcb0ff'],
  anime_wind: ['087a72', '1ed2b0', 'a8fff0'],
  anime_earth: ['8a4210', 'd8861c', 'ffd270'],
  anime_nature: ['107a2a', '52c83a', 'd6f26a'],
  anime_sakura: ['c81a6a', 'ff6aa8', 'ffc0dc'],
  sakura: ['d02a72', 'ff7ab0', 'ffc8e0'],
  holy: ['e07a08', 'ffbe2a', 'ffe680'],
};
/** The mean saturation of a palette's body colours, null for a palette not in the table. */
export function rampSaturation(palette: unknown): number | null {
  const hexes = typeof palette === 'string' ? PALETTE_BODY[palette] : undefined;
  if (!hexes) return null;
  const sats = hexes.map((h) => hsv(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255)[1]);
  return sats.reduce((a, x) => a + x, 0) / sats.length;
}
/** How much of the anime look's saturation target a palette can reach by its own ramp (1 for the saturated ones). */
export function rampShare(palette: unknown): number {
  const own = rampSaturation(palette);
  const ref = rampSaturation('anime_fire')!;
  return own === null ? 1 : Math.max(0.4, Math.min(1, own / ref));
}

function paletteParts(look: Look, s: ScreenStats, t: TimingFacts | null | undefined, side?: ScreenStats | null, palette?: unknown): BarPart[] {
  return [...lookPaletteParts(look, s, t, palette), ...washParts(s, side)];
}

function lookPaletteParts(look: Look, s: ScreenStats, t: TimingFacts | null | undefined, palette?: unknown): BarPart[] {
  const burn = t ? t.burnFrames : 0;
  if (look === 'anime') {
    // spec 96a: a pale palette by design is held to what its own ramp can reach
    const share = rampShare(palette);
    return [
      part('saturated element colour', atLeast(s.saturation, 0.42 * share, 0.15 * share), `saturation ${pc(s.saturation)}${share < 1 ? ` (the ${String(palette)} ramp reaches ${Math.round(share * 100)} % of the look's target)` : ''}`,
        'Push the element colour: a saturated ramp (an anime_* element palette) on the body, white only in the core.'),
      // spec 95b: no white at all is no core (the eye put a body without one near the bar however saturated it was)
      part('white-hot core', s.white < 0.02 ? atLeast(s.white, 0.02, 0.003) : atMost(s.white, 0.3, 0.55), `white ${pc(s.white)} of the effect`,
        s.white < 0.02 ? 'Give the hit a white-hot core (cel core, core_glow, a hot ramp end) that grades into the element colour.' : 'Too much is white: keep white for the core and let the body carry the element colour.'),
      part('one element family', atMost(s.hueSpread, 45, 100), `hue spread ${s.hueSpread}°`,
        'Keep to one element family per effect: its palette from effects/style-packs/anime-elements.json, plus white.'),
      part('no washed-out screen', atMost(s.washed, 0.04, 0.15) * atMost(burn, 2, 6), `${pc(s.washed)} of the screen white at the peak, ${burn} burnt frames`,
        'Bloom on cores only: smaller flashes, lower intensity on the additive cards, no full-screen white.'),
    ];
  }
  if (look === 'semi_real') {
    return [
      part('dark grounds', atLeast(s.dark, 0.12, 0), `${pc(s.dark)} of the effect dark`,
        'Give it dark, desaturated mass: lit smoke and dust that darken the scene, a scorch or a decal under it.'),
      part('saturated accent', atLeast(s.accent, 0.6, 0.25), `accent saturation ${pc(s.accent)}`,
        'One saturated accent (molten orange, toxic green, cold blue, blood red, chaos purple) on the hot parts: sparks, cracks, embers, the core.'),
      part('desaturated body', band(s.saturation, 0.12, 0.55, 0.02, 0.8), `saturation ${pc(s.saturation)}`,
        s.saturation > 0.55 ? 'The body is too candy-coloured for this look: grey the smoke and dust down, keep colour for the accents.' : 'All grey: let the hot parts carry colour.'),
      part('no burnt-out white', atMost(s.washed, 0.03, 0.12) * atMost(burn, 2, 6) * atMost(s.white, 0.2, 0.45), `${pc(s.white)} white, ${burn} burnt frames`,
        'Less white: lower the flash and the additive cards; a dark scene lets the accents glow without burning out.'),
    ];
  }
  return [
    part('bright and saturated', Math.min(atLeast(s.saturation, 0.38, 0.12), atLeast(s.value, 0.6, 0.3)), `saturation ${pc(s.saturation)}, value ${pc(s.value)}`,
      'Brighter, more saturated colours: candy ramps, light tops on the puffs, no greys.'),
    part('not muddy', atMost(s.dark, 0.18, 0.45), `${pc(s.dark)} of the effect dark`,
      'Too much dark: lift the shadow tones of puffs and chunks (mid, shadow) and drop dark smoke.'),
    part('no burnt-out white', atMost(s.washed, 0.06, 0.2) * atMost(burn, 3, 8), `${pc(s.washed)} of the screen white, ${burn} burnt frames`,
      'Smaller white flashes: a pop of white is fine, a white screen is not.'),
  ];
}

/** An effect of a place (a torch, a campfire, a waterfall: a stage with no performer and no target) is a loop, as the
 * timing critic reads it: it is meant to hold to its last frame, so it is judged on that and not on a hit and a fade. */
export function isPlace(graph: FxGraph): boolean {
  const st = (graph.stage ?? null) as { performer?: { character?: string }; target?: { character?: string } } | null;
  return !!st && (st.performer?.character ?? 'none') === 'none' && (st.target?.character ?? 'none') === 'none';
}

function loopParts(look: Look, t: TimingFacts, f: GraphFeatures): BarPart[] {
  const parts = [
    part('loops', atLeast(t.atEnd, 0.4, 0.05), `${pc(t.atEnd)} of the peak at the last frame`,
      'An effect of a place loops: keep every layer emitting to the end, so the last frame runs on into the first.'),
    part('holds steady', atLeast(t.holdS / Math.max(t.length, 0.1), 0.6, 0.2), `above half strength for ${s2(t.holdS)} of ${s2(t.length)}`,
      'A loop should burn steadily: start the emitters at 0 with short lives, so it is up within the first half second and stays.'),
  ];
  if (look === 'stylized') {
    parts.unshift(part('bounce and pop', atLeast(f.bouncy, 2, 0), `${f.bouncy} bouncy layers`,
      'Make it bounce: puff_pop and puff_overshoot on the puffs, pop_in on the glows and flames.'));
  }
  return parts;
}

function timingParts(look: Look, t: TimingFacts, f: GraphFeatures, place = false): BarPart[] {
  if (place && !t.empty) return loopParts(look, t, f);
  const hit = t.impactFrame !== null;
  const rise = t.riseFrames ?? 0;
  // an aura, a buff or a shower has no single hit to be crisp about: it is held to a clean build instead (spec 93d)
  const onset = (crisp: number) =>
    f.swells ? (hit ? atMost(rise, 10, 24) : 1) : hit ? atMost(rise, 3, 7) : crisp;
  const onsetSay = (s: string) => (f.swells ? 'Build it up cleanly: full strength within about a third of a second, no slow creep.' : s);
  const onsetValue = hit ? `${rise} frames to the peak${f.swells ? ' (swells or showers by design)' : ''}` : f.swells ? 'no single hit (by design)' : 'no hit';
  const fadeShape = { ease_out: 1, linear: 0.7, late_drop: 0.3, none: 0.5 }[t.fadeShape];
  const noPop = part('fades out', atMost(t.atEnd, 0.15, 0.5), `${pc(t.atEnd)} left at the last frame`, 'It pops off at the end: fade every layer out before the effect\'s length.');
  if (t.empty) return [part('on screen', 0, 'nothing measured', 'Nothing shows on screen: check the anchors, sizes and start times.')];
  if (look === 'anime') {
    return [
      part('crisp hit', onset(0.5), onsetValue, onsetSay('Make the impact crisp: the body at full size within 1 to 3 frames of the hit.')),
      // an aura or a shower holds by design (spec 93d): only a hold past about two seconds drags
      part('hold', f.holdFrames ? 1 : f.swells ? band(t.holdS, 0.05, 1.8, 0, 3) : band(t.holdS, 0.05, 0.6, 0, 1.2), `${f.holdFrames ? 'hit stop or slash hold, ' : ''}hold ${s2(t.holdS)}${f.swells ? ' (swells or showers by design)' : ''}`,
        'Hold the hit 1 to 3 frames (impact_frame hitstop 0.05 to 0.1, slash hold), not longer than about half a second at full strength.'),
      part('graceful dissipation', 0.5 * atLeast(t.fadeS, 0.3, 0) + 0.5 * fadeShape, `fade ${s2(t.fadeS)}, ${t.fadeShape.replace('_', ' ')}`,
        'Dissipate slower than it hit: ribbons erode, sparkles and glints linger (a fade of 0.4 s or more that eases out).'),
      part('anticipation', t.anticipation.present ? 1 : 0.6, t.anticipation.present ? `${s2(t.anticipation.seconds)}` : 'none',
        'A quick anticipation before the hit: a gather of glints or a glyph that draws in.'),
      noPop,
    ];
  }
  if (look === 'semi_real') {
    return [
      part('hard impact', onset(0.6), onsetValue, onsetSay('A hard impact: flash, sparks and debris at full strength within 3 frames of the hit.')),
      part('long tail', 0.5 * atLeast(t.fadeS, 0.5, 0.1) + 0.5 * fadeShape, `fade ${s2(t.fadeS)}, ${t.fadeShape.replace('_', ' ')}`,
        'A long tail: smoke that rolls on, embers that drift, a decal that cools (fade 0.5 s or more, easing out).'),
      noPop,
    ];
  }
  return [
    part('bounce and pop', atLeast(f.bouncy, 2, 0), `${f.bouncy} bouncy layers`,
      'Make it bounce: pop_in with pop_ease back/elastic/pop and pop_amount, squash and squash_impact, puff_pop and puff_overshoot, spawn_pop and land_squash on chunks.'),
    part('snappy', onset(0.6), onsetValue, onsetSay('Snappier: full size within 3 frames of the hit.')),
    part('settles', Math.min(fadeShape, band(t.fadeS, 0.15, 1.0, 0.03, 1.8)), `fade ${s2(t.fadeS)}, ${t.fadeShape.replace('_', ' ')}`,
      'Settle and clear: a quick ease-out after the pop, no long smoky tail on a phone.'),
    noPop,
  ];
}

function densityParts(look: Look, f: GraphFeatures, t: TimingFacts | null | undefined, perf: PerfReport | null | undefined): BarPart[] {
  const particles = perf ? perf.measured.peak.particles : null;
  if (look === 'anime') {
    return [
      part('layers', band(f.visual, 5, 15, 2, 22), `${f.visual} visual layers`, f.visual < 5 ? 'Too sparse: a core, a body, sparkle detail and a ground mark.' : 'Too busy: merge layers that do the same job; elegant curves, not noise.'),
      part('fine detail', atLeast(f.detail, 2, 0), `${f.detail} detail layers`, 'Fine detail at the edges: glints, small sparks, petals that linger after the hit.'),
    ];
  }
  if (look === 'semi_real') {
    return [
      part('layers', atLeast(f.visual, 9, 3), `${f.visual} visual layers`, 'Denser: more layers of grit (sparks, embers, dust, smoke, decal, debris, light).'),
      part('many small pieces', particles !== null ? atLeast(particles, 250, 30) : atLeast(f.pieces, 120, 15), particles !== null ? `${particles} pieces at the peak` : `about ${f.pieces} pieces`,
        'More, smaller pieces: dense sparks and embers on the GPU (gpu on, spark_field, embers) are cheap.'),
      part('GPU for dense layers', f.gpu > 0 ? 1 : 0.5, `${f.gpu} GPU particle layers`, 'Move dense sparks to the GPU (gpu: on) or use spark_field and embers, so many effects can play at once.'),
    ];
  }
  return [
    part('few layers', band(f.visual, 3, 12, 1, 18), `${f.visual} visual layers`, f.visual < 3 ? 'Too bare.' : 'Fewer, larger pieces: merge layers, 12 or fewer for a phone.'),
    part('few large pieces', particles !== null ? atMost(particles, 300, 1500) : atMost(f.pieces, 120, 600), particles !== null ? `${particles} pieces at the peak` : `about ${f.pieces} pieces`,
      'Fewer, larger particles: a phone wants few big pieces, not clouds of small ones.'),
    ...(t ? [part('clear afterwards', atMost(t.fadeS, 1.2, 2.2), `fade ${s2(t.fadeS)}`, 'Shorter tail: it should clear quickly on a busy phone screen.')] : []),
  ];
}

/** The share of the frame's border an effect may touch at its peak before it reads as cut by the camera (spec 95b):
 * a phone screen (stylized) wants it well inside, a semi-real area effect may spread to the edges of the ground. */
export const BORDER: Record<Look, { good: number; bad: number }> = {
  anime: { good: 0.06, bad: 0.25 },
  semi_real: { good: 0.15, bad: 0.4 },
  stylized: { good: 0.03, bad: 0.12 },
};
/** How much of the main camera's frame saturated colour may cover at the peak before it is a flood (spec 96a). */
export const COLOUR_FLOOD: Record<Look, { good: number; bad: number }> = {
  anime: { good: 0.3, bad: 0.55 },
  semi_real: { good: 0.25, bad: 0.7 },
  stylized: { good: 0.25, bad: 0.45 },
};
/** How big an effect reads next to its look's north stars: at the bar from `good` of their peak coverage (spec 95b; the
 * eye put a semi-real effect at two thirds of their size near the bar however well it was made). */
export const STAR_SIZE: Record<Look, { good: number; bad: number }> = {
  anime: { good: 0.55, bad: 0.2 },
  semi_real: { good: 0.9, bad: 0.66 },
  stylized: { good: 0.55, bad: 0.2 },
};

function readabilityParts(look: Look, s: ScreenStats, t: TimingFacts | null | undefined, starCoverage?: number | null, side?: ScreenStats | null): BarPart[] {
  const framed = [s, side].filter((v): v is ScreenStats => !!v && typeof v.border === 'number');
  const cut = framed.length ? framed.reduce((m, v) => (v.border! > m.border! ? v : m)) : null;
  return [...lookReadabilityParts(look, s, t, starCoverage), ...(cut
    ? [part('in the frame', atMost(cut.border!, BORDER[look].good, BORDER[look].bad), `${pc(cut.border!)} of the ${cut.view} view's border covered at the peak`,
      `It runs off the ${cut.view} view: keep the body inside the frame (lower the burst, a shorter column or a smaller spread; the main camera frames the target).`)]
    : [])];
}

function lookReadabilityParts(look: Look, s: ScreenStats, t: TimingFacts | null | undefined, starCoverage?: number | null): BarPart[] {
  // small reads badly; big is less bad (lit ground and decals count as covered), a flood is the third part
  const [lo, hi, softLo] = { anime: [0.08, 0.42, 0.025], semi_real: [0.05, 0.45, 0.015], stylized: [0.035, 0.35, 0.01] }[look] as [number, number, number];
  const size = s.peakCoverage < lo ? atLeast(s.peakCoverage, lo, softLo) : s.peakCoverage > hi ? 0.3 + 0.7 * atMost(s.peakCoverage, hi, 1) : 1;
  const minContrast = { anime: 0.22, semi_real: 0.16, stylized: 0.22 }[look];
  return [
    part('size on screen', size, `${pc(s.peakCoverage)} of the ${s.view} view at the peak`,
      s.peakCoverage < lo ? `It reads small from the ${s.view} camera: scale up the body, the ring or the burst.` : `It floods the ${s.view} view: smaller or shorter large cards.`),
    part('contrast', atLeast(s.contrast, minContrast, minContrast / 3), `contrast ${pc(s.contrast)}`, 'It does not stand out from the stage: brighter cores, a darker rim or outline, more saturated colour.'),
    ...(t ? [part('no flood', atMost(t.floodFrames, 0, 8) * atMost(t.flashFrames, 3, 8), `${t.floodFrames} flood and ${t.flashFrames} flash frames`, 'Something covers most of the screen for too long: shrink or shorten it.')] : []),
    // penalty only: a frame without a colour flood does not lift readability (it would lift effects the eye calls small)
    ...(typeof s.colourFlood === 'number' && s.colourFlood > COLOUR_FLOOD[look].good
      ? [part('no colour flood', atMost(s.colourFlood, COLOUR_FLOOD[look].good, COLOUR_FLOOD[look].bad), `${pc(s.colourFlood)} of the ${s.view} view saturated colour at the peak`,
        `A disc or a glow of colour covers the ${s.view} view at the peak: shrink the floor disc, ring or glow (or lower its opacity and ramp), keep the colour on the body and the hot accents.`)]
      : []),
    ...(starCoverage && starCoverage > 0
      ? [part('size next to the north stars', atLeast(s.peakCoverage / starCoverage, STAR_SIZE[look].good, STAR_SIZE[look].bad), `${pc(s.peakCoverage)} against ${pc(starCoverage)} for the north stars`,
        `It reads much smaller than the north stars from the ${s.view} camera: bigger body and burst, and keep it in the frame (the main camera frames the target).`)]
      : []),
  ];
}

/**
 * The least share of the main camera's frame a named body covers on its own at its biggest to read (spec 96a), per
 * look; BODY_METRES says what that is in metres for the bodies of the briefs (plan_parts and the playbook give them).
 * Measured: a sphere of the size in BODY_METRES at the look's target, from its main camera.
 */
export const BODY_MIN: Record<Look, number> = { anime: 0.012, semi_real: 0.006, stylized: 0.006 };
export const BODY_METRES: Record<Look, string> = {
  anime: 'about 0.5 m across',
  semi_real: 'arrows about 1.2 m long and 0.06 m thick (a volley of 12 or more), a rock or a body about 0.5 m',
  stylized: 'a bomb or a glove about 0.6 m across, a rocket about 0.9 m long, a chest about 0.9 m wide',
};

function bodySizeParts(look: Look, bodies: BodySize[] | null | undefined): BarPart[] {
  if (!bodies?.length) return [];
  const worst = bodies.reduce((m, b) => (b.coverage < m.coverage ? b : m));
  return [
    part('named bodies big enough', atLeast(worst.coverage / BODY_MIN[look], 1, 0.35), bodies.map((b) => `${b.body} ${(b.coverage * 100).toFixed(1)} %`).join(', ') + ` of the ${worst.view} view`,
      `The ${worst.body} is too small to read from the ${worst.view} camera: make it ${BODY_METRES[look]}, and keep it in the frame while it acts.`),
  ];
}

function perfParts(p: PerfReport): BarPart[] {
  const worst = p.checks.reduce((m, c) => Math.max(m, c.budget > 0 ? c.value / c.budget : 0), 0);
  const over = p.checks.filter((c) => c.verdict === 'over').map((c) => c.metric);
  return [
    part(`${p.style} budget (${p.class})`, p.verdict === 'ok' ? 1 : p.verdict === 'warn' ? 0.75 : atMost(worst, 1.1, 2.2) * 0.6, `${p.verdict}${over.length ? `: ${over.join(', ')} over` : ''}, worst ${Math.round(worst * 100)} % of budget`,
      `Over the ${p.style} budget: ${p.advice[0] ?? 'see measure_perf'}`),
  ];
}

/** A criterion: the mean of its parts pulled towards the weakest one, so one part that falls short shows. */
const criterionScore = (parts: BarPart[]) => {
  if (!parts.length) return 0;
  const mean = parts.reduce((a, p) => a + p.score, 0) / parts.length;
  const min = Math.min(...parts.map((p) => p.score));
  return (1 - MIN_PULL) * mean + MIN_PULL * min;
};
/** How far a criterion is pulled towards its weakest part. */
const MIN_PULL = 0.4;

/**
 * The bar score: the weighted geometric mean of the criteria (0 to 10, each at least 0.5), so one weak criterion costs
 * more than a strong one buys back; an effect at the bar has to hold up on every criterion.
 */
function barScore(measured: BarCriterion[], w: Record<Criterion, number>): number {
  const wsum = measured.reduce((a, c) => a + w[c.criterion], 0);
  if (wsum <= 0) return 0;
  const logMean = measured.reduce((a, c) => a + Math.log(Math.max(0.5, c.score!)) * w[c.criterion], 0) / wsum;
  return Math.round(Math.exp(logMean) * 10) / 10;
}

/** The rubric of an effect's look, from whatever was measured. Pure: no rendering. */
export function scoreBar(inputs: BarInputs, weights?: Partial<Record<Look, Partial<Record<Criterion, number>>>>): BarReport {
  const { graph, timing: t, screen: s, perf: p } = inputs;
  const look = lookOf(graph.style_pack);
  const f = graphFeatures(graph, inputs.text);
  const text = LOOK_TEXT[look];
  const w = normaliseWeights({ ...DEFAULT_BAR_WEIGHTS[look], ...(weights?.[look] ?? {}) });
  const make = (criterion: Criterion, parts: BarPart[] | null, cap = 10): BarCriterion => {
    if (!parts) return { criterion, score: null, verdict: 'n/a', parts: [], bar: text.criteria[criterion] };
    const score = Math.min(cap, Math.round(criterionScore(parts) * 100) / 10);
    return { criterion, score, verdict: score < BAR_FAIL ? 'fail' : score < 7 ? 'warn' : 'ok', parts, bar: text.criteria[criterion] };
  };
  const criteria: BarCriterion[] = [
    // a stream or a column without its body is not the effect asked for, however well the rest is made (spec 95b)
    make('shape', shapeParts(look, f), f.body.asked && !f.body.has ? BODY_CAP : f.materials.some((m) => m.reads < 0.5) || f.acts.length ? MATERIAL_CAP : 10),
    make('palette', s ? paletteParts(look, s, t, inputs.side, graph.palette) : null),
    make('timing', t ? timingParts(look, t, f, isPlace(graph)) : null),
    make('density', densityParts(look, f, t, p)),
    make('readability', s ? [...readabilityParts(look, s, t, inputs.starCoverage, inputs.side), ...bodySizeParts(look, inputs.bodies)] : null),
    make('perf', p ? perfParts(p) : null),
  ];
  const measured = criteria.filter((c) => c.score !== null);
  const score = barScore(measured, w);
  const floor = Math.min(...measured.map((c) => c.score!));
  // spec 95b: a criterion that fails puts the effect below the bar, whatever the others score
  const verdict = floor < BAR_FAIL ? 'below the bar' : score >= AT_BAR && floor >= BAR_FLOOR ? 'at the bar' : score >= NEAR_BAR ? 'near the bar' : 'below the bar';
  const fix = measured
    .flatMap((c) => c.parts.filter((x) => x.say).map((x) => ({ c, x, weight: (1 - x.score) * w[c.criterion] })))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 5)
    .map(({ c, x }) => `${CRITERION_LABELS[c.criterion]}, ${x.part} (${x.value}): ${x.say}`);
  const missing = criteria.filter((c) => c.score === null).map((c) => c.criterion);
  const low = measured.filter((c) => c.verdict !== 'ok').map((c) => `${c.criterion} ${c.score}`);
  return {
    look,
    title: text.title,
    score,
    verdict,
    criteria,
    fix,
    mainView: s?.view ?? MAIN_VIEW[look],
    weights: w,
    summary: `${score.toFixed(1)} / 10, ${verdict} (${text.title.split(':')[0]})${low.length ? `; low: ${low.join(', ')}` : ''}${missing.length ? `; not measured: ${missing.join(', ')}` : ''}.`,
  };
}

export function normaliseWeights(w: Record<Criterion, number>): Record<Criterion, number> {
  const pos = Object.fromEntries(CRITERIA.map((c) => [c, Math.max(0, Number.isFinite(w[c]) ? w[c] : 0)])) as Record<Criterion, number>;
  const sum = CRITERIA.reduce((a, c) => a + pos[c], 0);
  if (sum <= 0) return { ...DEFAULT_BAR_WEIGHTS.stylized };
  return Object.fromEntries(CRITERIA.map((c) => [c, Math.round((pos[c] / sum) * 1000) / 1000])) as Record<Criterion, number>;
}

/** The criteria as a vector in CRITERIA order, 0 to 1 (unmeasured criteria at 0.5), for the calibration. */
export function barVector(r: Pick<BarReport, 'criteria'>): number[] {
  return CRITERIA.map((c) => {
    const x = r.criteria.find((k) => k.criterion === c)?.score;
    return x === null || x === undefined ? 0.5 : x / 10;
  });
}

/** The bar report in short, for tool answers: scores per criterion and the parts that fall short. */
export function barAnswer(r: BarReport) {
  return {
    look: r.look,
    bar: LOOK_TEXT[r.look].bar,
    score: r.score,
    verdict: r.verdict,
    mainView: r.mainView,
    criteria: Object.fromEntries(
      r.criteria.map((c) => [
        c.criterion,
        c.score === null
          ? 'not measured'
          : { score: c.score, verdict: c.verdict, parts: c.parts.map((x) => `${x.part}: ${x.value} (${Math.round(x.score * 10)}/10)`) },
      ]),
    ),
    fix: r.fix,
  };
}
