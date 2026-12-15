import type { ModelKind } from '@fx/shared';
import { ApiError } from '../errors';
import { buildFalInput, type OpenApi } from './fal-input';
import { FalPriceStore } from './fal-prices';
import shortlist from './recommended.json' with { type: 'json' };
import { estimateCost, priceText } from './pricing';
import type { FetchLike, Generated, GenerateRequest, JobProgress, Provider, ProviderModel } from './types';

// fal.ai: the catalogue and prices come from its platform API (api.fal.ai), pictures from fal.run in one call
// (sync_mode: the picture arrives inside the answer), videos through the queue (queue.fal.run). The key is only
// ever sent to these three hosts; result files on fal.media are downloaded without it.

const API = 'https://api.fal.ai/v1';
const CATEGORIES: Record<ModelKind, string[]> = {
  image: ['text-to-image'],
  video: ['text-to-video', 'image-to-video'],
  sound: [],
};
const MAX_PAGES = 20;
const RECOMMENDED = shortlist as unknown as Record<ModelKind, { id: string }[]>;
/** Endpoint ids look like `fal-ai/flux/dev` or `fal-ai/kling-video/v3/pro/text-to-video`. */
export const FAL_MODEL_ID = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)+$/i;

type FalModel = {
  endpoint_id: string;
  metadata?: {
    display_name?: string;
    description?: string;
    status?: string;
    license_type?: string;
    tags?: string[];
    category?: string;
    kind?: string;
  };
  openapi?: OpenApi;
};

export type FalOptions = {
  apiKey: string;
  fetch?: FetchLike;
  timeoutMs?: number;
  retryBaseMs?: number;
  /** Space between calls to fal's platform API (catalogue, prices, schemas). Default 2 s. */
  platformGapMs?: number;
  /** How long a model list waits for missing prices before it answers without them. Default 8 s. */
  priceWaitMs?: number;
  /** File that keeps prices between server starts. */
  priceFile?: string | undefined;
};

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

const failed = (what: string) => new ApiError(502, 'generation_error', what);

