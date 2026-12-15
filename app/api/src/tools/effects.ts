import { desc, max, sql } from 'drizzle-orm';
import {
  composeEffectInput,
  createEffectInput,
  createVersionInput,
  editLayersInput,
  emptyGraph,
  orderGraph,
  parseGraph,
  upgradeGraph,
  patchEffectInput,
  applyStage,
  effectMoveOf,
  graphForMove,
  moveFacts,
  trailOnFastWindow,
  resolveStage,
  setStageInput,
  stageCharactersOf,
  stageOptions,
  userMoves,
  type AssetMeta,
  type ComposePlan,
  type Effect,
  type EffectVersion,
  type FxGraph,
  type GraphFields,
  type LayerEdit,
  type MoveMeasure,
  MAPPED_ANCHORS,
  HUMANOID,
  pickMove,
  retargetEffectInput,
  retargetGraph,
  stageForPick,
  withPreviewStage,
} from '@fx/shared';
import { assignEffect } from '../characters';
import { assets, characters, effectReferences, effects, effectVersions, moves } from '../db/schema';
import { ApiError, badRequest, notFound } from '../errors';
import { isId, newId } from '../ids';
import { parseInput } from './input';
import { recordAssetUses } from './reuse';
import { characterTools } from './characters';
import { and, eq, isNull, ownedProject, touchProject, type CurrentUser, type ToolDeps } from './context';
import { packPalettes } from '../remix/style-packs';

type EffectRow = typeof effects.$inferSelect;
type VersionRow = typeof effectVersions.$inferSelect;

// written out with table names: drizzle leaves column names unqualified in a one-table select
const latestVersion = sql<number>`(select coalesce(max(v.number), 0) from effect_versions v where v.effect_id = "effects"."id")`.mapWith(
  Number,
);

