import { ApiError } from '../errors';
import { aspectOf, DIRECT_PRICES, shortDetail } from './direct';
import { ProviderUnavailable } from './elevenlabs';
import { estimateCost, priceText } from './pricing';
import type { Cost, FetchLike, Generated, GenerateRequest, Provider, ProviderModel } from './types';

// Pictures with the user's own OpenAI API key (GPT Image models), straight from OpenAI, no middleman.
//
// - The key goes only to api.openai.com, in the Authorization header. Nothing else is sent anywhere: the prompt, and
//   for an edit the one picture being changed. No `user` id or other identifier is sent with a request.
// - The Image API keeps no conversation; OpenAI does not train on API data by default.
// - The models are listed live. What a picture really cost is worked out from the token counts OpenAI sends back;
//   the estimate before it starts comes from prices-direct.json.

const API = 'https://api.openai.com/v1';
export const OPENAI_PREFIX = 'openai-api/';
const ID = /^[\w.-]+$/;

export type OpenAiOptions = { apiKey: string; fetch?: FetchLike; timeoutMs?: number };

type Usage = { input_tokens?: number; output_tokens?: number; input_tokens_details?: { text_tokens?: number; image_tokens?: number } };
type Answer = { data?: { b64_json?: string; url?: string }[]; usage?: Usage; output_format?: string };

/** A GPT Image model id, without the dated snapshots (the plain name always points at the current one). */
export const isOpenAiPictureModel = (id: string) => ID.test(id) && /^(gpt-image|chatgpt-image)/.test(id) && !/-\d{4}-\d{2}-\d{2}$/.test(id);

const SIZE: Record<string, string> = { '1:1': '1024x1024', '16:9': '1536x1024', '4:3': '1536x1024', '9:16': '1024x1536', '3:4': '1024x1536' };

/** What a picture cost from OpenAI's token counts; null without them. */
export function openAiCost(usage: Usage | undefined): Cost | null {
  if (!usage || typeof usage.output_tokens !== 'number') return null;
  const t = DIRECT_PRICES.openai.tokens;
  const images = usage.input_tokens_details?.image_tokens ?? 0;
  const text = usage.input_tokens_details?.text_tokens ?? Math.max(0, (usage.input_tokens ?? 0) - images);
  const amount = (text * t.textInput + images * t.imageInput + usage.output_tokens * t.imageOutput) / t.per;
  return { amount: Math.round(amount * 1e6) / 1e6, currency: t.currency, estimated: false };
}

