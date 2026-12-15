// The stage of an effect and the resolution of event-relative times (docs/fxgraph-0.2.md, sections 2.1, 3.3, 5).
// TypeScript twin of engine/fx/fx_stage.gd, which is the reference: both run the shared fixture
// effects/schema/resolve_fixture.json in their tests. Data (roles, tags, moves and events) comes from
// effects/schema/stage.json, which the engine writes.

import rawStage from '../../../effects/schema/stage.json' with { type: 'json' };
import { ROLES, type FxGraph, type FxMotion, type FxPull } from './fxgraph';

type Role = (typeof ROLES)[number];
export type StageMove = { length: number; loop: boolean; weapon: boolean; events: Record<string, number> };
type StageData = {
  role_by_tag: Record<string, Role>;
  heavy_tags: string[];
  spin_tags: string[];
  knockdown_tags: string[];
  far: [number, number, number];
  preroll_max: number;
  characters: Record<string, { moves: Record<string, StageMove> }>;
  events: string[];
  anchors: { name: string; info: string }[];
};

export const STAGE = rawStage as unknown as StageData;
const MOVES: Record<string, StageMove> = STAGE.characters['default:fighter']!.moves;

type Vec3 = [number, number, number];
export type ResolvedSlot = {
  character: string;
  animation: string;
  start: number;
  speed: number;
  position: Vec3;
  facing: number;
  events: Record<string, number>;
  sync?: string;
  /** a stage motion (docs/tendrils-water-pull.md), kept as given */
  pull?: FxPull;
  /** what the effect does to the body (engine/fx/fx_motions.gd), kept as given */
  motions?: FxMotion[];
};
export type ResolvedStage = {
  role: Role;
  roleFrom: 'role' | 'tag' | 'projectile layer' | 'fallback';
  performer: ResolvedSlot;
  target: ResolvedSlot;
  preroll: number;
  /** what the stage shows, in words: "strike: fighter strike light, target hit light" (as fx_stage.gd says it) */
  why: string;
  warnings: string[];
};

type GraphLike = Pick<FxGraph, 'layers'> & Partial<Pick<FxGraph, 'role' | 'stage' | 'tags' | 'impact' | 'length' | 'class'>>;

const snap = (v: number) => Math.round(v * 1e6) / 1e6;
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** Role of the effect: `role`, else from the archetype tag, else `shot` with a projectile layer, else `hit`. */
export function roleOf(g: GraphLike): { role: Role; from: ResolvedStage['roleFrom'] } {
  if (g.role && (ROLES as readonly string[]).includes(g.role)) return { role: g.role, from: 'role' };
  const tag = g.tags?.[0] ?? '';
  const byTag = STAGE.role_by_tag[tag];
  if (byTag) return { role: byTag, from: 'tag' };
  if (tag.startsWith('ev_') && tag.endsWith('_hit')) return { role: 'hit', from: 'tag' };
  if (g.layers.some((l) => l.type === 'projectile')) return { role: 'shot', from: 'projectile layer' };
  return { role: 'hit', from: 'fallback' };
}

/** When the bolt leaves the hand: the earliest projectile (or low lightning) layer, else `impact`. */
export function launchTime(g: GraphLike): number {
  let t = Infinity;
  for (const l of g.layers) {
    const from = Array.isArray(l.from) ? (l.from as number[]) : l.type === 'projectile' ? [-3, 1.2, 1.5] : [0, 6, 0];
    if (l.type === 'projectile' || (l.type === 'lightning' && num(from[1], 6) < 3)) t = Math.min(t, num(l.start, 0));
  }
  return t === Infinity ? num(g.impact, 0) : t;
}

/** Moves of user characters ("asset:<id>" -> animation -> move), from their asset meta (section 7.4). */
export type UserMoves = Record<string, Record<string, StageMove>>;

/**
 * The two slots with role defaults, `stage` overrides, events and automatic start times. `users`: moves of the user
 * characters that are loaded; any other asset character stands in as the default figure, as in a player without it.
 */
