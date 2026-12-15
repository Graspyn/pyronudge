// Remix (plan workstream B): "like this effect, but icier / bigger / faster / more debris". The request is read into
// changes (readChanges), and each change does real work on the graph instead of a palette tint: an element brings its
// kit (parts, swaps, ground mark, light; kits.ts), size scales the effect, speed re-times its layers, debris and
// shake scale their layers. remixDirections makes three takes of one request: close to the effect, bolder, and one in
// the element's other sub-style. Everything here is pure: no files besides the kits, no database, no renders.

import { LAYER_PARAMS, type FxGraph } from '@fx/shared';
import { forStyle, kitInText, type ElementKit, type KitStyle, type PartTag } from './kits';
import { applyStylePack, isRealisticBased, packInText, type StylePack } from './style-packs';

type Layer = Record<string, unknown> & { type: string };

/** What a request asks for. Factors multiply; null leaves that side alone. */
export type RemixChanges = {
  element: { kit: ElementKit; from: string } | null;
  /** A style pack the words ask for ("anime", "pixel art"): every direction is put in it. */
  pack?: { pack: StylePack; from: string } | null;
  /** Size of the whole effect (graph.scale). */
  scale: number | null;
  /** Time: below 1 is faster. */
  time: number | null;
  /** Debris and shards: counts (0 takes them out). */
  debris: number | null;
  /** Screen shake amplitude (0 takes it out). */
  shake: number | null;
  /** Glow: intensity of additive layers, flares and lights. */
  glow: number | null;
  /** Words naming a move to set the effect on ("dash"): the caller finds the move. */
  move: string | null;
  /** One short sentence per change understood. */
  read: string[];
  /** Parts of the request nothing here understood. */
  unread: string[];
};

const MUCH = /\b(much|way|far|a lot|lots|very|viel|deutlich|sehr)\b/;

type Rule = { re: RegExp; apply: (c: RemixChanges, much: boolean, m: RegExpExecArray) => string };

// Order matters within a clause only where two rules could take the same words: shake before debris ("less shake").
const RULES: Rule[] = [
  {
    re: /\b(no|without|ohne|kein\w*)\s+(screen\s*)?(shake|shaking|wackel\w*|beben)/,
    apply: (c) => ((c.shake = 0), 'no screen shake'),
  },
  {
    re: /\b(less|weaker|softer|weniger|schwächer)\s+(screen\s*)?(shake|shaking|wackel\w*|beben)/,
    apply: (c, much) => ((c.shake = much ? 0.3 : 0.5), 'less screen shake'),
  },
  {
    re: /\b(more|stronger|harder|mehr|stärker)\s+(screen\s*)?(shake|shaking|wackel\w*|beben)/,
    apply: (c, much) => ((c.shake = much ? 2 : 1.5), 'more screen shake'),
  },
  {
    re: /\b(no|without|ohne|kein\w*)\s+(debris|rocks?|chunks?|rubble|shards?|trümmer|steine?|splitter)/,
    apply: (c) => ((c.debris = 0), 'no debris'),
  },
  {
    re: /\b(less|fewer|weniger)\s+(debris|rocks?|chunks?|rubble|shards?|trümmer|steine?|splitter)/,
    apply: (c, much) => ((c.debris = much ? 0.3 : 0.5), 'less debris'),
  },
  {
    re: /\b(more|lots of|extra|mehr|viele)\s+(debris|rocks?|chunks?|rubble|shards?|trümmer|steine?|splitter)/,
    apply: (c, much) => ((c.debris = much ? 2.2 : 1.6), 'more debris'),
  },
  {
    re: /\b(bigger|larger|huge|giant|wider|massive|größer|grösser|riesig\w*|breiter)\b/,
    apply: (c, much) => ((c.scale = much ? 1.6 : 1.3), 'bigger'),
  },
  { re: /\b(smaller|tiny|tighter|kleiner|winzig\w*)\b/, apply: (c, much) => ((c.scale = much ? 0.6 : 0.75), 'smaller') },
  {
    re: /\b(faster|quicker|snappier|shorter|schneller|kürzer|zackiger)\b/,
    apply: (c, much) => ((c.time = much ? 0.6 : 0.75), 'faster'),
  },
  { re: /\b(slower|longer|langsamer|länger)\b/, apply: (c, much) => ((c.time = much ? 1.6 : 1.3), 'slower') },
  {
    re: /\b(brighter|more glow|glowier|hotter|heller|leuchtender|mehr glanz)\b/,
    apply: (c, much) => ((c.glow = much ? 1.6 : 1.3), 'brighter'),
  },
  { re: /\b(darker|dimmer|less glow|dunkler|matter)\b/, apply: (c, much) => ((c.glow = much ? 0.55 : 0.75), 'less glow') },
  {
    re: /\b(?:on|onto|for|auf|für)\s+(?:the|a|an|his|her|their|die|der|den|das|dem)?\s*([\p{L}\d_ -]+?)\s+(?:move|attack|animation|bewegung|angriff)\b/u,
    apply: (c, _much, m) => ((c.move = m[1]!.trim()), `on the ${m[1]!.trim()} move`),
  },
];

