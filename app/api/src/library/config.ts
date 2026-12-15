import type { Embedder } from '../judge/embed';
import list from './shareable-models.json' with { type: 'json' };

/** The model ids whose output may be shared (shareable-models.json). */
export const DEFAULT_SHAREABLE_MODELS: string[] = list.models;

export type LibraryOptions = {
  /** Picture models whose output may be shared. Default: shareable-models.json. */
  models: string[];
  /** CLIP vectors for the dedupe and the text search. Null (or a model without a text side): the library is off. */
  embedder: Embedder | null;
  /** Minutes an asset must stay (not deleted) after its effect was kept or exported before it is shared. Default 60. */
  holdMinutes: number;
  /** The judge's quality score (0 to 1) that makes an asset good by itself. Default 0.7. */
  qualityThreshold: number;
  /** Cosine similarity of two pictures' vectors at which the newer one is a duplicate. Default 0.97. */
  duplicateSimilarity: number;
  /**
   * A text-to-picture cosine at which a library entry stands in for a new picture (CLIP ViT-B/32 puts a fitting caption
   * at about 0.25 to 0.33). Default 0.28.
   */
  reuseSimilarity: number;
  /** How far a safety prompt must beat the neutral ones for a flag. Default 0.03. */
  safetyMargin: number;
  /** Asks the judge for the quality score of an effect version; null when it cannot say. Default: no judge. */
  qualityScore: ((userId: string, effectId: string, version: number) => Promise<number | null>) | null;
  now: () => number;
};

export const defaultLibraryOptions = (): LibraryOptions => ({
  models: DEFAULT_SHAREABLE_MODELS,
  embedder: null,
  holdMinutes: 60,
  qualityThreshold: 0.7,
  duplicateSimilarity: 0.97,
  reuseSimilarity: 0.28,
  safetyMargin: 0.03,
  qualityScore: null,
  now: Date.now,
});

/** LIBRARY_* variables over the defaults. */
export function libraryOptionsFromEnv(env: NodeJS.ProcessEnv = process.env): Partial<LibraryOptions> {
  const num = (name: string, min: number, max: number): number | undefined => {
    const v = env[name];
    if (v === undefined || v === '') return undefined;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${name} must be a number from ${min} to ${max}, not "${v}"`);
    return n;
  };
  const models = (env.LIBRARY_MODELS ?? '').split(',').map((m) => m.trim()).filter(Boolean);
  const out: Partial<LibraryOptions> = {};
  if (env.LIBRARY_MODELS !== undefined && env.LIBRARY_MODELS !== '') out.models = models;
  const hold = num('LIBRARY_HOLD_MINUTES', 0, 100_000);
  if (hold !== undefined) out.holdMinutes = hold;
  const q = num('LIBRARY_QUALITY_THRESHOLD', 0, 1);
  if (q !== undefined) out.qualityThreshold = q;
  const d = num('LIBRARY_DUPLICATE_SIMILARITY', 0, 1);
  if (d !== undefined) out.duplicateSimilarity = d;
  const r = num('LIBRARY_REUSE_SIMILARITY', 0, 1);
  if (r !== undefined) out.reuseSimilarity = r;
  return out;
}
