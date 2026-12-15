// The knowledge pack (spec 94c): what the nightly aggregator learned from everyone's contributions, shipped back to
// every install as one signed file. Applying it needs no code update: it is data the app and the agent read.

import { z } from 'zod';
import { contribBar } from './contribute';

export const PACK_FORMAT = 'fx-knowledge-pack';
export const PACK_VERSION = 1;

/** Keep rates are smoothed (kept + 1) / (kept + undone + 2), so one effect does not make a rule. */
export const keepRate = (kept: number, undone: number) => Math.round(((kept + 1) / (kept + undone + 2)) * 1000) / 1000;

const count = z.strictObject({ kept: z.int().min(0), undone: z.int().min(0), rate: z.number().min(0).max(1) });
export type KeepCount = z.infer<typeof count>;

/**
 * Feedback outcomes (spec 97a), per `chip|layer kind` (`effect` for notes on the whole effect): how often the change
 * the AI made for that feedback was kept, and per fix (an atomic change such as `sparks.size up`) how often it was
 * kept. Retrieval offers the fixes that were kept most when the same chip is left on the same kind of layer.
 */
export const feedbackStat = count.extend({ fixes: z.record(z.string(), count) });
export type FeedbackStat = z.infer<typeof feedbackStat>;
export const feedbackStats = z.record(z.string(), feedbackStat);
export type FeedbackStats = z.infer<typeof feedbackStats>;

/** Which recipes, layers and parameters show up in kept vs. undone effects (knowledge/stats.json). */
export const knowledgeStats = z.strictObject({
  format: z.literal('fx-knowledge-stats'),
  version: z.literal(1),
  createdAt: z.string(),
  effects: z.strictObject({ kept: z.int().min(0), undone: z.int().min(0), installs: z.int().min(0) }),
  /** Per recipe (effects/recipes), over all looks. */
  recipes: z.record(z.string(), count),
  /** Per look: layer types, and `type.param` with the median value in kept effects (numbers only). */
  looks: z.record(
    z.string(),
    z.strictObject({
      layers: z.record(z.string(), count),
      params: z.record(z.string(), count.extend({ keptMedian: z.number().nullable() })),
    }),
  ),
  /** Feedback outcomes per chip and layer kind (spec 97a); missing in stats made before it. */
  feedback: feedbackStats.optional(),
});
export type KnowledgeStats = z.infer<typeof knowledgeStats>;

/** A lesson: a fix many people made for the same failure, condensed into one playbook line. */
export const knowledgeLesson = z.strictObject({
  id: z.string().max(200),
  look: z.string(),
  /** The bar part that failed before and passed after. */
  part: z.string().max(80),
  /** The change, as `+layer smoke`, `-layer sprite`, `flare.streak down` or `sparks.count up`. */
  change: z.string().max(120),
  text: z.string().max(400),
  fixes: z.int().min(1),
  installs: z.int().min(1),
});
export type KnowledgeLesson = z.infer<typeof knowledgeLesson>;

/** The bar's calibration from everyone's picks, in the shape of DATA_DIR/judge/bar.json. */
export const knowledgeBar = z.strictObject({
  at: z.string(),
  picks: z.record(z.string(), z.int()),
  weights: z.record(z.string(), z.record(z.string(), z.number())).optional(),
  northStars: z.record(z.string(), z.array(z.strictObject({ name: z.string(), why: z.string() }))).optional(),
  strengths: z.record(z.string(), z.array(z.strictObject({ name: z.string(), strength: z.number(), comparisons: z.int() }))).optional(),
  report: z.array(z.string()),
});

/** A contributed effect that fills a gap of the exemplars (a style and kind without one). */
export const knowledgeExemplar = z.strictObject({
  name: z.string().regex(/^[a-z_]+__[a-z_]+$/),
  style: z.string(),
  kind: z.string(),
  title: z.string().max(120),
  /** The card (front matter and body) as effects/exemplars/<style>/<name>.md holds it. */
  card: z.string().max(4000),
  graph: z.record(z.string(), z.unknown()),
  from: z.enum(['approved', 'auto']),
});
export type KnowledgeExemplar = z.infer<typeof knowledgeExemplar>;