/** Words that carry nothing on their own ("make it", "a bit"). */
const FILLER = /^(make|it|the|a|an|bit|little|slightly|and|but|more|please|bitte|mach|es|etwas|ein|bisschen|und|aber|noch|mehr|much|way|very|viel|sehr|effect|effekt|version)$/;

/** Reads a remix request: "icier and bigger", "faster, less screen shake", "on the dash move". */
export function readChanges(text: string, kits: Map<string, ElementKit>): RemixChanges {
  const c: RemixChanges = { element: null, pack: null, scale: null, time: null, debris: null, shake: null, glow: null, move: null, read: [], unread: [] };
  const clauses = text
    .toLowerCase()
    .split(/[,;.!\n]|\band\b|\bund\b|\bbut\b|\baber\b|\bplus\b/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const clause of clauses) {
    let rest = clause;
    const much = MUCH.test(clause);
    for (const r of RULES) {
      const m = r.re.exec(rest);
      if (!m) continue;
      c.read.push(r.apply(c, much, m));
      rest = rest.replace(m[0], ' ');
    }
    if (!c.pack) {
      const p = packInText(rest);
      if (p) {
        c.pack = p;
        c.read.push(`the ${p.pack.title.toLowerCase()} style pack (from ${p.from})`);
        rest = rest.replace(p.from.slice(1, -1), ' ').replace(/\b(look|style|pack|stil)\b/g, ' ');
      }
    }
    if (!c.element) {
      const el = kitInText(kits, rest);
      if (el) {
        c.element = el;
        c.read.push(`${el.kit.element} (from ${el.from})`);
        rest = rest.replace(el.from.slice(1, -1), ' ');
      }
    }
    const left = (rest.match(/[\p{L}\d]+/gu) ?? []).filter((w) => !FILLER.test(w));
    if (left.length) c.unread.push(left.join(' '));
  }
  return c;
}

export const remixStyle = (g: Pick<FxGraph, 'style_pack'>): KitStyle => (isRealisticBased(g.style_pack) ? 'realistic' : 'stylized');

/** The most layers a direction may end with: the stylized mobile budget, or more for realistic. */
export function layerBudget(g: FxGraph): number {
  return Math.max(g.layers.length, remixStyle(g) === 'realistic' ? 22 : 14);
}

const textures = (l: Layer): string[] => [
  ...(Array.isArray(l.textures) ? (l.textures as unknown[]).filter((t): t is string => typeof t === 'string') : []),
  ...(typeof l.texture === 'string' && l.texture ? [l.texture] : []),
];
const anyTex = (l: Layer, re: RegExp) => textures(l).some((t) => re.test(t));

