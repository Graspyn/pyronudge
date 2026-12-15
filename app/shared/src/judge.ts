// The judge model (spec 60): the shapes both sides use, and how a style is named and read from a request.

import { z } from 'zod';

/** The style families the judge knows today. A style pack added later brings its own family (its name's first word). */
export const STYLE_FAMILIES = ['stylized', 'realistic'] as const;
export type StyleFamily = string;

/** The style packs of effects/style-packs/packs.json, by the look they are built on. */
const PACK_FAMILY: Record<string, StyleFamily> = {
  anime: 'stylized',
  anime_manga: 'stylized',
  painterly: 'stylized',
  pixel: 'stylized',
  scifi_hologram: 'realistic',
  dark_fantasy: 'realistic',
};

/** The family of a style pack: `stylized-mobile` is `stylized`, `realistic-hd` is `realistic`, `anime` is `stylized`. */
export function styleFamily(stylePack: string | null | undefined): StyleFamily {
  const known = PACK_FAMILY[(stylePack ?? '').trim().toLowerCase()];
  if (known) return known;
  const first = (stylePack ?? '').trim().toLowerCase().split(/[-_\s]/)[0] ?? '';
  return first || 'stylized';
}

/**
 * Words that say which style a request wants, English and German. Checked on whole words; the first family with a hit
 * wins, and a request that names both says nothing.
 */
const STYLE_WORDS: Record<string, RegExp> = {
  realistic: /\b(realistic|realism|photo-?real(istic)?|lifelike|cinematic|physically based|naturalistic|realistisch\w*|fotorealistisch\w*|naturgetreu\w*|echt wirkend\w*)\b/i,
  stylized: /\b(stylized|stylised|cartoon(y|ish)?|comic|toon|cel[- ]?shaded|anime|painterly|hand-?painted|chunky|stilisiert\w*|comichaft\w*|gezeichnet\w*)\b/i,
};

/** The family a text asks for, or null when it names none (or both). */
export function styleInText(text: string | null | undefined): StyleFamily | null {
  if (!text) return null;
  const hits = Object.entries(STYLE_WORDS)
    .filter(([, re]) => re.test(text))
    .map(([family]) => family);
  return hits.length === 1 ? hits[0]! : null;
}

export type AskedStyle = { style: StyleFamily; from: 'task' | 'description' | 'references' | 'style_pack' };

/**
 * The style a request asked for, from the most direct source: the sentence of a change, then the description, then
 * the references' detected style (when the detector is sure), then the style the effect was made with (the New
 * effect dialog's choice).
 */
export function askedStyleOf(req: {
  task?: string | null;
  description?: string | null;
  referencesStyle?: StyleFamily | null;
  stylePack: string;
}): AskedStyle {
  const task = styleInText(req.task);
  if (task) return { style: task, from: 'task' };
  const description = styleInText(req.description);
  if (description) return { style: description, from: 'description' };
  if (req.referencesStyle) return { style: req.referencesStyle, from: 'references' };
  return { style: styleFamily(req.stylePack), from: 'style_pack' };
}

/** Signal kinds (spec 60) and how much each counts. Picks and ratings are strong; what people do is weak. */
export const SIGNAL_WEIGHTS = {
  pick: 1,
  rating: 1,
  exported: 0.3,
  kept: 0.3,
  applied: 0.3,
  deleted: 0.3,
  undone: 0.3,
  skip_style: 0,
} as const;
export type SignalKind = keyof typeof SIGNAL_WEIGHTS;
export const STRONG_SIGNALS: SignalKind[] = ['pick', 'rating'];

/** POST /api/effects/:id/rating: thumbs or 1 to 5, on a version (default the latest). */
export const rateEffectInput = z.strictObject({
  version: z.number().int().min(1).optional(),
  rating: z.union([z.literal('up'), z.literal('down'), z.number().int().min(1).max(5)]),
  /** "Not what I asked for": the rating is about the fit, not the craft. */
  notAsked: z.boolean().default(false),
});
export type RateEffectInput = z.input<typeof rateEffectInput>;

/** POST /api/judge/picks: 1 or 2 is better, 0 equal, S different style (skipped for quality). */
export const judgePickInput = z.strictObject({
  a: z.uuid(),
  b: z.uuid(),
  choice: z.enum(['1', '2', '0', 'S']),
  /** Where the pick was made; the studio's questions are never held out. Default: the rating page. */
  from: z.enum(['page', 'studio']).optional(),
});
export type JudgePickInput = z.input<typeof judgePickInput>;

/** PATCH /api/me/judge: whether the user's ratings and use help the judge. */
export const judgeSettingsInput = z.strictObject({ contribute: z.boolean().optional(), pairs: z.boolean().optional() });
/** contribute: ratings and use help the judge. pairs: the studio may now and then ask which of two is better. */
export type JudgeSettings = { contribute: boolean; pairs: boolean };

