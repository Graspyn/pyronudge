// Hero exemplars (spec 80a): finished effects, one realistic and one stylized per kind (the twelve bench brief kinds and
// twelve more: beam, buff, debuff, summon, portal, weapon enchant, death, landing, pickup, torch, campfire, waterfall mist),
// each worked until it holds up next to its reference. They live in effects/exemplars/<style>/<name>.fx.json with a card <name>.md whose
// front matter says what the exemplar is (kind, style, role, move, palette, words). The agent and get_effect_catalogue
// start from the nearest one before the stylized-mobile catalogue: the request's kind, style, role and words pick it.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseGraph, type FxGraph } from '@fx/shared';
import { z } from 'zod';
import { readExemplarTimings, type ExemplarTimings, type TimingFacts } from '../agent/timing';
import { badRequest } from '../errors';
import { graphHash } from '../exemplar-clips';
import { DEFAULT_ELEMENTS_DIR, loadElementKits, type ElementKit } from '../remix/kits';
import { readChanges, remixDirections } from '../remix/remix';
import { elementInText, elementPresets } from '../remix/element-presets';
import { applyStylePack, packInText, palettesOfPack, stylePacks, type StylePack } from '../remix/style-packs';
import type { CurrentUser } from './context';
import { parseInput } from './input';
import type { effectTools } from './effects';

export const DEFAULT_EXEMPLARS_DIR = resolve(import.meta.dirname, '../../../../effects/exemplars');
const CATALOGUE_FILE = resolve(import.meta.dirname, '../../../../effects/schema/composer.json');
const ENGINE_PALETTES = resolve(import.meta.dirname, '../../../../engine/fx/fx_library.gd');

/** A colour family an exemplar can be played in: the composer's elements, with the engine's ramp for a swatch. */
export type ExemplarPalette = { name: string; description: string; colors: string[] };

/**
 * The palettes: names and words from effects/schema/composer.json, colours from the engine's ramps
 * (engine/fx/fx_library.gd, its three brightest stops). A missing file leaves the list or the colours empty.
 */
export function loadPalettes(catalogueFile = CATALOGUE_FILE, engineFile = ENGINE_PALETTES): ExemplarPalette[] {
  if (!existsSync(catalogueFile)) return [];
  const elements = (JSON.parse(readFileSync(catalogueFile, 'utf8')) as { elements?: Record<string, string> }).elements ?? {};
  const ramps = new Map<string, string[]>();
  if (existsSync(engineFile)) {
    for (const m of readFileSync(engineFile, 'utf8').matchAll(/_pal\("(\w+)",\s*\[([^\]]*)\]\)/g)) {
      ramps.set(m[1]!, [...m[2]!.matchAll(/"([0-9a-fA-F]{6})"/g)].map((x) => `#${x[1]!.toLowerCase()}`).slice(-3));
    }
  }
  const packs = stylePacks().flatMap((p) => [
    [p.palette, `The ${p.title.toLowerCase()} pack's palette`] as const,
    ...palettesOfPack(p).filter((x) => x !== p.palette).map((x) => [x, `The ${p.title.toLowerCase()} pack's ${x.replace(/^[a-z]+_/, '')} palette`] as const),
  ]);
  return [...Object.entries(elements), ...packs].map(([name, description]) => ({ name, description, colors: ramps.get(name) ?? [] }));
}

/** The two base styles, then the style packs (effects/style-packs/packs.json), each with its own exemplars. */
export const EXEMPLAR_STYLES = ['realistic', 'stylized', 'anime', 'anime_manga', 'painterly', 'pixel', 'scifi_hologram', 'dark_fantasy'] as const;
export type ExemplarStyle = (typeof EXEMPLAR_STYLES)[number];

/** The kinds the exemplars cover: the bench briefs' twelve, then the second set (workstream E). */
export const EXEMPLAR_KINDS = [
  'light_hit',
  'heavy_slam',
  'spin_strike',
  'projectile',
  'area_ice',
  'area_fire',
  'lightning_strike',
  'heal_aura',
  'poison_cloud',
  'shield_block',
  'charge_release',
  'dash',
  'beam',
  'buff',
  'debuff',
  'summon',
  'portal',
  'weapon_enchant',
  'death_dissolve',
  'landing',
  'pickup',
  'torch',
  'campfire',
  'waterfall_mist',
] as const;
export type ExemplarKind = (typeof EXEMPLAR_KINDS)[number];