/** What a layer shows: its tags, from its type and textures. */
export function layerTags(l: Layer): Set<PartTag> {
  const tags = new Set<PartTag>();
  const add = (tag: PartTag, yes: boolean) => yes && tags.add(tag);
  const particles = l.type === 'sparks' || l.type === 'sprite';
  add('shards', l.type === 'crystals' || (particles && anyTex(l, /ice|crystal|shard|glass|snowflake/)));
  add('chunks', l.type === 'debris' || (particles && anyTex(l, /rock|debris|rubble/)));
  add('mist', l.type === 'smoke' || anyTex(l, /smoke|gas|fb_cloud|fb_puff|mist|dust/));
  add('flame', anyTex(l, /fire|flame|explosion|fb_burst/));
  add('embers', l.type === 'embers' || anyTex(l, /ember/));
  add('ash', anyTex(l, /(^|_)ash(_|$)/));
  add('bolt', l.type === 'lightning' || l.type === 'lightning2');
  add('arcs', anyTex(l, /(^|_)arc(_|$)|bolt|lightning|zap/));
  add('glints', anyTex(l, /star4|glint|sparkle|star5|star_ck/));
  add('flares', l.type === 'flare' || anyTex(l, /flare/));
  add('rays', anyTex(l, /rays/));
  add('runes', anyTex(l, /magic_circle|rune|circle_/));
  add('wisps', anyTex(l, /(^|_)wisp(_|$)/));
  add('leaves', anyTex(l, /leaf/));
  add('petals', anyTex(l, /petal/));
  add('droplets', anyTex(l, /droplet|^drop$|pt_drop/));
  add('splats', anyTex(l, /splat|puddle|pool/));
  add('bubbles', anyTex(l, /bubble/));
  add('coins', anyTex(l, /coin/));
  add('feathers', anyTex(l, /feather/));
  add('haze', l.type === 'distort');
  add('ring', anyTex(l, /ring|shock/));
  return tags;
}

/** The ground_mark kinds that are lit decals with their own packed texture (spec 92b), and each element's lit mark. */
const LIT_MARKS = new Set(['molten', 'burn', 'frost_pool', 'poison_pool', 'blood_pool', 'char']);
const LIT_MARK_OF: Record<string, string> = { fire: 'burn', frost: 'frost_pool', toxic: 'poison_pool', blood: 'blood_pool' };

/** Ground decals: a ground_mark, or a flat sprite (mode 1) with a mark texture. */
const MARK_TEX = /crack|crater|scorch|frost_patch|frost_ground|frost_decal|puddle|pool|grass_ring|magic_circle|circle_|gold_glyph|splat|burn/;
export const isMark = (l: Layer) => l.type === 'ground_mark' || (l.type === 'sprite' && l.mode === 1 && anyTex(l, MARK_TEX));

/** Where the effect lands: the event its impact layers key on, the anchor of the hit and the ground under it. */
export function impactPlace(g: FxGraph): { startAt: string; hit: string; ground: string; hasGround: boolean } {
  const layers = g.layers as Layer[];
  const most = (xs: string[]) => {
    const n = new Map<string, number>();
    for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  };
  const ev = (l: Layer) => (typeof l.start_at === 'string' ? l.start_at : '');
  const anchor = (l: Layer) => (typeof l.anchor === 'string' ? l.anchor : 'none');
  const shake = layers.find((l) => l.type === 'shake' && ev(l));
  const startAt = shake
    ? ev(shake)
    : most(layers.filter((l) => anchor(l).startsWith('target:')).map(ev).filter(Boolean)) || most(layers.map(ev).filter(Boolean));
  const atHit = layers.filter((l) => ev(l) === startAt && anchor(l) !== 'none' && l.anchor_follow !== 'continuous');
  const hit = most(atHit.map(anchor)) || 'none';
  const groundAnchor = atHit.map(anchor).find((a) => a.includes('ground'));
  const ground = hit.includes('ground') ? hit : (groundAnchor ?? (hit.startsWith('target:') ? 'target:ground' : hit === 'none' ? 'none' : 'root'));
  const hasGround = layers.some((l) => anchor(l).includes('ground') || isMark(l) || (l.type === 'sprite' && l.mode === 1));
  return { startAt, hit, ground, hasGround };
}