const toEffect = (r: EffectRow, latest: number): Effect => ({
  id: r.id,
  projectId: r.projectId,
  name: r.name,
  description: r.description,
  stylePack: r.stylePack,
  target: r.target,
  latestVersion: latest,
  characterId: r.characterId,
  moveId: r.moveId,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

const toVersion = (r: VersionRow): EffectVersion => ({
  id: r.id,
  effectId: r.effectId,
  number: r.number,
  graph: orderGraph(r.graph),
  note: r.note,
  ...(r.via ? { via: r.via as NonNullable<EffectVersion['via']> } : {}),
  createdAt: r.createdAt.toISOString(),
});

/** Who a saved version is from (spec 94a): the caller's `via`, else a studio tab's, else unknown. */
export const versionVia = (user: CurrentUser): 'studio' | 'mcp' | 'agent' | null => user.via ?? (user.studioTab ? 'studio' : null);

/** Checks a graph against the fxgraph schema and marks it as the current version; 422 with one line per problem if it does not fit. */
function checkGraph(graph: unknown): FxGraph {
  const r = parseGraph(graph);
  if (r.ok) return upgradeGraph(r.graph); // every saved version is written as the current format version
  throw new ApiError(422, 'invalid_graph', `The effect graph is not valid: ${r.issues[0]}`, r.issues);
}

/**
 * Applies layer edits to a copy of the graph. A layer number that does not exist is a 400 that names the edit and
 * the valid range; whether the parameters fit the layer type is checked afterwards with the whole graph.
 */
export function applyLayerEdits(graph: FxGraph, edits: LayerEdit[]): FxGraph {
  const layers = structuredClone(graph.layers) as Record<string, unknown>[];
  const range = () => (layers.length === 0 ? 'the effect has no layers' : `the effect has ${layers.length} layers, numbered 0 to ${layers.length - 1}`);
  const need = (i: number, n: number) => {
    if (n >= layers.length) throw badRequest(`Edit ${i + 1}: there is no layer ${n}; ${range()}.`);
  };
  edits.forEach((edit, i) => {
    switch (edit.op) {
      case 'set': {
        need(i, edit.layer);
        const layer = layers[edit.layer]!;
        if (edit.param === 'type') throw badRequest(`Edit ${i + 1}: the type of a layer cannot be changed; remove it and add a new one.`);
        if (edit.value === null || edit.value === undefined) delete layer[edit.param];
        else layer[edit.param] = edit.value;
        break;
      }
      case 'add': {
        const at = edit.at ?? layers.length;
        if (at > layers.length) throw badRequest(`Edit ${i + 1}: cannot add at position ${at}; ${range()}, so the last position is ${layers.length}.`);
        layers.splice(at, 0, structuredClone(edit.layer));
        break;
      }
      case 'remove':
        need(i, edit.layer);
        layers.splice(edit.layer, 1);
        break;
      case 'move': {
        need(i, edit.layer);
        if (edit.to >= layers.length) throw badRequest(`Edit ${i + 1}: cannot move to position ${edit.to}; ${range()}.`);
        const [layer] = layers.splice(edit.layer, 1);
        layers.splice(edit.to, 0, layer!);
        break;
      }
    }
  });
  return { ...graph, layers } as FxGraph;
}

/**
 * Applies graph-level fields to a copy of the graph. `shift` moves impact, length and every layer start counted in
 * plain seconds (layers with `start_at` follow their event); the other fields are set as given, after the shift.
 */
export function applyGraphFields(graph: FxGraph, fields: GraphFields | undefined): FxGraph {
  if (!fields) return graph;
  const { shift, ...set } = fields;
  let g: FxGraph = graph;
  if (shift) {
    const at = (t: number) => Math.round(Math.max(0, t + shift) * 1000) / 1000;
    g = {
      ...g,
      impact: at(g.impact ?? 0),
      length: Math.max(0.1, Math.round(((g.length ?? 1) + shift) * 1000) / 1000),
      layers: g.layers.map((l) => (l.start_at ? l : { ...l, start: at(typeof l.start === 'number' ? l.start : 0) })),
    };
  }
  return { ...g, ...Object.fromEntries(Object.entries(set).filter(([, v]) => v !== undefined)) };
}

function describeGraphFields(f: GraphFields): string {
  return Object.entries(f)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => (k === 'shift' ? `shifted by ${String(v)} s` : `${k} = ${JSON.stringify(v)}`))
    .join(', ');
}

function describeEdit(e: LayerEdit): string {
  switch (e.op) {
    case 'set':
      return `layer ${e.layer} ${e.param} = ${JSON.stringify(e.value ?? null)}`;
    case 'add':
      return `added ${e.layer.type}${e.at === undefined ? '' : ` at ${e.at}`}`;
    case 'remove':
      return `removed layer ${e.layer}`;
    case 'move':
      return `moved layer ${e.layer} to ${e.to}`;
  }
}

/** The stage without the slots' own start times, so performer and target line up with the impact by themselves. */
function unpinStage(stage: NonNullable<FxGraph['stage']>): NonNullable<FxGraph['stage']> {
  const out = structuredClone(stage);
  for (const slot of [out.performer, out.target]) if (slot && typeof slot === 'object') delete (slot as { start?: unknown }).start;
  return out;
}

/** Defaults the engine uses when a graph does not say (engine/fx/fx_graph.gd). */
const ENGINE_DEFAULTS = { stylePack: 'stylized-mobile', target: 'mobile' } as const;

export function effectTools(deps: ToolDeps) {
  const { db } = deps;

  async function owned(user: CurrentUser, id: unknown): Promise<EffectRow> {
    if (!isId(id)) throw notFound('Effect');
    const [row] = await db
      .select()
      .from(effects)
      .where(and(eq(effects.id, id), eq(effects.ownerId, user.id), isNull(effects.deletedAt)));
    if (!row) throw notFound('Effect');
    return row;
  }

  async function load(user: CurrentUser, id: string): Promise<Effect> {
    const [row] = await db
      .select({ effect: effects, latestVersion })
      .from(effects)
      .where(and(eq(effects.id, id), eq(effects.ownerId, user.id), isNull(effects.deletedAt)));
    if (!row) throw notFound('Effect');
    return toEffect(row.effect, row.latestVersion);
  }

  /** Inserts the next version number. The unique index on (effect, number) settles two saves at the same moment. */
  async function addVersion(user: CurrentUser, effectId: string, graph: FxGraph, note: string): Promise<VersionRow> {
    for (let attempt = 0; ; attempt++) {
      const [current] = await db
        .select({ n: max(effectVersions.number) })
        .from(effectVersions)
        .where(eq(effectVersions.effectId, effectId));
      try {
        const [row] = await db
          .insert(effectVersions)
          .values({ id: newId(), effectId, number: (current?.n ?? 0) + 1, graph, note, studioTab: user.studioTab ?? null, via: versionVia(user) })
          .returning();
        await db.update(effects).set({ updatedAt: new Date() }).where(eq(effects.id, effectId));
        await recordAssetUses(db, effectId, graph);
        return row!;
      } catch (err) {
        const code = (err as { code?: string; cause?: { code?: string } }).code ?? (err as { cause?: { code?: string } }).cause?.code;
        if (code !== '23505' || attempt >= 4) throw err;
      }
    }
  }

  /**
   * A move of the user's with its measured motion (an uploaded character is measured first if it has to be). Without
   * the engine the move comes back without analysis rather than failing.
   */
  async function moveWithAnalysis(user: CurrentUser, moveId: string) {
    const tools = characterTools(deps);
    try {
      return await tools.getMoveAnalysis(user, { id: moveId });
    } catch (err) {
      if (!(err instanceof ApiError) || err.code !== 'engine_missing') throw err;
      const { move, character } = await tools.getMoveAnalysis(user, { id: moveId, skipMeasure: true });
      return { move, character, analysis: null };
    }
  }

  /** The measured motion of the effect's move; null for an effect without a move. */
  async function effectMove(user: CurrentUser, row: EffectRow) {
    if (!row.moveId) return null;
    try {
      return await moveWithAnalysis(user, row.moveId);
    } catch {
      return null; // the move's character was archived: the effect keeps working without it
    }
  }

  /** The graph of the newest version. */
  async function latestGraph(effectId: string): Promise<FxGraph> {
    const [latest] = await db
      .select()
      .from(effectVersions)
      .where(eq(effectVersions.effectId, effectId))
      .orderBy(desc(effectVersions.number))
      .limit(1);
    if (!latest) throw notFound('Version');
    return checkGraph(latest.graph);
  }

  /** The project's characters as the stage sees them ("asset:<id>" -> name and moves). */
  async function projectCharacters(projectId: string) {
    const rows = await db
      .select()
      .from(assets)
      .where(and(eq(assets.projectId, projectId), eq(assets.kind, 'character'), isNull(assets.deletedAt)));
    return stageCharactersOf(rows.map((r) => ({ ...r, meta: r.meta as AssetMeta | null })));
  }

  /**
   * Bone anchors the graph's layers use that an uploaded character has no bone for (the defaults have them all). The
   * stage stands in for them: weapon_grip at the right hand, weapon_tip half a metre past it, others from the bounds.
   */
  async function missingAnchors(source: string, graph: FxGraph): Promise<string[]> {
    if (!source.startsWith('asset:')) return [];
    const [asset] = await db.select().from(assets).where(eq(assets.id, source.slice('asset:'.length))).limit(1);
    const mapping = ((asset?.meta as AssetMeta | null)?.character?.mapping ?? {}) as Record<string, string>;
    const used = new Set<string>();
    for (const l of graph.layers) {
      const a = typeof l.anchor === 'string' ? l.anchor : l.type === 'trail' ? 'weapon_tip' : null;
      if (a && (MAPPED_ANCHORS as readonly string[]).includes(a) && !mapping[a]) used.add(a);
    }
    const where: Record<string, string> = {
      weapon_grip: 'at the right hand',
      weapon_tip: 'half a metre past the right hand',
    };
    return [...used].map((a) => `${a}: the character has no bone for it, so it is placed ${where[a] ?? 'from the body\'s size'}.`);
  }

  /**
   * A graph made without a move, set on the humanoid move its role and words name (pickMove). With `cut` (a new
   * effect without a graph) it is cut to that move like "New effect for this move": impact at its contact, its length
   * and phases. A given or composed graph keeps its times and gets the stage (the move's contact synced to its
   * impact). `picked` says which move and why.
   */
  async function onPickedMove(user: CurrentUser, projectId: string, graph: FxGraph, text: string, cut = false) {
    const pick = pickMove(graph, text);
    if (!pick) return { graph, picked: null };
    let out = stageForPick(graph, pick);
    if (cut) {
      const [row] = await db
        .select({ id: moves.id })
        .from(moves)
        .innerJoin(characters, eq(moves.characterId, characters.id))
        .where(and(eq(characters.projectId, projectId), eq(characters.source, HUMANOID), eq(moves.animation, pick.animation)))
        .limit(1);
      if (row) {
        const got = await moveWithAnalysis(user, row.id);
        out = graphForMove(out, { ...got.move, source: HUMANOID, analysis: got.analysis as MoveMeasure | null });
      }
    }
    return { graph: checkGraph(out), picked: { move: pick.animation, why: pick.why } };
  }

  async function create(
    user: CurrentUser,
    projectId: string,
    fields: { name: string; stylePack: string; target: string; note: string; description?: string },
    graph: FxGraph,
    /** the character and move to keep (a copy); otherwise they follow from the graph's stage */
    keep?: { characterId: string | null; moveId: string | null },
  ): Promise<{ effect: Effect; version: EffectVersion }> {
    const project = await ownedProject(deps, user, projectId, { forWriting: true });
    const id = newId();
    await db.insert(effects).values({
      id,
      ownerId: user.id,
      projectId: project.id,
      name: fields.name,
      stylePack: fields.stylePack,
      target: fields.target,
      ...(fields.description ? { description: fields.description } : {}),
    });
    const version = await addVersion(user, id, graph, fields.note);
    if (keep?.characterId) await db.update(effects).set(keep).where(eq(effects.id, id));
    else await assignEffect(db, { id, projectId: project.id, ownerId: user.id }, graph);
    await touchProject(deps, project.id);
    return { effect: await load(user, id), version: toVersion(version) };
  }

  const api = {
    async listEffects(user: CurrentUser, input: { projectId: string }): Promise<Effect[]> {
      const project = await ownedProject(deps, user, input.projectId);
      const rows = await db
        .select({ effect: effects, latestVersion })
        .from(effects)
        .where(and(eq(effects.projectId, project.id), eq(effects.ownerId, user.id), isNull(effects.deletedAt)))
        .orderBy(desc(effects.updatedAt));
      return rows.map((r) => toEffect(r.effect, r.latestVersion));
    },

    async getEffect(user: CurrentUser, input: { id: string }): Promise<Effect> {
      await owned(user, input.id);
      return load(user, input.id);
    },

    /** A new effect from a graph, saved as version 1. Without a graph it starts empty: no layers yet. */
    async createEffect(user: CurrentUser, input: { projectId: string } & Record<string, unknown>) {
      const { projectId, ...rest } = input;
      await ownedProject(deps, user, projectId, { forWriting: true });
      const { moveId, ...fields } = parseInput(createEffectInput, rest);
      const graph = checkGraph(fields.graph ?? emptyGraph());
      if (moveId === undefined) {
        // no move given: the one its role and description name, when they name one
        const text = `${fields.description} ${fields.name}`;
        const { graph: onMove, picked } = await onPickedMove(user, projectId, graph, text, fields.graph === undefined);
        return { ...(await create(user, projectId, fields, onMove)), picked };
      }
      // made for a move: the stage, impact, length and phases follow its measured motion
      const { move, character, analysis } = await moveWithAnalysis(user, moveId);
      if (character.projectId !== projectId) throw badRequest('The move belongs to a character of another project.');
      const onMove = graphForMove(graph, { ...move, source: character.source, analysis: analysis as MoveMeasure | null });
      return create(user, projectId, fields, checkGraph(onMove), { characterId: character.id, moveId: move.id });
    },

    /**
     * Imports an effect graph file (its text, or already parsed JSON) as a new effect with version 1. The name,
     * style pack and target come from the graph, the name falls back to the file name.
     */
    async importEffect(
      user: CurrentUser,
      input: { projectId: string; fileName?: string | undefined; content: unknown },
    ): Promise<{ effect: Effect; version: EffectVersion }> {
      await ownedProject(deps, user, input.projectId, { forWriting: true });
      let json: unknown = input.content;
      if (typeof json === 'string' || Buffer.isBuffer(json)) {
        try {
          json = JSON.parse(json.toString());
        } catch {
          throw badRequest(`${input.fileName ?? 'The file'} is not a JSON file.`);
        }
      }
      const graph = checkGraph(json);
      const fromFile = input.fileName?.replace(/\.fx\.json$|\.json$/i, '').trim();
      const name = (graph.name?.trim() || fromFile || 'Imported effect').slice(0, 120);
      return create(
        user,
        input.projectId,
        {
          name,
          stylePack: graph.style_pack || ENGINE_DEFAULTS.stylePack,
          target: graph.target || ENGINE_DEFAULTS.target,
          note: input.fileName ? `Imported from ${input.fileName}` : 'Imported',
        },
        graph,
      );
    },

    /**
     * Text to effect: a planner picks composer inputs for the description, the engine composes the graph, and the
     * result is saved as a new effect with version 1 (or only returned, with save: false). The plan comes back too,
     * with how well it fits the description.
     */
    async composeEffect(
      user: CurrentUser,
      input: { projectId: string } & Record<string, unknown>,
    ): Promise<{
      graph: FxGraph;
      notes: string[];
      plan: ComposePlan;
      picked: { move: string; why: string } | null;
      effect?: Effect;
      version?: EffectVersion;
    }> {
      const { projectId, ...rest } = input;
      await ownedProject(deps, user, projectId, { forWriting: true });
      const { text, choice, target, save } = parseInput(composeEffectInput, rest);
      if (!deps.composer) throw new ApiError(503, 'compose_unavailable', 'Effect generation is not set up on this server.');
      let plan: ComposePlan;
      if (choice) {
        const cat = deps.composer.catalogue;
        if (!(choice.archetype in cat.archetypes)) throw badRequest(`Unknown effect type "${choice.archetype}". Read the catalogue for the names.`);
        if (!(choice.element in cat.elements)) throw badRequest(`Unknown element "${choice.element}". Read the catalogue for the names.`);
        if (!cat.profile.weapon.choices.includes(choice.weapon)) throw badRequest(`Unknown weapon "${choice.weapon}".`);
        plan = { ...choice, fit: 'close', note: 'Built from the inputs the caller chose.', planner: 'caller' };
      } else {
        plan = await deps.composer.plan(text!);
      }
      const composed = checkGraph(await deps.composer.build(plan));
      const { graph, picked } = await onPickedMove(user, projectId, composed, `${text ?? ''} ${plan.name}`);
      const notes = [plan.note];
      if (picked) notes.push(`On the humanoid's ${picked.move.replaceAll('_', ' ')}: ${picked.why}.`);
      if (target !== 'mobile') notes.push('Built at the Mobile detail level: the higher levels are not available yet.');
      if (!save) return { graph, notes, plan, picked };
      const made = await create(
        user,
        projectId,
        {
          name: plan.name,
          stylePack: graph.style_pack || ENGINE_DEFAULTS.stylePack,
          target: graph.target || ENGINE_DEFAULTS.target,
          note: (text ? `From description: ${text}` : `Composed: ${plan.archetype}, ${plan.element}`).slice(0, 500),
        },
        graph,
      );
      return { ...made, graph, notes, plan, picked };
    },

    /**
     * Composes from catalogue choices into an effect that exists already (the user's, with its description and
     * references) and saves the result as its next version. The composer's own length and impact stay (a cloud lasts
     * two seconds, not the length of the move the effect was filed under); the stage and the sounds of the latest
     * version stay too, and the stage lines the performer's contact up with the new impact by itself.
     */
    async composeIntoEffect(
      user: CurrentUser,
      input: { effectId: string; choice: unknown },
    ): Promise<{ graph: FxGraph; notes: string[]; plan: ComposePlan; picked: { move: string; why: string } | null; version: EffectVersion }> {
      const row = await owned(user, input.effectId);
      const made = await api.composeEffect(user, { projectId: row.projectId, choice: input.choice, save: false });
      const before = await latestGraph(row.id);
      // a slot's own start was set for the old impact: without it the slot lines up with the new one again; an effect
      // without a stage of its own gets the move the composer picked
      const stage = before.stage ? unpinStage(before.stage) : undefined;
      const graph: FxGraph = { ...made.graph, ...(stage ? { stage } : {}), ...(before.sounds ? { sounds: before.sounds } : {}) };
      const version = await addVersion(user, row.id, checkGraph(graph), `Composed: ${made.plan.archetype}, ${made.plan.element}`.slice(0, 500));
      await touchProject(deps, row.projectId);
      return { graph: checkGraph(version.graph), notes: made.notes, plan: made.plan, picked: before.stage ? null : made.picked, version: toVersion(version) };
    },

    /** What the composer can build: effect types, colour families and the ranges of the numbers. */
    async getComposeCatalogue(_user: CurrentUser): Promise<unknown> {
      if (!deps.composer) throw new ApiError(503, 'compose_unavailable', 'Effect generation is not set up on this server.');
      return deps.composer.catalogue;
    },

    async updateEffect(user: CurrentUser, input: { id: string } & Record<string, unknown>): Promise<Effect> {
      const { id, ...rest } = input;
      const row = await owned(user, id);
      await ownedProject(deps, user, row.projectId, { forWriting: true });
      const patch = parseInput(patchEffectInput, rest);
      await db.update(effects).set({ name: patch.name, updatedAt: new Date() }).where(eq(effects.id, row.id));
      await touchProject(deps, row.projectId);
      return load(user, row.id);
    },

    /**
     * Copies the latest version as version 1 of "<name> copy", with the description and the references. The AI's
     * asset files are not copied: the copy points at the same assets.
     */
    async duplicateEffect(user: CurrentUser, input: { id: string }): Promise<{ effect: Effect; version: EffectVersion }> {
      const row = await owned(user, input.id);
      await ownedProject(deps, user, row.projectId, { forWriting: true });
      const [latest] = await db
        .select()
        .from(effectVersions)
        .where(eq(effectVersions.effectId, row.id))
        .orderBy(desc(effectVersions.number))
        .limit(1);
      const graph = latest ? checkGraph(latest.graph) : emptyGraph();
      const made = await create(
        user,
        row.projectId,
        {
          name: `${row.name.slice(0, 115)} copy`,
          stylePack: row.stylePack,
          target: row.target,
          description: row.description,
          note: `Copy of ${row.name.slice(0, 100)}${latest ? `, version ${latest.number}` : ''}`,
        },
        graph,
        { characterId: row.characterId, moveId: row.moveId },
      );
      const refs = await db.select().from(effectReferences).where(eq(effectReferences.effectId, row.id));
      if (refs.length) {
        await db.insert(effectReferences).values(refs.map(({ id: _id, createdAt: _c, ...r }) => ({ ...r, id: newId(), effectId: made.effect.id })));
      }
      return made;
    },

    /**
     * A graph made on a move of the project (by its stage: a hero exemplar is made on one of the humanoid's moves) set
     * up on another move, as "Use on another character" does: impact at its contact, plain times on its events, the
     * trail on its swing, sizes by its reach. The same move answers the graph as it is. `warnings` names anchors the
     * character has no bone for.
     */
    async graphOnMove(user: CurrentUser, input: { projectId: string; graph: FxGraph; moveId: string }) {
      const to = await moveWithAnalysis(user, input.moveId);
      if (to.character.projectId !== input.projectId) throw badRequest('The move belongs to a character of another project.');
      const made = effectMoveOf(input.graph, userMoves(await projectCharacters(input.projectId)));
      const [fromRow] = await db
        .select({ id: moves.id })
        .from(moves)
        .innerJoin(characters, eq(moves.characterId, characters.id))
        .where(and(eq(characters.projectId, input.projectId), eq(characters.source, made.source), eq(moves.animation, made.animation)))
        .limit(1);
      const placed = { characterId: to.character.id, moveId: to.move.id, character: to.character.name, move: to.move.name };
      if (fromRow?.id === to.move.id) return { ...placed, graph: input.graph, warnings: [] as string[] };
      const from = fromRow ? await moveWithAnalysis(user, fromRow.id) : null;
      const graph = checkGraph(
        retargetGraph(input.graph, (from?.analysis as MoveMeasure | null) ?? null, {
          ...to.move,
          source: to.character.source,
          analysis: to.analysis as MoveMeasure | null,
        }),
      );
      return { ...placed, graph, warnings: await missingAnchors(to.character.source, graph) };
    },

    /**
     * A new effect with this graph as version 1 (a hero exemplar): with `characterId` and `moveId` it is made for that
     * move, otherwise the move follows from the graph's stage.
     */
    async createEffectWithGraph(
      user: CurrentUser,
      input: {
        projectId: string;
        name: string;
        description?: string | undefined;
        note: string;
        graph: FxGraph;
        keep?: { characterId: string; moveId: string } | undefined;
      },
    ) {
      const graph = checkGraph(input.graph);
      return create(
        user,
        input.projectId,
        {
          name: input.name.slice(0, 120),
          stylePack: String(graph.style_pack ?? 'stylized-mobile'),
          target: String(graph.target ?? 'mobile'),
          note: input.note.slice(0, 500),
          ...(input.description ? { description: input.description } : {}),
        },
        graph,
        input.keep,
      );
    },

    /** Sets the character and move of an effect after a new version changed its stage: given, or from the graph. */
    async setEffectMove(user: CurrentUser, input: { id: string; graph: FxGraph; keep?: { characterId: string; moveId: string } | undefined }) {
      const row = await owned(user, input.id);
      await ownedProject(deps, user, row.projectId, { forWriting: true });
      if (input.keep) await db.update(effects).set(input.keep).where(eq(effects.id, row.id));
      else await assignEffect(db, { id: row.id, projectId: row.projectId, ownerId: user.id }, input.graph);
      return load(user, row.id);
    },

    /**
     * "Use on another character" (spec 50, section 3): the latest version set up on another character's move as a new
     * effect, "<name> on <character> <move>"; the original stays. Anchors carry over by name, impact goes to the new
     * move's contact, plain times follow its events, a weapon-tip trail its fast window, sizes the reach ratio (retargetGraph).
     * `warnings` names anchors the new character has no bone for (their layers sit at the character's origin).
     */
    async retargetEffect(user: CurrentUser, input: { id: string } & Record<string, unknown>) {
      const { id, ...rest } = input;
      const { moveId } = parseInput(retargetEffectInput, rest);
      const row = await owned(user, id);
      await ownedProject(deps, user, row.projectId, { forWriting: true });
      const to = await moveWithAnalysis(user, moveId);
      if (to.character.projectId !== row.projectId) throw badRequest('The move belongs to a character of another project.');
      if (to.move.id === row.moveId) throw badRequest('The effect is already made for this move. Duplicate it instead.');
      const from = await effectMove(user, row);
      const [latest] = await db
        .select()
        .from(effectVersions)
        .where(eq(effectVersions.effectId, row.id))
        .orderBy(desc(effectVersions.number))
        .limit(1);
      const graph = latest ? checkGraph(latest.graph) : emptyGraph();
      const out = checkGraph(
        retargetGraph(graph, (from?.analysis as MoveMeasure | null) ?? null, {
          ...to.move,
          source: to.character.source,
          analysis: to.analysis as MoveMeasure | null,
        }),
      );
      const words = to.move.name.replace(/_/g, ' ');
      const made = await create(
        user,
        row.projectId,
        {
          name: `${row.name.slice(0, 70)} on ${to.character.name.slice(0, 24)} ${words.slice(0, 24)}`.trim(),
          stylePack: row.stylePack,
          target: row.target,
          description: row.description,
          note: `${row.name.slice(0, 80)}${latest ? ` version ${latest.number}` : ''}, used on ${to.character.name} ${words}`.slice(0, 500),
        },
        out,
        { characterId: to.character.id, moveId: to.move.id },
      );
      return { ...made, warnings: await missingAnchors(to.character.source, out) };
    },

    /** Soft delete. */
    async deleteEffect(user: CurrentUser, input: { id: string }): Promise<{ id: string }> {
      const row = await owned(user, input.id);
      await db.update(effects).set({ deletedAt: new Date() }).where(eq(effects.id, row.id));
      await touchProject(deps, row.projectId);
      return { id: row.id };
    },

    /** Undo of a delete (spec 94d: undo instead of a confirmation): the effect comes back with all its versions. */
    async restoreEffect(user: CurrentUser, input: { id: string }): Promise<Effect> {
      if (!isId(input.id)) throw notFound('Effect');
      const [row] = await db
        .select()
        .from(effects)
        .where(and(eq(effects.id, input.id), eq(effects.ownerId, user.id)));
      if (!row) throw notFound('Effect');
      await db.update(effects).set({ deletedAt: null }).where(eq(effects.id, row.id));
      await touchProject(deps, row.projectId);
      return load(user, row.id);
    },

    async listVersions(user: CurrentUser, input: { effectId: string }): Promise<EffectVersion[]> {
      const row = await owned(user, input.effectId);
      const rows = await db
        .select()
        .from(effectVersions)
        .where(eq(effectVersions.effectId, row.id))
        .orderBy(desc(effectVersions.number));
      return rows.map(toVersion);
    },

    async createVersion(user: CurrentUser, input: { effectId: string } & Record<string, unknown>): Promise<EffectVersion> {
      const { effectId, ...rest } = input;
      const row = await owned(user, effectId);
      await ownedProject(deps, user, row.projectId, { forWriting: true });
      const fields = parseInput(createVersionInput, rest);
      const version = await addVersion(user, row.id, checkGraph(fields.graph), fields.note);
      await touchProject(deps, row.projectId);
      return toVersion(version);
    },

    /**
     * Small edits to the layers (set a parameter, add, remove, move), applied in order to the latest version and
     * saved as a new version. Saves resending the whole graph to change one number.
     */
    async updateEffectLayers(user: CurrentUser, input: { effectId: string } & Record<string, unknown>): Promise<EffectVersion> {
      const { effectId, ...rest } = input;
      const row = await owned(user, effectId);
      await ownedProject(deps, user, row.projectId, { forWriting: true });
      const { edits, graph: fields, note, fromVersion } = parseInput(editLayersInput, rest);
      if (fields?.palette && deps.composer && !(fields.palette in deps.composer.catalogue.elements) && !packPalettes().includes(fields.palette)) {
        throw badRequest(`Unknown palette "${fields.palette}". Palettes are the catalogue's elements: ${Object.keys(deps.composer.catalogue.elements).join(', ')}, and the style packs' ${packPalettes().join(', ')}.`);
      }
      const [latest] = await db
        .select()
        .from(effectVersions)
        .where(fromVersion === undefined ? eq(effectVersions.effectId, row.id) : and(eq(effectVersions.effectId, row.id), eq(effectVersions.number, fromVersion)))
        .orderBy(desc(effectVersions.number))
        .limit(1);
      if (!latest) throw notFound('Version');
      // a trail added to an effect on a move runs over the move's fast window unless the edit gives its own times
      const measure = edits.some((e) => e.op === 'add' && e.layer.type === 'trail') ? (await effectMove(user, row))?.analysis : null;
      const timed = measure
        ? edits.map((e) => (e.op === 'add' ? { ...e, layer: trailOnFastWindow(e.layer, measure) } : e))
        : edits;
      const graph = checkGraph(applyGraphFields(applyLayerEdits(checkGraph(latest.graph), timed), fields));
      const summary = [
        ...(fromVersion !== undefined ? [`from version ${fromVersion}`] : []),
        ...edits.map(describeEdit),
        ...(fields ? [describeGraphFields(fields)] : []),
      ].join('; ');
      const version = await addVersion(user, row.id, graph, (note ?? `Edited layers: ${summary}`).slice(0, 500));
      await touchProject(deps, row.projectId);
      return toVersion(version);
    },

    /**
     * What the stage of an effect can show (docs/fxgraph-0.2.md, section 3): the roles with what each shows, the
     * default characters and the project's own with their moves and events, the backdrops, the anchors; and what the
     * newest version shows now and why.
     */
    async getStageOptions(user: CurrentUser, input: { effectId: string }) {
      const row = await owned(user, input.effectId);
      const users = await projectCharacters(row.projectId);
      const graph = await latestGraph(row.id);
      const now = resolveStage(graph, userMoves(users));
      const slot = (s: typeof now.performer) => ({ character: s.character, animation: s.animation, start: s.start, events: s.events });
      return {
        ...stageOptions(users),
        current: {
          role: now.role,
          roleFrom: now.roleFrom,
          shows: now.why,
          performer: slot(now.performer),
          target: slot(now.target),
          backdrop: withPreviewStage(graph).stage?.backdrop ?? 'calm',
          stage: graph.stage ?? null,
          warnings: now.warnings,
        },
      };
    },

    /**
     * The measured motion of the effect's move (spec 50): events, phases, shape facts and slash sprite settings.
     * `from`/`to` (seconds) add the anchors' tracks of that window. null analysis: the effect has no move, or the
     * move is not measured.
     */
    async getEffectMoveAnalysis(user: CurrentUser, input: { effectId: string; from?: number | undefined; to?: number | undefined }) {
      const row = await owned(user, input.effectId);
      if (!row.moveId) return { move: null, character: null, analysis: null };
      const window = input.from !== undefined || input.to !== undefined;
      const got = window
        ? await characterTools(deps).getMoveAnalysis(user, { id: row.moveId, from: input.from, to: input.to })
        : await moveWithAnalysis(user, row.moveId);
      const a = got.analysis as (MoveMeasure & { tracks?: unknown }) | null;
      return {
        move: { id: got.move.id, name: got.move.name, animation: got.move.animation, length: got.move.length, loop: got.move.loop },
        character: got.character,
        analysis: a ? { ...moveFacts(a), ...(a.tracks ? { tracks: a.tracks } : {}) } : null,
      };
    },

    /** The characters of the effect's project as the stage sees them (for the effect agent's working graph). */
    async stageCharacters(user: CurrentUser, input: { effectId: string }) {
      const row = await owned(user, input.effectId);
      return projectCharacters(row.projectId);
    },

    /** Changes the role and the stage of the newest version and saves the result as a new version. */
    async setStage(user: CurrentUser, input: { effectId: string } & Record<string, unknown>): Promise<EffectVersion> {
      const { effectId, note, ...rest } = input;
      const row = await owned(user, effectId);
      await ownedProject(deps, user, row.projectId, { forWriting: true });
      const patch = parseInput(setStageInput, rest);
      const users = await projectCharacters(row.projectId);
      let graph: FxGraph;
      try {
        graph = applyStage(await latestGraph(row.id), patch, users);
      } catch (err) {
        throw badRequest(err instanceof Error ? err.message : 'The stage does not fit.');
      }
      const shows = resolveStage(graph, userMoves(users)).why;
      const text = typeof note === 'string' && note.trim() ? note.trim() : `Stage: ${shows}`;
      const version = await addVersion(user, row.id, checkGraph(graph), text.slice(0, 500));
      await touchProject(deps, row.projectId);
      return toVersion(version);
    },

    /** One version by number; `latest` gives the newest. */
    async getVersion(user: CurrentUser, input: { effectId: string; number: string | number }): Promise<EffectVersion> {
      const row = await owned(user, input.effectId);
      let n: number;
      if (input.number === 'latest') {
        const [m] = await db
          .select({ n: max(effectVersions.number) })
          .from(effectVersions)
          .where(eq(effectVersions.effectId, row.id));
        n = m?.n ?? 0;
      } else {
        n = Number(input.number);
        if (!Number.isInteger(n) || n < 1) throw notFound('Version');
      }
      const [v] = await db
        .select()
        .from(effectVersions)
        .where(and(eq(effectVersions.effectId, row.id), eq(effectVersions.number, n)));
      if (!v) throw notFound('Version');
      return toVersion(v);
    },
  };
  return api;
}