export type Exemplar = {
  /** `<style>__<kind>`, the file name without .fx.json. */
  name: string;
  title: string;
  kind: ExemplarKind;
  style: ExemplarStyle;
  role: string;
  /** The default humanoid's move it is made on (empty: no performer). */
  move: string;
  palette: string;
  /** Layers in the graph, and the most drawing at one moment. */
  layers: number;
  peak: number;
  words: string[];
  /** The card's text after the front matter. */
  card: string;
  graph: FxGraph;
};

/** Words that name each kind in a request (English and German, word beginnings). Order: the first match wins ties. */
const KIND_WORDS: [ExemplarKind, RegExp][] = [
  ['campfire', /\b(campfire|camp fire|bonfire|fireplace|hearth|lagerfeuer)/],
  ['torch', /\b(torch|torches|brazier|sconce|fackel)/],
  ['waterfall_mist', /\b(waterfall|cascade|water ?spray|spray mist|wasserfall|gischt)/],
  ['portal', /\b(portal|gateway|teleport|warp|rift|wormhole)/],
  ['summon', /\b(summon|conjur|call forth|minion|beschwör)/],
  ['death_dissolve', /\b(death|dies|dying|dead|dissolv|disintegrat|despawn|vanish|perish|tod|stirbt|auflös)/],
  ['pickup', /\b(pick.?up|collect|loot|coin gain|power.?up item|coins?\b|treasure|chest|gems?\b|jewel|aufheb|einsammel|schatz|truhe)/],
  ['weapon_enchant', /\b(enchant|imbue|infus|flaming (sword|blade|weapon)|weapon (glow|aura|buff)|verzauber)/],
  ['debuff', /\b(debuff|curse|hex|weaken|slow(ed|s)? (\w+ )?down|slows? (it|them|the \w+)|sticky|stuck|snare|root(s|ed)? in place|stun|doom|fluch|verfluch|schwäch)/],
  ['buff', /\b(power.?up|empower|enrage|rage|haste|strength|battle cry|stärk)/],
  ['beam', /\b(beam|laser|ray\b|channel|strahl|whip|lash(es|ed|ing)?\b|peitsche)/],
  ['landing', /\b(landing|lands\b|land on|footstep|foot ?fall|jump|falls? down|aufprall|landung|schritt)/],
  ['spin_strike', /\b(spin|spinn|whirl|twirl|cyclone strike|360|dreh|wirbel)/],
  ['charge_release', /\b(charge|charging|gather|wind.?up|release|unleash|aufladen|lad)/],
  ['dash', /\b(dash|lunge|rush|blink|dodge|sprint|charge forward|sprung|ausweich)/],
  ['shield_block', /\b(shield|block|parry|barrier|guard|ward|bubble|dome|schild|abwehr|blase)/],
  ['heal_aura', /\b(heal|cure|regen|restore|aura|bless|heil|segen)/],
  ['buff', /\b(buff|boost|bolster)/],
  ['poison_cloud', /\b(poison|toxic|gas|cloud|plague|miasma|venom|gift|wolke)/],
  ['lightning_strike', /\b(from above|from the sky|sky|strike down|thunderbolt|lightning strike|smite|vom himmel|blitzschlag)/],
  ['projectile', /\b(projectile|fireball|bolt|arrow|missile|orb|shot|shoot|throw|bomb|grenade|rocket|firework|meteor|geschoss|pfeil|kugel|wurf|bombe|rakete)/],
  ['heavy_slam', /\b(slam|stomp|smash|ground pound|quake|crush|heavy|earth|rocks?\b|stones?\b|spikes?\b|fissure|stampf|schmetter|erde|fels)/],
  ['area_ice', /\b(ice|frost|freez|frozen|snow|cold|eis|schnee).*(burst|nova|blast|area|explo)|\b(burst|nova|blast|area|explo).*(ice|frost|freez|cold|eis)/],
  ['area_fire', /\b(fire|flame|burn|inferno|feuer|flamme).*(burst|nova|blast|area|explo)|\b(burst|nova|blast|area|explo).*(fire|flame|burn|feuer)|\bexplosion|\bexplod/],
  ['light_hit', /\b(slash|hit|strike|swing|cut|stab|punch|sword|blade|attack|hieb|schlag|schnitt|schwert)/],
];

/** A broad fallback when nothing above matched: an area word picks a burst by element, else a hit. */
const AREA = /\b(burst|nova|blast|area|aoe|explo|ring|wave)/;