const defaultOf = (l: Layer, key: string): unknown => LAYER_PARAMS[l.type]?.get(key)?.default;
const num = (l: Layer, key: string): number => {
  const v = l[key] ?? defaultOf(l, key);
  return typeof v === 'number' ? v : 0;
};
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const has = (l: Layer, key: string) => LAYER_PARAMS[l.type]?.has(key) ?? false;

/** Deep copy with every styled value resolved; null when the style has none. */
function resolveStyled<T>(value: T, style: KitStyle): T | null {
  const v = forStyle(value as unknown, style);
  if (v === null || v === undefined) return v as null;
  if (Array.isArray(v)) return v.map((x) => resolveStyled(x, style)) as T;
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      const r = resolveStyled(x, style);
      if (r !== null && r !== undefined) out[k] = r;
    }
    return out as T;
  }
  return v as T;
}

const kindOf = (tex: string): 'shape' | 'puff' | 'single' =>
  /^lib_shape_/.test(tex) ? 'shape' : /^(lib_sim_|lib_lit_|lib_fb_|fb_)/.test(tex) ? 'puff' : 'single';

export type Direction = 'close' | 'bold' | 'other';
export const DIRECTIONS: Direction[] = ['close', 'bold', 'other'];

export type RemixResult = {
  direction: Direction;
  /** A few words: "close: frost", "bold: frost", "other: frost, blizzard". */
  label: string;
  graph: FxGraph;
  /** What was done, one short line each. */
  changes: string[];
  /** Tags the result shows that the original did not. */
  gained: PartTag[];
  /** Sound cues the element wants, the main one first, and its prompt words (for make_sound / auto_sound). */
  sound: { cues: string[]; words: string } | null;
};

type Work = { g: FxGraph; layers: Layer[]; notes: string[]; style: KitStyle; budget: number };

