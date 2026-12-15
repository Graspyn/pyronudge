// The skeleton of an effect (spec 93b): which jobs its layers do, read from the layer types and textures. Two effects
// with the same skeleton are the same idea in other colours (an orange ring, a yellow starburst and a ring of cream
// puffs, again and again), however their numbers differ. The exemplars of a look must each have their own skeleton
// (app/api/test/skeleton.test.ts), and an effect that is nearly a copy of the exemplar it started from is told to make
// it its own (exemplarCloseness, in check_bar and before a save).

import type { FxGraph } from '@fx/shared';
import { loadExemplars } from '../tools/exemplars';

/** Layers that do no visible job of their own: colour grade, shake, hit-stop, lights, the hit flash on the unit. */
const UTILITY = new Set(['grade', 'shake', 'impact_frame', 'light', 'hitflash', 'stylize', 'distort', 'bright', 'sound']);

/**
 * Roles that are accents, not the idea: sparks, sparkles, embers, glows, the dark anchor disc, droplets. They count half
 * in the overlap, since almost every effect has some.
 */
const ACCENT = new Set(['sparks', 'sparkles', 'embers', 'glow', 'dark_disc', 'droplets', 'flare']);

type Layer = Record<string, unknown>;

function texturesOf(l: Layer): string {
  const out: string[] = [];
  for (const k of ['texture', 'textures', 'head_texture', 'mark', 'shape']) {
    const v = l[k];
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) out.push(...v.filter((x): x is string => typeof x === 'string'));
  }
  return out.join(' ').toLowerCase();
}

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** The family of a texture by its name: what kind of body it draws. null: none of these. */
function bodyOf(tex: string): string | null {
  const rules: [RegExp, string][] = [
    [/circle|glyph|rune|magic_circle|gold_glyph/, 'circle'],
    [/hex/, 'dome'],
    [/speed_lines/, 'speed_lines'],
    [/ink_burst/, 'ink'],
    [/coin/, 'coins'],
    [/crack|scorch|decal|burn|molten|frost_pool|poison_pool|blood_pool|puddle_b|crater/, 'ground_mark'],
    [/column|pillar/, 'pillar'],
    [/electric|bolt|plasma/, 'bolt'],
    [/water_ribbon|splash|caustic|ichor/, 'water_body'],
    [/swirl|spiral|wisp|wind/, 'swirl'],
    [/petal|leaf|feather/, 'motes'],
    [/fire|flame|explosion|fb_burst|burst_sty|fb_ai_burst|fb_pop|fireball/, 'fire_body'],
    [/dust/, 'dust'],
    [/smoke|puff|cloud|gas|mist|plume/, 'smoke_body'],
    [/ring|shock/, 'ring'],
    [/darken/, 'dark_disc'],
    [/impact|star|rays|glint|sparkle|plus/, 'starburst'],
    [/glow|flash|pool|disc/, 'glow'],
    [/slash|smear|streak|trail/, 'slash'],
    [/brush|paint/, 'paint'],
    [/grid|scan/, 'hologram'],
  ];
  for (const [re, role] of rules) if (re.test(tex)) return role;
  return null;
}

/** The job of one layer (null: a utility layer with no visible job). */
export function layerRole(l: Layer): string | null {
  const type = String(l.type ?? '');
  if (UTILITY.has(type)) return null;
  const tex = texturesOf(l);
  switch (type) {
    case 'glyph':
      return 'circle';
    case 'slash': {
      if (num(l.curl, 0) >= 1) return 'spiral_ribbon';
      if (num(l.arc_deg, 120) >= 300 && Math.abs(num(l.tilt_deg, 0)) < 20) return 'ring';
      return 'slash';
    }
    case 'glint':
      return num(l.count, 1) <= 1 && num(l.size, 0.4) >= 1 ? 'starburst' : 'sparkles';
    case 'sparks': {
      if (/petal|leaf|feather/.test(tex)) return 'motes';
      if (/shard|rock|debris|crystal|ice|glass|chunk/.test(tex)) return 'shards';
      if (/droplet|bubble|splat|drop/.test(tex)) return 'droplets';
      if (/coin/.test(tex)) return 'coins';
      if (/sparkle|glint|plus|star/.test(tex)) return 'sparkles';
      if (/flame|ember|ash/.test(tex)) return 'embers';
      return 'sparks';
    }
    case 'spark_field':
      return 'sparks';
    case 'embers':
      return 'embers';
    case 'puff':
      return num(l.ring, 0) > 0 ? 'puff_ring' : 'smoke_body';
    case 'smoke': {
      const b = bodyOf(tex);
      if (b === 'ring' || b === 'dust') return b === 'ring' ? 'ring' : 'dust';
      if (b && b !== 'glow' && b !== 'starburst') return b;
      return 'smoke_body';
    }
    case 'sprite':
    case 'shape':
      return bodyOf(tex) ?? (type === 'shape' ? 'shape' : 'sprite');
    case 'ground_mark':
      return tex.includes('rune') ? 'circle' : 'ground_mark';
    case 'lightning':
    case 'lightning2':
      return 'bolt';
    case 'blob3d':
      return 'volume';
    case 'water':
      return 'water_body';
    case 'blobs':
      return 'goo';
    case 'sweep':
      return 'ribbon';
    case 'mesh':
      // a mesh's job is its shape: a beam, a sphere of aura, the cylinder of a log or a handle, the torus of a portal
      return typeof l.shape === 'string' && l.shape ? `mesh_${l.shape}` : typeof l.glb === 'string' && l.glb ? 'mesh_model' : 'mesh';
    default:
      // flare, trail, debris, crystals, beam, projectile, instances, tendril, shader
      return type || null;
  }
}

