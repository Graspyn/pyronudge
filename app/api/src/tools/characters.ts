import { Readable } from 'node:stream';
import { asc, eq, sql } from 'drizzle-orm';
import {
  MOTION_VERSION,
  moveEventsInput,
  withCorrections,
  type AssetMeta,
  type Character,
  type Move,
  type MoveAnalysis,
} from '@fx/shared';
import { movesToAnalyse } from '../characters';
import { assets, characters, moves } from '../db/schema';
import { ApiError, badRequest, notFound } from '../errors';
import { isId } from '../ids';
import { parseInput } from './input';
import { and, iso, isNull, ownedProject, type CurrentUser, type ToolDeps } from './context';

type CharacterRow = typeof characters.$inferSelect;
type MoveRow = typeof moves.$inferSelect;

// written out with table names: drizzle leaves column names unqualified in a one-table select
const moveCount = sql<number>`(select count(*) from moves m where m.character_id = "characters"."id")`.mapWith(Number);
const characterEffects = sql<number>`(select count(*) from effects e
  where e.character_id = "characters"."id" and e.deleted_at is null)`.mapWith(Number);
const moveEffects = sql<number>`(select count(*) from effects e where e.move_id = "moves"."id" and e.deleted_at is null)`.mapWith(Number);

const SOURCE_ORDER: Record<string, number> = { 'default:humanoid': 0, 'default:none': 1 };

const toCharacter = (r: CharacterRow, counts: { moveCount: number; effectCount: number }): Character => ({
  id: r.id,
  projectId: r.projectId,
  name: r.name,
  source: r.source,
  createdAt: r.createdAt.toISOString(),
  archivedAt: iso(r.archivedAt),
  moveCount: counts.moveCount,
  effectCount: counts.effectCount,
  turntable: r.turntableKey !== null,
});

/** The stored analysis of the current version with the user's corrections applied; null when there is none. */
const analysisOf = (r: MoveRow): MoveAnalysis | null =>
  r.analysisVersion === MOTION_VERSION && r.analysis ? withCorrections(r.analysis as MoveAnalysis, r.corrections) : null;

const toMove = (r: MoveRow, effectCount: number): Move => {
  const a = analysisOf(r);
  return {
    id: r.id,
    characterId: r.characterId,
    name: r.name,
    animation: r.animation,
    role: r.role,
    length: r.lengthS,
    loop: r.loop,
    analysisVersion: r.analysisVersion,
    events: a?.events ?? null,
    phases: a?.phases ?? null,
    corrections: r.corrections ?? {},
    effectCount,
    createdAt: r.createdAt.toISOString(),
  };
};

/** The analysis without its raw tracks, or with the tracks cut to a time window [from, to] in seconds. */
export function compactAnalysis(a: MoveAnalysis, window?: { from: number; to: number }) {
  const { tracks, ...rest } = a;
  if (!window) return rest;
  const i0 = Math.max(0, Math.floor(window.from * tracks.rate));
  const i1 = Math.ceil(window.to * tracks.rate) + 1;
  const anchors = Object.fromEntries(
    Object.entries(tracks.anchors).map(([k, t]) => [k, { p: t.p.slice(i0, i1), v: t.v.slice(i0, i1), s: t.s.slice(i0, i1) }]),
  );
  return { ...rest, tracks: { rate: tracks.rate, from: i0 / tracks.rate, anchors } };
}