/** Puts a kit's element into the graph: mark, swaps, light and palette. Parts are added by addParts. */
function applyKit(w: Work, kit: ElementKit, kits: Map<string, ElementKit>) {
  const { style } = w;
  const place = impactPlace(w.g);
  // 1. the ground mark: swap the one there is, or lay one where the effect touches the ground
  const markLayers = new Set<Layer>();
  const gm = resolveStyled(kit.mark.ground_mark, style);
  const sp = resolveStyled(kit.mark.sprite, style);
  for (const l of w.layers) {
    if (!isMark(l)) continue;
    markLayers.add(l);
    const set = l.type === 'ground_mark' ? gm : sp;
    if (set) Object.assign(l, structuredClone(set));
    // a lit decal (semi-real look) draws its own texture: take the element's lit mark, or its texture on a plain mark
    if (set && l.type === 'ground_mark' && LIT_MARKS.has(String(l.mark))) {
      const lit = LIT_MARK_OF[kit.element];
      if (lit) l.mark = lit;
      else delete l.mark;
    }
  }
  if (markLayers.size) w.notes.push(`ground mark: ${kit.element}`);
  else if (place.hasGround && (gm || sp) && w.layers.length >= w.budget) w.notes.push('left out for the layer budget: ground mark');
  else if (place.hasGround && (gm || sp)) {
    const l = (
      style === 'realistic' && gm ? { type: 'ground_mark', ...structuredClone(gm) } : { type: 'sprite', mode: 1, offset: [0, 0.02, 0], ...structuredClone(sp ?? {}) }
    ) as Layer;
    placeLayer(w.g, l, place.ground, place.startAt);
    markLayers.add(l);
    const at = w.layers[0] && anyTex(w.layers[0], /^darken/) ? 1 : 0;
    w.layers.splice(at, 0, l);
    w.notes.push(`ground mark added: ${kit.element}`);
  }
  // 2. other elements' textures and layer types swapped for this one's
  const others = [...kits.values()].filter((k) => k.element !== kit.element);
  const mine = kit.signature.map((s) => new RegExp(s));
  const foreign = others.flatMap((k) => k.signature.map((s) => new RegExp(s)));
  const foreignTypes = new Set(others.flatMap((k) => k.signature_types).filter((t) => !kit.signature_types.includes(t)));
  const swapped = new Set<string>();
  for (let i = w.layers.length - 1; i >= 0; i--) {
    const l = w.layers[i]!;
    if (markLayers.has(l)) continue;
    if (foreignTypes.has(l.type)) {
      w.layers.splice(i, 1);
      swapped.add(`${l.type} taken out`);
      continue;
    }
    // particle textures only: trail strips, bolts and projectile heads keep theirs (the palette colours them)
    if (l.type !== 'sprite' && l.type !== 'sparks') continue;
    const swap = (t: string) => {
      if (mine.some((re) => re.test(t)) || !foreign.some((re) => re.test(t))) return t;
      const kind = kindOf(t);
      const to = forStyle(kit.replace[kind], style);
      if (!to) return t;
      if (kind === 'puff' && to.startsWith('lib_')) Object.assign(l, { grid: [8, 8], frames: 64 });
      swapped.add(`${t} to ${to}`);
      return to;
    };
    if (Array.isArray(l.textures)) l.textures = (l.textures as string[]).map(swap);
    if (typeof l.texture === 'string' && l.texture) l.texture = swap(l.texture);
  }
  // 3. the kit's own swaps of neutral textures (dust, rocks) and settings
  for (const s of kit.swaps) {
    const res = s.textures.map((x) => new RegExp(x));
    let n = 0;
    for (let i = w.layers.length - 1; i >= 0; i--) {
      const l = w.layers[i]!;
      if (markLayers.has(l)) continue;
      const byTex = res.length > 0 && anyTex(l, new RegExp(res.map((r) => r.source).join('|')));
      if (!byTex && !s.types.includes(l.type)) continue;
      n++;
      if (s.remove) {
        w.layers.splice(i, 1);
        continue;
      }
      const to = s.to === undefined ? null : forStyle(s.to, style);
      if (to && byTex) {
        const re = new RegExp(res.map((r) => r.source).join('|'));
        if (Array.isArray(l.textures)) l.textures = (l.textures as string[]).map((t) => (re.test(t) ? to : t));
        if (typeof l.texture === 'string' && re.test(l.texture)) l.texture = to;
        if (kindOf(to) === 'puff' && to.startsWith('lib_')) Object.assign(l, { grid: [8, 8], frames: 64 });
      }
      const set = s.set === undefined ? null : resolveStyled(s.set, style);
      if (set) for (const [k, v] of Object.entries(set)) if (has(l, k)) l[k] = structuredClone(v);
    }
    if (n) w.notes.push(`${s.label}${n > 1 ? ` (${n} layers)` : ''}`);
  }
  if (swapped.size) w.notes.push(`swapped ${[...swapped].slice(0, 6).join(', ')}${swapped.size > 6 ? ', ...' : ''}`);
  // 4. light and palette
  for (const l of w.layers.filter((x) => x.type === 'light')) {
    if (kit.light.color_at !== undefined) l.color_at = kit.light.color_at;
    if (kit.light.flicker !== undefined) l.flicker = kit.light.flicker;
  }
  if (w.g.palette !== kit.palette) w.notes.push(`palette ${kit.palette}`);
  w.g.palette = kit.palette;
}

/** Anchors a new layer on the effect's hit or ground and keys it on the impact event (or the impact time). */
function placeLayer(g: FxGraph, l: Layer, anchor: string, startAt: string) {
  if (anchor !== 'none') l.anchor = anchor;
  if (startAt) l.start_at = startAt;
  else l.start = r6((typeof l.start === 'number' ? l.start : 0) + (g.impact ?? 0));
}

