import { Readable } from 'node:stream';
import { and, desc, gte, inArray, ne, notLike, sql } from 'drizzle-orm';
import {
  generateImageInput,
  modelListQuery,
  type Asset,
  type GenerationJob,
  type ModelCatalogue,
  type ModelInfo,
  type ModelKind,
  type ModelProvider,
} from '@fx/shared';
import { agentRuns, assets, generationJobs } from '../db/schema';
import { ApiError, badRequest, notFound } from '../errors';
import { isId, newId } from '../ids';
import { styledPrompt } from '../imagegen';
import {
  cents,
  costLine,
  estimateCost,
  GEMINI_PREFIX,
  OPENAI_PREFIX,
  type Catalogue,
  type Cost,
  type GenerateRequest,
  type Generated,
  type JobProgress,
  type Provider,
} from '../models';
import { toAsset, type assetTools } from './assets';
import { parseInput } from './input';
import { eq, isNull, ownedProject, type CurrentUser, type ToolDeps } from './context';

type JobRow = typeof generationJobs.$inferSelect;

export const DEFAULT_LIMIT_USD = 5;
/** Image edit models of fal.ai that edit_texture may use, with their price per picture in USD (fal's list prices). */
export const EDIT_MODELS: Record<string, number> = {
  'fal-ai/nano-banana/edit': 0.039,
  'fal-ai/nano-banana-pro/edit': 0.15,
  'fal-ai/flux-pro/kontext': 0.04,
};
export const DEFAULT_EDIT_MODEL = 'fal-ai/nano-banana/edit';
const OPEN_STATES = ['queued', 'running'];
/** A job nobody could finish in this time is given up (the provider's own limits are far below). */
const JOB_GIVE_UP_MS = 60 * 60 * 1000;

const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
};

const startOfUtcDay = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

function fileNameFor(prompt: string, mime: string): string {
  const words = prompt.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').slice(0, 5).join('-') || 'generated';
  return `${words}-${Date.now().toString(36)}.${EXT[mime] ?? 'bin'}`;
}

/** Set by the AI's code paths only: the asset is stored with origin `ai` (for this effect, when one is named). */
export type AiMade = { effectId: string | null };

export type GenerateResult = { asset: Asset; job?: undefined } | { job: GenerationJob; asset?: undefined };

