import { describe, expect, it } from 'vitest';
import { createCatalogue, createGeminiProvider, createOpenAiProvider } from '../src/models';
import { isGeminiPictureModel } from '../src/models/gemini';
import { isOpenAiPictureModel, openAiCost } from '../src/models/openai';
import { DEFAULT_SHAREABLE_MODELS } from '../src/library/config';

// Pictures with the user's own Gemini or OpenAI key: the key goes only to its provider, in a header, never in a URL;
// nothing but the prompt (and for an edit, the picture) is sent.

const KEY = 'sk-test-ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Seen = { url: string; init?: RequestInit | undefined };
function fakeFetch(routes: [RegExp, (url: string, init?: RequestInit) => Response][]) {
  const seen: Seen[] = [];
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, init });
    for (const [re, answer] of routes) if (re.test(url)) return answer(url, init);
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  return { fetch: f, seen };
}
const headersOf = (s: Seen) => Object.fromEntries(new Headers(s.init?.headers).entries());

describe('Google Gemini pictures', () => {
  const list = {
    models: [
      { name: 'models/gemini-nano-banana-2.1', displayName: 'Nano Banana 2.1', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3-pro-image', displayName: 'Gemini 3 Pro Image', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-9-flash-image', displayName: 'Future image', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.1-flash', displayName: 'Text only', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/imagen-5.0-generate', displayName: 'Imagen', supportedGenerationMethods: ['predict'] },
    ],
  };

  it('lists only picture models, priced from the table, an unknown one on the safe side', async () => {
    const f = fakeFetch([[/\/v1beta\/models\?/, () => json(200, list)]]);
    const g = createGeminiProvider({ apiKey: KEY, fetch: f.fetch });
    const models = await g.listModels('image');
    expect(models.map((m) => m.id)).toEqual(['gemini-api/gemini-nano-banana-2.1', 'gemini-api/gemini-3-pro-image', 'gemini-api/gemini-9-flash-image']);
    expect(models[0]).toMatchObject({ provider: 'gemini', price: { amount: 0.0336, unit: 'images' } });
    expect(models[2]!.price!.amount).toBe(0.134);
    expect(models[2]!.priceText).toMatch(/to be safe/);
    expect(await g.listModels('video')).toEqual([]);
    expect(headersOf(f.seen[0]!)['x-goog-api-key']).toBe(KEY);
    expect(f.seen.every((s) => new URL(s.url).host === 'generativelanguage.googleapis.com' && !s.url.includes(KEY))).toBe(true);
  });

  it('makes a picture from the prompt alone, and edits one it is given', async () => {
    const f = fakeFetch([
      [/:generateContent$/, () => json(200, { candidates: [{ content: { parts: [{ text: 'here' }, { inlineData: { mimeType: 'image/png', data: PNG.toString('base64') } }] } }] })],
    ]);
    const g = createGeminiProvider({ apiKey: KEY, fetch: f.fetch });
    const model = { id: 'gemini-api/gemini-nano-banana-2.1', provider: 'gemini' as const, kind: 'image' as const, name: 'x', description: '', price: null, priceText: '', estimate: null, licence: '', tags: [] };
    const out = await g.generate(model, { kind: 'image', prompt: 'a fire ball', imageSize: 'landscape_16_9' });
    expect(out).toEqual({ bytes: PNG, mime: 'image/png', cost: null });
    expect(f.seen[0]!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-2.1:generateContent');
    const body = JSON.parse(String(f.seen[0]!.init!.body));
    expect(body).toEqual({
      contents: [{ role: 'user', parts: [{ text: 'a fire ball' }] }],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: '16:9' } },
    });
    await g.generate(model, { kind: 'image', prompt: 'more wisps', image: { bytes: PNG, mime: 'image/png' } });
    expect(JSON.parse(String(f.seen[1]!.init!.body)).contents[0].parts[1]).toEqual({ inlineData: { mimeType: 'image/png', data: PNG.toString('base64') } });
  });

  it('says why when Google declines, refuses the key or wants billing, never with the key', async () => {
    const model = { id: 'gemini-api/gemini-3-pro-image', provider: 'gemini' as const, kind: 'image' as const, name: 'x', description: '', price: null, priceText: '', estimate: null, licence: '', tags: [] };
    const answers: [Response, RegExp][] = [
      [json(200, { promptFeedback: { blockReason: 'SAFETY' } }), /declined.*SAFETY/],
      [json(400, { error: { message: `API key not valid. ${KEY}` } }), /refused the Gemini key/],
      [json(429, { error: { message: `Quota exceeded for ${KEY}` } }), /no free tier/],
      [json(429, { error: { message: 'Quota exceeded for metric: generate_content_free_tier_input_token_count, limit: 0, model: x' } }), /free tier.*Set up billing/s],
    ];
    for (const [answer, re] of answers) {
      const g = createGeminiProvider({ apiKey: KEY, fetch: (async () => answer) as typeof fetch });
      const err = await g.generate(model, { kind: 'image', prompt: 'x' }).catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).toMatch(re);
      expect((err as Error).message).not.toContain(KEY);
    }
  });

  it('turns a refused key into a catalogue warning', async () => {
    const g = createGeminiProvider({ apiKey: KEY, fetch: (async () => json(400, { error: { message: 'API key not valid.' } })) as typeof fetch });
    const c = await createCatalogue([g]).list('image');
    expect(c.items).toEqual([]);
    expect(c.warnings[0]).toMatch(/refused the Gemini key/);
  });

  it('knows its picture models', () => {
    expect(isGeminiPictureModel('gemini-3.1-flash-lite-image')).toBe(true);
    expect(isGeminiPictureModel('gemini-nano-banana-2.1')).toBe(true);
    expect(isGeminiPictureModel('gemini-3.1-pro')).toBe(false);
    expect(isGeminiPictureModel('gemini-x-image/../../x')).toBe(false);
  });
});

