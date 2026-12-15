// Changing the stage of an effect (docs/fxgraph-0.2.md, section 3): what can stand on it and what the user, the
// MCP client or the agent may set. Used by the studio's Stage section, the API (get_stage_options, set_stage) and
// the effect agent, so all three accept and refuse the same things.

import { z } from 'zod';
import { BACKDROPS, GROUNDS, ROLES, motionsSchema, pullSchema, type FxGraph } from './fxgraph';
import { characterMoves, type CharacterInfo } from './character';
import { resolveStage, STAGE, type StageMove, type UserMoves } from './stage';

const DEFAULT_CHARACTERS = ['default:fighter', 'default:target'] as const;

/** One slot's fields; null takes the field back to Automatic. */
const slotInput = z.strictObject({
  character: z
    .string()
    .regex(/^(default:fighter|default:target|none|asset:[A-Za-z0-9_-]+)$/, 'must be default:fighter, default:target, none or asset:<id>')
    .nullable()
    .optional(),
  animation: z.string().min(1).max(80).nullable().optional(),
  start: z.number().min(-10).max(20).nullable().optional(),
  speed: z.number().min(0.05).max(10).nullable().optional(),
  position: z.tuple([z.number(), z.number(), z.number()]).nullable().optional(),
  facing: z.number().min(-360).max(360).nullable().optional(),
  /** a stage motion: dragged to `to` between `start` and `end` (effect seconds), e.g. into a whirlpool */
  pull: pullSchema.nullable().optional(),
  /** what the effect does to the body, in order: knockback, lift, spin, slam, freeze, scale, sink, drag, shake */
  motions: motionsSchema.nullable().optional(),
});

/** set_stage: what changes. A field left out stays; null goes back to Automatic; `performer: null` resets the slot. */
export const setStageInput = z.strictObject({
  role: z.enum(ROLES).nullable().optional(),
  performer: slotInput.nullable().optional(),
  target: slotInput.nullable().optional(),
  backdrop: z.enum(BACKDROPS).nullable().optional(),
  ground: z.enum(GROUNDS).nullable().optional(),
});
export type SetStageInput = z.input<typeof setStageInput>;

/** A user character as the stage sees it: a name for people and its moves. */
export type StageCharacter = { name: string; moves: Record<string, StageMove> };

/** Moves of every character: the defaults from stage.json plus the user characters. */
function movesOf(character: string, users: Record<string, StageCharacter>): Record<string, StageMove> | null {
  if ((DEFAULT_CHARACTERS as readonly string[]).includes(character)) return STAGE.characters[character]?.moves ?? null;
  return users[character]?.moves ?? null;
}

export function userMoves(users: Record<string, StageCharacter>): UserMoves {
  return Object.fromEntries(Object.entries(users).map(([id, c]) => [id, c.moves]));
}

/**
 * Applies a set_stage change to a graph. Unknown characters and animations a character does not have are refused
 * with a message that lists what there is. For a user character the slot keeps the animation's events, so the file
 * plays the same where the asset is missing (section 3.1). Returns a new graph; the input is not changed.
 */
export function applyStage(graph: FxGraph, input: SetStageInput, users: Record<string, StageCharacter> = {}): FxGraph {
  const g = structuredClone(graph);
  if (input.role === null) delete g.role;
  else if (input.role !== undefined) g.role = input.role;
  const stage: Record<string, unknown> = { ...(g.stage ?? {}) };
  for (const key of ['backdrop', 'ground'] as const) {
    if (input[key] === null) delete stage[key];
    else if (input[key] !== undefined) stage[key] = input[key];
  }
  const resolved = resolveStage(g, userMoves(users));
  for (const key of ['performer', 'target'] as const) {
    const patch = input[key];
    if (patch === undefined) continue;
    if (patch === null) {
      delete stage[key];
      continue;
    }
    const slot: Record<string, unknown> = { ...((stage[key] as object | undefined) ?? {}) };
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) delete slot[k];
      else if (v !== undefined) slot[k] = v;
    }
    const character = String(slot.character ?? resolved[key].character);
    if (character !== 'none') {
      const moves = movesOf(character, users);
      if (!moves) throw new Error(`${key}: ${character} is not a character of this project. Characters: ${characterIds(users).join(', ')}.`);
      const anim = slot.animation === undefined ? undefined : String(slot.animation);
      if (anim !== undefined && !moves[anim]) {
        throw new Error(`${key}: ${character} has no animation "${anim}". It has: ${Object.keys(moves).join(', ') || 'none'}.`);
      }
      if (patch.character !== undefined || patch.animation !== undefined) {
        delete slot.events;
        const own = anim !== undefined && users[character] ? moves[anim]!.events : {};
        if (Object.keys(own).length > 0) slot.events = { ...own };
      }
    }
    if (Object.keys(slot).length > 0) stage[key] = slot;
    else delete stage[key];
  }
  if (Object.keys(stage).length > 0) g.stage = stage as FxGraph['stage'];
  else delete g.stage;
  return g;
}

function characterIds(users: Record<string, StageCharacter>) {
  return [...DEFAULT_CHARACTERS, 'none', ...Object.keys(users)];
}

/** What get_stage_options answers: the roles with what each shows, the characters and their moves, the backdrops. */
export function stageOptions(users: Record<string, StageCharacter> = {}) {
  const move = (name: string, m: StageMove) => ({ name, length: m.length, loop: m.loop, events: m.events });
  return {
    roles: ROLES.map((role) => ({ role, shows: resolveStage({ role, layers: [] }).why })),
    characters: [
      ...DEFAULT_CHARACTERS.map((id) => ({
        id,
        name: id === 'default:fighter' ? 'Fighter' : 'Target dummy',
        moves: Object.entries(STAGE.characters[id]!.moves).map(([n, m]) => move(n, m)),
      })),
      { id: 'none', name: 'Nobody (the slot stays empty; its anchors still work)', moves: [] },
      ...Object.entries(users).map(([id, c]) => ({ id, name: c.name, moves: Object.entries(c.moves).map(([n, m]) => move(n, m)) })),
    ],
    backdrops: [...BACKDROPS],
    grounds: [...GROUNDS],
    events: STAGE.events,
    anchors: STAGE.anchors,
  };
}
export type StageOptions = ReturnType<typeof stageOptions>;

/** The stage characters of a project's character assets, keyed "asset:<id>". */
export function stageCharactersOf(
  assets: { id: string; kind: string; fileName: string; meta: { character?: CharacterInfo } | null }[],
): Record<string, StageCharacter> {
  const out: Record<string, StageCharacter> = {};
  for (const a of assets) {
    const info = a.meta?.character;
    if (a.kind === 'character' && info) out[`asset:${a.id}`] = { name: a.fileName.replace(/\.glb$/i, ''), moves: characterMoves(info) };
  }
  return out;
}
