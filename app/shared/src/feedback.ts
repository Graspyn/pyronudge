// Feedback on a layer or the whole effect (spec 97a): the user clicks a layer (or the effect), picks one or more
// chips and may add a sentence. The studio sends it to the AI as a studio request aimed at that layer (in-app agent or
// MCP); with consent, the outcome (kept or undone) becomes a contribution, and the nightly aggregator counts which
// fixes people kept per chip and layer kind, so retrieval prefers the fixes that worked.
//
// The chips are data: add one here (id, label, what it asks of the AI) and the studio, the request text, the bundle
// schema and the aggregator all pick it up.

import { z } from 'zod';

export type FeedbackChipSpec = {
  id: string;
  /** What the chip says in the studio. */
  label: string;
  /** What it asks of the AI, as the end of "Fix it: ..."; null for praise (nothing to fix). */
  ask: string | null;
};

export const FEEDBACK_CHIPS = [
  { id: 'wrong_material', label: 'Wrong shader/material', ask: 'the shader or material does not fit; pick the material group, blend or shader that reads as what this should be' },
  { id: 'too_small', label: 'Too small', ask: 'it is too small; make it bigger (size, scale, radius or spread)' },
  { id: 'too_big', label: 'Too big', ask: 'it is too big; make it smaller (size, scale, radius or spread)' },
  { id: 'too_slow', label: 'Too slow', ask: 'it is too slow; make it faster (shorter life, quicker timing or more speed)' },
  { id: 'too_fast', label: 'Too fast', ask: 'it is too fast; make it slower (longer life, slower timing or less speed)' },
  { id: 'wrong_colour', label: 'Wrong colour', ask: 'the colour is wrong; change its colours or the palette it uses' },
  { id: 'reads_badly', label: 'Reads badly from the main camera', ask: 'it reads badly from the main camera; make its shape read from that view (orientation, contrast, silhouette)' },
  { id: 'too_busy', label: 'Too busy', ask: 'it is too busy; calm it down (fewer elements, less noise, less overlap)' },
  { id: 'too_plain', label: 'Too plain', ask: 'it is too plain; give it more detail or a second element' },
  { id: 'looks_cheap', label: 'Looks cheap', ask: 'it looks cheap; raise its quality (better texture, softer edges, layered timing)' },
  { id: 'great', label: 'Great', ask: null },
] as const satisfies readonly FeedbackChipSpec[];

export const FEEDBACK_CHIP_IDS = FEEDBACK_CHIPS.map((c) => c.id) as [FeedbackChip, ...FeedbackChip[]];
export type FeedbackChip = (typeof FEEDBACK_CHIPS)[number]['id'];
export const feedbackChip = z.enum(FEEDBACK_CHIP_IDS);
export const chipSpec = (id: FeedbackChip): FeedbackChipSpec => FEEDBACK_CHIPS.find((c) => c.id === id)!;

/** The sentence a user may add to a note, at most this long (it is treated like a prompt). */
export const FEEDBACK_TEXT_MAX = 500;
/** Notes in one request. */
export const FEEDBACK_NOTES_MAX = 20;

/** What a note is about: one layer (its number in the graph the user sees, from 0, and its kind) or the whole effect. */
export const feedbackTarget = z.discriminatedUnion('scope', [
  z.strictObject({ scope: z.literal('effect') }),
  z.strictObject({
    scope: z.literal('layer'),
    index: z.int().min(0).max(199),
    type: z.string().regex(/^[a-z0-9_]{1,40}$/),
    /** The name the studio shows (its texture part), for the request text only. */
    name: z.string().max(120).default(''),
  }),
]);
export type FeedbackTarget = z.infer<typeof feedbackTarget>;

export const feedbackNote = z
  .strictObject({
    target: feedbackTarget,
    chips: z.array(feedbackChip).max(FEEDBACK_CHIPS.length).default([]),
    text: z.string().trim().max(FEEDBACK_TEXT_MAX).default(''),
  })
  .refine((n) => n.chips.length > 0 || n.text.length > 0, 'Pick a chip or say in a few words what is wrong');
export type FeedbackNote = z.infer<typeof feedbackNote>;
export type FeedbackNoteInput = z.input<typeof feedbackNote>;

/** The feedback a request carries: what the studio sends with the request text. */
export const studioFeedback = z.strictObject({ notes: z.array(feedbackNote).min(1).max(FEEDBACK_NOTES_MAX) });
export type StudioFeedback = z.infer<typeof studioFeedback>;

/** Feedback that only praises (every chip "great", no sentence): there is nothing for the AI to fix. */
export const onlyPraise = (notes: readonly Pick<FeedbackNote, 'chips' | 'text'>[]): boolean =>
  notes.length > 0 && notes.every((n) => n.text.trim() === '' && n.chips.length > 0 && n.chips.every((c) => c === 'great'));

/** "layer 3 (sparks · ember)" or "the whole effect"; layers are numbered from 1 for people. */
export function targetWords(t: FeedbackTarget): string {
  if (t.scope === 'effect') return 'the whole effect';
  const name = t.name && t.name !== t.type ? ` · ${t.name.startsWith(`${t.type} · `) ? t.name.slice(t.type.length + 3) : t.name}` : '';
  return `layer ${t.index + 1} (${t.type}${name})`;
}

/**
 * The request text the AI gets for feedback: one paragraph per note, aimed at its layer, and the rule to leave the
 * rest alone. The same notes give the same text (the MCP client and the in-app agent read the same words).
 */
export function feedbackRequestText(notes: readonly FeedbackNote[]): string {
  const lines: string[] = [];
  for (const n of notes) {
    const chips = n.chips.filter((c) => c !== 'great');
    const praise = n.chips.includes('great');
    const asks = chips.map((c) => chipSpec(c).ask).filter((a): a is string => !!a);
    const where = targetWords(n.target);
    const head = `Feedback on ${where}${n.chips.length ? `: ${n.chips.map((c) => chipSpec(c).label.toLowerCase()).join(', ')}` : ''}.`;
    const said = n.text ? ` The user says: "${n.text}".` : '';
    const fix = asks.length ? ` Fix it: ${asks.join('; ')}.` : praise ? ' Keep it as it is.' : '';
    lines.push(`${head}${said}${fix}`);
  }
  const layers = notes.filter((n) => n.target.scope === 'layer');
  if (layers.length && layers.length === notes.length) {
    lines.push(
      `Change only ${layers.length === 1 ? 'that layer' : 'those layers'} (numbered from 1 as in the studio; the MCP tools count from 0) unless the fix needs another one, and keep everything else as it is.`,
    );
  }
  const text = lines.join('\n');
  // a request text holds at most 2000 characters; the notes themselves travel with the request in full
  return text.length > 2000 ? `${text.slice(0, 1999)}…` : text;
}

/**
 * POST /api/effects/:id/feedback: praise only (every chip "great", no sentence). Nothing goes to the AI; with the
 * user's consent it is recorded against the version they see. Feedback with something to fix goes as a request.
 */
export const praiseInput = z
  .strictObject({
    version: z.int().min(1),
    via: z.enum(['app', 'mcp']).default('app'),
    notes: z.array(feedbackNote).min(1).max(FEEDBACK_NOTES_MAX),
  })
  .refine((p) => onlyPraise(p.notes), { message: 'Feedback with something to fix goes to the AI as a request', path: ['notes'] });
export type PraiseInput = z.input<typeof praiseInput>;