export function createOpenAiProvider(opts: OpenAiOptions): Provider {
  const doFetch = opts.fetch ?? fetch;
  const auth = { authorization: `Bearer ${opts.apiKey}` };
  const redact = (t: string) => (opts.apiKey.length >= 8 ? t.split(opts.apiKey).join('[key hidden]') : t);
  const prices = DIRECT_PRICES.openai;

  async function call(url: string, init: RequestInit, timeoutMs = opts.timeoutMs ?? 240_000): Promise<Response> {
    let res: Response;
    try {
      res = await doFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new ApiError(502, 'generation_error', 'OpenAI could not be reached.');
    }
    if (res.ok) return res;
    const body = await res.text().catch(() => '');
    let err: { message?: string; code?: string; type?: string } = {};
    try {
      err = (JSON.parse(body) as { error?: typeof err }).error ?? {};
    } catch {
      // not JSON
    }
    const why = shortDetail(err.message ?? body, redact);
    if (res.status === 401) throw new ApiError(502, 'generation_auth', 'OpenAI refused the key. Check OPENAI_API_KEY or the key in Settings > Keys.');
    if (res.status === 403) throw new ApiError(502, 'generation_auth', `OpenAI does not let this key use the model: ${why}`);
    if (res.status === 429) {
      if (err.code === 'insufficient_quota') throw new ApiError(402, 'generation_plan', 'The OpenAI account has no credit left. Add credit at platform.openai.com.');
      throw new ApiError(503, 'generation_busy', 'OpenAI is rate limited. Try again in a moment.');
    }
    if (res.status === 400) throw new ApiError(422, 'generation_declined', `OpenAI did not accept this request: ${why}`);
    throw new ApiError(502, 'generation_error', `OpenAI answered ${res.status}.`);
  }

  function priced(id: string) {
    const known = prices.models[id];
    return { price: { amount: known?.perImage ?? prices.unknown, unit: 'images', currency: 'USD' }, known: Boolean(known) };
  }

  return {
    id: 'openai',
    label: 'OpenAI',

    async listModels(kind) {
      if (kind !== 'image') return [];
      let res: Response;
      try {
        res = await call(`${API}/models`, { headers: auth }, 20_000);
      } catch (err) {
        if (err instanceof ApiError && err.code === 'generation_auth') throw new ProviderUnavailable('OpenAI refused the key.');
        throw err;
      }
      const j = (await res.json().catch(() => ({}))) as { data?: { id?: string }[] };
      return (j.data ?? [])
        .map((m) => m.id ?? '')
        .filter(isOpenAiPictureModel)
        .map((id): ProviderModel => {
          const { price, known } = priced(id);
          const estimate = estimateCost(price, 'image');
          return {
            id: OPENAI_PREFIX + id,
            provider: 'openai',
            kind: 'image',
            name: id.replace(/^gpt-image/, 'GPT Image').replace(/-/g, ' '),
            description: 'OpenAI picture model, medium quality, through your own OpenAI key.',
            price,
            priceText: known
              ? `about ${priceText(price, estimate).replace(/^about /, '')} (billed by tokens)`
              : `Not in the studio's price list; counted as ${priceText(price, estimate)} to be safe`,
            estimate,
            licence: 'commercial (OpenAI terms)',
            tags: ['your OpenAI key'],
          };
        });
    },

    async generate(model, req: GenerateRequest): Promise<Generated> {
      const id = model.id.startsWith(OPENAI_PREFIX) ? model.id.slice(OPENAI_PREFIX.length) : '';
      if (req.kind !== 'image' || !ID.test(id)) throw new ApiError(400, 'unknown_model', `OpenAI has no picture model "${model.id}".`);
      const size = SIZE[aspectOf(req.imageSize)]!;
      let res: Response;
      if (req.image) {
        const form = new FormData();
        form.set('model', id);
        form.set('prompt', req.prompt);
        form.set('size', size);
        form.set('quality', 'medium');
        form.set('n', '1');
        const ext = req.image.mime === 'image/jpeg' ? 'jpg' : req.image.mime === 'image/webp' ? 'webp' : 'png';
        form.set('image', new Blob([new Uint8Array(req.image.bytes)], { type: req.image.mime }), `picture.${ext}`);
        res = await call(`${API}/images/edits`, { method: 'POST', headers: auth, body: form });
      } else {
        res = await call(`${API}/images/generations`, {
          method: 'POST',
          headers: { ...auth, 'content-type': 'application/json' },
          body: JSON.stringify({ model: id, prompt: req.prompt, n: 1, size, quality: 'medium', output_format: 'png' }),
        });
      }
      const j = (await res.json().catch(() => ({}))) as Answer;
      const first = j.data?.[0];
      const cost = openAiCost(j.usage);
      if (first?.b64_json) {
        const fmt = j.output_format ?? 'png';
        return { bytes: Buffer.from(first.b64_json, 'base64'), mime: fmt === 'jpeg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png', cost };
      }
      if (first?.url?.startsWith('https://')) {
        // a signed link on OpenAI's storage: no key is sent there
        const file = await doFetch(first.url, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
        if (file?.ok) return { bytes: Buffer.from(await file.arrayBuffer()), mime: file.headers.get('content-type') ?? 'image/png', cost };
      }
      throw new ApiError(502, 'generation_error', 'OpenAI sent no picture.');
    },

    async submit() {
      throw new ApiError(400, 'unknown_model', 'OpenAI makes pictures only here.');
    },
    async poll() {
      return { state: 'failed', error: 'OpenAI has no long jobs here.' };
    },
  };
}
