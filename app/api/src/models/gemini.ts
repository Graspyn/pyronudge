import { ApiError } from '../errors';
import { aspectOf, DIRECT_PRICES, shortDetail } from './direct';
import { ProviderUnavailable } from './elevenlabs';
import { estimateCost, priceText } from './pricing';
import type { FetchLike, Generated, GenerateRequest, Provider, ProviderModel } from './types';

// Pictures with the user's own Google Gemini API key ("Nano Banana" models), straight from Google, no middleman.
//
// - The key goes only to generativelanguage.googleapis.com, in the x-goog-api-key header (never in a URL, so it lands
//   in no log). Nothing else is sent anywhere: the prompt, and for an edit the one picture being changed.
// - generateContent is stateless: unlike Google's Interactions API it stores no conversation on Google's side.
// - The models are listed live (Google renames them often). Prices come from prices-direct.json; a model missing there
//   is counted at the most expensive known price, so the spending guard stays on the safe side.
// - Google's picture models have no free tier on the API (checked 2026-12-12): a key without billing gets 429.

const API = 'https://generativelanguage.googleapis.com/v1beta';
export const GEMINI_PREFIX = 'gemini-api/';
const ID = /^[\w.-]+$/;

export type GeminiOptions = { apiKey: string; fetch?: FetchLike; timeoutMs?: number };

