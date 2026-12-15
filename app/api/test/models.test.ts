import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generationJobs } from '../src/db/schema';
import {
  buildFalInput,
  createCatalogue,
  createElevenLabsProvider,
  createFalProvider,
  estimateCost,
  money,
  priceText,
  type Provider,
  type ProviderModel,
} from '../src/models';
import { createTools } from '../src/tools';
import { fixture, makeApp, type TestApp } from './helpers';

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

type Seen = { url: string; init?: RequestInit | undefined };
/** A stand-in fetch: the first route whose test matches the URL answers. */
function fakeFetch(routes: [RegExp, (url: string, init?: RequestInit) => Response | Promise<Response>][]) {
  const seen: Seen[] = [];
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, init });
    for (const [re, answer] of routes) if (re.test(url)) return answer(url, init);
    return json(404, { error: 'no route' });
  }) as unknown as typeof fetch;
  return { fetch: f, seen };
}

const falModel = (id: string, extra: Record<string, unknown> = {}) => ({
  endpoint_id: id,
  metadata: { display_name: id.split('/').pop(), description: 'd', status: 'active', license_type: 'commercial', tags: ['t'], ...extra },
});

describe('prices and estimates', () => {
  it('computes one generation per unit and leaves unclear units alone', () => {
    const p = (amount: number, unit: string) => ({ amount, unit, currency: 'USD' });
    expect(estimateCost(p(0.04, 'images'), 'image')).toEqual({ amount: 0.04, currency: 'USD' });
    expect(estimateCost(p(0.025, 'megapixels'), 'image')!.amount).toBeCloseTo(0.026214, 5); // 1024 x 1024
    expect(estimateCost(p(0.03, 'processed megapixels'), 'image')!.amount).toBeCloseTo(0.031457, 5);
    expect(estimateCost(p(0.07, 'seconds'), 'video')).toEqual({ amount: 0.35, currency: 'USD' });
    expect(estimateCost(p(0.07, 'seconds'), 'video', { seconds: 10 })!.amount).toBeCloseTo(0.7);
    expect(estimateCost(p(0.12, 'minutes'), 'sound')!.amount).toBeCloseTo(0.01);
    expect(estimateCost(p(1, 'units'), 'image')).toBeNull();
    expect(estimateCost(p(0.02, '1000 tokens'), 'video')).toBeNull();
    expect(estimateCost(p(0.07, 'seconds'), 'image')).toBeNull();
    expect(estimateCost(null, 'image')).toBeNull();
  });

  it('writes prices the way the dropdown shows them', () => {
    expect(money(0.04)).toBe('$0.04');
    expect(money(0.0398)).toBe('$0.0398');
    expect(money(0.003)).toBe('$0.003');
    expect(money(1)).toBe('$1.00');
    const mp = { amount: 0.025, unit: 'megapixels', currency: 'USD' };
    expect(priceText(mp, estimateCost(mp, 'image'))).toBe('$0.025 per megapixel, about $0.03');
    const img = { amount: 0.04, unit: 'images', currency: 'USD' };
    expect(priceText(img, estimateCost(img, 'image'))).toBe('$0.04 per image');
    const cheap = { amount: 0.003, unit: 'megapixels', currency: 'USD' };
    expect(priceText(cheap, estimateCost(cheap, 'image'))).toBe('$0.003 per megapixel, under $0.01');
    expect(priceText({ amount: 1, unit: 'units', currency: 'USD' }, null)).toBe('$1.00 per unit');
    const sfx = { amount: 0.12, unit: 'minutes', currency: 'USD' };
    expect(priceText(sfx, estimateCost(sfx, 'sound'), true)).toBe('about $0.12 per minute, about $0.01');
    expect(priceText(null, null)).toBe('Price not published');
  });
});