export function resolveStage(g: GraphLike, users: UserMoves = {}): ResolvedStage {
  const { role, from } = roleOf(g);
  const tag = g.tags?.[0] ?? '';
  const heavy = STAGE.heavy_tags.includes(tag) || g.class === 'heavy';
  const impact = num(g.impact, 0);
  type Draft = Omit<ResolvedSlot, 'start' | 'speed' | 'facing' | 'events'> & {
    syncTime?: number;
    start?: number;
    speed?: number;
    facing?: number;
    events?: Record<string, number>;
  };
  let perf: Draft;
  let targ: Draft;
  const far = STAGE.far;
  switch (role) {
    case 'strike':
      perf = {
        character: 'default:fighter',
        animation: STAGE.spin_tags.includes(tag) ? 'strike_spin' : heavy ? 'strike_heavy' : 'strike_light',
        position: [-1.1, 0, 0],
        sync: 'contact',
        syncTime: impact,
      };
      targ = { character: 'default:target', animation: heavy ? 'hit_heavy' : 'hit_light', position: [0, 0, 0] };
      break;
    case 'shot':
      perf = { character: 'default:fighter', animation: 'shoot', position: far, sync: 'release', syncTime: launchTime(g) };
      targ = { character: 'default:target', animation: 'hit_light', position: [0, 0, 0] };
      break;
    case 'cast':
      perf = { character: 'default:fighter', animation: 'cast', position: [0, 0, 0], sync: 'release', syncTime: launchTime(g) };
      targ = { character: 'none', animation: 'hit_light', position: [3.4, 0, -1.6] };
      break;
    case 'area':
      perf = { character: 'default:fighter', animation: 'cast', position: far, sync: 'release', syncTime: launchTime(g) };
      targ = { character: 'default:target', animation: 'hit_heavy', position: [0, 0, 0] };
      break;
    case 'hit':
      perf = { character: 'none', animation: 'strike_light', position: [-1.1, 0, 0], sync: 'contact', syncTime: impact };
      targ = {
        character: 'default:target',
        animation: STAGE.knockdown_tags.includes(tag) ? 'knockdown' : 'hit_light',
        position: [0, 0, 0],
      };
      break;
    default:
      perf = { character: 'default:fighter', animation: 'idle', position: [0, 0, 0] };
      targ = { character: 'none', animation: 'hit_light', position: [1.1, 0, 0] };
  }
  targ.sync = 'contact';
  targ.syncTime = impact;
  const overrides = [g.stage?.performer, g.stage?.target];
  [perf, targ].forEach((s, i) => {
    const o = overrides[i];
    if (!o) return;
    for (const k of ['character', 'animation', 'start', 'speed', 'position', 'facing', 'events', 'pull', 'motions'] as const) {
      if (o[k] !== undefined && o[k] !== null) (s as Record<string, unknown>)[k] = o[k];
    }
  });
  const facing = (s: Draft, other: Draft, alone: number) => {
    if (s.facing !== undefined) return s.facing;
    const dx = other.position[0] - s.position[0];
    const dz = other.position[2] - s.position[2];
    return Math.hypot(dx, dz) < 0.01 ? alone : Math.round((Math.atan2(-dz, dx) * 180) / Math.PI * 100) / 100;
  };
  perf.facing = facing(perf, targ, 0);
  targ.facing = facing(targ, perf, 180);
  const warnings: string[] = [];
  let preroll = 0;
  const done = [perf, targ].map((s, i): ResolvedSlot => {
    let shown = s.character;
    const own = users[s.character];
    if (s.character.startsWith('asset:') && !own) shown = i === 1 ? 'default:target' : 'default:fighter';
    const moves = own ?? MOVES;
    let anim = s.animation;
    if (!moves[anim]) {
      const fallback = moves.idle ? 'idle' : Object.keys(moves)[0];
      warnings.push(`unknown move '${anim}', ${fallback ?? 'the rest pose'} is played`);
      anim = fallback ?? anim;
    }
    const events = { ...(moves[anim]?.events ?? {}), ...(s.events ?? {}) };
    const speed = Math.max(0.01, num(s.speed, 1));
    let start = s.start;
    if (start === undefined) start = s.sync && s.sync in events ? snap(num(s.syncTime, 0) - events[s.sync]! / speed) : 0;
    if (shown !== 'none') preroll = Math.max(preroll, -start);
    const pull = s.pull ? { pull: s.pull } : {};
    const motions = s.motions?.length ? { motions: s.motions } : {};
    return { character: s.character, animation: anim, start, speed, position: s.position, facing: s.facing!, events, sync: s.sync, ...pull, ...motions };
  });
  // a layer keyed to an event the move does not have plays at the move's start, silently: after a change of move (a
  // strike's contact on a cast) that is a burst at 0 s (spec 93d)
  const missing = new Map<string, number[]>();
  g.layers.forEach((l, i) => {
    const at = typeof (l as { start_at?: unknown }).start_at === 'string' ? String((l as { start_at?: unknown }).start_at) : '';
    if (!at || at === 'impact') return;
    const slot = at.startsWith('target:') ? done[1]! : done[0]!;
    const ev = at.startsWith('target:') ? at.slice('target:'.length) : at;
    if (!(ev in slot.events)) missing.set(at, [...(missing.get(at) ?? []), i]);
  });
  for (const [at, ls] of missing) {
    const slot = at.startsWith('target:') ? done[1]! : done[0]!;
    const has = Object.keys(slot.events);
    warnings.push(`layer${ls.length > 1 ? 's' : ''} ${ls.join(', ')} start at '${at}', which the move ${slot.animation} does not have: ${ls.length > 1 ? 'they play' : 'it plays'} at the move's start (${snap(slot.start)} s). Use impact${has.length ? ` or one of ${has.join(', ')}` : ''}.`);
  }
  return {
    role,
    roleFrom: from,
    performer: done[0]!,
    target: done[1]!,
    preroll: snap(Math.min(STAGE.preroll_max, preroll)),
    why: whyOf(role, done[0]!, done[1]!),
    warnings,
  };
}