// Element words: "spark" is left out (sparks belong to every hit) and "fires" (the verb) is not fire.
const ELEMENT_WORDS: [string, RegExp][] = [
  ['frost', /\b(frost|ice|icy|snow|cold|frozen|freez|eis|schnee)/],
  ['lightning', /\b(lightning|electric|thunder|volt|blitz|elektr)/],
  ['fire', /\b(fire(?!s\b)|flame|burn|lava|inferno|ember|feuer|flamme)/],
  ['toxic', /\b(toxic|poison|acid|venom|plague|gift|säure)/],
  ['arcane', /\b(arcane|purple|violet|mana|lila)/],
  ['holy', /\b(holy|divine|golden light|sacred|heilig)/],
  ['sakura', /\b(sakura|cherry|blossom|petal|pink|rosa|kirsch|blüte)/],
  ['nature', /\b(nature|leaf|leaves|natur|blatt)/],
  ['shadow', /\b(shadow|void|necro|curse|schatten)/],
  ['blood', /\b(blood|blut)/],
  ['gold', /\b(gold|coin|treasure|münze|schatz)/],
];

/** A plain colour word, read with the kind: green is a heal's nature or a cloud's poison, blue a shield's team blue. */
function colourElement(text: string, kind: ExemplarKind | undefined): { value: string; from: string } | null {
  const m = /\b(green|grün|blue|blau|red|rot|orange|yellow|gelb)\b/.exec(text);
  if (!m) return null;
  const c = m[1]!;
  const value =
    c === 'green' || c === 'grün'
      ? kind === 'heal_aura'
        ? 'nature'
        : 'toxic'
      : c === 'blue' || c === 'blau'
        ? kind === 'area_ice'
          ? 'frost'
          : kind === 'lightning_strike' || kind === 'spin_strike'
            ? 'lightning'
            : 'team_blue'
        : c === 'yellow' || c === 'gelb'
          ? 'gold'
          : 'fire';
  return { value, from: `"${c}"` };
}

const REALISTIC = /\b(realistic|realism|real|photo|cinematic|aaa|high.?end|console|pc|next.?gen|lifelike|realistisch|filmisch)/;
const STYLIZED = /\b(stylized|stylised|cartoon|toon|cel|anime|mobile|casual|chibi|comic|stilisiert)/;

const ROLE_OF_KIND: Record<ExemplarKind, string> = {
  light_hit: 'strike',
  heavy_slam: 'strike',
  spin_strike: 'strike',
  projectile: 'shot',
  area_ice: 'area',
  area_fire: 'area',
  lightning_strike: 'area',
  heal_aura: 'buff',
  poison_cloud: 'area',
  shield_block: 'buff',
  charge_release: 'shot',
  dash: 'strike',
  beam: 'shot',
  buff: 'buff',
  debuff: 'area',
  summon: 'cast',
  portal: 'buff',
  weapon_enchant: 'strike',
  death_dissolve: 'hit',
  landing: 'hit',
  pickup: 'buff',
  torch: 'area',
  campfire: 'area',
  waterfall_mist: 'area',
};

/** Front matter `key: value` lines between two `---` lines; the rest is the card text. */
export function parseCard(text: string): { meta: Record<string, string>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text.replace(/\r\n/g, '\n'));
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of m[1]!.split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: m[2]!.trim() };
}

/** Every exemplar of the folder, checked: a broken file is a server error that names it. */
export function loadExemplars(dir: string = DEFAULT_EXEMPLARS_DIR): Exemplar[] {
  if (!existsSync(dir)) return [];
  const out: Exemplar[] = [];
  for (const style of EXEMPLAR_STYLES) {
    const sub = join(dir, style);
    if (!existsSync(sub)) continue;
    for (const f of readdirSync(sub).filter((x) => x.endsWith('.fx.json')).sort()) out.push(readExemplar(sub, style, f));
  }
  return out;
}

/**
 * The exemplars a knowledge pack added (spec 94c, DATA_DIR/knowledge/current/exemplars): read like the shipped ones,
 * but a broken file is skipped instead of stopping the server, and a name the shipped set has is never replaced.
 */
export function loadPackExemplars(dir: string, shipped: Exemplar[]): Exemplar[] {
  if (!existsSync(dir)) return [];
  const taken = new Set(shipped.map((e) => e.name));
  const out: Exemplar[] = [];
  for (const style of EXEMPLAR_STYLES) {
    const sub = join(dir, style);
    if (!existsSync(sub)) continue;
    for (const f of readdirSync(sub).filter((x) => x.endsWith('.fx.json')).sort()) {
      try {
        const e = readExemplar(sub, style, f);
        if (!taken.has(e.name)) out.push(e);
      } catch {
        // a broken pack exemplar is left out
      }
    }
  }
  return out;
}