/** A candidate for the exemplars, waiting for the owner's review. */
export const knowledgeCandidate = z.strictObject({
  id: z.string().regex(/^[0-9a-f]{32}$/),
  name: z.string(),
  style: z.string(),
  kind: z.string(),
  look: z.string(),
  prompt: z.string().nullable(),
  graph: z.record(z.string(), z.unknown()),
  bar: contribBar,
  /** How many installs kept or exported this very graph. */
  installs: z.int().min(1),
  why: z.string(),
});
export type KnowledgeCandidate = z.infer<typeof knowledgeCandidate>;

/** A shared texture or flipbook for the global library. `data` is the file (base64). */
export const knowledgeLibraryEntry = z.strictObject({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  assetKind: z.enum(['texture', 'flipbook']),
  mime: z.string(),
  width: z.int().nullable(),
  height: z.int().nullable(),
  prompt: z.string().nullable(),
  description: z.string(),
  tags: z.array(z.string()),
  meta: z.record(z.string(), z.unknown()).nullable(),
  model: z.string().nullable(),
  embedModel: z.string().nullable(),
  embedding: z.array(z.number()).nullable(),
  quality: z.number().min(0).max(1).nullable(),
  data: z.string(),
});
export type KnowledgeLibraryEntry = z.infer<typeof knowledgeLibraryEntry>;

export const knowledgePack = z.strictObject({
  format: z.literal(PACK_FORMAT),
  version: z.literal(PACK_VERSION),
  /** Grows with every pack (a UTC stamp, yyyymmddhhmm); an install never applies an older one. */
  pack: z.int().min(1),
  createdAt: z.string(),
  source: z.strictObject({ bundles: z.int().min(0), installs: z.int().min(0), items: z.int().min(0) }),
  stats: knowledgeStats,
  lessons: z.array(knowledgeLesson),
  bar: knowledgeBar.nullable(),
  exemplars: z.array(knowledgeExemplar),
  library: z.array(knowledgeLibraryEntry),
  review: z.strictObject({ candidates: z.array(knowledgeCandidate) }),
});
export type KnowledgePack = z.infer<typeof knowledgePack>;

/** latest.json next to the packs: which pack is newest, where it is, and its signature. */
export const packPointer = z.strictObject({
  format: z.literal('fx-knowledge-latest'),
  pack: z.int().min(1),
  url: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** Ed25519 over the pack file's bytes, base64. */
  signature: z.string().min(1),
  keyId: z.string(),
});
export type PackPointer = z.infer<typeof packPointer>;

export const PACK_RESULTS = ['applied', 'up_to_date', 'off', 'no_key', 'unreachable', 'bad_signature', 'invalid'] as const;
export type PackResult = (typeof PACK_RESULTS)[number];

/** GET /api/knowledge. */
export type KnowledgeStatus = {
  /** Look for a new pack when the app starts (opt-out). */
  check: boolean;
  url: string | null;
  trustedKeys: number;
  current: { pack: number; createdAt: string; appliedAt: string; counts: { lessons: number; exemplars: number; library: number; candidates: number; effects: number } } | null;
  lastCheckAt: string | null;
  lastResult: PackResult | null;
  note: string | null;
};

export const knowledgeSettingsInput = z.strictObject({ check: z.boolean() });

/** POST /api/knowledge/candidates/:id: the owner's decision on an exemplar candidate. */
export const candidateDecisionInput = z.strictObject({ decision: z.enum(['approve', 'reject']) });

/** knowledge/review/decisions.json: the owner's decisions, read by the next aggregator run. */
export type ReviewDecisions = {
  format: 'fx-knowledge-decisions';
  version: 1;
  /** By candidate id. Approved ones keep their graph and card, so they stay when the bundle behind them expires. */
  decisions: Record<string, { decision: 'approve' | 'reject'; at: string; exemplar?: KnowledgeExemplar }>;
};

/** GET /api/knowledge/candidates (admins). */
export type CandidateItem = KnowledgeCandidate & { decision: 'approve' | 'reject' | null };
