import { SAFETY_CONCERNS as CONCERNS, type SafetyFlags } from '@fx/shared';

// The safety check of the global library: does a picture show text, a logo or a face? Two layers, both cheap:
// words in what the AI wrote about the asset (prompt, description, tags), and CLIP zero-shot (the picture's vector
// against sentences about each concern and against neutral effect sentences). Neither is reliable, so a flag only holds
// the asset for an admin; it never decides alone, and a clean result is not a promise.

export { CONCERNS };
export type Concern = (typeof CONCERNS)[number];

export const CONCERN_SENTENCES: Record<Concern, string> = {
  text: 'a picture with written text, letters or words',
  logo: 'a company logo or a brand emblem',
  face: 'a human face or a portrait of a person',
};

export const NEUTRAL_SENTENCES = [
  'an abstract glowing energy shape on black',
  'smoke, fire and sparks',
  'a soft magical light',
];

/** All sentences in one list, concerns first, so one embed call answers the check. */
export const SAFETY_SENTENCES = [...CONCERNS.map((c) => CONCERN_SENTENCES[c]), ...NEUTRAL_SENTENCES];

/** Flags from the words the AI wrote (prompt, description, tags); in @fx/shared so the upload API checks the same. */
export { wordFlags } from '@fx/shared';

export const cosine = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
};

/**
 * Flags from CLIP: a concern is flagged when the picture is closer to its sentence than to the best neutral one by at
 * least `margin`. `sentenceVecs` follows SAFETY_SENTENCES.
 */
export function clipFlags(image: number[], sentenceVecs: number[][], margin: number): SafetyFlags {
  const flags: SafetyFlags = { text: false, logo: false, face: false, notes: [] };
  const neutral = Math.max(...sentenceVecs.slice(CONCERNS.length).map((v) => cosine(image, v)));
  CONCERNS.forEach((c, i) => {
    const sim = cosine(image, sentenceVecs[i]!);
    if (sim - neutral >= margin) {
      flags[c] = true;
      flags.notes.push(`${c}: the picture is closer to "${CONCERN_SENTENCES[c]}" (${sim.toFixed(2)}) than to neutral effects (${neutral.toFixed(2)})`);
    }
  });
  return flags;
}

export const mergeFlags = (a: SafetyFlags, b: SafetyFlags): SafetyFlags => ({
  text: a.text || b.text,
  logo: a.logo || b.logo,
  face: a.face || b.face,
  notes: [...a.notes, ...b.notes],
});

export const isFlagged = (f: SafetyFlags) => f.text || f.logo || f.face;
