// The tool learns from its users (spec 94c): what an install may send when its user said yes, in which shape, and
// what it never sends. The app (app/api/src/contribute), the upload API (infra/collect) and the nightly aggregator
// (app/api/src/knowledge) all read this one file, so the three cannot disagree about a bundle.
//
// The principle: improve by retrieval and calibration, not by training big models. A bundle carries effects people
// kept, their picks and which AI changes they kept or undid; the aggregator turns many bundles into a small signed
// knowledge pack (library additions, exemplars, bar weights, recipe statistics, lessons) that every install applies.

import { z } from 'zod';
import { FEEDBACK_CHIPS, feedbackChip } from './feedback';

export const CONTRIB_FORMAT = 'fx-contrib';
export const CONTRIB_VERSION = 1;
/** Contributors dedicate what they send to the public domain (the checkbox next to the switch). */
export const CONTRIB_LICENCE = 'CC0-1.0';

const KB = 1024;
const MB = 1024 * KB;

/** What one bundle and its parts may hold; the app splits its queue to fit, the upload API refuses more. */
export const CONTRIB_LIMITS = {
  bundleBytes: 4 * MB,
  items: 200,
  graphBytes: 256 * KB,
  promptChars: 500,
  textureBytes: Math.round(1.5 * MB),
  embeddingDim: 2048,
  /** The queue on disk; the oldest items go first when it is full. */
  queueBytes: 16 * MB,
} as const;

/** The words shown next to the switch, in the first-run question and in docs/privacy.md (a test keeps them equal). */
export const CONTRIB_TEXT = {
  title: 'Share and help improve PyroNudge',
  why: 'What you make teaches the tool: good textures and flipbooks the AI made for you can be reused by everyone, the effects you keep make its suggestions better, your picks tune how it judges quality, and fixes many people make become short lessons for the AI. Nothing trains a big model and nothing costs you anything. It is off until you switch it on.',
  switchLabel: 'Share what I make so the tool improves',
  switchTerms: 'Switching this on accepts the terms in the details below and dedicates what is sent to the public domain (CC0 1.0), so anyone may use it. You can switch it off, withdraw what you shared and delete your data at any time.',
  collects: [
    'Effects you keep or export: the effect graph, the prompt that made it, its bar scores and its look.',
    'Your picks between two versions, on the rating page and in the studio.',
    'Whether you kept or undid what the AI changed: the request, the change, and the outcome.',
    'Feedback you leave on a layer or the effect: its chips and sentence, the layer kind, the change the AI made for it, and whether you kept it.',
    'Textures and flipbooks the AI made that you already share with the library and that passed its safety check.',
  ],
  never: [
    'Pictures, videos, sounds or files you uploaded.',
    'Your name, email, account, project or effect names, file paths or any text other than the prompts.',
    'Tracking, analytics or anything from other apps; there are no third-party services in the app.',
  ],
  licence: 'I dedicate what I send to the public domain (CC0 1.0), so anyone may use it.',
  deletion: 'Every upload carries a random install id that is shown here. "Delete my data" removes everything stored under it.',
} as const;