type ListAnswer = {
  models?: { name?: string; displayName?: string; description?: string; supportedGenerationMethods?: string[] }[];
  nextPageToken?: string;
};
type Part = { text?: string; inlineData?: { mimeType?: string; data?: string }; inline_data?: { mime_type?: string; data?: string } };
type Answer = {
  candidates?: { content?: { parts?: Part[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
};

/** A Gemini model that makes pictures through generateContent (Imagen models use another call and are left out). */
export const isGeminiPictureModel = (id: string, methods: string[] = ['generateContent']) =>
  ID.test(id) && /(^|-)image(-|$)|nano-banana/.test(id) && !id.startsWith('imagen') && methods.includes('generateContent');

export function createGeminiProvider(opts: GeminiOptions): Provider {
  const doFetch = opts.fetch ?? fetch;
  const headers = { 'x-goog-api-key': opts.apiKey };
  const redact = (t: string) => (opts.apiKey.length >= 8 ? t.split(opts.apiKey).join('[key hidden]') : t);
  const prices = DIRECT_PRICES.gemini;

  async function call(url: string, init: RequestInit, timeoutMs = opts.timeoutMs ?? 180_000): Promise<Response> {
    let res: Response;
    try {
      res = await doFetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new ApiError(502, 'generation_error', 'Google Gemini could not be reached.');
    }
    if (res.ok) return res;
    const body = await res.text().catch(() => '');
    const why = (() => {
      try {
        return (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? body;
      } catch {
        return body;
      }
    })();
    if (res.status === 401 || res.status === 403 || /API_KEY_INVALID|API key not valid/i.test(body)) {
      throw new ApiError(502, 'generation_auth', 'Google refused the Gemini key. Check GEMINI_API_KEY or the key in Settings > Keys.');
    }
    if (res.status === 429 && /free_tier/i.test(body) && /limit:\s*0\b/.test(body)) {
      throw new ApiError(
        503,
        'generation_busy',
        'Google answered 429: this key belongs to a Google Cloud project on the free tier, and Google gives picture models ' +
          'no free quota (limit 0). A Gemini app subscription does not count for the API. Turn on billing for the key\'s ' +
          'project at aistudio.google.com (API keys, then Set up billing), or use a key from a project that has billing.',
      );
    }
    if (res.status === 429) {
      throw new ApiError(
        503,
        'generation_busy',
        "Google answered 429: the key's quota is used up, or its project has no billing (Google's picture models have no free tier). " +
          shortDetail(why, redact),
      );
    }
    if (res.status === 400) throw new ApiError(422, 'generation_declined', `Google Gemini did not accept this request: ${shortDetail(why, redact)}`);
    throw new ApiError(502, 'generation_error', `Google Gemini answered ${res.status}.`);
  }

  function priced(id: string) {
    const known = prices.models[id];
    const price = { amount: known?.perImage ?? prices.unknown, unit: 'images', currency: 'USD' };
    return { price, known: Boolean(known), note: known?.note };
  }

  return {
    id: 'gemini',
    label: 'Google Gemini',

    async listModels(kind) {
      if (kind !== 'image') return [];
      const found: NonNullable<ListAnswer['models']> = [];
      let page = '';
      for (let i = 0; i < 5; i++) {
        let res: Response;
        try {
          res = await call(`${API}/models?pageSize=1000${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, { headers }, 20_000);
        } catch (err) {
          if (err instanceof ApiError && err.code === 'generation_auth') throw new ProviderUnavailable('Google refused the Gemini key.');
          throw err;
        }
        const j = (await res.json().catch(() => ({}))) as ListAnswer;
        found.push(...(j.models ?? []));
        if (!j.nextPageToken) break;
        page = j.nextPageToken;
      }
      return found
        .map((m) => ({ ...m, id: (m.name ?? '').replace(/^models\//, '') }))
        .filter((m) => isGeminiPictureModel(m.id, m.supportedGenerationMethods ?? []))
        .map((m): ProviderModel => {
          const { price, known } = priced(m.id);
          const estimate = estimateCost(price, 'image');
          return {
            id: GEMINI_PREFIX + m.id,
            provider: 'gemini',
            kind: 'image',
            name: m.displayName?.trim() || m.id,
            description: (m.description ?? '').slice(0, 300),
            price,
            priceText: known ? priceText(price, estimate) : `Not in the studio's price list; counted as ${priceText(price, estimate)} to be safe`,
            estimate,
            licence: 'commercial (Google terms, SynthID watermark)',
            tags: ['your Gemini key'],
          };
        });
    },

    async generate(model, req: GenerateRequest): Promise<Generated> {
      const id = model.id.startsWith(GEMINI_PREFIX) ? model.id.slice(GEMINI_PREFIX.length) : '';
      if (req.kind !== 'image' || !ID.test(id)) throw new ApiError(400, 'unknown_model', `Google Gemini has no picture model "${model.id}".`);
      const parts: Part[] = [{ text: req.prompt }];
      if (req.image) parts.push({ inlineData: { mimeType: req.image.mime, data: req.image.bytes.toString('base64') } });
      const res = await call(`${API}/models/${id}:generateContent`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            responseModalities: ['TEXT', 'IMAGE'],
            imageConfig: { aspectRatio: aspectOf(req.imageSize) },
            ...(req.seed !== undefined ? { seed: req.seed } : {}),
          },
        }),
      });
      const j = (await res.json().catch(() => ({}))) as Answer;
      const got = j.candidates?.[0]?.content?.parts ?? [];
      for (const p of got) {
        const data = p.inlineData?.data ?? p.inline_data?.data;
        const mime = p.inlineData?.mimeType ?? p.inline_data?.mime_type ?? '';
        if (data && mime.startsWith('image/')) return { bytes: Buffer.from(data, 'base64'), mime, cost: null };
      }
      const blocked = j.promptFeedback?.blockReason ?? j.candidates?.[0]?.finishReason;
      if (blocked && blocked !== 'STOP') {
        throw new ApiError(422, 'generation_declined', `Google declined to make this picture (${blocked}). Change the prompt and try again.`);
      }
      const said = got.map((p) => p.text ?? '').join(' ').trim();
      throw new ApiError(422, 'generation_declined', `Google Gemini sent no picture${said ? `: "${shortDetail(said, redact).slice(0, 200)}"` : '.'}`);
    },

    async submit() {
      throw new ApiError(400, 'unknown_model', 'Google Gemini makes pictures only here.');
    },
    async poll() {
      return { state: 'failed', error: 'Google Gemini has no long jobs here.' };
    },
  };
}