/**
 * Adds a kit's parts in order while the budget allows. A part whose tag the original graph already showed is skipped
 * (an icy effect keeps its own shards); what the kit's swaps just made does not count, so a slam whose rocks became ice
 * still gets its crystal shards.
 */
function addParts(w: Work, kit: ElementKit, names: string[], before: Set<PartTag>, countScale = 1): number {
  const place = impactPlace(w.g);
  const added: Layer[] = [];
  const labels: string[] = [];
  const replaced: string[] = [];
  const dropped: string[] = [];
  for (const name of names) {
    const part = kit.parts[name]!;
    if (before.has(part.tag)) continue;
    const l = resolveStyled(part.layer, w.style) as Layer | null;
    if (!l) continue;
    if (w.layers.length >= w.budget) {
      // a full budget: the new part takes the place of a layer that only repeats what another one shows
      const i = redundantLayer(w.layers, added);
      if (i === -1) {
        dropped.push(part.label);
        continue;
      }
      const [gone] = w.layers.splice(i, 1);
      replaced.push(`${describeLayer(gone!)} for ${part.label}`);
    }
    if (countScale !== 1 && typeof l.count === 'number') l.count = Math.max(1, Math.round(l.count * countScale));
    placeLayer(w.g, l, part.place === 'ground' ? place.ground : place.hit, place.startAt);
    // in front of the camera shake and the screen effects, so draw order stays effect then screen
    const at = w.layers.findIndex((x) => x.type === 'shake' || x.type === 'impact_frame' || x.type === 'hitflash' || x.type === 'grade' || x.type === 'stylize');
    w.layers.splice(at === -1 ? w.layers.length : at, 0, l);
    added.push(l);
    labels.push(part.label);
  }
  if (labels.length) w.notes.push(`added ${labels.join(', ')}`);
  if (replaced.length) w.notes.push(`to stay in the layer budget, swapped ${replaced.join('; ')}`);
  if (dropped.length) w.notes.push(`left out for the layer budget: ${dropped.join(', ')}`);
  return added.length;
}

const describeLayer = (l: Layer) => `a repeated ${l.type}${textures(l)[0] ? ` (${textures(l)[0]})` : ''}`;

/**
 * The layer a full budget can give up: one whose every tag another layer also shows (the second smoke, the second
 * ring), never a ground mark, a screen layer, an anticipation layer (on the windup) or one this remix just added.
 * The last such layer, so the effect's lead layers stay. -1 when there is none.
 */
function redundantLayer(layers: Layer[], added: Layer[]): number {
  const SCREEN = new Set(['shake', 'impact_frame', 'hitflash', 'grade', 'stylize', 'light']);
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i]!;
    if (added.includes(l) || isMark(l) || SCREEN.has(l.type) || l.start_at === 'windup' || l.anchor_follow === 'continuous') continue;
    const tags = layerTags(l);
    if (!tags.size) continue;
    // shown by another of the effect's own layers: a part added just now does not stand in for it
    const others = layers.filter((x, j) => j !== i && !added.includes(x));
    if ([...tags].every((t) => others.some((x) => layerTags(x).has(t)))) return i;
  }
  return -1;
}

// Seconds. A light's pop, hold and decay are seconds too; elsewhere those names are sizes or rates and stay.
const TIME_KEYS = ['start', 'life', 'life_min', 'puff_life', 'window', 'cool_time', 'delay_jitter', 'emit_time', 'copy_delay', 'copy_lag'];
const LIGHT_TIME_KEYS = ['pop', 'hold', 'decay'];
// Speeds go up as times go down, and gravity with their square, so particles travel the same paths in less time.
const SPEED_KEYS = ['speed_min', 'speed_max', 'up_speed', 'spin_speed', 'tumble'];