describe('fal.ai catalogue', () => {
  function falCatalogueFetch(opts: { failPrices?: boolean } = {}) {
    const listCalls: string[] = [];
    const routes: [RegExp, (url: string) => Response][] = [
      [
        /\/v1\/models\/pricing/,
        (url) => {
          if (opts.failPrices) return json(500, {});
          const ids = new URL(url).searchParams.getAll('endpoint_id');
          // like fal: one model without a price makes the whole batch 404
          if (ids.includes('fal-ai/unpriced')) return json(404, { error: { type: 'not_found' } });
          const table: Record<string, [number, string]> = {
            'fal-ai/flux/dev': [0.025, 'megapixels'],
            'fal-ai/nano-banana': [0.0398, 'images'],
            'vendor/units-model': [1, 'units'],
          };
          return json(200, {
            prices: ids.filter((id) => table[id]).map((id) => ({ endpoint_id: id, unit_price: table[id]![0], unit: table[id]![1], currency: 'USD' })),
          });
        },
      ],
      [
        /\/v1\/models\?/,
        (url) => {
          listCalls.push(url);
          const q = new URL(url).searchParams;
          if (q.get('category') !== 'text-to-image') return json(200, { models: [], has_more: false });
          if (!q.get('cursor')) {
            return json(200, {
              models: [falModel('fal-ai/flux/dev'), falModel('vendor/research-only', { license_type: 'research' })],
              has_more: true,
              next_cursor: 'p2',
            });
          }
          return json(200, {
            models: [
              falModel('fal-ai/nano-banana'),
              falModel('vendor/retired', { status: 'deprecated' }),
              falModel('fal-ai/unpriced'),
              falModel('vendor/units-model'),
            ],
            has_more: false,
            next_cursor: null,
          });
        },
      ],
    ];
    return { ...fakeFetch(routes), listCalls };
  }

  it('pages through the list, keeps only active commercial models and joins their prices', async () => {
    const f = falCatalogueFetch();
    const fal = createFalProvider({ apiKey: 'secret', fetch: f.fetch, platformGapMs: 0 });
    const models = await fal.listModels('image');
    expect(f.listCalls).toHaveLength(2);
    expect(f.listCalls[1]).toContain('cursor=p2');
    expect(models.map((m) => m.id).sort()).toEqual(['fal-ai/flux/dev', 'fal-ai/nano-banana', 'fal-ai/unpriced', 'vendor/units-model']);
    const byId = Object.fromEntries(models.map((m) => [m.id, m]));
    expect(byId['fal-ai/flux/dev']).toMatchObject({ provider: 'fal', kind: 'image', priceText: '$0.025 per megapixel, about $0.03', licence: 'commercial' });
    expect(byId['fal-ai/nano-banana']!.estimate).toEqual({ amount: 0.0398, currency: 'USD' });
    expect(byId['fal-ai/unpriced']).toMatchObject({ price: null, estimate: null, priceText: 'Price not published' });
    expect(byId['vendor/units-model']).toMatchObject({ estimate: null, priceText: '$1.00 per unit' });
    // the key goes to fal's API only, in its header
    for (const s of f.seen) {
      expect(new URL(s.url).host).toBe('api.fal.ai');
      expect((s.init!.headers as Record<string, string>).authorization).toBe('Key secret');
    }
  });

  it('keeps prices in a file, so a restart does not ask again', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fx-prices-'));
    const file = join(dir, 'fal-prices.json');
    const f1 = falCatalogueFetch();
    await createFalProvider({ apiKey: 'k', fetch: f1.fetch, platformGapMs: 0, priceFile: file }).listModels('image');
    expect(JSON.parse(await readFile(file, 'utf8'))['fal-ai/flux/dev'].price.amount).toBe(0.025);
    const f2 = falCatalogueFetch();
    const models = await createFalProvider({ apiKey: 'k', fetch: f2.fetch, platformGapMs: 0, priceFile: file }).listModels('image');
    expect(f2.seen.filter((s) => s.url.includes('/pricing'))).toHaveLength(0);
    expect(models.find((m) => m.id === 'fal-ai/flux/dev')!.estimate).not.toBeNull();
  });

  it('marks prices that could not be fetched as loading', async () => {
    const f = falCatalogueFetch({ failPrices: true });
    const models = await createFalProvider({ apiKey: 'k', fetch: f.fetch, platformGapMs: 0 }).listModels('image');
    expect(models.every((m) => m.pricePending && m.priceText === 'Price loading')).toBe(true);
  });

  it('waits and retries when the platform API is rate limited', async () => {
    let n = 0;
    const f = fakeFetch([
      [/\/v1\/models\/pricing/, () => json(200, { prices: [] })],
      [/\/v1\/models\?/, () => (++n === 1 ? json(429, {}, { 'retry-after': '0' }) : json(200, { models: [falModel('a/b')], has_more: false }))],
    ]);
    const models = await createFalProvider({ apiKey: 'k', fetch: f.fetch, platformGapMs: 0, retryBaseMs: 1 }).listModels('image');
    expect(models.map((m) => m.id)).toEqual(['a/b']);
  });
});

