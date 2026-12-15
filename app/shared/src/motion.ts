// Characters and their moves (docs/archive/specs/50-character-first.md): a project holds characters, a character holds moves, an
// effect belongs to one move. The engine measures every move (engine/fx/fx_motion.gd); the result is a MoveAnalysis.
// The default humanoid's analysis is effects/schema/humanoid_moves.json, which the engine writes and its test checks;
// the API reads it (it is kept out of this package so the web bundle does not carry it).

import { z } from 'zod';
import { roleOf, resolveStage, STAGE, type UserMoves } from './stage';
import type { FxGraph } from './fxgraph';

/** Version of the analysis (fx_motion.gd VERSION). A stored analysis of another version is measured again. */
export const MOTION_VERSION = 1;

/** The two characters every project has from the start. */
export const HUMANOID = 'default:humanoid';
export const NO_CHARACTER = 'default:none';
/** The one move of the "none" character. */
export const NO_ANIMATION = 'No animation';

/** `default:humanoid`, `default:none` or `asset:<id>` for an uploaded .glb. */
export type CharacterSource = string;

export type Character = {
  id: string;
  projectId: string;
  name: string;
  source: CharacterSource;
  createdAt: string;
  archivedAt: string | null;
  moveCount: number;
  effectCount: number;
  /** a turntable picture exists (GET /api/characters/:id/turntable); the humanoid's ships with the web app */
  turntable: boolean;
};

export type MoveEvent = { t: number; confidence: number; source: 'measured' | 'file' | 'user' };
export type MovePhase = { name: string; start: number; end: number };
export type MoveArc = {
  /** [t, x, y, z] at 60 Hz from windup to recover */
  points: [number, number, number, number][];
  /** normal of the swing's plane, right-hand rule along the motion */
  normal: [number, number, number];
  center: [number, number, number];
  angle_deg: number;
  direction: 'overhead' | 'upward' | 'left_to_right' | 'right_to_left' | 'thrust' | 'pull';
};
export type MoveShape = {
  /** largest distance of the weapon tip from the hips, in metres */
  reach: number;
  /** the anchor that does the move: weapon_tip, or the casting hand */
  swing_anchor: string;
  peak_speed: number;
  peak_t: number;
  /** around the peak, where the swing anchor moves at half its peak speed or more */
  fast_window: [number, number] | null;
  arc: MoveArc | null;
  ground_contacts: { foot: 'foot_l' | 'foot_r'; t: number; position: [number, number, number] }[];
};
export type MoveTrack = { p: [number, number, number][]; v: [number, number, number][]; s: number[] };
export type MoveRole = 'strike' | 'block' | 'cast' | 'shot' | 'hit' | 'locomotion' | 'idle' | '';
export type MoveAnalysis = {
  version: number;
  move: string;
  length: number;
  loop: boolean;
  role: MoveRole;
  events: Record<string, MoveEvent>;
  phases: MovePhase[];
  shape: MoveShape;
  tracks: { rate: number; anchors: Record<string, MoveTrack> };
};

/** An analysis without its raw tracks: all that placing effects needs. */
export type MoveMeasure = Omit<MoveAnalysis, 'tracks'>;

export type Move = {
  id: string;
  characterId: string;
  name: string;
  /** the animation's name in the source ('' for "No animation") */
  animation: string;
  role: string;
  length: number;
  loop: boolean;
  analysisVersion: number | null;
  /** measured (or file) events; null until the move is analysed */
  events: Record<string, MoveEvent> | null;
  phases: MovePhase[] | null;
  /** event times set by hand (event -> seconds); already applied to `events` and `phases` */
  corrections: Record<string, number>;
  effectCount: number;
  createdAt: string;
};

const ROLE_WORDS: [MoveRole, string[]][] = [
  ['hit', ['hit', 'hurt', 'damage', 'knock', 'death', 'die', 'stagger', 'flinch']],
  ['block', ['block', 'guard', 'parry', 'shield']],
  ['cast', ['cast', 'spell', 'magic', 'summon', 'channel']],
  ['shot', ['shoot', 'shot', 'throw', 'fire', 'bow', 'toss']],
  ['strike', ['strike', 'attack', 'swing', 'slash', 'punch', 'kick', 'smash', 'stab', 'chop', 'combo', 'slam', 'jab']],
  ['locomotion', ['walk', 'run', 'jog', 'sprint', 'jump', 'dash', 'roll', 'move', 'step']],
  ['idle', ['idle', 'stand', 'breath', 'wait', 'survey', 'pose']],
];