/** Size, time, debris, shake and glow; `push` scales each factor away from 1 (the bold direction). */
function applyOps(w: Work, c: RemixChanges, push: number) {
  const bend = (f: number) => (f === 0 ? 0 : r6(Math.pow(f, push)));
  if (c.scale !== null) {
    const f = bend(c.scale);
    w.g.scale = r6((w.g.scale ?? 1) * f);
    w.notes.push(`size x${f.toFixed(2)}`);
  }
  if (c.time !== null) {
    const t = bend(c.time);
    const staged = w.layers.some((l) => typeof l.start_at === 'string' && l.start_at);
    for (const l of w.layers) {
      for (const k of [...TIME_KEYS, ...(l.type === 'light' ? LIGHT_TIME_KEYS : [])]) if (has(l, k) && (k in l || k === 'life')) l[k] = r6(num(l, k) * t);
      for (const k of SPEED_KEYS) if (k in l && typeof l[k] === 'number') l[k] = r6((l[k] as number) / t);
      if ('gravity' in l && typeof l.gravity === 'number') l.gravity = r6(l.gravity / (t * t));
    }
    if (!staged) {
      w.g.length = r6((w.g.length ?? 1) * t);
      w.g.impact = r6((w.g.impact ?? 0) * t);
    }
    w.notes.push(`${t < 1 ? 'faster' : 'slower'}: timing x${t.toFixed(2)}${staged ? ' (still keyed on the move)' : ''}`);
  }
  if (c.debris !== null) {
    const f = bend(c.debris);
    const isDebris = (l: Layer) => {
      const tags = layerTags(l);
      return tags.has('chunks') || (tags.has('shards') && l.type !== 'sprite');
    };
    let n = 0;
    for (let i = w.layers.length - 1; i >= 0; i--) {
      const l = w.layers[i]!;
      if (!isDebris(l)) continue;
      n++;
      if (f === 0) w.layers.splice(i, 1);
      else l.count = Math.max(1, Math.round(num(l, 'count') * f));
    }
    w.notes.push(n ? (f === 0 ? `debris taken out (${n} layers)` : `debris x${f.toFixed(2)} (${n} layers)`) : 'no debris layers to change');
  }
  if (c.shake !== null) {
    const f = bend(c.shake);
    let n = 0;
    for (let i = w.layers.length - 1; i >= 0; i--) {
      const l = w.layers[i]!;
      if (l.type !== 'shake') continue;
      n++;
      if (f === 0) w.layers.splice(i, 1);
      else l.amplitude = r6(num(l, 'amplitude') * f);
    }
    w.notes.push(n ? (f === 0 ? 'screen shake taken out' : `screen shake x${f.toFixed(2)}`) : 'no screen shake to change');
  }
  if (c.glow !== null) {
    const f = bend(c.glow);
    for (const l of w.layers) {
      if (l.type === 'light') l.energy = r6(num(l, 'energy') * f);
      else if (l.type === 'flare' || l.additive === true || (l.additive === undefined && defaultOf(l, 'additive') === true)) {
        if (has(l, 'intensity')) l.intensity = r6(num(l, 'intensity') * f);
      }
    }
    w.notes.push(`glow x${f.toFixed(2)}`);
  }
}

/**
 * Three takes of one request on a graph, in order close, bold, other. With an element: close swaps the element in
 * and adds its first parts, bold adds more and pushes every change further, other uses the element's second
 * sub-style. Without one, close and bold apply the other changes (bold pushed), other adds the effect's own element's
 * second sub-style. The input graph is not changed.
 */
