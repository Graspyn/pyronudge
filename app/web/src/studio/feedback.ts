// Feedback drafts in the studio (spec 97a): chips and a sentence per layer (by the studio's layer id) or for the whole
// effect, kept in the edited document so Ctrl+Z and Ctrl+Y undo and redo them like any other edit. Sent together to
// the AI as one request aimed at those layers, then cleared (one more undo step).

import { FEEDBACK_TEXT_MAX, onlyPraise, type FeedbackChip, type FeedbackNote, type FxLayer } from '@fx/shared';

/** The key of the note on the whole effect; layer notes are keyed by the studio's layer id. */
export const EFFECT_NOTE = 'effect';

export type DraftNote = { chips: readonly FeedbackChip[]; text: string };
export type Drafts = Readonly<Record<string, DraftNote>>;

export const NO_DRAFTS: Drafts = Object.freeze({});

const isEmpty = (n: DraftNote) => n.chips.length === 0 && n.text.trim() === '';

function put(drafts: Drafts, key: string, note: DraftNote): Drafts {
  const next: Record<string, DraftNote> = { ...drafts };
  if (isEmpty(note)) delete next[key];
  else next[key] = note;
  return next;
}

/**
 * Turns a chip on or off. "Great" and the chips that ask for a fix exclude each other: picking one clears the other
 * kind, so a note either praises or asks for a change.
 */
export function toggleChip(drafts: Drafts, key: string, chip: FeedbackChip): Drafts {
  const cur = drafts[key] ?? { chips: [], text: '' };
  const on = cur.chips.includes(chip);
  const chips = on ? cur.chips.filter((c) => c !== chip) : [...cur.chips.filter((c) => (chip === 'great' ? false : c !== 'great')), chip];
  return put(drafts, key, { ...cur, chips });
}

export function setNoteText(drafts: Drafts, key: string, text: string): Drafts {
  const cur = drafts[key] ?? { chips: [], text: '' };
  return put(drafts, key, { ...cur, text: text.slice(0, FEEDBACK_TEXT_MAX) });
}

export function clearNote(drafts: Drafts, key: string): Drafts {
  if (!(key in drafts)) return drafts;
  const next: Record<string, DraftNote> = { ...drafts };
  delete next[key];
  return next;
}

/** The drafts as notes for a request: the whole effect first, then the layers in file order; deleted layers drop out. */
export function notesOf(drafts: Drafts, ids: readonly string[], layers: readonly FxLayer[], nameOf: (l: FxLayer) => string): FeedbackNote[] {
  const out: FeedbackNote[] = [];
  const fx = drafts[EFFECT_NOTE];
  if (fx && !isEmpty(fx)) out.push({ target: { scope: 'effect' }, chips: [...fx.chips], text: fx.text.trim() });
  ids.forEach((id, index) => {
    const n = drafts[id];
    const layer = layers[index];
    if (!n || !layer || isEmpty(n)) return;
    out.push({ target: { scope: 'layer', index, type: layer.type, name: nameOf(layer).slice(0, 120) }, chips: [...n.chips], text: n.text.trim() });
  });
  return out;
}

/** What sending does with these notes: nothing (none), record praise (nothing to fix), or ask the AI. */
export const sendKind = (notes: readonly FeedbackNote[]): 'none' | 'praise' | 'request' => (notes.length === 0 ? 'none' : onlyPraise(notes) ? 'praise' : 'request');