describe('OpenAI pictures', () => {
  const model = { id: 'openai-api/gpt-image-2.6-flare', provider: 'openai' as const, kind: 'image' as const, name: 'x', description: '', price: null, priceText: '', estimate: null, licence: '', tags: [] };
  const usage = { input_tokens: 50, output_tokens: 1000, input_tokens_details: { text_tokens: 50, image_tokens: 0 } };

  it('lists GPT Image models without dated snapshots', async () => {
    const f = fakeFetch([[/\/v1\/models$/, () => json(200, { data: [{ id: 'gpt-image-2.6-flare' }, { id: 'gpt-image-2.6-flare-2026-11-01' }, { id: 'gpt-5.5' }, { id: 'gpt-image-2.6-sunburst' }] })]]);
    const o = createOpenAiProvider({ apiKey: KEY, fetch: f.fetch });
    const models = await o.listModels('image');
    expect(models.map((m) => m.id)).toEqual(['openai-api/gpt-image-2.6-flare', 'openai-api/gpt-image-2.6-sunburst']);
    expect(models[0]).toMatchObject({ provider: 'openai', price: { amount: 0.05 } });
    expect(headersOf(f.seen[0]!).authorization).toBe(`Bearer ${KEY}`);
    expect(isOpenAiPictureModel('dall-e-3')).toBe(false);
  });

  it('makes a picture, with the real cost from the token counts, and sends no user id', async () => {
    const f = fakeFetch([[/\/images\/generations$/, () => json(200, { data: [{ b64_json: PNG.toString('base64') }], usage })]]);
    const o = createOpenAiProvider({ apiKey: KEY, fetch: f.fetch });
    const out = await o.generate(model, { kind: 'image', prompt: 'a fire ball', imageSize: 'portrait_16_9' });
    expect(out.bytes).toEqual(PNG);
    expect(out.cost).toEqual({ amount: 0.03025, currency: 'USD', estimated: false });
    const body = JSON.parse(String(f.seen[0]!.init!.body));
    expect(body).toEqual({ model: 'gpt-image-2.6-flare', prompt: 'a fire ball', n: 1, size: '1024x1536', quality: 'medium', output_format: 'png' });
    expect(f.seen.every((s) => new URL(s.url).host === 'api.openai.com' && !s.url.includes(KEY))).toBe(true);
  });

  it('edits a picture through the edits endpoint', async () => {
    const f = fakeFetch([[/\/images\/edits$/, () => json(200, { data: [{ b64_json: PNG.toString('base64') }] })]]);
    const o = createOpenAiProvider({ apiKey: KEY, fetch: f.fetch });
    const out = await o.generate(model, { kind: 'image', prompt: 'add cracks', image: { bytes: PNG, mime: 'image/png' } });
    expect(out.cost).toBeNull();
    const form = f.seen[0]!.init!.body as FormData;
    expect(form.get('model')).toBe('gpt-image-2.6-flare');
    expect(form.get('image')).toBeInstanceOf(Blob);
    expect(form.has('user')).toBe(false);
  });

  it('says plainly when the account has no credit, and never shows the key', async () => {
    const o = createOpenAiProvider({ apiKey: KEY, fetch: (async () => json(429, { error: { code: 'insufficient_quota', message: KEY } })) as typeof fetch });
    const err = (await o.generate(model, { kind: 'image', prompt: 'x' }).catch((e: Error) => e)) as Error;
    expect(err.message).toMatch(/no credit/);
    expect(err.message).not.toContain(KEY);
    const o2 = createOpenAiProvider({ apiKey: KEY, fetch: (async () => json(400, { error: { message: `bad ${KEY}` } })) as typeof fetch });
    expect(((await o2.generate(model, { kind: 'image', prompt: 'x' }).catch((e: Error) => e)) as Error).message).not.toContain(KEY);
  });

  it('works the cost out from tokens', () => {
    expect(openAiCost(undefined)).toBeNull();
    expect(openAiCost({ input_tokens: 1000, output_tokens: 0, input_tokens_details: { image_tokens: 1000, text_tokens: 0 } })!.amount).toBe(0.008);
  });
});

describe('the shared library', () => {
  it('never takes pictures made with a Gemini or OpenAI key unless the owner adds the model', () => {
    expect(DEFAULT_SHAREABLE_MODELS.some((m) => m.startsWith('gemini-api/') || m.startsWith('openai-api/'))).toBe(false);
  });
});
