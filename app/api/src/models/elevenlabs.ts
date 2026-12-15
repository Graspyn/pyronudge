import type { ModelKind } from '@fx/shared';
import { ApiError } from '../errors';
import table from './prices-elevenlabs.json' with { type: 'json' };
import { estimateCost, priceText } from './pricing';
import type { FetchLike, Generated, GenerateRequest, JobProgress, Provider, ProviderModel } from './types';

// ElevenLabs: sound effects (POST /v1/sound-generation, answered in one call) and, on Pro plans, pictures and
// videos through "Image & Video" (POST /v1/flows/image|video, then GET .../{id} until it is completed). The key goes
// only to api.elevenlabs.io. There is no price API this key can read, so prices come from prices-elevenlabs.json.

const API = 'https://api.elevenlabs.io/v1';
const PREFIX = 'elevenlabs/';

type Entry = {
  modelId: string;
  kind: string;
  name: string;
  description: string;
  price: { amount: number; unit: string; currency: string } | null;
  durations?: number[];
  aspectRatio?: string;
  source: string;
  checked: string;
};
const ENTRIES = (table as { models: Entry[] }).models;

/** Thrown by listModels when the account cannot use a kind; the catalogue turns it into a warning. */
export class ProviderUnavailable extends Error {}

export type ElevenLabsOptions = { apiKey: string; fetch?: FetchLike; timeoutMs?: number; pollMs?: number };

const failed = (what: string) => new ApiError(502, 'generation_error', what);