/** A provider with fixed models, counting its list calls. */
function fixedProvider(id: 'fal' | 'elevenlabs', models: Partial<ProviderModel>[], opts: { fail?: () => boolean } = {}) {
  let calls = 0;
  const p: Provider = {
    id,
    label: id === 'fal' ? 'fal.ai' : 'ElevenLabs',
    async listModels(kind) {
      calls++;
      if (opts.fail?.()) throw new Error('offline');
      return models
        .filter((m) => (m.kind ?? 'image') === kind)
        .map((m) => ({
          id: 'x/y', provider: id, kind, name: m.id ?? 'x', description: '', price: null, priceText: '', estimate: null,
          licence: 'commercial', tags: [], ...m,
        }));
    },
    generate: async () => ({ bytes: Buffer.from(''), mime: 'image/png', cost: null }),
    submit: async () => ({ ref: {} }),
    poll: async () => ({ state: 'queued' }),
  };
  return { p, calls: () => calls };
}

describe('catalogue', () => {
  it('puts the shortlist first with its notes, the rest by name, priced before unpriced', async () => {
    const fal = fixedProvider('fal', [
      { id: 'zz/cheap', name: 'Zed', price: { amount: 1, unit: 'images', currency: 'USD' } },
      { id: 'aa/unpriced', name: 'Aa' },
      { id: 'fal-ai/flux/dev', name: 'FLUX dev' },
      { id: 'fal-ai/nano-banana', name: 'Nano Banana' },
    ]);
    const c = createCatalogue([fal.p]);
    const { items } = await c.list('image');
    expect(items.map((m) => m.id)).toEqual(['fal-ai/nano-banana', 'fal-ai/flux/dev', 'zz/cheap', 'aa/unpriced']);
    expect(items[0]).toMatchObject({ recommended: true });
    expect(items[0]!.note).toMatch(/flipbook/i);
    expect(items[2]!.recommended).toBe(false);
    expect((await c.find('image', undefined)).model.id).toBe('fal-ai/nano-banana');
    await expect(c.find('image', 'no/such')).rejects.toMatchObject({ status: 400, code: 'unknown_model' });
  });

  it('caches for an hour, then serves the old list while it refreshes, and serves it when the provider is down', async () => {
    let t = 0;
    let down = false;
    const fal = fixedProvider('fal', [{ id: 'a/b' }], { fail: () => down });
    const c = createCatalogue([fal.p], { now: () => t });
    await c.list('image');
    await c.list('image');
    expect(fal.calls()).toBe(1);
    t += 61 * 60 * 1000;
    down = true;
    const stale = await c.list('image');
    expect(stale.items.map((m) => m.id)).toEqual(['a/b']);
    expect(stale.warnings).toEqual([]);
    await new Promise((ok) => setTimeout(ok, 0));
    expect(fal.calls()).toBe(2);
    expect((await c.list('image')).items).toHaveLength(1);
  });

  it('leaves a provider out with a warning when it cannot be reached or has no key', async () => {
    const fal = fixedProvider('fal', [], { fail: () => true });
    const el = fixedProvider('elevenlabs', [{ id: 'elevenlabs/s', kind: 'sound' }]);
    const c = createCatalogue([fal.p, el.p], { missing: [{ warning: 'X is not set up', kinds: ['video'] }] });
    const img = await c.list('image');
    expect(img.items).toEqual([]);
    expect(img.warnings[0]).toMatch(/^fal\.ai could not be reached/);
    expect((await c.list('video')).warnings).toContain('X is not set up');
    expect((await c.list('sound')).items.map((m) => m.id)).toEqual(['elevenlabs/s']);
  });
});

