import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { ASSET_KINDS, ASSET_ORIGINS, REFERENCE_ROLES } from '@fx/shared';

// Every row carries owner_id (effect_versions through their effect). Ids are UUID v7, made in the API.
// Deleting is soft: deleted_at / archived_at.

const id = () => uuid('id').primaryKey();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  /** Whether the user's ratings and use help train the judge (spec 60). The settings switch turns it off. */
  judgeContribute: boolean('judge_contribute').notNull().default(true),
  /** Whether the studio may now and then ask "which is better?" (spec 60, active learning). */
  judgePairs: boolean('judge_pairs').notNull().default(false),
  /** Whether the AI textures and flipbooks the user made may be shared in the global library (opt-in, off by default). */
  libraryContribute: boolean('library_contribute').notNull().default(false),
  /** The version of the library terms the user accepted, and when. */
  libraryTermsVersion: text('library_terms_version'),
  libraryTermsAt: timestamp('library_terms_at', { withTimezone: true }),
  createdAt: createdAt(),
});

export const projects = pgTable(
  'projects',
  {
    id: id(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    name: text('name').notNull(),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [index('projects_owner_idx').on(t.ownerId)],
);

export const assetKind = pgEnum('asset_kind', ASSET_KINDS);
/** user: references (uploaded or generated to show what is meant). ai: what an effect is built from. Spec 13. */
export const assetOrigin = pgEnum('asset_origin', ASSET_ORIGINS);
export const referenceRole = pgEnum('reference_role', REFERENCE_ROLES);

export const assets = pgTable(
  'assets',
  {
    id: id(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    kind: assetKind('kind').notNull(),
    fileName: text('file_name').notNull(),
    mime: text('mime').notNull(),
    bytes: bigint('bytes', { mode: 'number' }).notNull(),
    width: integer('width'),
    height: integer('height'),
    durationS: doublePrecision('duration_s'),
    sha256: text('sha256').notNull(),
    storageKey: text('storage_key').notNull(),
    thumbKey: text('thumb_key'),
    /** Generated pictures: the user's prompt. */
    prompt: text('prompt'),
    /** Generated assets: catalogue model id, provider and what the generation cost. */
    model: text('model'),
    provider: text('provider'),
    costAmount: doublePrecision('cost_amount'),
    costCurrency: text('cost_currency'),
    /** True when the cost is the app's estimate rather than a figure the provider reported. */
    costEstimated: boolean('cost_estimated').notNull().default(false),
    /** Textures and flipbooks: the picture they were made from. */
    sourceAssetId: uuid('source_asset_id').references((): AnyPgColumn => assets.id),
    /** How it was made (model, cost, texture kind and range, flipbook grid). Shape: AssetMeta in @fx/shared. */
    meta: jsonb('meta'),
    /** Flipbooks: animated WebP preview. */
    previewKey: text('preview_key'),
    /** Set by the server from the code path that stored the asset, never from a request. */
    origin: assetOrigin('origin').notNull().default('user'),
    /** AI assets: the effect they were made for. */
    effectId: uuid('effect_id').references((): AnyPgColumn => effects.id),
    /** AI assets: one sentence on what it shows or sounds like, written by the AI that made it (spec 24). */
    description: text('description').notNull().default(''),
    /** AI assets: lower-case words to find it by. */
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    /** AI assets: tool, source, prompt, model, kind, seed, params. Shape: AssetMadeFrom in @fx/shared. */
    madeFrom: jsonb('made_from'),
    /** AI assets: the user keeps this one out of the global library. */
    keepPrivate: boolean('keep_private').notNull().default(false),
    /** AI assets: when the asset was first judged good (judge score, or its effect kept or exported), and how. */
    goodAt: timestamp('good_at', { withTimezone: true }),
    goodVia: text('good_via'),
    /** The judge's quality score when goodVia is `judge`, and when the judge was asked (once per asset). */
    judgeScore: doublePrecision('judge_score'),
    judgedAt: timestamp('judged_at', { withTimezone: true }),
    /** What the global library made of it: shared, duplicate, blocked or withdrawn. Null: not looked at yet. */
    libraryOutcome: text('library_outcome'),
    createdAt: createdAt(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('assets_project_idx').on(t.projectId),
    index('assets_effect_idx').on(t.effectId),
    // the same file once per project and origin (soft-deleted rows do not count), so a reference upload never
    // answers an AI asset the Library does not show
    uniqueIndex('assets_project_origin_sha_live_idx').on(t.projectId, t.origin, t.sha256).where(sql`${t.deletedAt} is null`),
  ],
);

/**
 * The global library: AI textures and flipbooks shared by users who opted in. The file is a copy of its own (the owner
 * may delete the original), the owner is a hash, the prompt is kept. `embedding` is the CLIP vector the dedupe and the
 * text search compare. Withdrawn rows keep only a tombstone: the file, the prompt and the vector are gone.
 */
export const globalAssets = pgTable(
  'global_assets',
  {
    id: id(),
    kind: assetKind('kind').notNull(),
    /** Not reversible, separate from the judge's hash. */
    ownerHash: text('owner_hash').notNull(),
    /** The asset it was copied from (no foreign key: a project may be archived or its asset deleted). */
    sourceAssetId: uuid('source_asset_id').notNull(),
    fileName: text('file_name').notNull(),
    mime: text('mime').notNull(),
    bytes: bigint('bytes', { mode: 'number' }).notNull().default(0),
    width: integer('width'),
    height: integer('height'),
    sha256: text('sha256').notNull(),
    storageKey: text('storage_key'),
    thumbKey: text('thumb_key'),
    previewKey: text('preview_key'),
    prompt: text('prompt'),
    description: text('description').notNull().default(''),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    madeFrom: jsonb('made_from'),
    /** AssetMeta of the original (texture kind, flipbook grid and frames). */
    meta: jsonb('meta'),
    model: text('model'),
    embedModel: text('embed_model'),
    dim: integer('dim'),
    embedding: doublePrecision('embedding').array(),
    /** approved | pending | removed | withdrawn (GlobalStatus in @fx/shared) */
    status: text('status').notNull(),
    /** SafetyFlags in @fx/shared. */
    safety: jsonb('safety').notNull().default({ text: false, logo: false, face: false, notes: [] }),
    /** How the quality gate was passed (judge, kept, exported) and the judge's score when there was one. */
    qualityVia: text('quality_via'),
    qualityScore: doublePrecision('quality_score'),
    reuseCount: integer('reuse_count').notNull().default(0),
    createdAt: createdAt(),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reviewedBy: text('reviewed_by'),
    withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('global_assets_source_idx').on(t.sourceAssetId),
    index('global_assets_status_idx').on(t.status),
    index('global_assets_owner_idx').on(t.ownerHash),
  ],
);

/**
 * One reuse of a global library entry: a copy went into a user's project instead of a new paid picture. `saved_usd` is
 * the price of the picture that was not made (the model's estimate). Totals per user and overall are sums of this table.
 */
export const librarySavings = pgTable(
  'library_savings',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    globalAssetId: uuid('global_asset_id')
      .notNull()
      .references(() => globalAssets.id),
    projectId: uuid('project_id').notNull(),
    effectId: uuid('effect_id'),
    /** The copy in the user's project. */
    assetId: uuid('asset_id'),
    /** make_texture | make_flipbook | use_shared_asset */
    via: text('via').notNull(),
    savedUsd: doublePrecision('saved_usd').notNull().default(0),
    similarity: doublePrecision('similarity').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('library_savings_user_idx').on(t.userId), index('library_savings_global_idx').on(t.globalAssetId)],
);

/**
 * Which effects use which AI asset (spec 24). `assets.effect_id` stays "made for"; a row here is written when a saved
 * graph or set_layer_texture points a layer at the asset. Rows of deleted effects stay and are not counted.
 */
export const assetUses = pgTable(
  'asset_uses',
  {
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id),
    effectId: uuid('effect_id')
      .notNull()
      .references((): AnyPgColumn => effects.id),
    firstUsedAt: timestamp('first_used_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.assetId, t.effectId] }), index('asset_uses_effect_idx').on(t.effectId)],
);

export const effects = pgTable(
  'effects',
  {
    id: id(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    name: text('name').notNull(),
    /** What the user wants, in their words (References panel). */
    description: text('description').notNull().default(''),
    stylePack: text('style_pack').notNull(),
    target: text('target').notNull(),
    /** The character and move the effect is for (spec 50). Null only until the startup step assigns old effects. */
    characterId: uuid('character_id').references((): AnyPgColumn => characters.id),
    moveId: uuid('move_id').references((): AnyPgColumn => moves.id),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    // not in the spec's table, added so deleting an effect is soft like everything else
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [index('effects_project_idx').on(t.projectId), index('effects_move_idx').on(t.moveId)],
);

/**
 * Characters of a project (spec 50): the default humanoid and the "none" character in every project, and one row per
 * uploaded .glb character (`asset:<id>`).
 */
export const characters = pgTable(
  'characters',
  {
    id: id(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    name: text('name').notNull(),
    /** default:humanoid | default:none | asset:<id> */
    source: text('source').notNull(),
    /** storage key of the turntable picture (8 views side by side, PNG); null until rendered */
    turntableKey: text('turntable_key'),
    createdAt: createdAt(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('characters_project_source_idx').on(t.projectId, t.source)],
);

/** The moves of a character: one per animation of its source, with the engine's measurement (MoveAnalysis). */
export const moves = pgTable(
  'moves',
  {
    id: id(),
    characterId: uuid('character_id')
      .notNull()
      .references(() => characters.id),
    name: text('name').notNull(),
    /** the animation's name in the source ('' for "No animation") */
    animation: text('animation').notNull(),
    /** strike, block, cast, shot, hit, locomotion, idle or '' */
    role: text('role').notNull().default(''),
    lengthS: doublePrecision('length_s').notNull().default(0),
    loop: boolean('loop').notNull().default(false),
    /** MoveAnalysis in @fx/shared; null until measured */
    analysis: jsonb('analysis'),
    analysisVersion: integer('analysis_version'),
    /** event times the user set by hand (event -> seconds); they win over the measurement */
    corrections: jsonb('corrections').$type<Record<string, number>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('moves_character_animation_idx').on(t.characterId, t.animation)],
);

export const effectVersions = pgTable(
  'effect_versions',
  {
    id: id(),
    effectId: uuid('effect_id')
      .notNull()
      .references(() => effects.id),
    number: integer('number').notNull(),
    graph: jsonb('graph').notNull(),
    note: text('note').notNull().default(''),
    /** The studio tab whose request saved it (X-Studio-Tab); null when the AI saved it (MCP, the effect agent). */
    studioTab: text('studio_tab'),
    /** Who made it (spec 94a): `studio` (a studio tab), `mcp` (an MCP client, also through sampling), `agent` (the in-app agent); null before 0018. */
    via: text('via'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('effect_versions_effect_number_idx').on(t.effectId, t.number)],
);

/**
 * What the user typed into the studio's AI box for the connected MCP client (spec 94a). queued until a client takes
 * it (get_studio_requests) or the server runs it through the client's model (sampling); then picked_up, working,
 * and done (with the version it made) or failed (with why). `steps` are the tool calls as they come in.
 */
export const studioRequests = pgTable(
  'studio_requests',
  {
    id: id(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    effectId: uuid('effect_id')
      .notNull()
      .references(() => effects.id),
    text: text('text').notNull(),
    /** queued | picked_up | working | done | failed | cancelled */
    state: text('state').notNull(),
    /** sampling | client; null while queued */
    via: text('via'),
    /** The MCP client that took it (its name from initialize). */
    client: text('client'),
    baseVersion: integer('base_version').notNull(),
    steps: jsonb('steps').notNull().default([]),
    versionNumber: integer('version_number'),
    note: text('note'),
    error: text('error'),
    /** The effect agent run behind a sampling request. */
    runId: uuid('run_id'),
    /** Feedback on layers or the effect the request carries (StudioFeedback, spec 97a); null for a plain request. */
    feedback: jsonb('feedback'),
    pickedAt: timestamp('picked_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('studio_requests_owner_state_idx').on(t.ownerId, t.state), index('studio_requests_effect_idx').on(t.effectId)],
);

/**
 * What each open studio tab shows (StudioState in @fx/shared), only the latest per user and tab. get_open_effect reads
 * it. `changed_at` moves when the user changes something, `seen_at` on every report; old rows are removed on write.
 */
export const studioTabs = pgTable(
  'studio_tabs',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    tabId: text('tab_id').notNull(),
    projectId: uuid('project_id').notNull(),
    effectId: uuid('effect_id').notNull(),
    state: jsonb('state').notNull(),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
    seenAt: timestamp('seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.tabId] })],
);

/**
 * The references the user attached to an effect (spec 13). Only assets with origin `user`. The set is replaced as a
 * whole by PUT /api/effects/:id/references; `position` is the order within the role.
 */
export const effectReferences = pgTable(
  'effect_references',
  {
    id: id(),
    effectId: uuid('effect_id')
      .notNull()
      .references(() => effects.id),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id),
    role: referenceRole('role').notNull(),
    position: integer('position').notNull(),
    /** Keyframes: when in the effect, 0..1. */
    time: doublePrecision('time'),
    /** What the user wants taken from it. */
    note: text('note').notNull().default(''),
    /** Video: the part that matters, in seconds. */
    startS: doublePrecision('start_s'),
    endS: doublePrecision('end_s'),
    createdAt: createdAt(),
  },
  (t) => [index('effect_references_effect_idx').on(t.effectId)],
);

/**
 * Generations that take minutes (video). The provider's request id is kept so a restarted server can pick a job up
 * again. `cost_*` is the estimate until the asset exists; the spending guard counts open jobs with it.
 */
export const generationJobs = pgTable(
  'generation_jobs',
  {
    id: id(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    /** Null only for the judge's own jobs (spec 60), which belong to no project. */
    projectId: uuid('project_id').references(() => projects.id),
    kind: text('kind').notNull(),
    model: text('model').notNull(),
    provider: text('provider').notNull(),
    prompt: text('prompt').notNull(),
    /** queued | running | done | failed */
    state: text('state').notNull(),
    /** What the provider needs to look the request up again (fal: status and response URLs). */
    providerRef: jsonb('provider_ref'),
    costAmount: doublePrecision('cost_amount'),
    costCurrency: text('cost_currency'),
    assetId: uuid('asset_id').references(() => assets.id),
    error: text('error'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('generation_jobs_owner_idx').on(t.ownerId), index('generation_jobs_state_idx').on(t.state)],
);

/**
 * Runs of the effect agent (spec 14). The working graph lives in memory while a run is going; the row keeps the steps
 * for people who open the page later, and the model's token cost, which the daily spending guard counts (the pictures
 * and sounds a run makes are assets and are counted there).
 */
export const agentRuns = pgTable(
  'agent_runs',
  {
    id: id(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id),
    effectId: uuid('effect_id')
      .notNull()
      .references(() => effects.id),
    /** The user's sentence from the change prompt; null: make the effect from its references. */
    task: text('task'),
    /** Feedback on layers or the effect the run was started for (StudioFeedback, spec 97a); null otherwise. */
    feedback: jsonb('feedback'),
    /** The style the request asked for (spec 60): `stylized`, `realistic`, ... and where that was read from. */
    askedStyle: text('asked_style'),
    askedStyleFrom: text('asked_style_from'),
    /** running | done | failed | cancelled */
    state: text('state').notNull(),
    /** [{ at, text }] in plain words. */
    steps: jsonb('steps').notNull().default([]),
    /** What the model's tokens cost, in USD. */
    tokenCostUsd: doublePrecision('token_cost_usd').notNull().default(0),
    /** What the pictures and sounds of this run cost, in USD (they are counted as assets too). */
    generationCostUsd: doublePrecision('generation_cost_usd').notNull().default(0),
    limitUsd: doublePrecision('limit_usd').notNull(),
    toolCalls: integer('tool_calls').notNull().default(0),
    versionNumber: integer('version_number'),
    note: text('note'),
    error: text('error'),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('agent_runs_owner_idx').on(t.ownerId), index('agent_runs_effect_idx').on(t.effectId)],
);

/**
 * What the judge looks at (spec 60): one render of an effect version, or of a brief in a bench report. Made when a
 * signal names it; the embeddings job renders it (five frames, the agent's contact sheet) and stores the frame
 * embeddings. Pictures stay on this server (`sheet_key` in the storage); the judge only ever reads the vectors.
 */
export const judgeRenders = pgTable(
  'judge_renders',
  {
    id: id(),
    /** Whose effect (or which admin imported the bench report). The embeddings job runs as this user. */
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    effectId: uuid('effect_id').references((): AnyPgColumn => effects.id),
    effectVersionId: uuid('effect_version_id').references((): AnyPgColumn => effectVersions.id),
    /** The agent run that made this version, if one did: its request is what "match" compares with. */
    agentRunId: uuid('agent_run_id').references((): AnyPgColumn => agentRuns.id),
    /** Bench renders: `<report date>/<brief>`. */
    benchKey: text('bench_key'),
    /** What the effect is: its graph's style pack, and the family the quality score is learned per. */
    stylePack: text('style_pack').notNull(),
    gotStyle: text('got_style').notNull(),
    /** What the request asked for, null when nothing said, and where that was read from (AskedStyle['from']). */
    askedStyle: text('asked_style'),
    askedStyleFrom: text('asked_style_from'),
    /** The rule-based scorer's verdict on the render (engine/tools/fx_score.py), when the job rendered it. */
    ruleScore: jsonb('rule_score'),
    /** pending | done | failed */
    state: text('state').notNull().default('pending'),
    error: text('error'),
    /** Five frames side by side, both plates (bench `fiveFrames`), PNG in the storage. */
    sheetKey: text('sheet_key'),
    /** The embedding model, and the five frame vectors one after another (5 x dim). */
    embedModel: text('embed_model'),
    dim: integer('dim'),
    frames: doublePrecision('frames').array(),
    /** The request: the prompt (task or description) and the mean of the reference pictures, embedded the same way. */
    promptVec: doublePrecision('prompt_vec').array(),
    /** The looping clip (webm, the effect's length plus 0.3 s at 30 fps, about 480 px tall) in the storage. */
    clipKey: text('clip_key'),
    /** 16 evenly spaced frames of the clip, embedded (16 x dim), and its temporal numbers (judge/clip.ts). */
    motion: doublePrecision('motion').array(),
    temporal: doublePrecision('temporal').array(),
    /** Tries at the clip (it fails on its own, never the render), and the latest error. */
    clipAttempts: integer('clip_attempts').notNull().default(0),
    clipError: text('clip_error'),
    refsVec: doublePrecision('refs_vec').array(),
    attempts: integer('attempts').notNull().default(0),
    createdAt: createdAt(),
    embeddedAt: timestamp('embedded_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('judge_renders_version_idx').on(t.effectVersionId),
    uniqueIndex('judge_renders_bench_idx').on(t.benchKey),
    index('judge_renders_state_idx').on(t.state),
    index('judge_renders_owner_idx').on(t.ownerId),
  ],
);

/**
 * One signal (spec 60): a pick between two renders, a rating, or something the user did with an effect. Stored with a
 * hashed user id only. `outcome` is 1 when `render` won (or the rating at its best), 0 when it lost, 0.5 for equal.
 * Which head a signal teaches (quality or match) is decided at training time by the attribution rule.
 */
export const judgeSignals = pgTable(
  'judge_signals',
  {
    id: id(),
    userHash: text('user_hash').notNull(),
    /** pick | rating | exported | kept | applied | deleted | undone | skip_style */
    kind: text('kind').notNull(),
    /** 1 for strong signals (picks, ratings), lower for weak ones. */
    weight: doublePrecision('weight').notNull(),
    renderId: uuid('render_id')
      .notNull()
      .references(() => judgeRenders.id, { onDelete: 'cascade' }),
    /** Pairs: the other render. */
    otherId: uuid('other_id').references(() => judgeRenders.id, { onDelete: 'cascade' }),
    outcome: doublePrecision('outcome').notNull(),
    /** The user said "not what I asked for". */
    notAsked: boolean('not_asked').notNull().default(false),
    askedStyle: text('asked_style'),
    gotStyle: text('got_style'),
    /** For pairs: the other render's style. */
    otherStyle: text('other_style'),
    /** Whether the user owns the effect (only then does a rating count fully). */
    byOwner: boolean('by_owner').notNull(),
    /** judge_page | studio | use */
    source: text('source').notNull(),
    /** Part of the fixed held-out set (the admin's own picks, by a hash of the pair); never trained on. */
    heldOut: boolean('held_out').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    index('judge_signals_user_idx').on(t.userHash),
    index('judge_signals_render_idx').on(t.renderId),
    index('judge_signals_other_idx').on(t.otherId),
  ],
);

/**
 * Versions of the judge model (spec 60): every training round is kept with its numbers, promoted or not. The one with
 * `current` true scores; rolling back moves that mark. `weights` is the model file of `python -m fxjudge train`.
 */
export const judgeModels = pgTable('judge_models', {
  version: integer('version').primaryKey(),
  embedModel: text('embed_model').notNull(),
  dim: integer('dim').notNull(),
  promoted: boolean('promoted').notNull(),
  current: boolean('current').notNull().default(false),
  /** Pairwise accuracy on the held-out picks, overall and per style family; null without held-out picks. */
  heldOutAccuracy: doublePrecision('held_out_accuracy'),
  perStyle: jsonb('per_style').notNull().default({}),
  /** The current version's numbers on the same held-out set, for the comparison. */
  againstCurrent: jsonb('against_current'),
  signals: integer('signals').notNull(),
  /** Whether this round took everyone's signals, and whether it opened the judge to them. */
  openToAll: boolean('open_to_all').notNull().default(false),
  note: text('note').notNull(),
  report: jsonb('report'),
  weights: jsonb('weights').notNull(),
  seconds: doublePrecision('seconds'),
  createdAt: createdAt(),
});