/** What a move is for, from its name; '' when the name says nothing (the analysis then decides). Twin of fx_motion.gd. */
export function roleFromName(move: string): MoveRole {
  const n = move.toLowerCase();
  for (const [role, words] of ROLE_WORDS) if (words.some((w) => n.includes(w))) return role;
  return '';
}

/**
 * Which character and move an effect belongs to, from its stage as the player resolves it: the performer's move, or
 * the target's for a hit (the effect is about being hit). Default characters are the humanoid; `asset:<id>` is that
 * uploaded character; nobody on stage is the "none" character with "No animation".
 */
export function effectMoveOf(graph: Pick<FxGraph, 'layers'> & Partial<FxGraph>, users: UserMoves = {}): {
  source: CharacterSource;
  animation: string;
} {
  const st = resolveStage(graph, users);
  const slot = st.performer.character === 'none' ? st.target : st.performer;
  if (slot.character === 'none') return { source: NO_CHARACTER, animation: '' };
  if (slot.character.startsWith('asset:') && users[slot.character]) return { source: slot.character, animation: slot.animation };
  return { source: HUMANOID, animation: slot.animation };
}

/** The stage's name of a character: the humanoid plays as the fighter, "none" is an empty slot. */
export function stageCharacterOf(source: CharacterSource): string {
  if (source === HUMANOID) return 'default:fighter';
  if (source === NO_CHARACTER) return 'none';
  return source;
}

/** The effect role that fits a move: what the character does in it. */
export function effectRoleOf(moveRole: string, source: CharacterSource): FxGraph['role'] {
  if (source === NO_CHARACTER) return 'area';
  switch (moveRole) {
    case 'strike':
    case 'block':
      return 'strike';
    case 'cast':
      return 'cast';
    case 'shot':
      return 'shot';
    case 'hit':
      return 'hit';
    default:
      return 'buff';
  }
}