export function remixDirections(graph: FxGraph, changes: RemixChanges, kits: Map<string, ElementKit>): RemixResult[] {
  const before = new Set((graph.layers as Layer[]).flatMap((l) => [...layerTags(l)]));
  const ownKit = kits.get(String(graph.palette ?? ''));
  const kit = changes.element?.kit ?? null;
  const out = DIRECTIONS.map((direction) => {
    const g = structuredClone(graph);
    const w: Work = { g, layers: g.layers as Layer[], notes: [], style: remixStyle(g), budget: layerBudget(graph) };
    const k = kit ?? (direction === 'other' ? ownKit : undefined);
    if (k) {
      applyKit(w, k, kits);
      const parts = direction === 'close' ? (kit ? k.directions.close : []) : direction === 'bold' ? k.directions.bold : k.directions.other.parts;
      const n = addParts(w, k, parts, before, direction === 'bold' ? 1.3 : 1);
      // the other sub-style must show itself even on an effect that already has its kinds of layers (fire on fire)
      if (direction === 'other' && n === 0) addParts(w, k, parts, new Set());
    }
    applyOps(w, changes, direction === 'bold' ? 1.5 : 1);
    if (direction === 'bold') intensify(w);
    if (changes.pack) {
      // the pack's palette, unless an element was asked for: then its colours stay
      const pack = changes.pack.pack;
      w.g = applyStylePack(w.g, pack, { palette: kit ? String(w.g.palette ?? pack.palette) : pack.palette });
      w.layers = w.g.layers as Layer[];
      w.notes.push(`${pack.title.toLowerCase()} style pack: grade, palette ${String(w.g.palette)}, shading and outlines`);
    }
    const label = [direction, k?.element, direction === 'other' && k ? k.directions.other.label : null].filter(Boolean).join(': ').replace(/: ([^:]+): /, ': $1, ');
    return { direction, label, w, k };
  });
  // three takes that look the same are one take: the other one gets its own size and pace when nothing else set it apart
  const key = (w: Work) => JSON.stringify(w.g);
  const other = out[2]!;
  if (key(other.w) === key(out[0]!.w) || key(other.w) === key(out[1]!.w)) {
    other.w.g.scale = r6((other.w.g.scale ?? 1) * 1.15);
    for (const l of other.w.layers) if (has(l, 'life')) l.life = r6(num(l, 'life') * 1.2);
    other.w.notes.push('wider and slower: size x1.15, lives x1.20');
  }
  return out.map(({ direction, label, w, k }) => ({
    direction,
    label,
    graph: w.g,
    changes: w.notes,
    gained: [...new Set(w.layers.flatMap((l) => [...layerTags(l)]))].filter((t) => !before.has(t)),
    sound: k ? { ...k.sound } : null,
  }));
}

/** The bold direction's push: more of every particle (x1.3), brighter lights (x1.25) and a larger ground mark. */
function intensify(w: Work) {
  const COUNTED = new Set(['sparks', 'spark_field', 'embers', 'smoke', 'crystals', 'debris', 'blob3d', 'puff']);
  let n = 0;
  for (const l of w.layers) {
    if (COUNTED.has(l.type) || (l.type === 'sprite' && num(l, 'count') > 1)) {
      l.count = Math.max(1, Math.round(num(l, 'count') * 1.3));
      n++;
    } else if (l.type === 'light') {
      l.energy = r6(num(l, 'energy') * 1.25);
      n++;
    } else if (l.type === 'ground_mark') {
      l.size = r6(num(l, 'size') * 1.15);
      n++;
    } else if (isMark(l)) {
      l.size_to = r6(num(l, 'size_to') * 1.15);
      n++;
    }
  }
  if (n) w.notes.push('pushed: particles x1.3, lights x1.25, ground mark x1.15');
}

/**
 * The rule ranking, for when no judge model is trained: a direction that shows more of what was asked (the
 * element's tags it gained) ranks higher, then the one with more room left in the layer budget, then close, bold,
 * other. Returns the directions best first, each with its points.
 */
export function ruleRank(results: RemixResult[], graph: FxGraph): (RemixResult & { points: number })[] {
  const budget = layerBudget(graph);
  return results
    .map((r, i) => ({ ...r, points: r6(r.gained.length + (budget - r.graph.layers.length) / (budget * 4)), i }))
    .sort((a, b) => b.points - a.points || a.i - b.i)
    .map(({ i: _i, ...r }) => r);
}
