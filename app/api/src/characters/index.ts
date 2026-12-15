// Characters and moves of a project (spec 50): the rows every project has, the rows an uploaded character gets, and
// the step at startup that brings older databases up to date (default characters for every project, a character for
// every uploaded .glb, every effect assigned to a move). Everything here is idempotent: it only adds what is missing.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  effectMoveOf,
  HUMANOID,
  MOTION_VERSION,
  NO_ANIMATION,
  NO_CHARACTER,
  parseGraph,
  roleFromName,
  stageCharactersOf,
  upgradeGraph,
  userMoves,
  type AssetMeta,
  type MoveAnalysis,
} from '@fx/shared';
import type { Db } from '../db';
import { assets, characters, effects, effectVersions, moves, projects } from '../db/schema';
import { newId } from '../ids';

type HumanoidFile = { version: number; character: string; moves: Record<string, MoveAnalysis> };

let humanoid: HumanoidFile | null = null;
/** The default humanoid's ten moves as the engine measured them (effects/schema/humanoid_moves.json). */
export function humanoidMotion(): HumanoidFile {
  humanoid ??= JSON.parse(
    readFileSync(fileURLToPath(new URL('../../../../effects/schema/humanoid_moves.json', import.meta.url)), 'utf8'),
  ) as HumanoidFile;
  return humanoid;
}

export const DEFAULT_NAMES: Record<string, string> = { [HUMANOID]: 'Humanoid', [NO_CHARACTER]: 'No character' };

type CharacterRow = typeof characters.$inferSelect;
type AssetRow = typeof assets.$inferSelect;

/** Inserts the rows of a character that are missing and returns the character's row. */
async function ensureCharacter(db: Db, row: { ownerId: string; projectId: string; name: string; source: string }): Promise<CharacterRow> {
  await db
    .insert(characters)
    .values({ id: newId(), ...row })
    .onConflictDoNothing({ target: [characters.projectId, characters.source] });
  const [found] = await db
    .select()
    .from(characters)
    .where(and(eq(characters.projectId, row.projectId), eq(characters.source, row.source)));
  return found!;
}

type MoveDraft = { name: string; animation: string; role: string; lengthS: number; loop: boolean; analysis: MoveAnalysis | null };

async function ensureMoves(db: Db, characterId: string, drafts: MoveDraft[]) {
  if (drafts.length === 0) return;
  await db
    .insert(moves)
    .values(
      drafts.map((d) => ({
        id: newId(),
        characterId,
        name: d.name,
        animation: d.animation,
        role: d.role,
        lengthS: d.lengthS,
        loop: d.loop,
        analysis: d.analysis,
        analysisVersion: d.analysis ? d.analysis.version : null,
      })),
    )
    .onConflictDoNothing({ target: [moves.characterId, moves.animation] });
}

function humanoidDrafts(): MoveDraft[] {
  return Object.entries(humanoidMotion().moves).map(([name, a]) => ({
    name,
    animation: name,
    role: a.role,
    lengthS: a.length,
    loop: a.loop,
    analysis: a,
  }));
}

/** The two default characters of a project and their moves. */
export async function ensureDefaultCharacters(db: Db, project: { id: string; ownerId: string }) {
  const h = await ensureCharacter(db, {
    ownerId: project.ownerId,
    projectId: project.id,
    name: DEFAULT_NAMES[HUMANOID]!,
    source: HUMANOID,
  });
  await ensureMoves(db, h.id, humanoidDrafts());
  const none = await ensureCharacter(db, {
    ownerId: project.ownerId,
    projectId: project.id,
    name: DEFAULT_NAMES[NO_CHARACTER]!,
    source: NO_CHARACTER,
  });
  await ensureMoves(db, none.id, [{ name: NO_ANIMATION, animation: '', role: '', lengthS: 0, loop: false, analysis: null }]);
}

/** The character row of an uploaded .glb and one move per animation in it (measured later by the engine). */
export async function ensureAssetCharacter(db: Db, asset: Pick<AssetRow, 'id' | 'ownerId' | 'projectId' | 'fileName' | 'meta'>) {
  const info = (asset.meta as AssetMeta | null)?.character;
  if (!info) return null;
  const c = await ensureCharacter(db, {
    ownerId: asset.ownerId,
    projectId: asset.projectId,
    name: asset.fileName.replace(/\.glb$/i, ''),
    source: `asset:${asset.id}`,
  });
  await ensureMoves(
    db,
    c.id,
    info.animations.map((a) => ({
      name: a.name,
      animation: a.name,
      role: roleFromName(a.name),
      lengthS: a.length,
      loop: a.loop,
      analysis: null,
    })),
  );
  return c;
}