/** When the move lands: the measured (or file) contact, else the release, else null. */
export function impactOf(a: MoveMeasure | null): number | null {
  return a?.events.contact?.t ?? a?.events.release?.t ?? null;
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * A graph set up on a move (spec 50, "defaults from motion"): role and stage from the character and move (the move's
 * time 0 at effect time 0, its measured events in the slot), `impact` at the measured contact or release, `length`
 * from the move, `phases` from the analysis. A hit move stands in the target slot. The "none" character empties both
 * slots. Layers are kept; a trail on the weapon tip without its own times gets the fast window (trailOnFastWindow).
 */
export function graphForMove(
  base: FxGraph,
  m: { source: CharacterSource; animation: string; length: number; loop: boolean; role: string; analysis: MoveMeasure | null },
): FxGraph {
  const g: FxGraph = structuredClone(base);
  const role = effectRoleOf(m.analysis?.role || m.role, m.source);
  g.role = role;
  if (m.source === NO_CHARACTER) {
    g.stage = { ...(g.stage ?? {}), performer: { character: 'none' }, target: { character: 'none' } };
    delete g.phases;
    return g;
  }
  const events = Object.fromEntries(Object.entries(m.analysis?.events ?? {}).map(([k, e]) => [k, e.t]));
  const slot = { character: stageCharacterOf(m.source), animation: m.animation, start: 0, events };
  g.stage = { ...(g.stage ?? {}), ...(role === 'hit' ? { target: slot } : { performer: slot }) };
  const impact = impactOf(m.analysis);
  if (impact !== null) g.impact = impact; // exactly the event time: the slot's contact lands on impact
  if (!m.loop && m.length > 0) g.length = round3(Math.max(m.length, (g.impact ?? 0) + 0.1));
  if (m.analysis && m.analysis.phases.length > 0) g.phases = m.analysis.phases.map((p) => ({ ...p }));
  else delete g.phases;
  g.layers = g.layers.map((l) => trailOnFastWindow(l, m.analysis));
  return g;
}

/**
 * A trail on the weapon tip (its default anchor) without its own `start` and `life` gets the move's fast window:
 * the ribbon's head runs while the blade moves fastest. Other layers come back unchanged.
 */
export function trailOnFastWindow<L extends FxGraph['layers'][number]>(layer: L, a: { shape: Pick<MoveShape, 'fast_window' | 'swing_anchor'> } | null | undefined): L {
  const fw = a?.shape.fast_window;
  if (layer.type !== 'trail' || !fw || 'start' in layer || 'life' in layer || 'start_at' in layer) return layer;
  if ((layer.anchor ?? 'weapon_tip') !== 'weapon_tip' || a?.shape.swing_anchor !== 'weapon_tip') return layer;
  // rounded to milliseconds inwards, so the trail stays inside the window
  const start = Math.ceil(fw[0] * 1000 - 1e-6) / 1000;
  const end = Math.floor(fw[1] * 1000 + 1e-6) / 1000;
  return { ...layer, start, life: round3(Math.max(0.02, end - start)) };
}

/**
 * What the effect agent reads about a move (get_move_analysis): events, phases and shape facts without the raw
 * tracks or the arc's points, and the settings of a slash sprite that lies in the swing (spin_deg of the chord seen
 * from the side, polar sweep over the arc's angle, flipped for a swing that turns the other way).
 */
export function moveFacts(a: MoveMeasure) {
  const { arc, ...shape } = a.shape;
  let slash: { spin_deg: number; polar: true; polar_span: number; polar_flip: boolean } | null = null;
  if (arc && arc.points.length >= 2) {
    const first = arc.points[0]!;
    const contact = a.events.contact?.t ?? arc.points[arc.points.length - 1]![0];
    const last = arc.points.reduce((best, p) => (Math.abs(p[0] - contact) < Math.abs(best[0] - contact) ? p : best));
    const spin = (Math.atan2(last[2] - first[2], last[1] - first[1]) * 180) / Math.PI;
    slash = { spin_deg: Math.round(spin), polar: true, polar_span: round3(Math.min(1, arc.angle_deg / 360)), polar_flip: arc.normal[2] < 0 };
  }
  return {
    move: a.move,
    length: a.length,
    loop: a.loop,
    role: a.role,
    events: Object.fromEntries(Object.entries(a.events).map(([k, e]) => [k, { t: e.t, confidence: e.confidence, source: e.source }])),
    phases: a.phases,
    shape: {
      ...shape,
      arc: arc ? { normal: arc.normal, center: arc.center, angle_deg: arc.angle_deg, direction: arc.direction, points: arc.points.length } : null,
    },
    slash,
  };
}

/** PATCH /api/moves/:id/events: event times set by hand; null takes a correction back (the measurement shows again). */
export const moveEventsInput = z.strictObject({
  events: z
    .record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Event names are lower case words, like contact.'), z.number().min(0).max(60).nullable())
    .refine((e) => Object.keys(e).length > 0, 'Send at least one event.'),
});
export type MoveEventsInput = z.input<typeof moveEventsInput>;

const round4 = (v: number) => Math.round(v * 10000) / 10000;

/** The phases of a move from its events (twin of fx_motion.gd phases_of). */
export function phasesOf(role: string, ev: Record<string, number>, length: number): MovePhase[] {
  let cuts: [string, number][] = [];
  if ((role === 'strike' || role === 'block') && ev.contact !== undefined) {
    cuts = [['anticipation', 0], ['strike', ev.windup ?? 0], ['follow_through', ev.contact], ['recovery', ev.recover ?? length]];
  } else if ((role === 'cast' || role === 'shot') && ev.release !== undefined) {
    cuts = [['gather', 0], ['release', ev.release], ['recovery', ev.recover ?? length]];
  } else if (role === 'hit' && ev.contact !== undefined) {
    cuts = [['impact', ev.contact], ['recovery', ev.recover ?? length]];
  }
  const clamp = (v: number) => Math.min(length, Math.max(0, v));
  const out: MovePhase[] = [];
  cuts.forEach(([name, at], i) => {
    const a = clamp(at);
    const b = i === cuts.length - 1 ? length : clamp(cuts[i + 1]![1]);
    if (b - a > 0.0001) out.push({ name, start: round4(a), end: round4(b) });
  });
  return out;
}

/** The analysis with the user's event times in place of the measured ones (source "user") and the phases to match. */
export function withCorrections<A extends Pick<MoveAnalysis, 'role' | 'length' | 'events' | 'phases'>>(
  a: A,
  corrections: Record<string, number> | null | undefined,
): A {
  const keys = Object.keys(corrections ?? {});
  if (keys.length === 0) return a;
  const events = { ...a.events };
  for (const k of keys) events[k] = { t: round4(corrections![k]!), confidence: 1, source: 'user' };
  const times = Object.fromEntries(Object.entries(events).map(([k, e]) => [k, e.t]));
  return { ...a, events, phases: phasesOf(a.role, times, a.length) };
}

/** A move an effect is set up on: what graphForMove takes. */
export type MoveTarget = Parameters<typeof graphForMove>[1];

/**
 * Effect time on one move to effect time on another: piecewise linear through the events both moves have (in the
 * order they happen) and their landing moments (contact, else release: a cast's release meets a strike's contact),
 * from 0 to 0 and from the end to the end. An effect time at an event of the first move lands on
 * the same event of the second; past the end it keeps its distance from the end.
 */
export function moveTimeWarp(
  from: Pick<MoveMeasure, 'events' | 'length'> | null,
  to: Pick<MoveMeasure, 'events' | 'length'> | null,
): (t: number) => number {
  if (!from || !to || !(from.length > 0) || !(to.length > 0)) return (t) => t;
  const pairs: [number, number][] = [[0, 0]];
  const common = Object.keys(from.events)
    .filter((k) => to.events[k] !== undefined)
    .map((k) => [from.events[k]!.t, to.events[k]!.t] as [number, number]);
  // the moment a move lands (contact, else release) pairs up even when the two moves name it differently
  const land = (e: Record<string, MoveEvent>) => e.contact?.t ?? e.release?.t;
  const [la, lb] = [land(from.events), land(to.events)];
  if (la !== undefined && lb !== undefined) common.unshift([la, lb]);
  common.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [a, b] of common) {
    const last = pairs[pairs.length - 1]!;
    // a pair that would run time backwards (events in another order) is left out
    if (a > last[0] + 1e-6 && b > last[1] + 1e-6 && a < from.length - 1e-6 && b < to.length - 1e-6) pairs.push([a, b]);
  }
  pairs.push([from.length, to.length]);
  return (t) => {
    if (t <= 0) return t;
    if (t >= from.length) return t - from.length + to.length;
    let i = 1;
    while (pairs[i]![0] < t) i++;
    const [a0, b0] = pairs[i - 1]!;
    const [a1, b1] = pairs[i]!;
    return b0 + ((t - a0) * (b1 - b0)) / (a1 - a0);
  };
}