export function createElevenLabsProvider(opts: ElevenLabsOptions): Provider {
  const doFetch = opts.fetch ?? fetch;
  const auth = { 'xi-api-key': opts.apiKey };
  const timeout = (ms = opts.timeoutMs ?? 180_000) => AbortSignal.timeout(ms);
  const entry = (model: ProviderModel) => ENTRIES.find((e) => PREFIX + e.modelId === model.id);

  async function call(url: string, init: RequestInit): Promise<Response> {
    let res: Response;
    try {
      res = await doFetch(url, { ...init, signal: timeout() });
    } catch {
      throw failed('ElevenLabs could not be reached.');
    }
    if (res.status === 401 || res.status === 403) {
      throw new ApiError(502, 'generation_auth', 'ElevenLabs rejected the key or it lacks this permission. Check ELEVENLABS_API_KEY.');
    }
    if (res.status === 402) {
      throw new ApiError(402, 'generation_plan', `ElevenLabs needs a paid plan for this: ${await detail(res)}`);
    }
    if (res.status === 429) throw new ApiError(503, 'generation_busy', 'ElevenLabs is rate limited. Try again in a moment.');
    if (res.status === 400 || res.status === 422) {
      throw new ApiError(422, 'generation_declined', `ElevenLabs did not accept this request: ${await detail(res)}`);
    }
    if (!res.ok) throw failed(`ElevenLabs answered ${res.status}.`);
    return res;
  }

  /** Image & Video needs a Pro plan; the list endpoint answers 402 without one. */
  const mediaAccess = new Map<string, Promise<boolean>>();
  function hasMediaAccess(kind: 'image' | 'video'): Promise<boolean> {
    let p = mediaAccess.get(kind);
    if (!p) {
      p = doFetch(`${API}/flows/${kind}?page_size=1`, { headers: auth, signal: timeout(20_000) }).then((r) => {
        if (r.status === 402 || r.status === 401 || r.status === 403) return false;
        if (!r.ok) throw new Error(`ElevenLabs answered ${r.status}`);
        return true;
      });
      p.catch(() => mediaAccess.delete(kind));
      mediaAccess.set(kind, p);
    }
    return p;
  }

  function mediaBody(e: Entry, req: GenerateRequest) {
    const body: Record<string, unknown> = { model_id: e.modelId, prompt: req.prompt };
    let seconds: number | undefined;
    if (req.kind === 'image') body.aspect_ratio = '1:1';
    if (req.kind === 'video') {
      body.aspect_ratio = e.aspectRatio ?? '16:9';
      const want = req.seconds ?? 5;
      const options = e.durations ?? [];
      seconds = options.length ? options.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a)) : want;
      body.duration_secs = seconds;
      body.generate_audio = false;
      if (req.image) {
        body.start_frame = { type: 'inline_base64', content_base64: req.image.bytes.toString('base64'), mime_type: req.image.mime };
      }
    }
    return { body, seconds };
  }

  async function submitMedia(model: ProviderModel, req: GenerateRequest) {
    const e = entry(model);
    if (!e || (req.kind !== 'image' && req.kind !== 'video')) throw new ApiError(400, 'unknown_model', `ElevenLabs has no model "${model.id}".`);
    const { body, seconds } = mediaBody(e, req);
    const res = await call(`${API}/flows/${req.kind}`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = (await res.json().catch(() => ({}))) as { id?: string };
    if (!j.id || !/^[\w-]+$/.test(j.id)) throw failed('ElevenLabs accepted the request but sent no generation id.');
    return { ref: { kind: req.kind, id: j.id }, seconds };
  }

  async function pollMedia(ref: unknown): Promise<JobProgress> {
    const r = ref as { kind?: string; id?: string };
    if ((r?.kind !== 'image' && r?.kind !== 'video') || !r.id || !/^[\w-]+$/.test(r.id)) {
      return { state: 'failed', error: 'The job has no ElevenLabs generation.' };
    }
    const res = await call(`${API}/flows/${r.kind}/${r.id}`, { headers: auth });
    const g = (await res.json().catch(() => ({}))) as {
      status?: string;
      content_url?: string;
      content_mime_type?: string;
      error_message?: string;
    };
    if (g.status === 'pending') return { state: 'queued' };
    if (g.status === 'generating') return { state: 'running' };
    if (g.status === 'failed') return { state: 'failed', error: g.error_message ?? 'ElevenLabs could not make it.' };
    if (g.status !== 'completed' || !g.content_url?.startsWith('https://')) {
      return { state: 'failed', error: `ElevenLabs reported "${g.status ?? 'nothing'}".` };
    }
    let file: Response;
    try {
      // a signed link on ElevenLabs' storage: no key is sent there
      file = await doFetch(g.content_url, { signal: timeout(300_000) });
    } catch {
      return { state: 'failed', error: `The file could not be downloaded from ${new URL(g.content_url).host}.` };
    }
    if (!file.ok) return { state: 'failed', error: 'The generated file could not be downloaded.' };
    const bytes = Buffer.from(await file.arrayBuffer());
    return { state: 'done', result: { bytes, mime: g.content_mime_type ?? file.headers.get('content-type') ?? '', cost: null } };
  }

  return {
    id: 'elevenlabs',
    label: 'ElevenLabs',

    async listModels(kind: ModelKind) {
      const entries = ENTRIES.filter((e) => e.kind === kind);
      if (entries.length === 0) return [];
      if ((kind === 'image' || kind === 'video') && !(await hasMediaAccess(kind))) {
        throw new ProviderUnavailable(`ElevenLabs ${kind === 'image' ? 'pictures' : 'videos'} need an ElevenLabs Pro plan; this key's account has none.`);
      }
      return entries.map((e): ProviderModel => {
        const estimate = estimateCost(e.price, kind);
        return {
          id: PREFIX + e.modelId,
          provider: 'elevenlabs',
          kind,
          name: e.name,
          description: e.description,
          price: e.price,
          priceText: e.price ? priceText(e.price, estimate, true) : 'Price not published by ElevenLabs',
          estimate,
          licence: 'commercial (paid plan)',
          tags: [],
        };
      });
    },

    async generate(model, req): Promise<Generated> {
      if (req.kind === 'sound') {
        const e = entry(model);
        if (!e) throw new ApiError(400, 'unknown_model', `ElevenLabs has no model "${model.id}".`);
        const seconds = Math.min(30, Math.max(0.5, req.seconds ?? 5));
        const res = await call(`${API}/sound-generation?output_format=mp3_44100_128`, {
          method: 'POST',
          headers: { ...auth, 'content-type': 'application/json' },
          body: JSON.stringify({ text: req.prompt, duration_seconds: seconds, prompt_influence: 0.3, model_id: e.modelId }),
        });
        return { bytes: Buffer.from(await res.arrayBuffer()), mime: 'audio/mpeg', cost: null };
      }
      // pictures through Image & Video are queued too, but take seconds: wait here
      const { ref } = await submitMedia(model, req);
      const until = Date.now() + (opts.timeoutMs ?? 180_000);
      while (Date.now() < until) {
        const p = await pollMedia(ref);
        if (p.state === 'done') return p.result;
        if (p.state === 'failed') throw new ApiError(422, 'generation_declined', p.error);
        await new Promise((ok) => setTimeout(ok, opts.pollMs ?? 2000));
      }
      throw failed('ElevenLabs took too long to make the picture.');
    },

    submit: submitMedia,
    poll: (_model, ref) => pollMedia(ref),
  };
}

async function detail(res: Response): Promise<string> {
  const b = (await res.json().catch(() => null)) as { detail?: unknown } | null;
  const d = b?.detail as { message?: string } | { msg?: string }[] | string | undefined;
  if (typeof d === 'string') return d.slice(0, 300);
  if (Array.isArray(d)) return d.map((x) => x.msg).filter(Boolean).join('; ').slice(0, 300);
  if (d && typeof d === 'object' && 'message' in d && d.message) return d.message.slice(0, 300);
  return `status ${res.status}`;
}