/**
 * The character and move of an effect from its graph (effectMoveOf): the humanoid's move of that name (idle when it
 * has none), an uploaded character's animation (its first move when it has none), or "none" with "No animation".
 */
export async function assignEffect(db: Db, effect: { id: string; projectId: string; ownerId: string }, graph: unknown) {
  const parsed = parseGraph(graph);
  const g = parsed.ok ? upgradeGraph(parsed.graph) : { layers: [] };
  const uploaded = await db
    .select()
    .from(assets)
    .where(and(eq(assets.projectId, effect.projectId), eq(assets.kind, 'character'), isNull(assets.deletedAt)));
  const users = stageCharactersOf(uploaded.map((r) => ({ ...r, meta: r.meta as AssetMeta | null })));
  const { source, animation } = effectMoveOf(g, userMoves(users));
  const [ch] = await db
    .select()
    .from(characters)
    .where(and(eq(characters.projectId, effect.projectId), eq(characters.source, source)));
  if (!ch) return;
  const list = await db.select().from(moves).where(eq(moves.characterId, ch.id)).orderBy(asc(moves.name));
  const move =
    list.find((m) => m.animation === animation) ?? (source === HUMANOID ? list.find((m) => m.animation === 'idle') : undefined) ?? list[0];
  await db
    .update(effects)
    .set({ characterId: ch.id, moveId: move?.id ?? null })
    .where(eq(effects.id, effect.id));
}

/**
 * Brings the database up to date (run after the migrations): default characters in every project, the humanoid's
 * analysis at the current version, a character for every uploaded .glb, and every effect assigned to a move.
 */
export async function syncCharacters(db: Db) {
  const missing = await db
    .select({ id: projects.id, ownerId: projects.ownerId })
    .from(projects)
    .where(
      sql`(select count(*) from characters c where c.project_id = ${projects.id} and c.source in (${HUMANOID}, ${NO_CHARACTER})) < 2`,
    );
  for (const p of missing) await ensureDefaultCharacters(db, p);
  // humanoid moves measured with an older version, or moves added to the humanoid since
  const stale = await db
    .select({ id: characters.id })
    .from(characters)
    .where(
      and(
        eq(characters.source, HUMANOID),
        sql`(exists (select 1 from moves m where m.character_id = ${characters.id}
            and (m.analysis_version is null or m.analysis_version <> ${MOTION_VERSION}))
          or (select count(*) from moves m where m.character_id = ${characters.id}) < ${humanoidDrafts().length})`,
      ),
    );
  for (const c of stale) await refreshHumanoid(db, c.id);
  const glbs = await db
    .select()
    .from(assets)
    .where(
      and(
        eq(assets.kind, 'character'),
        isNull(assets.deletedAt),
        sql`not exists (select 1 from characters c where c.project_id = ${assets.projectId} and c.source = 'asset:' || ${assets.id})`,
      ),
    );
  for (const a of glbs) await ensureAssetCharacter(db, a);
  const open = await db
    .select({ id: effects.id, projectId: effects.projectId, ownerId: effects.ownerId })
    .from(effects)
    .where(isNull(effects.characterId));
  for (const e of open) {
    const [latest] = await db
      .select({ graph: effectVersions.graph })
      .from(effectVersions)
      .where(eq(effectVersions.effectId, e.id))
      .orderBy(desc(effectVersions.number))
      .limit(1);
    await assignEffect(db, e, latest?.graph ?? null);
  }
}

/** Writes the humanoid's current analysis into its moves (and adds moves it is missing). */
export async function refreshHumanoid(db: Db, characterId: string) {
  const drafts = humanoidDrafts();
  await ensureMoves(db, characterId, drafts);
  for (const d of drafts) {
    await db
      .update(moves)
      .set({ analysis: d.analysis, analysisVersion: d.analysis!.version, role: d.role, lengthS: d.lengthS, loop: d.loop })
      .where(and(eq(moves.characterId, characterId), eq(moves.animation, d.animation)));
  }
}

/** Moves of an uploaded character that need the engine: never measured, or measured with another version. */
export async function movesToAnalyse(db: Db, characterId: string) {
  return db
    .select()
    .from(moves)
    .where(and(eq(moves.characterId, characterId), or(isNull(moves.analysisVersion), ne(moves.analysisVersion, MOTION_VERSION))));
}

/** Forgets the analysis of a character's moves (its mapping or events changed), so it is measured again. */
export async function forgetAnalysis(db: Db, assetId: string) {
  const rows = await db.select({ id: characters.id }).from(characters).where(eq(characters.source, `asset:${assetId}`));
  if (rows.length === 0) return;
  await db
    .update(moves)
    .set({ analysis: null, analysisVersion: null })
    .where(inArray(moves.characterId, rows.map((r) => r.id)));
}