// ------------------------------------------------------------------------------------------------ scrubbing

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
const URL_RE = /\b(https?|ftp|file):\/\/\S+/gi;
const WIN_PATH = /\b[a-z]:\\[^\s"']*/gi;
const UNIX_PATH = /(^|[\s"'(=])(~|\.{1,2})?\/(home|users|mnt|tmp|var|etc|opt|root|private|volumes|media|srv|data)\/[^\s"')]*/gi;
const LONG_NUMBER = /\b\d{6,}\b/g;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

/** A prompt as it may be sent: no emails, links, file paths, ids or long numbers; at most CONTRIB_LIMITS.promptChars. */
export function scrubPrompt(text: string | null | undefined): string | null {
  if (!text) return null;
  const out = text
    .replace(EMAIL, '[removed]')
    .replace(URL_RE, '[removed]')
    .replace(WIN_PATH, '[removed]')
    .replace(UNIX_PATH, '$1[removed]')
    .replace(UUID_RE, '[removed]')
    .replace(LONG_NUMBER, '[removed]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CONTRIB_LIMITS.promptChars);
  return out || null;
}

/** Whether a text still holds something a prompt must not (the upload API's check; scrubPrompt removes all of it). */
export function personalBits(text: string): string[] {
  const found: string[] = [];
  if (new RegExp(EMAIL.source).test(text)) found.push('an email address');
  if (new RegExp(URL_RE.source, 'i').test(text)) found.push('a link');
  if (new RegExp(WIN_PATH.source, 'i').test(text) || new RegExp(UNIX_PATH.source, 'i').test(text)) found.push('a file path');
  if (new RegExp(UUID_RE.source, 'i').test(text)) found.push('an id');
  return found;
}

const SAFE_TAG = /^[a-z0-9_:-]{1,40}$/;

/**
 * An effect graph as it may be sent: no id or name (free text), only plain tags, the user's own assets and characters
 * as placeholders (`asset:private`, `custom`), and every other string that looks like a path, link, email or id
 * removed. The layers, timing, palette and stage setup stay: that is what the tool learns from.
 */
export function scrubGraph<T>(graph: T): T {
  const g = structuredClone(graph) as Record<string, unknown>;
  delete g.id;
  delete g.name;
  if (Array.isArray(g.tags)) g.tags = (g.tags as unknown[]).filter((t): t is string => typeof t === 'string' && SAFE_TAG.test(t)).slice(0, 20);
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      if (/^asset:/.test(v)) return 'asset:private';
      if (/^global:/.test(v)) return v.replace(UUID_RE, 'shared');
      if (new RegExp(`^${UUID_RE.source}$`, 'i').test(v)) return 'custom';
      if (personalBits(v).length) return '[removed]';
      return v.length > 200 ? v.slice(0, 200) : v;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        // free-text notes some tools leave on layers or sounds
        if (k === 'note' || k === 'notes' || k === 'label' || k === 'title' || k === 'file_name' || k === 'fileName') continue;
        o[k] = walk(x);
      }
      return o;
    }
    return v;
  };
  return walk(g) as T;
}

/** JSON with sorted keys, so equal data has one text (and one hash). */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** A day stamp (UTC): items say on which day, never at which moment. */
export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

// ------------------------------------------------------------------------------------------------ the bundle

const hex = (min: number, max: number) => z.string().regex(new RegExp(`^[0-9a-f]{${min},${max}}$`));
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const name = z.string().regex(/^[a-z0-9_]{1,64}$/);

/** An effect graph, checked loosely here (format, layers, size); the aggregator checks it strictly. */
export const contribGraph = z
  .record(z.string(), z.unknown())
  .refine((g) => g.format === 'fxgraph' && Array.isArray(g.layers) && (g.layers as unknown[]).length <= 200, 'must be an fxgraph with at most 200 layers')
  .refine((g) => canonicalJson(g).length <= CONTRIB_LIMITS.graphBytes, `must be at most ${CONTRIB_LIMITS.graphBytes / KB} KB`)
  .refine((g) => g.id === undefined && g.name === undefined, 'must be scrubbed (no id or name)');

const prompt = z.string().max(CONTRIB_LIMITS.promptChars).nullable();

/** The rubric's verdict on an effect: per criterion 0 to 10 (null: not measured). `graph`: from the graph alone. */
export const contribBar = z.strictObject({
  score: z.number().min(0).max(10),
  measured: z.enum(['graph', 'full']),
  criteria: z.record(name, z.number().min(0).max(10).nullable()),
});
export type ContribBar = z.infer<typeof contribBar>;

/** An effect the user kept (the AI's version survived their next save) or exported. */
export const contribEffect = z.strictObject({
  kind: z.literal('effect'),
  via: z.enum(['kept', 'exported']),
  hash: hex(32, 32),
  graph: contribGraph,
  prompt,
  look: name,
  stylePack: z.string().max(40),
  /** Made by the AI (the in-app agent or over MCP) rather than built by hand. */
  ai: z.boolean(),
  bar: contribBar.nullable(),
  day,
});

/** A change: what the AI did for a request (kept or undone), or the user's own fix right after it. */
export const contribChange = z.strictObject({
  kind: z.literal('change'),
  actor: z.enum(['ai', 'user']),
  kept: z.boolean(),
  request: prompt,
  before: contribGraph.nullable(),
  beforeHash: hex(32, 32).nullable(),
  after: contribGraph,
  afterHash: hex(32, 32),
  look: name,
  day,
});

/** One side of a pick: a bundled exemplar by name, or an effect version. */
export const contribPickSide = z.union([
  z.strictObject({ exemplar: z.string().regex(/^[a-z_]+__[a-z_]+$/) }),
  z.strictObject({ hash: hex(32, 32), graph: contribGraph, look: name, bar: contribBar.nullable() }),
]);
export type ContribPickSide = z.infer<typeof contribPickSide>;

/** A pick between two versions: 1 = a better, 0 = b better, 0.5 = equal. */
export const contribPick = z.strictObject({
  kind: z.literal('pick'),
  source: z.enum(['judge_page', 'studio']),
  a: contribPickSide,
  b: contribPickSide,
  outcome: z.union([z.literal(0), z.literal(0.5), z.literal(1)]),
  day,
});

/**
 * Feedback the user left on a layer or the whole effect (spec 97a), with what came of it: the graph before, the change
 * the AI made for it and whether the user kept or undid that change. Praise ("great", nothing to fix) has no change.
 * The sentence is treated like a prompt (scrubbed the same way).
 */
export const contribFeedback = z
  .strictObject({
    kind: z.literal('feedback'),
    target: z.enum(['layer', 'effect']),
    /** The layer's kind (its type) and number from 0 in the graph before; null for the whole effect. */
    layerKind: z.string().regex(/^[a-z0-9_]{1,40}$/).nullable(),
    layerIndex: z.int().min(0).max(199).nullable(),
    chips: z.array(feedbackChip).max(FEEDBACK_CHIPS.length),
    text: prompt,
    before: contribGraph,
    beforeHash: hex(32, 32),
    /** The AI's version made for the feedback; null for praise. */
    after: contribGraph.nullable(),
    afterHash: hex(32, 32).nullable(),
    /** The user kept the change (true) or undid it (false); null for praise. */
    kept: z.boolean().nullable(),
    /** Who made the change: the in-app agent or the connected MCP client. */
    via: z.enum(['app', 'mcp']),
    look: name,
    day,
  })
  .refine((f) => (f.target === 'layer') === (f.layerKind !== null && f.layerIndex !== null), 'a layer note names its kind and number, an effect note neither')
  .refine((f) => (f.after === null) === (f.afterHash === null) && (f.after === null) === (f.kept === null), 'a change comes with its hash and outcome');

export const CONTRIB_IMAGE_TYPES = ['image/png', 'image/webp', 'image/jpeg'] as const;

/** A texture or flipbook the user shares with the library, with the file itself (base64). */
export const contribTexture = z.strictObject({
  kind: z.literal('texture'),
  assetKind: z.enum(['texture', 'flipbook']),
  sha256: hex(64, 64),
  mime: z.enum(CONTRIB_IMAGE_TYPES),
  width: z.int().min(1).max(8192).nullable(),
  height: z.int().min(1).max(8192).nullable(),
  bytes: z.int().min(1).max(CONTRIB_LIMITS.textureBytes),
  data: z.string().max(Math.ceil((CONTRIB_LIMITS.textureBytes * 4) / 3) + 8),
  prompt,
  description: z.string().max(500),
  tags: z.array(z.string().regex(SAFE_TAG)).max(20),
  /** AssetMeta of the original (texture kind, flipbook grid and frames). */
  meta: z.record(z.string(), z.unknown()).nullable(),
  model: z.string().max(120).nullable(),
  /** The CLIP vector the dedupe and the text search compare, when the install had one. */
  embedModel: z.string().max(120).nullable(),
  embedding: z.array(z.number()).max(CONTRIB_LIMITS.embeddingDim).nullable(),
  quality: z.strictObject({ via: z.string().max(20).nullable(), score: z.number().min(0).max(1).nullable() }),
  safety: z.strictObject({ text: z.boolean(), logo: z.boolean(), face: z.boolean() }),
  day,
});

export const contribItem = z.discriminatedUnion('kind', [contribEffect, contribChange, contribPick, contribTexture, contribFeedback]);
export type ContribItem = z.infer<typeof contribItem>;
export type ContribItemKind = ContribItem['kind'];
export type ContribEffect = z.infer<typeof contribEffect>;
export type ContribChange = z.infer<typeof contribChange>;
export type ContribPick = z.infer<typeof contribPick>;
export type ContribTexture = z.infer<typeof contribTexture>;
export type ContribFeedback = z.infer<typeof contribFeedback>;

export const contribBundle = z.strictObject({
  format: z.literal(CONTRIB_FORMAT),
  version: z.literal(CONTRIB_VERSION),
  id: z.uuid(),
  installId: z.uuid(),
  app: z.strictObject({ version: z.string().max(40) }),
  licence: z.literal(CONTRIB_LICENCE),
  createdAt: z.iso.datetime(),
  items: z.array(contribItem).min(1).max(CONTRIB_LIMITS.items),
});
export type ContribBundle = z.infer<typeof contribBundle>;

/** The first problems of a bundle, one line each, or [] when it fits. */
export function checkBundle(input: unknown): { ok: true; bundle: ContribBundle } | { ok: false; issues: string[] } {
  const r = contribBundle.safeParse(input);
  if (r.success) return { ok: true, bundle: r.data };
  return { ok: false, issues: r.error.issues.slice(0, 10).map((i) => `${i.path.join('.') || 'bundle'}: ${i.message}`) };
}

// ------------------------------------------------------------------------------------------------ the app's API

/** GET /api/me/contribute. */
export type ContributeStatus = {
  /** unasked: the first-run question was not answered yet. */
  consent: 'unasked' | 'yes' | 'no';
  /** The contributor dedicated what they send to the public domain (needed for yes). */
  cc0: boolean;
  answeredAt: string | null;
  /** Where bundles go (CONTRIBUTE_ENDPOINT); null: nothing is collected or sent. */
  endpoint: string | null;
  /** What the endpoint says about itself (GET /v1/info), or why it could not be asked. */
  operator: { contact: string | null; privacyUrl: string | null; retentionDays: number | null; region: string | null } | null;
  operatorError: string | null;
  installId: string;
  queue: { items: number; bytes: number; byKind: Partial<Record<ContribItemKind, number>> };
  sent: { bundles: number; items: number; lastAt: string | null };
  lastError: string | null;
  text: typeof CONTRIB_TEXT;
};

/** PATCH /api/me/contribute: yes needs cc0. */
export const contributeSettingsInput = z.strictObject({ consent: z.boolean().optional(), cc0: z.boolean().optional() });
export type ContributeSettingsInput = z.input<typeof contributeSettingsInput>;

/** GET /api/me/contribute/preview: exactly what the next upload would send (texture files shortened to their size). */
export type ContributePreview = { endpoint: string | null; bundles: { items: number; bytes: number }[]; sample: unknown };

/** DELETE /api/me/contribute/data. */
export type ContributeDeleteResult = { deleted: boolean; installId: string; newInstallId: string; removed: number | null; note: string };