export function generationTools(deps: ToolDeps, assetsApi: ReturnType<typeof assetTools>) {
  const { db } = deps;
  const limit = deps.generationLimitUsd ?? DEFAULT_LIMIT_USD;
  const inFlight = new Map<string, Promise<void>>();
  /** Jobs that run on this server (3D flipbook bakes, provider local), by id. Their work finishes them, not advance. */
  const localJobs = new Set<string>();

  /** The catalogue when a provider has a key now (keys saved in Settings > Keys count at once). */
  const current = (): Catalogue | undefined => {
    const c = deps.catalogue as (Catalogue & { available?: () => boolean }) | undefined;
    return c && c.available?.() !== false ? c : undefined;
  };

  function catalogue(): Catalogue {
    const c = current();
    if (!c) {
      throw new ApiError(503, 'generation_unavailable', 'Generation is not set up on this server. Add a fal, Gemini, OpenAI or ElevenLabs key in Settings > Keys, or set FAL_KEY, GEMINI_API_KEY, OPENAI_API_KEY or ELEVENLABS_API_KEY.');
    }
    return c;
  }

  /**
   * What the user's generations cost today (UTC): stored assets, deleted ones too, open jobs' estimates, and the model
   * tokens of effect agent runs (spec 14; what those runs generated is in the assets already).
   */
  async function spentToday(user: CurrentUser): Promise<number> {
    const since = startOfUtcDay();
    const [a] = await db
      .select({ sum: sql<number>`coalesce(sum(${assets.costAmount}), 0)` })
      .from(assets)
      .where(and(eq(assets.ownerId, user.id), gte(assets.createdAt, since)));
    const [j] = await db
      .select({ sum: sql<number>`coalesce(sum(${generationJobs.costAmount}), 0)` })
      .from(generationJobs)
      .where(and(eq(generationJobs.ownerId, user.id), gte(generationJobs.createdAt, since), inArray(generationJobs.state, OPEN_STATES)));
    const [r] = await db
      .select({ sum: sql<number>`coalesce(sum(${agentRuns.tokenCostUsd}), 0)` })
      .from(agentRuns)
      .where(and(eq(agentRuns.ownerId, user.id), gte(agentRuns.createdAt, since)));
    return Number(a?.sum ?? 0) + Number(j?.sum ?? 0) + Number(r?.sum ?? 0);
  }

  async function guard(user: CurrentUser, estimate: number) {
    const spent = await spentToday(user);
    if (spent + estimate > limit + 1e-9) {
      const left = Math.max(0, limit - spent);
      throw new ApiError(
        402,
        'spending_limit',
        `Today's generations cost ${cents(spent)} of the ${cents(limit)} daily limit, ${cents(left)} is left and this one would cost ${costLine(estimate)}. ` +
          'The limit starts again at midnight UTC (GENERATION_LIMIT_USD_PER_DAY sets it).',
      );
    }
  }

  async function startFrame(user: CurrentUser, projectId: string, id: string | undefined) {
    if (!id) return undefined;
    if (!isId(id)) throw notFound('Start frame');
    const [row] = await db
      .select()
      .from(assets)
      .where(and(eq(assets.id, id), eq(assets.ownerId, user.id), eq(assets.projectId, projectId), isNull(assets.deletedAt)));
    if (!row) throw notFound('Start frame');
    if (!row.mime.startsWith('image/')) throw badRequest('The start frame must be a picture.');
    const chunks: Buffer[] = [];
    for await (const c of await deps.storage.get(row.storageKey)) chunks.push(Buffer.from(c as Buffer));
    return { bytes: Buffer.concat(chunks), mime: row.mime };
  }

  async function store(
    user: CurrentUser,
    projectId: string,
    prompt: string,
    model: ModelInfo,
    out: Generated,
    fallback: Cost | null,
    ai?: AiMade,
  ) {
    const cost = out.cost ?? fallback;
    const { asset } = await assetsApi.uploadAsset(user, {
      projectId,
      fileName: fileNameFor(prompt, out.mime),
      stream: Readable.from(out.bytes),
      generated: { prompt, model: model.id, provider: model.provider, cost },
      ai,
    });
    return asset;
  }

  async function toJob(row: JobRow): Promise<GenerationJob> {
    let asset: Asset | null = null;
    if (row.assetId) {
      const [a] = await db.select().from(assets).where(eq(assets.id, row.assetId));
      if (a) asset = toAsset(a);
    }
    return {
      id: row.id,
      projectId: row.projectId ?? '',
      kind: row.kind as GenerationJob['kind'],
      model: row.model,
      provider: row.provider as GenerationJob['provider'],
      prompt: row.prompt,
      state: row.state as GenerationJob['state'],
      asset,
      error: row.error,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  /** Asks the provider how the job is doing and stores the result when it is done. One check at a time per job. */
  function advance(row: JobRow): Promise<void> {
    if (!OPEN_STATES.includes(row.state)) return Promise.resolve();
    // the judge's jobs (spec 60) run on this server and are looked after by the judge
    if (row.kind.startsWith('judge_')) return Promise.resolve();
    if (row.provider === 'local') {
      if (localJobs.has(row.id)) return Promise.resolve();
      // its work was in a server process that has stopped
      return db
        .update(generationJobs)
        .set({ state: 'failed', error: 'The server stopped during the 3D bake. Make the flipbook again.', updatedAt: new Date() })
        .where(and(eq(generationJobs.id, row.id), inArray(generationJobs.state, OPEN_STATES)))
        .then(() => undefined);
    }
    const running = inFlight.get(row.id);
    if (running) return running;
    const work = (async () => {
      const set = (patch: Partial<typeof generationJobs.$inferInsert>) =>
        db.update(generationJobs).set({ ...patch, updatedAt: new Date() }).where(eq(generationJobs.id, row.id));
      const provider = current()?.provider(row.provider as ModelProvider);
      if (!provider) return void (await set({ state: 'failed', error: 'The provider of this job is not set up any more.' }));
      if (Date.now() - row.createdAt.getTime() > JOB_GIVE_UP_MS) {
        return void (await set({ state: 'failed', error: 'The provider did not finish within an hour.', costAmount: null }));
      }
      const model: ModelInfo = {
        id: row.model, provider: provider.id, kind: row.kind as ModelKind, name: row.model, description: '', price: null,
        priceText: '', estimate: null, licence: '', tags: [], recommended: false,
      };
      let p: JobProgress;
      try {
        p = await provider.poll(model, row.providerRef);
      } catch {
        return; // the provider could not be asked now; the next check tries again
      }
      if (p.state === 'queued' || p.state === 'running') {
        if (p.state !== row.state) await set({ state: p.state });
        return;
      }
      if (p.state === 'failed') return void (await set({ state: 'failed', error: p.error, costAmount: null }));
      if (p.state !== 'done') return;
      const result = p.result;
      const user = { id: row.ownerId, email: '', name: '' };
      const fallback = row.costAmount !== null ? { amount: row.costAmount, currency: row.costCurrency ?? 'USD', estimated: true } : null;
      try {
        // from here on the asset carries the cost, so the job's estimate is cleared
        const asset = await store(user, row.projectId ?? '', row.prompt, model, result, fallback);
        await set({ state: 'done', assetId: asset.id, costAmount: null });
      } catch (err) {
        await set({ state: 'failed', error: err instanceof Error ? err.message : 'The video could not be stored.', costAmount: null });
      }
    })().finally(() => inFlight.delete(row.id));
    inFlight.set(row.id, work);
    return work;
  }

  /** What one generation with this model costs; 400 when that cannot be worked out (the guard needs it first). */
  /**
   * The Gemini or OpenAI picture model an edit uses: the one named (gemini-api/..., openai-api/...), or without a
   * name and without a fal key the first of theirs in the catalogue. null: the fal path (EDIT_MODELS) applies.
   */
  async function directEditModel(id: string | undefined): Promise<{ model: ModelInfo; provider: Provider } | null> {
    const direct = (m: { provider: ModelProvider }) => m.provider === 'gemini' || m.provider === 'openai';
    if (id && !id.startsWith(GEMINI_PREFIX) && !id.startsWith(OPENAI_PREFIX)) return null;
    const cat = current();
    if (!cat) return null;
    if (id) return cat.find('image', id);
    if (cat.provider('fal')) return null;
    const pick = (await cat.list('image')).items.find(direct);
    if (!pick) return null;
    return { model: pick, provider: cat.provider(pick.provider)! };
  }

  function estimateFor(model: ModelInfo, kind: ModelKind, seconds?: number): Cost {
    const est = estimateCost(model.price, kind, { seconds });
    if (!est) {
      throw new ApiError(
        400,
        'unknown_cost',
        model.pricePending
          ? `The price of ${model.name} is still loading. Try again in a moment.`
          : `What one generation with ${model.name} costs cannot be worked out (${model.priceText}). Pick another model.`,
      );
    }
    return { ...est, estimated: true };
  }

  const api = {
    /**
     * One picture from a finished prompt (no style added), behind the spending guard, stored with `label` as its
     * prompt. The texture and flipbook tools build their own prompts and use this.
     */
    async generatePicture(
      user: CurrentUser,
      projectId: string,
      req: { prompt: string; label: string; model?: string | undefined; imageSize?: string | undefined; seed?: number | undefined },
      ai: AiMade,
    ): Promise<Asset> {
      const { model, provider } = await catalogue().find('image', req.model);
      const estimated = estimateFor(model, 'image');
      await guard(user, estimated.amount);
      const out = await provider.generate(model, { kind: 'image', prompt: req.prompt, imageSize: req.imageSize, seed: req.seed });
      return store(user, projectId, req.label, model, out, estimated, ai);
    },

    /**
     * A picture changed by an image edit model (edit_texture): the picture and what to change go in, the new
     * picture is stored as an AI picture. fal's edit models are not in the picture catalogue, so the known ones and
     * their price per picture are listed in EDIT_MODELS. Gemini and OpenAI picture models edit too: a catalogue id
     * of theirs (gemini-api/..., openai-api/...) is used as it is, and without a model and without a fal key the first
     * of their models in the catalogue is. The spending guard applies as for every generation.
     */
    async editPicture(
      user: CurrentUser,
      projectId: string,
      req: { prompt: string; label: string; image: { bytes: Buffer; mime: string }; model?: string | undefined },
      ai: AiMade,
    ): Promise<Asset> {
      const direct = await directEditModel(req.model);
      if (direct) {
        const estimated = estimateFor(direct.model, 'image');
        await guard(user, estimated.amount);
        const out = await direct.provider.generate(direct.model, { kind: 'image', prompt: req.prompt, image: req.image });
        return store(user, projectId, req.label, direct.model, out, estimated, ai);
      }
      const id = req.model ?? DEFAULT_EDIT_MODEL;
      const price = EDIT_MODELS[id];
      if (price === undefined) {
        throw badRequest(`"${id}" is not a known image edit model. Use one of ${Object.keys(EDIT_MODELS).join(', ')}.`);
      }
      const provider = catalogue().provider('fal');
      if (!provider) throw new ApiError(503, 'generation_unavailable', 'Image edits need a fal, Gemini or OpenAI key (Settings > Keys, or FAL_KEY, GEMINI_API_KEY, OPENAI_API_KEY).');
      const model: ModelInfo = {
        id, provider: 'fal', kind: 'image', name: id, description: 'image edit', licence: '', tags: [], recommended: false,
        price: { amount: price, unit: 'images', currency: 'USD' }, priceText: `$${price} per image`,
        estimate: { amount: price, currency: 'USD' },
      };
      const estimated: Cost = { amount: price, currency: 'USD', estimated: true };
      await guard(user, estimated.amount);
      const out = await provider.generate(model, { kind: 'image', prompt: req.prompt, image: req.image });
      return store(user, projectId, req.label, model, out, estimated, ai);
    },

    /** What is left of the user's daily limit, in USD (never below 0). The effect agent checks it before a run. */
    async spendingLeft(user: CurrentUser): Promise<{ spentUsd: number; limitUsd: number; leftUsd: number }> {
      const spent = await spentToday(user);
      return { spentUsd: spent, limitUsd: limit, leftUsd: Math.max(0, limit - spent) };
    },

    /** What one sound of this length costs with the default sound model, in USD (null: no sound model or no price). */
    async soundEstimate(seconds: number): Promise<number | null> {
      const cat = current();
      if (!cat) return null;
      try {
        const { model } = await cat.find('sound', undefined);
        return estimateCost(model.price, 'sound', { seconds })?.amount ?? null;
      } catch {
        return null;
      }
    },

    /** What one picture of this model (default: the first recommended) costs, in USD; null when it cannot be told. */
    async imageEstimate(modelId?: string): Promise<number | null> {
      const cat = current();
      if (!cat) return null;
      try {
        const { model } = await cat.find('image', modelId);
        return estimateCost(model.price, 'image', {})?.amount ?? null;
      } catch {
        return null;
      }
    },

    /** Whether a provider with a key can make pictures now (fal, or the stand-in in tests). */
    async canPaint(): Promise<boolean> {
      const cat = current();
      if (!cat) return false;
      try {
        return (await cat.list('image')).items.length > 0;
      } catch {
        return false;
      }
    },

    /** Whether the catalogue offers this picture model. */
    async hasImageModel(id: string): Promise<boolean> {
      const cat = current();
      if (!cat) return false;
      return (await cat.list('image')).items.some((m) => m.id === id);
    },

    async listModels(_user: CurrentUser, input: { kind?: string | undefined }): Promise<ModelCatalogue> {
      const { kind } = parseInput(modelListQuery, input.kind ? { kind: input.kind } : {});
      const cat = current();
      if (!cat) return { kind, items: [], warnings: ['Generation is not set up on this server. Add a fal, Gemini, OpenAI or ElevenLabs key in Settings > Keys, or set FAL_KEY, GEMINI_API_KEY, OPENAI_API_KEY or ELEVENLABS_API_KEY.'] };
      return cat.list(kind);
    },

    /** Today's spending and the limit, for the UI. */
    async generationBudget(user: CurrentUser) {
      return { spentUsd: Math.round((await spentToday(user)) * 1e4) / 1e4, limitUsd: limit, currency: 'USD' };
    },

    /**
     * Makes a picture or sound with the chosen model and stores it, with prompt, model and cost. Videos take
     * minutes: they answer a job to follow with `getJob`. `ai` comes from the calling code, never from a request:
     * without it the result is a reference (origin user), with it an AI asset. Which uses and kinds each side may
     * ask for is checked by the callers (textures.ts).
     */
    async generate(user: CurrentUser, input: { projectId: string } & Record<string, unknown>, ai?: AiMade): Promise<GenerateResult> {
      const { projectId, ...rest } = input;
      await ownedProject(deps, user, projectId, { forWriting: true });
      const req = parseInput(generateImageInput, rest);
      if (ai && req.kind === 'video') throw badRequest('Videos are references: the AI makes textures, flipbooks and sounds.');
      const { model, provider } = await catalogue().find(req.kind, req.model);
      if (req.kind !== 'video' && req.imageAssetId) throw badRequest('Only videos take a start frame.');
      if (model.needsImage && !req.imageAssetId) throw badRequest(`${model.name} animates a picture: choose a start frame.`);
      const image = req.kind === 'video' ? await startFrame(user, projectId, req.imageAssetId) : undefined;
      const prompt = req.kind === 'image' ? styledPrompt(req.prompt, req.use) : req.prompt.trim();
      const genReq: GenerateRequest = { kind: req.kind, prompt, seconds: req.seconds, image };

      // the spending guard has to know what a generation costs before it starts
      const estimated = estimateFor(model, req.kind, req.seconds);
      await guard(user, estimated.amount);

      if (req.kind !== 'video') {
        let out = await provider.generate(model, genReq);
        // spec 31: a sound starts on its first transient and peaks at -3 dBFS, stored as WAV
        if (req.kind === 'sound' && deps.sound) out = { ...out, ...(await deps.sound.prepare(out.bytes, out.mime)) };
        return { asset: await store(user, projectId, req.prompt, model, out, estimated, ai) };
      }

      const submitted = await provider.submit(model, genReq);
      const real = submitted.seconds !== undefined ? estimateCost(model.price, 'video', { seconds: submitted.seconds }) : estimated;
      const [row] = await db
        .insert(generationJobs)
        .values({
          id: newId(),
          ownerId: user.id,
          projectId,
          kind: req.kind,
          model: model.id,
          provider: model.provider,
          prompt: req.prompt,
          state: 'queued',
          providerRef: submitted.ref,
          costAmount: real?.amount ?? null,
          costCurrency: real?.currency ?? null,
        })
        .returning();
      return { job: await toJob(row!) };
    },

    /** One job; an open job is checked with the provider first (at most one check at a time). */
    async getJob(user: CurrentUser, input: { id: string }): Promise<GenerationJob> {
      if (!isId(input.id)) throw notFound('Job');
      const find = async () =>
        (await db.select().from(generationJobs).where(and(eq(generationJobs.id, input.id), eq(generationJobs.ownerId, user.id))))[0];
      const row = await find();
      if (!row) throw notFound('Job');
      if (OPEN_STATES.includes(row.state)) {
        await advance(row);
        return toJob((await find())!);
      }
      return toJob(row);
    },

    /**
     * Work done on this server (a 3D flipbook bake) as a job: stored as running with cost 0 and provider local, done
     * with the asset `work` gives or failed with its message. Answers the job as it is now.
     */
    async startLocalJob(
      user: CurrentUser,
      projectId: string,
      req: { kind: 'flipbook'; model: string; prompt: string },
      work: Promise<Asset>,
    ): Promise<GenerationJob> {
      const id = newId();
      localJobs.add(id);
      const [row] = await db
        .insert(generationJobs)
        .values({ id, ownerId: user.id, projectId, ...req, provider: 'local', state: 'running', costAmount: 0, costCurrency: 'USD' })
        .returning();
      const set = (patch: Partial<typeof generationJobs.$inferInsert>) =>
        db.update(generationJobs).set({ ...patch, updatedAt: new Date() }).where(eq(generationJobs.id, id));
      void work
        .then(
          (asset) => set({ state: 'done', assetId: asset.id }),
          (err: unknown) => set({ state: 'failed', error: err instanceof Error ? err.message : 'The 3D bake failed.' }),
        )
        .catch(() => undefined)
        .finally(() => localJobs.delete(id));
      return toJob(row!);
    },

    /** The user's jobs of a project (videos). Bakes the AI started (kind flipbook) are not the user's and stay out. */
    async listJobs(user: CurrentUser, input: { projectId: string }): Promise<GenerationJob[]> {
      const project = await ownedProject(deps, user, input.projectId);
      const rows = await db
        .select()
        .from(generationJobs)
        .where(and(eq(generationJobs.projectId, project.id), eq(generationJobs.ownerId, user.id), notLike(generationJobs.kind, 'judge_%'), ne(generationJobs.kind, 'flipbook')))
        .orderBy(desc(generationJobs.createdAt))
        .limit(20);
      return Promise.all(rows.map(toJob));
    },

    /** Checks every open job once. The server runs this every few seconds, so jobs finish with nobody watching. */
    async advanceOpenJobs(): Promise<number> {
      const rows = await db.select().from(generationJobs).where(inArray(generationJobs.state, OPEN_STATES));
      await Promise.all(rows.map(advance));
      return rows.length;
    },
  };
  return api;
}
