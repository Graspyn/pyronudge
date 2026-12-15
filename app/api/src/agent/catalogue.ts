// The capability catalogue (docs/any-shape-any-motion.md, step 3): every building block the engine has, generated from
// the schema the engine writes (effects/schema/layers.json and stage.json): layer types with their parameters, curve
// sources and mods, deformers and stage motions, each with what it does. plan_parts maps the parts of a brief to these
// blocks, and a part no capability names gets the catalogue to compose from, so "the engine cannot" stays rare.

import { CURVE_SPEC, DEFORM_SPEC, LAYER_PARAMS, MOTION_SPEC } from '@fx/shared';

export type BlockKind = 'layer' | 'curve' | 'mod' | 'deform' | 'motion';

export type Block = {
  /** `layer:sweep`, `curve:helix`, `mod:wrap`, `deform:bend`, `motion:knockback` */
  id: string;
  kind: BlockKind;
  name: string;
  /** What it does, in one line (the schema's own words where it has them). */
  doc: string;
  /** Its own fields (for layers: the parameters that are not common to every layer). */
  fields: string[];
};

/**
 * What the layer types are for, in one line each. The schema lists their parameters; these lines say what they make.
 * A test checks that every layer type of the schema has one.
 */
export const LAYER_DOCS: Record<string, string> = {
  sprite: 'a textured card or flipbook (billboard, ground plane or upright), for flashes, slashes, rings, splashes',
  shape: 'a procedural vector shape (ring, wave, spiral, pillar, dome, star) without a texture',
  sparks: 'particles with velocity, gravity, drag, ribbons and force fields (attract, vortex, turbulence)',
  debris: 'chunks of rock, ice or glass thrown out, bouncing and rolling on the floor',
  lightning: 'a jagged bolt from a point to an anchor',
  lightning2: 'branching lightning with crawl, jag and several modes, or riding curves (curves) as they move',
  projectile: 'a flying head with a trail and puffs, on an arc to the target, with a hit event',
  crystals: 'crystal spikes that grow from the ground in a ring and can shatter',
  blob3d: 'a lumpy 3D mass that rises, swells and flattens (explosions, rising water)',
  light: 'a point light with flicker and a pop at impact',
  shake: 'camera shake',
  hitflash: 'the struck character flashes or is tinted',
  smoke: 'volumetric-looking smoke and fire puffs from flipbooks (lib_sim_*), lit',
  puff: 'stylized toon smoke: a cluster of round lumpy balls in 2 or 3 hard tones with an outline that pop in, drift and shrink (dust rings, chimney streams, poofs)',
  embers: 'glowing motes that rise, drift and cool',
  mesh: 'a 3D mesh (sphere, cylinder, cone, torus, tornado, spike, wings, disc or a .glb) that grows, stretches, spins, sweeps; takes deform',
  trail: 'a ribbon behind a moving anchor, or along a curve (curve)',
  beam: 'a beam from its anchor to anchor_to, or along a curve (curve), with rings and a hit splash',
  spark_field: 'a field of sparks emitted from a shape or along a curve (emit_curve)',
  ground_mark: 'a decal on the floor: crack, scorch, frost, rune, wet ring',
  distort: 'screen-space refraction: heat haze, shock ripples, pull',
  grade: 'a colour grade over the screen for the effect',
  impact_frame: 'a hit stop at the impact (style none), or a one or two frame screen freeze (inverted or inked: the manga look only)',
  stylize: 'post effects of a style pack (outlines, posterise)',
  tendril: 'tentacles from the floor on a ring: lit tubes that grow, bend, wiggle, seek and coil round a character',
  water: 'a lit pool on the floor that swells into a mound, draws into a whirlpool and splashes',
  slash: 'one finished crescent slash: a head races along an arc, holds, and the tail erodes to it; white-hot core, flat tone steps, a cross band to read edge-on, curl for helices, count for a flurry (anime)',
  glint: 'crisp star sparkles (4, 6 or 8 points) that pop, spin and flicker, drawn by the shader so they stay sharp at any size (anime)',
  glyph: 'a magic circle (lib_glyph_circle_*) that draws itself in round its ring, turns, pulses and erodes away, with an optional dark backing disc',
  sweep: 'a profile (circle, blade, star, square, ribbon, poly) swept along curves: tubes, tentacles, vines, serpents, blades, funnels; head puts a serpent or dragon head on each tip; takes deform',
  instances: 'a mesh repeated along curves: chain links, leaves, shards, a swarm that assembles into a shape and disperses; takes deform',
  blobs: 'metaballs: up to 16 spheres that merge and split as one surface (goo, lava, water bulges, flesh)',
  flare: 'a lens flare and glare streaks on a bright point',
  shader: 'a mesh or camera-facing quad drawn by a custom code snippet (code: lib_code_* or a made shader, numbers a to d); takes deform',
};

