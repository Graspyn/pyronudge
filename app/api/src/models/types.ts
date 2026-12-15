import type { ModelInfo, ModelKind, ModelProvider } from '@fx/shared';

/** A model as a provider lists it, before the catalogue adds the shortlist flags. */
export type ProviderModel = Omit<ModelInfo, 'recommended' | 'note'>;

export type Cost = { amount: number; currency: string; estimated: boolean };

export type GenerateRequest = {
  kind: ModelKind;
  /** The full prompt, style text included. */
  prompt: string;
  /** Video and sound length. */
  seconds?: number | undefined;
  /** Video start frame; for image edit models (edit_texture) the picture to change. */
  image?: { bytes: Buffer; mime: string } | undefined;
  /** Picture shape as a fal.ai preset (square_hd, landscape_16_9, ...). Default: square. */
  imageSize?: string | undefined;
  /** Picture seed, for the models that take one. */
  seed?: number | undefined;
};

export type Generated = { bytes: Buffer; mime: string; cost: Cost | null };

/** Where a queued generation stands. `ref` changes when the provider hands out a new lookup (rare). */
export type JobProgress =
  | { state: 'queued' | 'running' }
  | { state: 'done'; result: Generated }
  | { state: 'failed'; error: string };

/**
 * One generation provider. Pictures and sounds come back in one call (`generate`); videos take minutes and go
 * through `submit` and `poll`. All errors are ApiErrors with a message a user can read.
 */
export type Provider = {
  id: ModelProvider;
  /** Short name for messages: "fal.ai", "ElevenLabs". */
  label: string;
  listModels(kind: ModelKind): Promise<ProviderModel[]>;
  generate(model: ProviderModel, req: GenerateRequest): Promise<Generated>;
  /** Starts a long generation. `seconds` is the length the model will really make (models offer fixed lengths). */
  submit(model: ProviderModel, req: GenerateRequest): Promise<{ ref: unknown; seconds?: number | undefined }>;
  poll(model: ProviderModel, ref: unknown): Promise<JobProgress>;
  /** Resolves when prices still being fetched in the background have arrived. */
  pricesSettled?(): Promise<void>;
};

export type FetchLike = typeof fetch;