/** One exemplar file and its card, checked: a broken one throws with its path. */
function readExemplar(sub: string, style: ExemplarStyle, f: string): Exemplar {
  {
    {
      const name = f.replace(/\.fx\.json$/, '');
      const where = `effects/exemplars/${style}/${f}`;
      const parsed = parseGraph(JSON.parse(readFileSync(join(sub, f), 'utf8')));
      if (!parsed.ok) throw new Error(`${where}: not a valid effect graph`);
      const cardFile = join(sub, `${name}.md`);
      if (!existsSync(cardFile)) throw new Error(`${where}: the card ${name}.md is missing`);
      const { meta, body } = parseCard(readFileSync(cardFile, 'utf8'));
      const kind = meta.kind as ExemplarKind;
      if (!EXEMPLAR_KINDS.includes(kind)) throw new Error(`${where}: kind "${meta.kind ?? ''}" is not one of ${EXEMPLAR_KINDS.join(', ')}`);
      if (meta.style !== style) throw new Error(`${where}: the card's style must be "${style}"`);
      if (name !== `${style}__${kind}`) throw new Error(`${where}: the name must be ${style}__${kind}`);
      const graph = parsed.graph as FxGraph;
      return {
        name,
        title: meta.title ?? name,
        kind,
        style,
        role: meta.role ?? ROLE_OF_KIND[kind],
        move: meta.move ?? '',
        palette: meta.palette ?? String(graph.palette ?? ''),
        layers: graph.layers.length,
        peak: Number(meta.peak ?? graph.layers.length),
        words: (meta.words ?? '')
          .split(/[,\s]+/)
          .map((w) => w.trim().toLowerCase())
          .filter(Boolean),
        card: body,
        graph,
      };
    }
  }
}

export type ExemplarRequest = {
  /** The user's words: the request, the effect's description. */
  text?: string | undefined;
  /** A style asked for outright (wins over words). */
  style?: ExemplarStyle | undefined;
  /** The effect's style pack, when the words say nothing about style. */
  stylePack?: string | undefined;
  /** A stage role asked for (strike, shot, area, buff). */
  role?: string | undefined;
  /** A kind asked for outright (wins over words). */
  kind?: ExemplarKind | undefined;
};

export type ExemplarMatch = {
  exemplar: Exemplar;
  score: number;
  /** One sentence: which kind, style, role and words picked it. */
  why: string;
  /** The colour family the words name, when it differs from the exemplar's (use it as graph.palette). */
  palette: string | null;
  /** The style pack the request asks for, when the exemplar is of another style (put it in with applyStylePack). */
  stylePack: string | null;
};

const lower = (s: string | undefined) => (s ?? '').toLowerCase();

/** What a request names: kind, style and element, each with the word that named it. */
export function readRequest(req: ExemplarRequest): {
  kind: { value: ExemplarKind; from: string } | null;
  style: { value: ExemplarStyle; from: string };
  element: { value: string; from: string } | null;
} {
  const text = lower(req.text);
  let kind: { value: ExemplarKind; from: string } | null = req.kind ? { value: req.kind, from: 'asked for' } : null;
  if (!kind) {
    for (const [k, re] of KIND_WORDS) {
      const m = re.exec(text);
      if (m) {
        kind = { value: k, from: `"${m[0].trim()}"` };
        break;
      }
    }
  }
  const element = (() => {
    for (const [el, re] of ELEMENT_WORDS) {
      const m = re.exec(text);
      if (m) return { value: el, from: `"${m[0].trim()}"` };
    }
    return colourElement(text, kind?.value);
  })();
  if (!kind && AREA.test(text)) {
    kind = { value: element?.value === 'frost' ? 'area_ice' : 'area_fire', from: `"${AREA.exec(text)![0].trim()}"` };
  }
  let style: { value: ExemplarStyle; from: string };
  const r = REALISTIC.exec(text);
  const s = STYLIZED.exec(text);
  const pack = packInText(text);
  if (req.style) style = { value: req.style, from: 'asked for' };
  else if (pack) style = { value: pack.pack.id as ExemplarStyle, from: pack.from };
  else if (r && !s) style = { value: 'realistic', from: `"${r[0].trim()}"` };
  else if (s && !r) style = { value: 'stylized', from: `"${s[0].trim()}"` };
  else if (req.stylePack === 'realistic') style = { value: 'realistic', from: 'the effect\'s style pack' };
  else if ((EXEMPLAR_STYLES as readonly string[]).includes(req.stylePack ?? '')) style = { value: req.stylePack as ExemplarStyle, from: 'the effect\'s style pack' };
  else style = { value: 'stylized', from: req.stylePack ? 'the effect\'s style pack' : 'the default style' };
  return { kind, style, element };
}