/** Parameters every layer type has (timing, colour, anchor, cause and effect): left out of a layer block's own fields. */
const COMMON_PARAMS = new Set([
  'start', 'life', 'additive', 'min_tier', 'ramp_lo', 'ramp_hi', 'brightness', 'intensity', 'opacity', 'cool', 'toon',
  'outline', 'on_top', 'priority', 'anchor', 'anchor_follow', 'anchor_orient', 'start_at', 'id', 'spawn_from', 'spawn_on',
  'spawn_max',
]);

/** The catalogue: every block, generated from the schema. */
export function capabilityCatalogue(): Block[] {
  const out: Block[] = [];
  for (const [name, params] of Object.entries(LAYER_PARAMS)) {
    out.push({ id: `layer:${name}`, kind: 'layer', name, doc: LAYER_DOCS[name] ?? 'a layer', fields: [...params.keys()].filter((p) => !COMMON_PARAMS.has(p)) });
  }
  const docOf = (fields: Record<string, { doc: string }>) => Object.values(fields)[0]?.doc ?? '';
  for (const [name, fields] of Object.entries(CURVE_SPEC.sources)) {
    out.push({ id: `curve:${name}`, kind: 'curve', name, doc: CURVE_SOURCE_DOCS[name] ?? docOf(fields), fields: Object.keys(fields) });
  }
  for (const [name, fields] of Object.entries(CURVE_SPEC.mods)) {
    out.push({ id: `mod:${name}`, kind: 'mod', name, doc: CURVE_MOD_DOCS[name] ?? docOf(fields), fields: Object.keys(fields) });
  }
  for (const [name, fields] of Object.entries(DEFORM_SPEC.types)) {
    const first = Object.values(fields)[0];
    out.push({ id: `deform:${name}`, kind: 'deform', name, doc: first ? `${name}: ${first.doc}` : name, fields: Object.keys(fields) });
  }
  for (const [name, m] of Object.entries(MOTION_SPEC.types)) {
    out.push({ id: `motion:${name}`, kind: 'motion', name, doc: m.doc, fields: Object.keys(m.fields) });
  }
  return out;
}

/** What each curve source draws (the schema documents their fields; this is the source as a whole). */
export const CURVE_SOURCE_DOCS: Record<string, string> = {
  line: 'a straight line between two points',
  points: 'a smooth or straight curve through points, animatable with frames: draws any shape (a hand, a rune, a letter-free sign)',
  path: 'from one point or anchor to another, arced, sagging, bulging or S-shaped',
  helix: 'a coil from one point or anchor to another (round a body, up a pillar)',
  orbit: 'a circle or arc round a centre, tilted, turning, rising',
  spiral: 'a flat or rising spiral out from a centre (vortex, whirlpool arms)',
  wander: 'a noisy meandering line (roots under the floor, cracks, smoke paths)',
  chain: 'a hanging rope or chain simulated with gravity and drag, pinned at its ends, kicked (whips, chains, ropes)',
  strand: 'a tentacle spine from the floor that leans, curls and wiggles',
  join: 'several curves joined into one',
};

/** What each curve mod does. */
export const CURVE_MOD_DOCS: Record<string, string> = {
  grow: 'grows the curve in over time from its root, tip or middle (extend, or push out of the ground)',
  retract: 'draws it back in at the end',
  wiggle: 'waves along it',
  noise: 'noisy displacement that moves',
  seek: 'bends its tip towards a point or anchor',
  wrap: 'coils its end round a character between two anchors',
  pin: 'pins its ends to points or anchors',
  move: 'offsets, rotates, spins or scales it',
  jitter: 'electric jitter',
  lash: 'whip cracks at given times along a side axis',
  travel: 'only a body of it shows, sliding along it (a serpent, a comet, a lunge)',
};

/** The catalogue in a few lines per kind, for the playbook and plan_parts. */
export function catalogueText(blocks: Block[] = capabilityCatalogue()): string {
  const of = (k: BlockKind) => blocks.filter((b) => b.kind === k);
  const line = (b: Block) => `${b.name} (${b.doc})`;
  return [
    `Shape layers: ${of('layer').filter((b) => ['sweep', 'instances', 'blobs', 'mesh', 'tendril', 'water'].includes(b.name)).map(line).join('; ')}.`,
    `Curves (a layer's curves, curve or emit_curve; points may be [x, y, z], an anchor or {anchor, offset}; copies with count and place same, ring or line): ${of('curve').map(line).join('; ')}.`,
    `Curve mods (a curve's mods list, in order): ${of('mod').map(line).join('; ')}.`,
    `Deformers (deform list on mesh, sweep and instances, up to ${DEFORM_SPEC.max}, any number animated with keys): ${of('deform').map((b) => b.doc).join('; ')}.`,
    `Stage motions (set_stage performer or target motions, each {type, start, end, ease, back, ...}, in order): ${of('motion').map(line).join('; ')}.`,
  ].join('\n');
}

/** True when every id names a block of the catalogue (for capabilities and recipes; a test keeps them honest). */
export function unknownBlocks(ids: readonly string[], blocks: Block[] = capabilityCatalogue()): string[] {
  const have = new Set(blocks.map((b) => b.id));
  return ids.filter((id) => !have.has(id));
}