export function characterTools(deps: ToolDeps) {
  const { db } = deps;

  async function ownedCharacter(user: CurrentUser, id: unknown): Promise<CharacterRow> {
    if (!isId(id)) throw notFound('Character');
    const [row] = await db
      .select()
      .from(characters)
      .where(and(eq(characters.id, id), eq(characters.ownerId, user.id), isNull(characters.archivedAt)));
    if (!row) throw notFound('Character');
    return row;
  }

  async function ownedMove(user: CurrentUser, id: unknown): Promise<{ move: MoveRow; character: CharacterRow }> {
    if (!isId(id)) throw notFound('Move');
    const [row] = await db
      .select({ move: moves, character: characters })
      .from(moves)
      .innerJoin(characters, eq(characters.id, moves.characterId))
      .where(and(eq(moves.id, id), eq(characters.ownerId, user.id), isNull(characters.archivedAt)));
    if (!row) throw notFound('Move');
    return row;
  }

  /** The .glb and the mapping of an uploaded character. */
  async function characterFile(character: CharacterRow) {
    const [asset] = await db.select().from(assets).where(eq(assets.id, character.source.slice('asset:'.length)));
    const info = (asset?.meta as AssetMeta | null)?.character;
    if (!asset || !info) throw notFound('Character file');
    const chunks: Buffer[] = [];
    for await (const chunk of await deps.storage.get(asset.storageKey)) chunks.push(Buffer.from(chunk as Uint8Array));
    return { asset, info, glb: Buffer.concat(chunks) };
  }

  /** Measures the moves of an uploaded character that have no analysis of the current version (needs the engine). */
  async function analyse(character: CharacterRow): Promise<number> {
    if (!character.source.startsWith('asset:')) return 0;
    const todo = await movesToAnalyse(db, character.id);
    if (todo.length === 0) return 0;
    if (!deps.motion) throw new ApiError(503, 'engine_missing', 'Measuring moves needs the engine. Install Godot 4.7 and set GODOT_PATH.');
    const { info, glb } = await characterFile(character);
    const anims = info.animations.filter((a) => todo.some((m) => m.animation === a.name));
    const result = await deps.motion({
      character: character.source,
      glb,
      mapping: info.mapping as Record<string, string>,
      loop: Object.fromEntries(anims.map((a) => [a.name, a.loop])),
      events: Object.fromEntries(anims.filter((a) => Object.keys(a.events).length > 0).map((a) => [a.name, a.events])),
      moves: anims.map((a) => a.name),
    });
    for (const m of todo) {
      const a = result[m.animation];
      if (!a) continue;
      await db
        .update(moves)
        .set({ analysis: a, analysisVersion: a.version, role: a.role || m.role, lengthS: a.length, loop: a.loop })
        .where(eq(moves.id, m.id));
    }
    return todo.length;
  }

  /** Renders and stores the turntable picture of an uploaded character (needs the engine). */
  async function renderTurntable(character: CharacterRow): Promise<boolean> {
    if (!character.source.startsWith('asset:') || !deps.turntable) return false;
    const { asset, info, glb } = await characterFile(character);
    const png = await deps.turntable({ character: character.source, glb, mapping: info.mapping as Record<string, string> });
    const key = `${asset.storageKey.replace(/\/[^/]*$/, '')}/turntable.png`;
    await deps.storage.put(key, Readable.from(png), { contentType: 'image/png', bytes: png.length });
    await db.update(characters).set({ turntableKey: key }).where(eq(characters.id, character.id));
    return true;
  }

  const tools = {
    /** The characters of a project: the humanoid and "none" first, then uploaded ones by date. */
    async listCharacters(user: CurrentUser, input: { projectId: string }): Promise<Character[]> {
      const project = await ownedProject(deps, user, input.projectId);
      const rows = await db
        .select({ character: characters, moveCount, effectCount: characterEffects })
        .from(characters)
        .where(and(eq(characters.projectId, project.id), isNull(characters.archivedAt)))
        .orderBy(asc(characters.createdAt));
      return rows
        .map((r) => toCharacter(r.character, r))
        .sort((a, b) => (SOURCE_ORDER[a.source] ?? 2) - (SOURCE_ORDER[b.source] ?? 2));
    },

    /** One character with its moves (events and phases, no tracks). */
    async getCharacter(user: CurrentUser, input: { id: string }): Promise<Character & { moves: Move[] }> {
      const row = await ownedCharacter(user, input.id);
      const [counts] = await db
        .select({ moveCount, effectCount: characterEffects })
        .from(characters)
        .where(eq(characters.id, row.id));
      const list = await db
        .select({ move: moves, effectCount: moveEffects })
        .from(moves)
        .where(eq(moves.characterId, row.id))
        .orderBy(asc(moves.name));
      return { ...toCharacter(row, counts!), moves: list.map((m) => toMove(m.move, m.effectCount)) };
    },

    /**
     * The measured motion of a move. Uploaded characters are measured on first use (or when the analysis version
     * changed). `from`/`to` (seconds): include the anchors' tracks of that window; without them no tracks.
     */
    async getMoveAnalysis(
      user: CurrentUser,
      input: {
        id: string;
        from?: number | undefined;
        to?: number | undefined;
        tracks?: boolean | undefined;
        /** do not measure a stale move now (the caller goes on without the analysis) */
        skipMeasure?: boolean | undefined;
      },
    ) {
      let { move, character } = await ownedMove(user, input.id);
      if (move.analysisVersion !== MOTION_VERSION && character.source.startsWith('asset:') && !input.skipMeasure) {
        await analyse(character);
        ({ move, character } = await ownedMove(user, input.id));
      }
      const a = analysisOf(move);
      const window =
        input.tracks === true
          ? { from: 0, to: move.lengthS }
          : input.from !== undefined || input.to !== undefined
            ? { from: Math.max(0, input.from ?? 0), to: Math.min(move.lengthS, input.to ?? move.lengthS) }
            : undefined;
      return {
        move: toMove(move, 0),
        character: { id: character.id, projectId: character.projectId, name: character.name, source: character.source },
        analysis: a ? compactAnalysis(a, window) : null,
      };
    },

    /**
     * Event times set by hand (a dragged marker on the character page): they win over the measurement in the move's
     * events and phases, and in effects made for the move from now on. null takes a correction back.
     */
    async setMoveEvents(user: CurrentUser, input: { id: string } & Record<string, unknown>): Promise<Move> {
      const { id, ...rest } = input;
      const { move } = await ownedMove(user, id);
      const { events } = parseInput(moveEventsInput, rest);
      const next = { ...(move.corrections ?? {}) };
      for (const [k, v] of Object.entries(events)) {
        if (v === null) delete next[k];
        else if (move.lengthS > 0 && v > move.lengthS + 1e-6) throw badRequest(`${k} at ${v} s is after the end of the move (${move.lengthS} s).`);
        else next[k] = Math.round(v * 10000) / 10000;
      }
      const [row] = await db.update(moves).set({ corrections: next }).where(eq(moves.id, move.id)).returning();
      const [count] = await db.select({ n: moveEffects }).from(moves).where(eq(moves.id, move.id));
      return toMove(row!, count?.n ?? 0);
    },

    /** The turntable picture of an uploaded character (8 views side by side, PNG); 404 until it is rendered. */
    async characterTurntable(user: CurrentUser, input: { id: string }) {
      const row = await ownedCharacter(user, input.id);
      if (!row.turntableKey) throw notFound('Turntable');
      const fileName = 'turntable.png';
      if (deps.storage.prefersSignedUrls) return { redirect: await deps.storage.signedUrl(row.turntableKey, { expiresInS: 600, fileName }) };
      return { stream: await deps.storage.get(row.turntableKey), mime: 'image/png', size: -1, range: null, fileName };
    },

    /** Renders the turntable picture of an uploaded character now (done after an upload in the background). */
    async renderCharacterTurntable(user: CurrentUser, input: { id: string }): Promise<{ rendered: boolean }> {
      return { rendered: await renderTurntable(await ownedCharacter(user, input.id)) };
    },

    /** Measures the moves of an uploaded character now (after an upload, or a changed mapping). */
    async analyseCharacter(user: CurrentUser, input: { id: string }): Promise<{ measured: number }> {
      return { measured: await analyse(await ownedCharacter(user, input.id)) };
    },
  };
  return tools;
}