export function createFalProvider(opts: FalOptions): Provider {
  const doFetch = opts.fetch ?? fetch;
  const auth = { authorization: `Key ${opts.apiKey}` };
  const timeout = (ms = opts.timeoutMs ?? 180_000) => AbortSignal.timeout(ms);
  const schemas = new Map<string, Promise<OpenApi | null>>();
  const retryBaseMs = opts.retryBaseMs ?? 1000;
  const store = new FalPriceStore({ get: (url) => platformGet(url), file: opts.priceFile });

  /**
   * A GET on the platform API. Its rate limit is low (a few requests every several seconds): calls are spaced
   * `platformGapMs` apart, and on 429 it waits (Retry-After, else 1, 2, 4 ... s) and retries up to eight times.
   */
  let nextSlot = 0;
  async function platformGet(url: string): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const wait = nextSlot - Date.now();
      nextSlot = Math.max(Date.now(), nextSlot) + (opts.platformGapMs ?? 2000);
      if (wait > 0) await sleep(wait);
      const res = await doFetch(url, { headers: auth, signal: timeout(30_000) });
      if (res.status !== 429 || attempt >= 8) return res;
      const after = Number(res.headers.get('retry-after'));
      await sleep(Number.isFinite(after) && after > 0 ? Math.min(after, 30) * 1000 : retryBaseMs * 2 ** attempt);
    }
  }

  async function getJson<T>(url: string): Promise<T> {
    const res = await platformGet(url);
    if (!res.ok) throw new Error(`fal.ai answered ${res.status} for ${new URL(url).pathname}`);
    return (await res.json()) as T;
  }

  async function listCategory(category: string): Promise<FalModel[]> {
    const out: FalModel[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const q = new URLSearchParams({ category, limit: '100' });
      if (cursor) q.set('cursor', cursor);
      const body: { models?: FalModel[]; has_more?: boolean; next_cursor?: string | null } = await getJson(`${API}/models?${q}`);
      out.push(...(body.models ?? []));
      if (!body.has_more || !body.next_cursor) break;
      cursor = body.next_cursor;
    }
    return out;
  }

  /** The model's OpenAPI description, to send only the fields it has. Null when it cannot be read. */
  function schema(id: string): Promise<OpenApi | null> {
    let p = schemas.get(id);
    if (!p) {
      p = getJson<{ models?: FalModel[] }>(`${API}/models?${new URLSearchParams({ endpoint_id: id, expand: 'openapi-3.0' })}`)
        .then((b) => b.models?.[0]?.openapi ?? null)
        .catch(() => {
          schemas.delete(id); // try again next time
          return null;
        });
      schemas.set(id, p);
    }
    return p;
  }

  async function call(url: string, init: RequestInit, what: string): Promise<Response> {
    let res: Response;
    try {
      res = await doFetch(url, { ...init, signal: timeout() });
    } catch {
      throw failed(`The ${what} service could not be reached.`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new ApiError(502, 'generation_auth', 'fal.ai rejected the key or the account has no credit. Check FAL_KEY.');
    }
    if (res.status === 429) throw new ApiError(503, 'generation_busy', 'fal.ai is rate limited. Try again in a moment.');
    if (res.status === 422 || res.status === 400) {
      throw new ApiError(422, 'generation_declined', `fal.ai did not accept this request: ${await detail(res)}`);
    }
    if (!res.ok) throw failed(`fal.ai answered ${res.status}.`);
    return res;
  }

  /** Downloads a result file; a data URI is decoded in place. The key is not sent along. */
  async function download(url: string, mime: string | undefined): Promise<{ bytes: Buffer; mime: string }> {
    const inline = /^data:([^;,]+);base64,(.+)$/s.exec(url);
    if (inline) return { bytes: Buffer.from(inline[2]!, 'base64'), mime: inline[1]! };
    if (!url.startsWith('https://')) throw failed('fal.ai returned a file link that is not https.');
    let file: Response;
    try {
      file = await doFetch(url, { signal: timeout(300_000) });
    } catch {
      throw failed('The generated file could not be downloaded.');
    }
    if (!file.ok) throw failed('The generated file could not be downloaded.');
    return { bytes: Buffer.from(await file.arrayBuffer()), mime: mime ?? file.headers.get('content-type') ?? 'application/octet-stream' };
  }

  type Output = {
    images?: { url?: string; content_type?: string }[];
    image?: { url?: string; content_type?: string };
    video?: { url?: string; content_type?: string };
    has_nsfw_concepts?: boolean[];
  };

  async function readOutput(kind: ModelKind, out: Output): Promise<Generated> {
    if (out.has_nsfw_concepts?.[0]) {
      throw new ApiError(422, 'generation_declined', 'The model returned nothing for this prompt. Try describing it differently.');
    }
    const file = kind === 'video' ? out.video : (out.images?.[0] ?? out.image);
    if (!file?.url) throw new ApiError(422, 'generation_declined', 'The model returned no file for this prompt. Try describing it differently.');
    const { bytes, mime } = await download(file.url, file.content_type);
    return { bytes, mime, cost: null };
  }

  const checkId = (id: string) => {
    if (!FAL_MODEL_ID.test(id) || id.includes('..')) throw new ApiError(400, 'unknown_model', `"${id}" is not a model id.`);
  };

  return {
    id: 'fal',
    label: 'fal.ai',

    /** Resolves when every asked-for price has arrived (scripts and tests). */
    pricesSettled: () => store.settled(),

    async listModels(kind) {
      const lists = await Promise.all(CATEGORIES[kind].map(listCategory));
      const seen = new Set<string>();
      const models: FalModel[] = [];
      for (const [i, list] of lists.entries()) {
        for (const m of list) {
          const md = m.metadata ?? {};
          if (seen.has(m.endpoint_id) || !FAL_MODEL_ID.test(m.endpoint_id)) continue;
          // the product is sold: only models that are live and licensed for commercial use
          if (md.status !== 'active' || md.license_type !== 'commercial') continue;
          if (md.kind && md.kind !== 'inference') continue;
          seen.add(m.endpoint_id);
          models.push({ ...m, metadata: { ...md, category: md.category ?? CATEGORIES[kind][i] } });
        }
      }
      if (models.length === 0) return [];
      // the shortlist is priced first, so it has its prices within the first answer
      const first = new Set(RECOMMENDED[kind].map((r) => r.id));
      const ids = models.map((m) => m.endpoint_id);
      await store.fill([...ids.filter((id) => first.has(id)), ...ids.filter((id) => !first.has(id))], opts.priceWaitMs ?? 8000);
      return models.map((m): ProviderModel => {
        const known = store.get(m.endpoint_id);
        const price = known ?? null;
        const estimate = estimateCost(price, kind);
        return {
          id: m.endpoint_id,
          provider: 'fal',
          kind,
          name: m.metadata?.display_name || m.endpoint_id,
          description: m.metadata?.description ?? '',
          price,
          priceText: known === undefined ? 'Price loading' : priceText(price, estimate),
          estimate,
          pricePending: known === undefined ? true : undefined,
          licence: m.metadata?.license_type ?? '',
          tags: m.metadata?.tags ?? [],
          needsImage: kind === 'video' ? m.metadata?.category === 'image-to-video' : undefined,
        };
      });
    },

    async generate(model, req) {
      checkId(model.id);
      const { body } = buildFalInput(await schema(model.id), model.id, req, { sync: true });
      const res = await call(
        `https://fal.run/${model.id}`,
        { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) },
        'image',
      );
      return readOutput(req.kind, (await res.json().catch(() => ({}))) as Output);
    },

    async submit(model, req) {
      checkId(model.id);
      const { body, seconds } = buildFalInput(await schema(model.id), model.id, req, { sync: false });
      const res = await call(
        `https://queue.fal.run/${model.id}`,
        { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) },
        'video',
      );
      const q = (await res.json().catch(() => ({}))) as { request_id?: string; status_url?: string; response_url?: string };
      if (!q.request_id || !isQueueUrl(q.status_url) || !isQueueUrl(q.response_url)) {
        throw failed('fal.ai accepted the video but sent no way to follow it.');
      }
      return { ref: { requestId: q.request_id, statusUrl: q.status_url, responseUrl: q.response_url }, seconds };
    },

    async poll(model, ref): Promise<JobProgress> {
      const r = ref as { statusUrl?: string; responseUrl?: string };
      if (!isQueueUrl(r?.statusUrl) || !isQueueUrl(r?.responseUrl)) return { state: 'failed', error: 'The job has no fal.ai request.' };
      const res = await call(r.statusUrl, { headers: auth }, 'video');
      const s = (await res.json().catch(() => ({}))) as { status?: string; error?: string };
      if (s.status === 'IN_QUEUE') return { state: 'queued' };
      if (s.status === 'IN_PROGRESS') return { state: 'running' };
      if (s.status !== 'COMPLETED') return { state: 'failed', error: s.error ?? `fal.ai reported "${s.status ?? 'nothing'}".` };
      let out: Response;
      try {
        out = await doFetch(r.responseUrl, { headers: auth, signal: timeout() });
      } catch {
        return { state: 'running' }; // try again on the next poll
      }
      if (!out.ok) return { state: 'failed', error: `The video failed: ${await detail(out)}` };
      try {
        return { state: 'done', result: await readOutput(model.kind, (await out.json()) as Output) };
      } catch (err) {
        return { state: 'failed', error: err instanceof Error ? err.message : 'The video could not be read.' };
      }
    },
  };
}

function isQueueUrl(u: unknown): u is string {
  return typeof u === 'string' && u.startsWith('https://queue.fal.run/');
}

/** fal's error detail in a sentence: `{ detail: "..." }` or `{ detail: [{ msg }] }`. */
async function detail(res: Response): Promise<string> {
  const b = (await res.json().catch(() => null)) as { detail?: unknown; error?: unknown } | null;
  const d = b?.detail ?? b?.error;
  if (typeof d === 'string') return d.slice(0, 300);
  if (Array.isArray(d)) {
    return d
      .map((x: { msg?: string; loc?: unknown[] }) => [x.loc?.slice(1).join('.'), x.msg].filter(Boolean).join(': '))
      .join('; ')
      .slice(0, 300);
  }
  return `status ${res.status}`;
}

export type { GenerateRequest };