/**
 * The exemplars ranked for a request: kind 4, style 2, role 1, and half a point per word of the card the request
 * shares. A style pack asked for gives the pack's base style 1 point, and a match of another style carries the pack
 * to put it in (`stylePack`), so an anime projectile starts from the stylized one in the anime look. Ties keep the
 * folder order (realistic before stylized, kinds alphabetical).
 */
export function rankExemplars(all: Exemplar[], req: ExemplarRequest): ExemplarMatch[] {
  const asked = readRequest(req);
  const text = lower(req.text);
  const words = new Set(text.match(/[\p{L}\p{N}]+/gu) ?? []);
  return all
    .map((e, i) => {
      const shared = e.words.filter((w) => words.has(w) || [...words].some((x) => x.length >= 4 && w.startsWith(x)));
      const kindHit = asked.kind?.value === e.kind;
      const styleHit = asked.style.value === e.style;
      const roleHit = !!req.role && req.role === e.role;
      const pack = styleHit ? undefined : stylePacks().find((p) => p.id === asked.style.value);
      const baseHit = !!pack && pack.base === e.style;
      const score = (kindHit ? 4 : 0) + (styleHit ? 2 : 0) + (baseHit ? 1 : 0) + (roleHit ? 1 : 0) + 0.5 * shared.length;
      const parts = [
        kindHit ? `kind ${e.kind.replaceAll('_', ' ')} (from ${asked.kind!.from})` : `closest kind ${e.kind.replaceAll('_', ' ')}`,
        pack ? `${e.style}, put in the ${pack.title.toLowerCase()} pack (from ${asked.style.from})` : `${e.style} (from ${asked.style.from})`,
        ...(roleHit ? [`role ${e.role}`] : []),
        ...(shared.length ? [`shared words: ${shared.slice(0, 5).join(', ')}`] : []),
      ];
      // the look's own palette for the element asked for: frost in the anime look is anime_ice, whether the anime
      // style comes from the exemplar itself or from the pack it is put in
      const look = pack ?? stylePacks().find((p) => p.id === e.style);
      const el = asked.element?.value;
      const want = el ? (look?.palettes?.[el] ?? el) : pack?.palette;
      const palette = want && want !== e.palette ? want : null;
      if (palette) parts.push(`palette ${palette} (from ${asked.element?.from ?? `the ${pack!.title.toLowerCase()} pack`}) instead of ${e.palette}`);
      return { exemplar: e, score, why: parts.join('; '), palette, stylePack: pack?.id ?? null, i };
    })
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map(({ i: _i, ...m }) => m);
}

/** A short entry for lists: no graph, no card text. */
export function exemplarSummary(e: Exemplar) {
  return {
    name: e.name,
    title: e.title,
    kind: e.kind,
    style: e.style,
    role: e.role,
    move: e.move || null,
    palette: e.palette,
    layers: e.layers,
    peak: e.peak,
  };
}

type EffectTools = ReturnType<typeof effectTools>;

/** POST /api/effects/:id/exemplar: the studio's "Use this exemplar", saved as the effect's next version. */
/** Words that put a character on the stage: an effect on a target or on the hero needs them (spec 93d). */
const FIGURE_WORDS = /\b(target|enemy|enemies|foe|hero|caster|fighter|player|ally|character|him|her|them)\b/i;

/**
 * An exemplar of a place (a campfire, a torch) has an empty stage; a request that names a target or the hero keeps the
 * two characters, so the stage, the camera and the bar treat it as an effect on someone and not as a loop (spec 93d).
 */
export function withFigures(graph: FxGraph, text: string): FxGraph {
  const stage = graph.stage as { performer?: { character?: string }; target?: { character?: string } } | undefined;
  if (!stage || !FIGURE_WORDS.test(text)) return graph;
  const empty = (s?: { character?: string }) => s?.character === 'none';
  if (!empty(stage.performer) && !empty(stage.target)) return graph;
  return {
    ...graph,
    stage: {
      ...stage,
      performer: { ...stage.performer, character: empty(stage.performer) ? 'default:fighter' : stage.performer?.character },
      target: { ...stage.target, character: empty(stage.target) ? 'default:target' : stage.target?.character },
    },
  } as FxGraph;
}

export const useExemplarInput = z.strictObject({
  exemplar: z.string().min(1),
  palette: z.string().min(1).max(40).optional(),
  moveId: z.string().min(1).optional(),
  /** false: only the colours change with the palette, not the element's layers (its kit). */
  kit: z.boolean().optional(),
  /** A style pack to put it in (effects/style-packs/packs.json); default: the exemplar's own look. */
  stylePack: z.string().min(1).max(40).optional(),
});