/** Reach ratio of two moves (weapon tip from the hips), kept within 1/4 and 4; 1 when either is not measured. */
export function reachRatio(from: MoveMeasure | null, to: MoveMeasure | null): number {
  const a = from?.shape.reach ?? 0;
  const b = to?.shape.reach ?? 0;
  if (!(a > 0.05) || !(b > 0.05)) return 1;
  return Math.min(4, Math.max(0.25, b / a));
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/**
 * "Use on another character" (spec 50, section 3): the effect set up on another character's move. Anchors carry
 * over by name (layers keep theirs); the stage, length, phases and `impact` (the measured contact or release) come
 * from the new move (graphForMove); every plain time (layer start and end, sounds, camera keys and shakes) goes
 * through moveTimeWarp, so what sat on the old move's contact sits on the new one's; times given by `start_at`
 * follow the new move's events by themselves.
 * A weapon-tip trail that ran over the old move's fast window runs over the new one's. Sizes scale with the reach
 * ratio through the graph's `scale` (format 0.2: layer sizes and offsets, not anchor positions).
 */
export function retargetGraph(graph: FxGraph, from: MoveMeasure | null, to: MoveTarget): FxGraph {
  const warp = moveTimeWarp(from, to.analysis);
  const at = (t: number) => round6(Math.max(0, warp(t)));
  const g: FxGraph = structuredClone(graph);
  g.layers = g.layers.map((layer) => {
    const l = { ...layer } as Record<string, unknown> & FxGraph['layers'][number];
    const bare = { ...l };
    delete bare.start;
    delete bare.life;
    const onWindow = trailOnFastWindow(bare, from);
    const start = typeof l.start === 'number' ? l.start : 0;
    const life = typeof l.life === 'number' ? l.life : null;
    if (
      l.type === 'trail' &&
      !('start_at' in l) &&
      typeof onWindow.start === 'number' &&
      Math.abs(onWindow.start - start) < 0.002 &&
      life !== null &&
      Math.abs((onWindow.life as number) - life) < 0.002
    ) {
      delete l.start;
      delete l.life;
      return l; // graphForMove puts the new fast window on it
    }
    if ('start_at' in l) return l;
    if (typeof l.start === 'number') l.start = at(start);
    if (life !== null) l.life = round6(Math.max(0.01, at(start + life) - at(start)));
    return l;
  });
  if (g.sounds) g.sounds = g.sounds.map((s) => (s.start_at === undefined && typeof s.start === 'number' ? { ...s, start: at(s.start) } : s));
  if (g.camera) {
    g.camera = {
      ...g.camera,
      keys: g.camera.keys.map((k) => (k.start_at === undefined ? { ...k, t: at(k.t) } : k)),
      ...(g.camera.shake ? { shake: g.camera.shake.map((s) => (s.start_at === undefined ? { ...s, t: at(s.t) } : s)) } : {}),
    };
  }
  const out = graphForMove(g, to);
  // impact lands on the new move's contact (or release), as for a new effect; without one it moves with the times
  if (typeof graph.impact === 'number' && impactOf(to.analysis) === null) out.impact = at(graph.impact);
  if (!to.loop && to.length > 0) out.length = round3(Math.max(to.length, (out.impact ?? 0) + 0.1));
  const k = reachRatio(from, to.analysis);
  if (Math.abs(k - 1) > 0.005) out.scale = round3((graph.scale ?? 1) * k);
  return out;
}

/** The humanoid move an effect made without one is cut to, and why (pickMove). */
export type PickedMove = { animation: string; role: NonNullable<FxGraph['role']>; heavy: boolean; why: string };

const MOVE_WORDS: [RegExp, string, NonNullable<FxGraph['role']>, string][] = [
  [/\b(spin|spins|spinning|whirl\w*|twirl\w*|cyclone)\b/, 'strike_spin', 'strike', 'a spin'],
  [/\b(slam\w*|smash\w*|crush\w*|pound\w*|cleave\w*|hammer\w*|overhead)\b/, 'strike_heavy', 'strike', 'a heavy slam'],
  [/\b(block\w*|parry|parries|guard\w*)\b/, 'block', 'strike', 'a block'],
  [/\b(projectile\w*|bolt\w*|arrow\w*|shoot\w*|shot|fireball\w*|missile\w*|throw\w*|bullet\w*)\b/, 'shoot', 'shot', 'a projectile'],
  [/\b(cast\w*|spell\w*|summon\w*|channel\w*|incantation)\b/, 'cast', 'cast', 'a cast'],
  [/\b(slash\w*|strike\w*|swing\w*|cuts?|stab\w*|sword\w*|blade\w*|punch\w*|jab\w*|kick\w*|melee|attack\w*|chop\w*)\b/, 'strike_light', 'strike', 'a strike'],
];
const HEAVY_WORDS = /\b(heavy|slam\w*|smash\w*|crush\w*|massive|huge|mighty|devastating|pound\w*)\b/;

/**
 * The humanoid move for an effect made without a move (compose_effect, the bench, "New effect" without one), from
 * its role and the words of its description and name: a strike goes to strike_light, a heavy one (heavy tag, class,
 * power 3 or words like slam) to strike_heavy, a spin to strike_spin; a shot to shoot, a cast to cast, a block to
 * block. A graph whose role comes from its file or archetype keeps that role; a graph with only the fallback role
 * takes the role of the first move its words name. `heavy` picks the target's reaction (hit_heavy, else hit_light).
 * null when the performer is already set, or when neither the role nor the words name a move (the stage then shows
 * the fallback, a target taking a light hit).
 */
export function pickMove(g: Pick<FxGraph, 'layers'> & Partial<FxGraph>, text = ''): PickedMove | null {
  if (g.stage?.performer?.animation || (g.stage?.performer?.character && g.stage.performer.character !== 'default:fighter')) return null;
  const words = `${text} ${g.name ?? ''}`.toLowerCase().replaceAll('_', ' ');
  const tag = g.tags?.[0] ?? '';
  const power = Number((g.tags ?? []).find((t) => /^p\d$/.test(t))?.slice(1) ?? 0);
  const heavyBy = STAGE.heavy_tags.includes(tag)
    ? `the ${tag} type is heavy`
    : g.class === 'heavy'
      ? 'its class is heavy'
      : power >= 3
        ? `power ${power}`
        : HEAVY_WORDS.exec(words)?.[0] ? `the description says "${HEAVY_WORDS.exec(words)![0]}"` : null;
  const heavy = heavyBy !== null;
  const named = MOVE_WORDS.find(([re]) => re.test(words));
  const said = named ? `the description says "${named[0].exec(words)![0]}"` : '';
  const { role, from } = roleOf(g);
  const by = from === 'role' ? `role ${role}` : from === 'tag' ? `the ${tag} type is a ${role}` : `a ${role} by its ${from}`;
  if (from !== 'fallback') {
    switch (role) {
      case 'strike': {
        if (STAGE.spin_tags.includes(tag) || named?.[1] === 'strike_spin') return { animation: 'strike_spin', role, heavy, why: `${by}, and ${STAGE.spin_tags.includes(tag) ? 'it spins' : said}` };
        if (named?.[1] === 'block') return { animation: 'block', role, heavy, why: `${by}, and ${said}` };
        if (heavy) return { animation: 'strike_heavy', role, heavy, why: `${by}, and ${heavyBy}` };
        return { animation: 'strike_light', role, heavy, why: by };
      }
      case 'shot':
        return { animation: 'shoot', role, heavy, why: by };
      case 'cast':
        return { animation: 'cast', role, heavy, why: by };
      default:
        return null; // area, buff, hit: the stage's own choice for the role stands
    }
  }
  if (!named) return null;
  const [, animation, picked, what] = named;
  const strong = animation === 'strike_light' && heavy ? 'strike_heavy' : animation;
  return {
    animation: strong,
    role: picked,
    heavy: heavy || strong === 'strike_heavy',
    why: `${said}: ${what}${strong !== animation ? `, and ${heavyBy}` : ''}`,
  };
}

/**
 * The stage of a graph made without a move, set from pickMove: the role (when it was only the fallback), the fighter
 * doing the picked move (its contact or release synced to `impact` by the stage, so the graph's own times stay) and
 * the target's reaction by strength (hit_heavy or hit_light; none for a cast). Unchanged without a pick, or when the
 * stage already shows that for the graph's role.
 */
export function stageForPick(g: FxGraph, pick: PickedMove | null): FxGraph {
  if (!pick) return g;
  // already what the stage shows for the role: the file stays as it is
  const now = resolveStage(g);
  const reaction = pick.role === 'cast' ? null : pick.heavy ? 'hit_heavy' : 'hit_light';
  const same = now.performer.character === 'default:fighter' && now.performer.animation === pick.animation;
  if (same && (reaction === null || (now.target.character === 'default:target' && now.target.animation === reaction))) return g;
  const out: FxGraph = structuredClone(g);
  if (roleOf(out).from === 'fallback') out.role = pick.role;
  const target = out.stage?.target ?? (pick.role === 'cast' ? undefined : { character: 'default:target', animation: pick.heavy ? 'hit_heavy' : 'hit_light' });
  out.stage = {
    ...(out.stage ?? {}),
    performer: { ...(out.stage?.performer ?? {}), character: 'default:fighter', animation: pick.animation },
    ...(target ? { target } : {}),
  };
  return out;
}