function whyOf(role: Role, perf: { character: string; animation: string }, targ: { character: string; animation: string }) {
  const p = perf.character !== 'none' ? `fighter ${perf.animation.replaceAll('_', ' ')}` : 'no performer';
  const t = targ.character !== 'none' ? `target ${targ.animation.replaceAll('_', ' ')}` : 'no target';
  return `${role}: ${p}, ${t}`;
}

/** Effect time at which `event` of a slot happens. */
export function eventTime(slot: ResolvedSlot, event: string): number {
  const e = slot.events[event];
  return e === undefined ? slot.start : slot.start + e / slot.speed;
}

/** Effect time of `start` counted from `at`: '' plain seconds, 'impact', a performer event or 'target:<event>'. */
export function startOf(stage: ResolvedStage, impact: number, at: string, start: number): number {
  if (at === '') return start;
  if (at === 'impact') return impact + start;
  if (at.startsWith('target:')) return eventTime(stage.target, at.slice('target:'.length)) + start;
  return eventTime(stage.performer, at) + start;
}

/**
 * The graph with every layer's `start_at` resolved to plain seconds: what exporters read. A resolved start below 0
 * becomes 0 (with a warning). The input is not changed.
 */
export function resolveGraph<G extends GraphLike>(g: G, users: UserMoves = {}): { graph: G; warnings: string[] } {
  const stage = resolveStage(g, users);
  const warnings: string[] = [];
  const length = num(g.length, 1);
  const impact = num(g.impact, 0);
  let used = false;
  const layers = g.layers.map((layer, i) => {
    if (!('start_at' in layer)) return layer;
    used = true;
    const { start_at: at, ...rest } = layer;
    let t = startOf(stage, impact, String(at ?? ''), num(layer.start, 0));
    if (t < 0) {
      warnings.push(`layer ${i} starts ${(-t).toFixed(3)} s before the effect; set to 0`);
      t = 0;
    } else if (t > length) {
      warnings.push(`layer ${i} starts after the end of the effect (${t.toFixed(3)} s)`);
    }
    const out: Record<string, unknown> = { ...rest };
    if (Math.abs(t) > 5e-7) out.start = snap(t);
    else delete out.start;
    return out as typeof layer;
  });
  const graph = { ...g, layers };
  if (g.layers.length > 0 && (g.stage || used)) {
    const slot = (s: ResolvedSlot) => ({
      character: s.character,
      animation: s.animation,
      start: s.start,
      speed: s.speed,
      position: s.position,
      facing: s.facing,
      events: s.events,
      ...(s.pull ? { pull: s.pull } : {}),
      ...(s.motions?.length ? { motions: s.motions } : {}),
    });
    graph.stage = {
      performer: slot(stage.performer),
      target: slot(stage.target),
      ...(g.stage?.ground ? { ground: g.stage.ground } : {}),
      ...(g.stage?.backdrop ? { backdrop: g.stage.backdrop } : {}),
    } as G['stage'];
  }
  return { graph, warnings };
}

/** The style packs on the semi-real look (engine/fx/fx_look.gd REALISTIC_BASED): their stage set is grit. */
export const SEMI_REAL_PACKS = ['realistic', 'scifi_hologram', 'dark_fantasy'] as const;

/**
 * The graph as the studio preview shows it: a stage without a backdrop gets the set of its look, grit for the
 * semi-real packs and calm for every other look, so no effect is shown on the old meadow unless it asks for it.
 * The file is not changed, and the engine's own default (meadow, or dark for the semi-real packs) stays for the game
 * camera and the regression shots.
 */
export function withPreviewStage<G extends Partial<Pick<FxGraph, 'stage' | 'style_pack'>>>(g: G): G {
  if (g.stage?.backdrop) return g;
  const set = (SEMI_REAL_PACKS as readonly string[]).includes(String(g.style_pack ?? '')) ? 'grit' : 'calm';
  return { ...g, stage: { ...(g.stage ?? {}), backdrop: set, ...(g.stage?.ground ? {} : { ground: set }) } };
}

/** The stages the studio's stage switcher offers (preview only), grit first; `saved` shows the effect's own. */
export const PREVIEW_STAGES = ['grit', 'calm', 'meadow', 'dark', 'neutral', 'saved'] as const;
export type PreviewStageChoice = (typeof PREVIEW_STAGES)[number];

/**
 * The graph on the stage picked in the studio's switcher: its backdrop and ground set to the pick (the effect's own
 * stage for `saved`, with the look's set when it names none). Characters, roles and motions are kept, so a project's
 * own character stays on stage. The file is not changed.
 */
export function onPreviewStage<G extends Partial<Pick<FxGraph, 'stage' | 'style_pack'>>>(g: G, choice: PreviewStageChoice): G {
  if (choice === 'saved') return withPreviewStage(g);
  const ground = g.stage?.ground === 'none' ? 'none' : choice;
  return { ...g, stage: { ...(g.stage ?? {}), backdrop: choice, ground } };
}