describe('fal.ai generation', () => {
  const schemaFor = (props: Record<string, unknown>) => ({
    models: [{ endpoint_id: 'm', openapi: { components: { schemas: { MInput: { type: 'object', properties: props } } } } }],
  });

  it('sends only the fields the model has, in its types', () => {
    const api = schemaFor({
      prompt: { type: 'string' },
      duration: { enum: ['5', '10'], type: 'string' },
      aspect_ratio: { enum: ['16:9', '9:16', '1:1'] },
      start_image_url: { type: 'string' },
      generate_audio: { type: 'boolean' },
    }).models[0]!.openapi as Parameters<typeof buildFalInput>[0];
    const img = { bytes: Buffer.from('p'), mime: 'image/png' };
    const out = buildFalInput(api, 'm', { kind: 'video', prompt: 'x', seconds: 7, image: img }, { sync: false });
    expect(out.body).toEqual({ prompt: 'x', duration: '5', aspect_ratio: '1:1', start_image_url: 'data:image/png;base64,cA==', generate_audio: false });
    expect(out.seconds).toBe(5);
    const pic = buildFalInput(
      schemaFor({ prompt: {}, image_size: { anyOf: [{ enum: ['square_hd', 'square'] }, { $ref: '#/x' }] }, num_images: {}, sync_mode: {} }).models[0]!
        .openapi as Parameters<typeof buildFalInput>[0],
      'm',
      { kind: 'image', prompt: 'x' },
      { sync: true },
    );
    expect(pic.body).toEqual({ prompt: 'x', image_size: 'square_hd', num_images: 1, sync_mode: true });
  });

  it('makes a picture in one call and reads it inline', async () => {
    const f = fakeFetch([
      [/api\.fal\.ai\/v1\/models\?/, () => json(200, schemaFor({ prompt: {}, num_images: {}, sync_mode: {} }))],
      [/^https:\/\/fal\.run\//, () => json(200, { images: [{ url: `data:image/png;base64,${Buffer.from('xyz').toString('base64')}` }] })],
    ]);
    const fal = createFalProvider({ apiKey: 'k', fetch: f.fetch, platformGapMs: 0 });
    const model = { id: 'fal-ai/some/model', kind: 'image' } as ProviderModel;
    const out = await fal.generate(model, { kind: 'image', prompt: 'a ring' });
    expect(out).toMatchObject({ mime: 'image/png', cost: null });
    expect(out.bytes.toString()).toBe('xyz');
    const post = f.seen.find((s) => s.url.startsWith('https://fal.run/'))!;
    expect(post.url).toBe('https://fal.run/fal-ai/some/model');
    expect(JSON.parse(String(post.init!.body))).toEqual({ prompt: 'a ring', num_images: 1, sync_mode: true });
  });

  it('downloads a linked picture without the key and maps failures to clear errors', async () => {
    const f = fakeFetch([
      [/api\.fal\.ai/, () => json(500, {})],
      [/^https:\/\/fal\.run\//, () => json(200, { images: [{ url: 'https://v3.fal.media/a.jpg', content_type: 'image/jpeg' }] })],
      [/fal\.media/, () => new Response(Buffer.from('abc'))],
    ]);
    const model = { id: 'a/b', kind: 'image' } as ProviderModel;
    const out = await createFalProvider({ apiKey: 'k', fetch: f.fetch, platformGapMs: 0 }).generate(model, { kind: 'image', prompt: 'x' });
    expect(out.mime).toBe('image/jpeg');
    expect(f.seen.find((s) => s.url.includes('fal.media'))!.init?.headers).toBeUndefined();

    const gen = (r: () => Response | Promise<Response>) =>
      createFalProvider({ apiKey: 'k', platformGapMs: 0, fetch: fakeFetch([[/api\.fal\.ai/, () => json(500, {})], [/fal\.run/, r]]).fetch }).generate(model, {
        kind: 'image',
        prompt: 'x',
      });
    await expect(gen(() => json(401, {}))).rejects.toMatchObject({ code: 'generation_auth' });
    await expect(gen(() => json(429, {}))).rejects.toMatchObject({ code: 'generation_busy' });
    await expect(gen(() => json(500, {}))).rejects.toMatchObject({ code: 'generation_error' });
    await expect(gen(() => json(422, { detail: [{ loc: ['body', 'prompt'], msg: 'too long' }] }))).rejects.toMatchObject({
      code: 'generation_declined',
      message: expect.stringContaining('prompt: too long'),
    });
    await expect(gen(() => json(200, { images: [] }))).rejects.toMatchObject({ code: 'generation_declined' });
    await expect(gen(() => { throw new Error('offline'); })).rejects.toMatchObject({ code: 'generation_error' });
    await expect(
      createFalProvider({ apiKey: 'k', fetch: f.fetch }).generate({ id: '../evil', kind: 'image' } as ProviderModel, { kind: 'image', prompt: 'x' }),
    ).rejects.toMatchObject({ code: 'unknown_model' });
  });

  it('runs a video through the queue: submit, status, result', async () => {
    let status = 'IN_QUEUE';
    const base = 'https://queue.fal.run/fal-ai/kling-video/requests/r1';
    const f = fakeFetch([
      [/api\.fal\.ai/, () => json(200, schemaFor({ prompt: {}, duration: { enum: ['5', '10'] } }))],
      [/^https:\/\/queue\.fal\.run\/fal-ai\/kling-video\/v2\/text-to-video$/, () => json(200, { request_id: 'r1', status_url: `${base}/status`, response_url: base })],
      [/\/status$/, () => json(200, { status })],
      [/requests\/r1$/, () => json(200, { video: { url: 'https://v3b.fal.media/v.mp4', content_type: 'video/mp4' } })],
      [/fal\.media/, () => new Response(Buffer.from('mp4'))],
    ]);
    const fal = createFalProvider({ apiKey: 'k', fetch: f.fetch, platformGapMs: 0 });
    const model = { id: 'fal-ai/kling-video/v2/text-to-video', kind: 'video' } as ProviderModel;
    const { ref, seconds } = await fal.submit(model, { kind: 'video', prompt: 'a burst', seconds: 4 });
    expect(seconds).toBe(5);
    expect(JSON.parse(String(f.seen.find((s) => s.init?.method === 'POST')!.init!.body))).toEqual({ prompt: 'a burst', duration: '5' });
    expect(await fal.poll(model, ref)).toEqual({ state: 'queued' });
    status = 'IN_PROGRESS';
    expect(await fal.poll(model, ref)).toEqual({ state: 'running' });
    status = 'COMPLETED';
    const done = await fal.poll(model, ref);
    expect(done.state).toBe('done');
    if (done.state === 'done') expect(done.result).toMatchObject({ mime: 'video/mp4' });
    // a ref that points anywhere but fal's queue is refused, so the key cannot leak
    expect(await fal.poll(model, { statusUrl: 'https://evil.example/s', responseUrl: 'https://evil.example/r' })).toMatchObject({ state: 'failed' });
  });
});

describe('ElevenLabs', () => {
  it('lists sound models from the price table and makes a sound effect', async () => {
    const f = fakeFetch([[/sound-generation/, () => new Response(Buffer.from('ID3...'), { headers: { 'content-type': 'audio/mpeg' } })]]);
    const el = createElevenLabsProvider({ apiKey: 'xi', fetch: f.fetch });
    const sounds = await el.listModels('sound');
    expect(sounds[0]).toMatchObject({ id: 'elevenlabs/eleven_text_to_sound_v3', provider: 'elevenlabs', priceText: 'about $0.12 per minute, about $0.01' });
    const out = await el.generate(sounds[0]!, { kind: 'sound', prompt: 'a whoosh', seconds: 3 });
    expect(out.mime).toBe('audio/mpeg');
    const s = f.seen[0]!;
    expect(s.url).toBe('https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128');
    expect((s.init!.headers as Record<string, string>)['xi-api-key']).toBe('xi');
    expect(JSON.parse(String(s.init!.body))).toMatchObject({ text: 'a whoosh', duration_seconds: 3, model_id: 'eleven_text_to_sound_v3' });
  });

  it('says plainly when pictures and videos need a Pro plan', async () => {
    const f = fakeFetch([[/\/v1\/flows\//, () => json(402, { detail: { code: 'paid_plan_required' } })]]);
    const el = createElevenLabsProvider({ apiKey: 'xi', fetch: f.fetch });
    const c = createCatalogue([el]);
    const v = await c.list('video');
    expect(v.items).toEqual([]);
    expect(v.warnings[0]).toMatch(/Pro plan/);
  });

  it('runs a video through Image & Video when the plan allows it', async () => {
    let status = 'pending';
    const f = fakeFetch([
      [/\/v1\/flows\/video\?page_size/, () => json(200, { generations: [], has_more: false })],
      [/\/v1\/flows\/video$/, () => json(200, { id: 'g1', status: 'pending' })],
      [/\/v1\/flows\/video\/g1$/, () => json(200, status === 'completed' ? { id: 'g1', status, content_url: 'https://files.example/v.mp4', content_mime_type: 'video/mp4' } : { id: 'g1', status })],
      [/files\.example/, () => new Response(Buffer.from('mp4'))],
    ]);
    const el = createElevenLabsProvider({ apiKey: 'xi', fetch: f.fetch });
    const [veo] = await el.listModels('video');
    expect(veo).toMatchObject({ id: 'elevenlabs/veo-3.1-fast-generate-001', priceText: 'Price not published by ElevenLabs' });
    const { ref, seconds } = await el.submit(veo!, { kind: 'video', prompt: 'x', seconds: 5 });
    expect(seconds).toBe(4);
    expect(await el.poll(veo!, ref)).toEqual({ state: 'queued' });
    status = 'completed';
    expect((await el.poll(veo!, ref)).state).toBe('done');
    expect(f.seen.find((s) => s.url.includes('files.example'))!.init?.headers).toBeUndefined();
  });
});

describe('generate route', () => {
  let t: TestApp;
  let projectId: string;
  const seen: { model: string; prompt: string; seconds?: number | undefined; image?: boolean }[] = [];
  let pollState: 'queued' | 'done' = 'queued';

  const price = (amount: number, unit: string) => ({ amount, unit, currency: 'USD' });
  beforeAll(async () => {
    const png = await fixture('flare.png');
    const mp4 = await fixture('clip.mp4');
    const models: Partial<ProviderModel>[] = [
      { id: 'fal-ai/nano-banana', name: 'Nano Banana', price: price(0.04, 'images') },
      { id: 'fal-ai/flux/dev', name: 'FLUX dev', price: price(0.025, 'megapixels') },
      { id: 'big/model', name: 'Big', price: price(3, 'images') },
      { id: 'units/model', name: 'Units', price: price(1, 'units') },
      { id: 'minimax/h3-max-turbo/text-to-video', name: 'Turbo', kind: 'video', price: price(0.02, 'seconds') },
      { id: 'i2v/model', name: 'Animate', kind: 'video', price: price(0.07, 'seconds'), needsImage: true },
    ];
    const fal: Provider = {
      ...fixedProvider('fal', models).p,
      async generate(model, req) {
        seen.push({ model: model.id, prompt: req.prompt });
        return { bytes: Buffer.concat([png, Buffer.from(String(seen.length))]), mime: 'image/png', cost: null };
      },
      async submit(model, req) {
        seen.push({ model: model.id, prompt: req.prompt, seconds: req.seconds, image: !!req.image });
        return { ref: { n: seen.length }, seconds: 6 };
      },
      async poll() {
        return pollState === 'done' ? { state: 'done', result: { bytes: mp4, mime: 'video/mp4', cost: { amount: 0.11, currency: 'USD', estimated: false } } } : { state: 'running' };
      },
    };
    t = await makeApp({ catalogue: createCatalogue([fal]), generationLimitUsd: 1 });
    projectId = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id;
  });
  afterAll(() => t.close());
  const url = () => `/api/projects/${projectId}/assets/generate`;

  it('lists models with prices', async () => {
    const r = (await t.app.inject({ url: '/api/models?kind=image' })).json();
    expect(r.items[0]).toMatchObject({ id: 'fal-ai/nano-banana', recommended: true });
    expect(r.warnings).toEqual([]);
    expect((await t.app.inject({ url: '/api/models?kind=poster' })).statusCode).toBe(400);
  });

  it('makes a picture with the default model and stores model, provider and the estimated cost', async () => {
    const r = await t.app.inject({ method: 'POST', url: url(), payload: { prompt: 'A bright slash arc', use: 'keyframe' } });
    expect(r.statusCode).toBe(201);
    const a = r.json();
    expect(a).toMatchObject({
      kind: 'generated', prompt: 'A bright slash arc', model: 'fal-ai/nano-banana', provider: 'fal', costAmount: 0.04,
      costCurrency: 'USD', costEstimated: true, hasThumb: true,
    });
    expect(a.fileName).toMatch(/^a-bright-slash-arc-.+\.png$/);
    expect(seen.at(-1)!.prompt).toContain('One frame of a game visual effect');
  });

  it('uses the chosen model', async () => {
    const r = await t.app.inject({ method: 'POST', url: url(), payload: { prompt: 'a ring', model: 'fal-ai/flux/dev' } });
    expect(r.json()).toMatchObject({ model: 'fal-ai/flux/dev', costAmount: 0.026214 });
  });

  it('refuses unknown models, unworkable costs, bad input and unknown projects', async () => {
    const post = (payload: object, u = url()) => t.app.inject({ method: 'POST', url: u, payload });
    expect((await post({ prompt: 'a ring', model: 'no/such' })).json().error.code).toBe('unknown_model');
    expect((await post({ prompt: 'a ring', model: 'units/model' })).json().error.code).toBe('unknown_cost');
    expect((await post({ prompt: '' })).statusCode).toBe(400);
    expect((await post({ prompt: 'a ring', use: 'poster' })).statusCode).toBe(400);
    // textures and sounds are made by the AI, not on the user's generate route
    expect((await post({ prompt: 'a ring', use: 'texture' })).json().error.message).toMatch(/reference.*Textures are made by the AI/);
    expect((await post({ prompt: 'a whoosh', kind: 'sound' })).json().error.message).toMatch(/Sounds are made by the AI/);
    expect((await post({ prompt: 'a ring', kind: 'video', model: 'i2v/model' })).json().error.message).toMatch(/start frame/);
    expect((await post({ prompt: 'a ring' }, '/api/projects/018f0000-0000-7000-8000-000000000000/assets/generate')).statusCode).toBe(404);
  });

  it('runs a video as a job and stores it with the cost the provider reported', async () => {
    const r = await t.app.inject({ method: 'POST', url: url(), payload: { prompt: 'a fire burst', kind: 'video', seconds: 5 } });
    expect(r.statusCode).toBe(202);
    const job = r.json();
    expect(job).toMatchObject({ state: 'queued', model: 'minimax/h3-max-turbo/text-to-video', asset: null });
    const [row] = await t.database.db.select().from(generationJobs);
    expect(row!.costAmount).toBeCloseTo(0.12); // the model makes 6 s: 6 x $0.02
    expect((await t.app.inject({ url: `/api/jobs/${job.id}` })).json().state).toBe('running');
    pollState = 'done';
    const done = (await t.app.inject({ url: `/api/jobs/${job.id}` })).json();
    expect(done.state).toBe('done');
    expect(done.asset).toMatchObject({ kind: 'video', model: 'minimax/h3-max-turbo/text-to-video', costAmount: 0.11, costEstimated: false, prompt: 'a fire burst' });
    expect((await t.app.inject({ url: `/api/projects/${projectId}/jobs` })).json().items[0].id).toBe(job.id);
    const other = await t.otherUser();
    await expect(createTools({ db: t.database.db, storage: t.storage, tmpDir: t.dir, media: t.media }).getJob(other, { id: job.id })).rejects.toMatchObject({ status: 404 });
  });

  it('takes a library picture as the start frame', async () => {
    pollState = 'queued';
    const pic = (await t.app.inject({ url: `/api/projects/${projectId}/assets?kind=generated` })).json().items[0];
    const r = await t.app.inject({ method: 'POST', url: url(), payload: { prompt: 'animate it', kind: 'video', model: 'i2v/model', imageAssetId: pic.id } });
    expect(r.statusCode).toBe(202);
    expect(seen.at(-1)).toMatchObject({ model: 'i2v/model', image: true });
  });

  it('stops at the daily limit with 402 and says what is left', async () => {
    // spent so far: 0.04 + 0.026 + 0.11 (video) + 0.42 (open job, 6 s x $0.07) of $1
    const budget = (await t.app.inject({ url: '/api/generation/budget' })).json();
    expect(budget.limitUsd).toBe(1);
    expect(budget.spentUsd).toBeCloseTo(0.596, 2);
    const r = await t.app.inject({ method: 'POST', url: url(), payload: { prompt: 'a ring', model: 'big/model' } });
    expect(r.statusCode).toBe(402);
    expect(r.json().error).toMatchObject({ code: 'spending_limit' });
    expect(r.json().error.message).toMatch(/\$1\.00 daily limit/);
    // a cheap one still fits
    expect((await t.app.inject({ method: 'POST', url: url(), payload: { prompt: 'a ring' } })).statusCode).toBe(201);
  });

  it('answers 503 when no provider is set up', async () => {
    const none = await makeApp();
    const p = (await none.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id;
    const r = await none.app.inject({ method: 'POST', url: `/api/projects/${p}/assets/generate`, payload: { prompt: 'a ring' } });
    expect(r.statusCode).toBe(503);
    expect(r.json().error.code).toBe('generation_unavailable');
    expect((await none.app.inject({ url: '/api/models?kind=image' })).json().warnings[0]).toMatch(/not set up/);
    await none.close();
  });
});
