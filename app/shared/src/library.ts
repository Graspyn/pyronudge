// The shared (global) asset library: textures and flipbooks the AI made for one user, judged good, and shared with
// everyone's generation so fewer new paid pictures are made. Opt-in, per-asset "keep private", withdrawable.

import { z } from 'zod';
import type { AssetKind, AssetMadeFrom } from './index';

/** Bump when the terms change: contributors are asked again. */
export const LIBRARY_TERMS_VERSION = '2026-11-22';

/** The terms in plain words, shown next to the switch. (A draft for review, not legal advice.) */
export const LIBRARY_TERMS: string[] = [
  'Only textures and flipbooks that the AI made for you can be shared. Pictures, videos, sounds and files you upload are never shared.',
  'An asset is shared only after it was judged good (the judge scored it high, or you kept or exported the effect and did not delete it soon after), and only if it was made by a model whose licence allows commercial reuse.',
  'Everyone who generates effects may then use a copy of it. Copies already placed in other projects stay there when you withdraw.',
  'We keep the prompt that made it, and your user id only as a hash that cannot be turned back into you.',
  'Pictures with text, logos or faces are held back until an admin has looked at them.',
  'You can turn sharing off at any time, mark single assets "keep private", and withdraw what you shared; withdrawn assets are removed from the library.',
];

/** PATCH /api/me/library: the settings switch. Turning it on needs the terms accepted. */
export const libraryConsentInput = z.strictObject({
  contribute: z.boolean(),
  acceptTerms: z.boolean().optional(),
});
export type LibraryConsentInput = z.input<typeof libraryConsentInput>;

/** PATCH /api/assets/:id/private: keep one AI asset out of the shared library (and withdraw it if it is there). */
export const keepPrivateInput = z.strictObject({ private: z.boolean() });

/** approved: usable by everyone. pending: held for an admin (safety check). removed: an admin took it out. withdrawn: its owner did. */
export const GLOBAL_STATUSES = ['approved', 'pending', 'removed', 'withdrawn'] as const;
export type GlobalStatus = (typeof GLOBAL_STATUSES)[number];

/** What the safety check found. Any flag holds the asset for an admin. */
export type SafetyFlags = { text: boolean; logo: boolean; face: boolean; notes: string[] };

/** What the safety check looks for in a picture: text, a logo or a face. */
export const SAFETY_CONCERNS = ['text', 'logo', 'face'] as const;

const SAFETY_WORDS: Record<(typeof SAFETY_CONCERNS)[number], RegExp> = {
  text: /\b(text|letters?|words?|typography|typographic|lettering|fonts?|captions?|watermarks?|signatures?|writing|written)\b/i,
  logo: /\b(logos?|brands?|branded|emblems?|trademarks?|insignias?|mascots?|company)\b/i,
  face: /\b(faces?|portraits?|persons?|people|humans?|woman|women|child|children|eyes?|mouth|smiles?|selfie)\b/i,
};

/**
 * Flags from the words the AI wrote about a picture (prompt, description, tags). The global library's safety check,
 * the upload API (infra/collect) and the knowledge aggregator all use this one list.
 */
export function wordFlags(texts: (string | null | undefined)[]): SafetyFlags {
  const joined = texts.filter(Boolean).join(' \n ');
  const flags: SafetyFlags = { text: false, logo: false, face: false, notes: [] };
  for (const c of SAFETY_CONCERNS) {
    const m = SAFETY_WORDS[c].exec(joined);
    if (m) {
      flags[c] = true;
      flags.notes.push(`${c}: the words say "${m[0].toLowerCase()}"`);
    }
  }
  return flags;
}

/** GET /api/me/library. */
export type LibrarySettings = {
  contribute: boolean;
  /** When the current terms were accepted; null: never, or an older version. */
  termsAcceptedAt: string | null;
  termsVersion: string;
  terms: string[];
  /** Whether this server can share and reuse (needs CLIP embeddings). */
  available: boolean;
  /** Why not, in a sentence. */
  note: string | null;
  /** CLIP, which sharing needs, is being downloaded (it starts by itself once sharing is on). */
  preparing: boolean;
  /** The user's contributions by status. */
  shared: number;
  held: number;
  removed: number;
};

/** One of the user's contributions (GET /api/me/library/assets). The owner sees the prompt and the safety flags. */
export type MyGlobalAsset = {
  id: string;
  kind: AssetKind;
  description: string;
  tags: string[];
  prompt: string | null;
  status: GlobalStatus;
  safety: SafetyFlags;
  /** How many times other generations reused it. */
  reuseCount: number;
  thumb: string;
  createdAt: string;
};

/** What an admin sees in the review list. The owner is only a hash. */
export type AdminGlobalAsset = MyGlobalAsset & {
  ownerHash: string;
  model: string | null;
  qualityVia: string | null;
  qualityScore: number | null;
  madeFrom: AssetMadeFrom | null;
};

/** PATCH /api/admin/library/:id */
export const adminReviewInput = z.strictObject({ action: z.enum(['approve', 'remove']) });

/** What a make tool answers when the shared library stood in for a new paid picture. */
export type ReuseInfo = {
  reused: true;
  /** The library entry the copy came from. */
  globalAssetId: string;
  /** Cosine similarity of the request's words and the entry's picture (CLIP). */
  similarity: number;
  /** What the avoided picture would have cost, in USD (an estimate: the default or asked-for model's price). */
  savedUsd: number;
  /** One sentence for the person or the model. */
  message: string;
};

/** use_shared_asset: copy an entry of the shared library into a project (find_assets lists them as `global:<id>`). */
export const useSharedAssetInput = z.strictObject({
  globalId: z.string().describe('The id from find_assets, "global:<uuid>"'),
});

/** What reuse saved: GET /api/me/library/savings (one user) and GET /api/library/stats (everyone, no names). */
export type LibrarySavings = { reuses: number; savedUsd: number };
export type LibraryStats = LibrarySavings & {
  /** Entries people can use now. */
  entries: number;
  /** Distinct contributors, as a count only. */
  contributors: number;
};