/** The skeleton of a graph: each role its layers fill, with its weight (1 for the idea, 0.5 for an accent). */
export function skeletonOf(graph: Pick<FxGraph, 'layers'>): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of (graph.layers ?? []) as Layer[]) {
    const role = layerRole(l);
    if (role) out.set(role, ACCENT.has(role) ? 0.5 : 1);
  }
  return out;
}

/**
 * How much two skeletons are the same: the weight of the roles both have over the weight of the roles either has
 * (a weighted Jaccard index), 0 (nothing in common) to 1 (the same jobs).
 */
export function skeletonOverlap(a: Map<string, number>, b: Map<string, number>): number {
  let both = 0;
  let either = 0;
  for (const r of new Set([...a.keys(), ...b.keys()])) {
    const w = Math.max(a.get(r) ?? 0, b.get(r) ?? 0);
    either += w;
    if (a.has(r) && b.has(r)) both += w;
  }
  return either > 0 ? both / either : 1;
}

/** Two exemplars of one look whose skeletons overlap more than this share a skeleton (the test fails). */
export const SKELETON_LIMIT = 0.6;

// ---- too close to its exemplar --------------------------------------------------------------------------------------

/** Share of the fields two layers of the same type hold alike (numbers within 5 %, the rest equal). */
function layerLikeness(a: Layer, b: Layer): number {
  if (a.type !== b.type) return 0;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => k !== 'type'));
  if (keys.size === 0) return 1;
  let same = 0;
  for (const k of keys) {
    const x = a[k];
    const y = b[k];
    if (typeof x === 'number' && typeof y === 'number') {
      if (Math.abs(x - y) <= 0.05 * Math.max(Math.abs(x), Math.abs(y), 0.05)) same += 1;
    } else if (JSON.stringify(x) === JSON.stringify(y)) same += 1;
  }
  return same / keys.size;
}

/**
 * How close a graph is to an exemplar's, 0 to 1: its visible layers matched one to one with the exemplar's (same type,
 * the most alike first), each pair counting by how many of its fields are the same, over the larger number of visible
 * layers. 1: the exemplar's layers unchanged (a new palette or timing alone does not change it).
 */
export function graphLikeness(graph: Pick<FxGraph, 'layers'>, exemplar: Pick<FxGraph, 'layers'>): number {
  const vis = (g: Pick<FxGraph, 'layers'>) => ((g.layers ?? []) as Layer[]).filter((l) => layerRole(l) !== null);
  const a = vis(graph);
  const b = vis(exemplar);
  if (!a.length || !b.length) return 0;
  const pairs: { i: number; j: number; s: number }[] = [];
  a.forEach((x, i) => b.forEach((y, j) => {
    const s = layerLikeness(x, y);
    if (s > 0) pairs.push({ i, j, s });
  }));
  pairs.sort((p, q) => q.s - p.s);
  const usedA = new Set<number>();
  const usedB = new Set<number>();
  let total = 0;
  for (const p of pairs) {
    if (usedA.has(p.i) || usedB.has(p.j)) continue;
    usedA.add(p.i);
    usedB.add(p.j);
    total += p.s;
  }
  return total / Math.max(a.length, b.length);
}

/** From this likeness on, an effect is nearly a copy of an exemplar. */
export const TOO_CLOSE = 0.8;

export type Closeness = {
  /** The exemplar it is closest to. */
  exemplar: string;
  likeness: number;
  skeleton: number;
  tooClose: boolean;
  /** What to do, for the agent; empty when it is its own. */
  advice: string;
};

/**
 * The exemplar a graph is closest to, of the given ones (the exemplars of its look), and whether it is too close: nearly
 * the exemplar's layers unchanged. null: no exemplar to compare with.
 */
export function exemplarCloseness(graph: Pick<FxGraph, 'layers'>, exemplars: { name: string; graph: Pick<FxGraph, 'layers'> }[]): Closeness | null {
  let best: Closeness | null = null;
  const sk = skeletonOf(graph);
  for (const e of exemplars) {
    const likeness = graphLikeness(graph, e.graph);
    if (best && likeness <= best.likeness) continue;
    best = { exemplar: e.name, likeness, skeleton: skeletonOverlap(sk, skeletonOf(e.graph)), tooClose: false, advice: '' };
  }
  if (!best) return null;
  best.likeness = Math.round(best.likeness * 100) / 100;
  best.skeleton = Math.round(best.skeleton * 100) / 100;
  if (best.likeness >= TOO_CLOSE) {
    best.tooClose = true;
    best.advice =
      `Too close to its exemplar ${best.exemplar}: ${Math.round(best.likeness * 100)} % of its layers are the exemplar's, unchanged. ` +
      'The exemplar is a starting point, not the result: make it its own. Give the request its own idea (a body, a motion or a shape ' +
      'the exemplar does not have), change the sizes, timing and placement to the request, and remove what the request does not ask for.';
  }
  return best;
}

/** exemplarCloseness against every bundled exemplar (an effect may start from one of another look and change pack). */
export function closenessToExemplars(graph: Pick<FxGraph, 'layers'>, dir?: string): Closeness | null {
  const ex = dir ? loadExemplars(dir) : loadExemplars();
  return exemplarCloseness(graph, ex.map((e) => ({ name: e.name, graph: e.graph })));
}

/** The closeness part of a tool answer: the nearest exemplar, how much of it is kept and what to do. */
export function closenessAnswer(c: Closeness): Record<string, unknown> {
  return { exemplar: c.exemplar, likeness: c.likeness, skeleton: c.skeleton, tooClose: c.tooClose, ...(c.advice ? { advice: c.advice } : {}) };
}