/** POST /api/effects/:id/style-pack. */
export const stylePackInput = z.strictObject({ stylePack: z.string().min(1).max(40), palette: z.string().min(1).max(40).optional() });

/** POST /api/projects/:id/effects/from-exemplar. */
export const fromExemplarInput = z.strictObject({
  exemplar: z.string().min(1),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(4000).optional(),
  palette: z.string().min(1).max(40).optional(),
  moveId: z.string().min(1).optional(),
  kit: z.boolean().optional(),
  stylePack: z.string().min(1).max(40).optional(),
});

export function exemplarTools(effects: EffectTools, dir: string = DEFAULT_EXEMPLARS_DIR, elementsDir: string = DEFAULT_ELEMENTS_DIR, packDir?: string) {
  let cache: Exemplar[] | null = null;
  const shipped = () => (cache ??= loadExemplars(dir));
  // the knowledge pack's exemplars come after the shipped ones, read again when a pack or a review changed them
  let packCache: { key: string; items: Exemplar[] } | null = null;
  const packKey = () => {
    if (!packDir || !existsSync(packDir)) return '';
    return EXEMPLAR_STYLES.map((st) => {
      const sub = join(packDir, st);
      return existsSync(sub) ? `${st}:${statSync(sub).mtimeMs}:${readdirSync(sub).length}` : '';
    }).join('|') + `|${statSync(packDir).mtimeMs}`;
  };
  const all = (): Exemplar[] => {
    const key = packKey();
    if (!key) return shipped();
    if (packCache?.key !== key) packCache = { key, items: loadPackExemplars(packDir!, shipped()) };
    return packCache.items.length ? [...shipped(), ...packCache.items] : shipped();
  };
  let paletteCache: ExemplarPalette[] | null = null;
  const palettes = () => (paletteCache ??= loadPalettes());
  const checkPalette = (palette: string) => {
    const names = palettes().map((p) => p.name);
    if (palette && names.length > 0 && !names.includes(palette)) {
      throw badRequest(`Unknown palette "${palette}". Palettes: ${names.join(', ')}.`);
    }
  };
  let timingCache: ExemplarTimings | null = null;
  const timings = () => (timingCache ??= readExemplarTimings(join(dir, 'clips')));
  let kitCache: Map<string, ElementKit> | null = null;
  const kits = () => (kitCache ??= loadElementKits(elementsDir));
  /**
   * The exemplar in another element: its kit's close direction (shards and a frost mark for an icy slam, not only a
   * blue tint). The same element, no kit or `kit: false` leaves the layers as they are.
   */
  const withKit = (graph: FxGraph, e: Exemplar, palette: string, useKit: boolean | undefined): { graph: FxGraph; kit: string | null } => {
    const kit = kits().get(palette);
    if (useKit === false || !kit || palette === e.palette) return { graph, kit: null };
    const changes = { ...readChanges('', kits()), element: { kit, from: 'palette' } };
    return { graph: remixDirections(graph, changes, kits())[0]!.graph, kit: kit.element };
  };
  /** The pack an exemplar is put in: none when not asked or when it is the exemplar's own style. */
  const packFor = (e: Exemplar, id: string | null | undefined): StylePack | null => {
    if (!id || id === e.style) return null;
    const pack = stylePacks().find((p) => p.id === id);
    if (!pack) throw badRequest(`Unknown style pack "${id}". Style packs: ${stylePacks().map((p) => p.id).join(', ')}.`);
    return pack;
  };
  const inPack = (graph: FxGraph, pack: StylePack | null, palette: string) => (pack ? applyStylePack(graph, pack, { palette }) : graph);
  const noteFor = (e: Exemplar, palette: string, placed: { character: string; move: string } | null, kit: string | null = null, pack: StylePack | null = null) =>
    [
      `From exemplar ${e.name}`,
      ...(pack ? [`${pack.title.toLowerCase()} pack`] : []),
      ...(palette !== e.palette ? [`palette ${palette}`] : []),
      ...(kit ? [`${kit} kit`] : []),
      ...(placed ? [`on ${placed.character} ${placed.move.replaceAll('_', ' ')}`] : []),
    ]
      .join(', ')
      .slice(0, 500);

  return {
    /** One exemplar by name, whole (graph and card); undefined when unknown. */
    getExemplar(name: string): Exemplar | undefined {
      return all().find((e) => e.name === name);
    },

    /**
     * The exemplar a graph's timing is checked against (plan workstream F), with its measured timing facts
     * (effects/exemplars/clips/timing.json): the exemplar of the graph's own kind (its kind tag, as an effect started
     * from one keeps it) in its style, else the nearest to the words. null: no exemplar has measured facts. stale: the
     * exemplar changed since it was measured (npm run exemplar-timing).
     */
    timingExemplar(_user: CurrentUser, input: { graph: FxGraph; text?: string | undefined }): { name: string; why: string; facts: TimingFacts; stale: boolean } | null {
      const g = input.graph;
      const kind = (g.tags ?? []).find((t): t is ExemplarKind => (EXEMPLAR_KINDS as readonly string[]).includes(t));
      const text = `${input.text ?? ''} ${g.name ?? ''} ${(g.tags ?? []).join(' ')}`;
      const best = rankExemplars(all(), { text, stylePack: g.style_pack, role: g.role, ...(kind ? { kind } : {}) })[0];
      const measured = best && timings()[best.exemplar.name];
      if (!best || !measured) return null;
      return { name: best.exemplar.name, why: best.why, facts: measured.facts, stale: measured.hash !== graphHash(best.exemplar.graph) };
    },

    /** Every exemplar, whole (graph and card). */
    allExemplars(): Exemplar[] {
      return all();
    },

    /** Every exemplar, short. */
    listExemplars(_user: CurrentUser) {
      return all().map(exemplarSummary);
    },

    /** The exemplars nearest to a request, best first, each with why. */
    nearestExemplars(_user: CurrentUser, req: ExemplarRequest & { limit?: number | undefined }) {
      return rankExemplars(all(), req)
        .slice(0, req.limit ?? 3)
        .map((m) => ({
          ...exemplarSummary(m.exemplar),
          score: m.score,
          why: m.why,
          palette: m.palette,
          ...(m.stylePack ? { stylePack: m.stylePack } : {}),
          card: m.exemplar.card,
        }));
    },

    /**
     * Starts an effect from an exemplar: its graph (stage, camera, timing and layers) becomes the effect's next version.
     * Without `exemplar` the nearest one to `request` (or the effect's description) is taken. The palette follows the
     * colour the words name, or `palette`; the effect's sounds stay.
     */
    async useExemplar(
      user: CurrentUser,
      input: {
        effectId: string;
        exemplar?: string | undefined;
        request?: string | undefined;
        style?: ExemplarStyle | undefined;
        palette?: string | undefined;
        /** A move of the project's characters to set it up on (retargeted from the humanoid move it is made on). */
        moveId?: string | undefined;
        /** false: a palette only recolours, the element's kit adds no layers. */
        kit?: boolean | undefined;
        /** A style pack to put it in; default: the one the words ask for, else the exemplar's own look. */
        stylePack?: string | undefined;
      },
    ) {
      const effect = await effects.getEffect(user, { id: input.effectId });
      const text = input.request ?? `${effect.description} ${effect.name}`;
      let match: ExemplarMatch | undefined;
      if (input.exemplar) {
        const e = all().find((x) => x.name === input.exemplar);
        if (!e) throw badRequest(`Unknown exemplar "${input.exemplar}". Exemplars: ${all().map((x) => x.name).join(', ')}.`);
        match = rankExemplars([e], { text, style: input.style, stylePack: effect.stylePack })[0];
        if (match) match = { ...match, why: `asked for by name; ${match.why}` };
      } else {
        match = rankExemplars(all(), { text, style: input.style, stylePack: effect.stylePack })[0];
      }
      if (!match) throw badRequest('There are no exemplars on this server.');
      const before = (await effects.getVersion(user, { effectId: effect.id, number: 'latest' })).graph as Partial<FxGraph>;
      const pack = packFor(match.exemplar, input.stylePack ?? match.stylePack);
      const palette = input.palette ?? (input.stylePack && pack ? pack.palette : (match.palette ?? match.exemplar.palette));
      checkPalette(palette);
      const kitted = withKit({ ...structuredClone(match.exemplar.graph), name: effect.name, ...(palette ? { palette } : {}) }, match.exemplar, palette, input.kit);
      let graph: FxGraph = withFigures({ ...inPack(kitted.graph, pack, palette), ...(before.sounds ? { sounds: before.sounds } : {}) }, text);
      const placed = input.moveId ? await effects.graphOnMove(user, { projectId: effect.projectId, graph, moveId: input.moveId }) : null;
      if (placed) graph = placed.graph;
      const version = await effects.createVersion(user, {
        effectId: effect.id,
        graph,
        note: noteFor(match.exemplar, palette, placed, kitted.kit, pack),
      });
      // the stage is the exemplar's (or the move's) now: the effect follows it in the lists and on the character page
      const moved = await effects.setEffectMove(user, {
        id: effect.id,
        graph,
        keep: placed ? { characterId: placed.characterId, moveId: placed.moveId } : undefined,
      });
      return {
        version,
        effect: moved,
        exemplar: exemplarSummary(match.exemplar),
        why: match.why,
        palette,
        kit: kitted.kit,
        stylePack: graph.style_pack ?? null,
        card: match.exemplar.card,
        warnings: placed?.warnings ?? [],
      };
    },

    /** The colour families an exemplar can be played in, with a swatch each. */
    listPalettes(_user: CurrentUser) {
      return palettes();
    },

    /**
     * Puts the effect's latest version in a style pack (its grade, palette, shading ramp and outline pass), saved as the
     * next version. The layers, timing and stage stay; `palette` keeps another colour than the pack's.
     */
    async applyStylePackToEffect(user: CurrentUser, input: { effectId: string; stylePack: string; palette?: string | undefined }) {
      const pack = stylePacks().find((p) => p.id === input.stylePack);
      if (!pack) throw badRequest(`Unknown style pack "${input.stylePack}". Style packs: ${stylePacks().map((p) => p.id).join(', ')}.`);
      const before = (await effects.getVersion(user, { effectId: input.effectId, number: 'latest' })).graph as FxGraph;
      // a pack with element palettes (anime) keeps the effect's element: frost becomes anime_ice, not the pack's fire
      const palette = input.palette ?? pack.palettes?.[String(before.palette ?? '')] ?? pack.palette;
      checkPalette(palette);
      const graph = applyStylePack(before, pack, { palette });
      const version = await effects.createVersion(user, { effectId: input.effectId, graph, note: `Style pack ${pack.title.toLowerCase()}, palette ${palette}` });
      return { version, stylePack: pack.id, palette };
    },

    /** The style packs an exemplar can be put in (effects/style-packs/packs.json), short. */
    listStylePacks(_user: CurrentUser) {
      return stylePacks().map((p) => ({ id: p.id, title: p.title, description: p.description, base: p.base, palette: p.palette }));
    },

    /**
     * The element presets of the pack a request or an effect is in (spec 92a: the anime look's seven elements, their
     * palettes, look, motion and layer fragments), with the element the words name first; null for a pack without any.
     */
    elementPresetsFor(_user: CurrentUser, req: { text?: string | undefined; style?: string | undefined; stylePack?: string | undefined }) {
      const pack = req.style ?? packInText(req.text ?? '')?.pack.id ?? req.stylePack;
      const presets = elementPresets(pack);
      if (!presets) return null;
      const named = elementInText(req.text ?? '', presets);
      return { pack: presets.pack, about: presets.about, rules: presets.rules, named: named?.id ?? null, elements: named ? [named, ...presets.elements.filter((e) => e !== named)] : presets.elements };
    },

    /**
     * A new effect from an exemplar (the gallery's "Create effect"): its graph as version 1, in `palette` and set up
     * on `moveId` when given (retargeted from the humanoid move it is made on). The name defaults to the exemplar's.
     */
    async createEffectFromExemplar(user: CurrentUser, input: { projectId: string } & Record<string, unknown>) {
      const { projectId, ...rest } = input;
      const v = parseInput(fromExemplarInput, rest);
      const e = all().find((x) => x.name === v.exemplar);
      if (!e) throw badRequest(`Unknown exemplar "${v.exemplar}". Exemplars: ${all().map((x) => x.name).join(', ')}.`);
      const pack = packFor(e, v.stylePack);
      const palette = v.palette ?? pack?.palette ?? e.palette;
      checkPalette(palette);
      const name = v.name ?? e.title.replace(/\s*\([^()]*\)$/, '');
      const kitted = withKit({ ...structuredClone(e.graph), name, ...(palette ? { palette } : {}) }, e, palette, v.kit);
      let graph: FxGraph = inPack(kitted.graph, pack, palette);
      const placed = v.moveId ? await effects.graphOnMove(user, { projectId, graph, moveId: v.moveId }) : null;
      if (placed) graph = placed.graph;
      const made = await effects.createEffectWithGraph(user, {
        projectId,
        name,
        description: v.description,
        note: noteFor(e, palette, placed, kitted.kit, pack),
        graph,
        keep: placed ? { characterId: placed.characterId, moveId: placed.moveId } : undefined,
      });
      return { ...made, exemplar: exemplarSummary(e), palette, kit: kitted.kit, stylePack: graph.style_pack ?? null, warnings: placed?.warnings ?? [] };
    },
  };
}