/** One render on the rating page. */
export type JudgeRenderInfo = {
  id: string;
  /** Effect name and version, or the bench brief. */
  label: string;
  stylePack: string;
  gotStyle: StyleFamily;
  askedStyle: StyleFamily | null;
  /** The request in words (task or description), for the admin only. */
  request: string;
  /** GET this for the five frames (PNG). */
  sheetUrl: string;
  /** GET this for the looping clip (webm), null until the queue has made it. */
  clipUrl: string | null;
};

/**
 * GET /api/judge/pair (rating page) and GET /api/effects/:id/judge-pair (studio): a pair to compare, or null. Two
 * renders of one style ask about quality; two of different styles ask which fits the request better (match).
 */
/** `bar`: a pair of exemplars of one look, asked on the rating page's bar pairs (spec 92e). */
export type JudgePair = { a: JudgeRenderInfo; b: JudgeRenderInfo; question: 'quality' | 'match'; bar?: string } | null;

/** A judge model version and its numbers (filled by training, spec 60 part b). */
export type JudgeModelVersion = {
  version: number;
  createdAt: string;
  promoted: boolean;
  /** The version that scores now. */
  current: boolean;
  /** Whether this round used everyone's signals (after cold start). */
  openToAll: boolean;
  embedModel: string;
  heldOutAccuracy: number | null;
  perStyle: Record<string, number | null>;
  signals: number;
  note: string;
};

/** GET /api/judge/status. */
export type JudgeStatus = {
  admin: boolean;
  /** `fix`: what to run or set so the embedder works (or, on measured features, to get CLIP). */
  embedder: { name: string; available: boolean; note: string; fix: string | null };
  renders: {
    pending: number;
    done: number;
    failed: number;
    /** Being rendered and embedded right now. */
    running: number;
    /** How many renders run at once (JUDGE_CONCURRENCY). */
    concurrency: number;
    /** Average seconds per render so far (this server's run), null before the first. */
    secondsPerRender: number | null;
    /** Estimated seconds until the queue is empty, null without an average yet or while paused. */
    secondsLeft: number | null;
    /** Why the queue does not move (no embedder, no renderer), or null. */
    paused: string | null;
    /** The latest error of a render that waits for another try or has failed. */
    lastError: string | null;
    /** The looping clips, made after the renders (older renders included); `paused` says why they cannot be made. */
    clips: { done: number; waiting: number; failed: number; paused: string | null };
  };
  /** Strong and weak signals per got style, and held-out picks. */
  signals: { style: StyleFamily; strong: number; weak: number }[];
  heldOut: number;
  picksToday: number;
  current: JudgeModelVersion | null;
  history: JudgeModelVersion[];
  /** Whether everyone's signals train the judge yet (cold start: only the admins'). */
  open: boolean;
  /** Strong signals until the next training round starts by itself. */
  untilNextRound: number;
  /** A training job is running. */
  training: boolean;
  /**
   * The bar (spec 92e): per look the north stars (curated, or from the owner's picks), the picks between exemplars of
   * that look, and when the picks last calibrated it. Absent on servers without the bar.
   */
  bar?: {
    calibratedAt: string | null;
    looks: { look: string; picks: number; northStars: string[]; from: 'picks' | 'curated'; renders: number }[];
    report: string[];
  };
};

/** The looks of the bar's pairs on the rating page (spec 92e). */
export const BAR_LOOKS = ['anime', 'semi_real', 'stylized'] as const;
export type BarLookName = (typeof BAR_LOOKS)[number];

/** One score of the judge, 0 to 1, with the spread of its ensemble as uncertainty. */
export type JudgeScoreValue = { score: number; uncertainty: number };

/**
 * score_render (spec 60): both scores, the style the render got (its style pack, checked by the detector) and the
 * rule-based scorer's result next to them. `available: false` without a trained model (a fresh install) or when the
 * render cannot be embedded; `reason` says why.
 */
export type JudgeScore =
  | { available: false; reason: string }
  | {
      available: true;
      effectId: string;
      version: number;
      modelVersion: number;
      quality: (JudgeScoreValue & { style: StyleFamily }) | null;
      match: (JudgeScoreValue & { askedStyle: StyleFamily | null }) | null;
      gotStyle: { pack: StyleFamily; detected: StyleFamily | null; confidence: number | null };
      rules: { total: number; grade: string; notes: string[] } | null;
    };

export const scoreRenderInput = z.strictObject({
  effectId: z.string(),
  /** A version id or number; default the latest. */
  versionId: z.union([z.string(), z.number().int().min(1)]).optional(),
});
export type ScoreRenderInput = z.input<typeof scoreRenderInput>;

export const judgeRollbackInput = z.strictObject({ version: z.number().int().min(1).optional() });
