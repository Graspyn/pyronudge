import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { ContribBundle } from '@fx/shared/contribute';
import { handle, type Bucket, type Env } from '../src/handler';

/** An R2 bucket in memory. */
function memoryBucket(): Bucket & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async put(key, value) {
      data.set(key, value);
    },
    async get(key) {
      const v = data.get(key);
      return v === undefined ? null : { text: async () => v };
    },
    async delete(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) data.delete(k);
    },
    async list({ prefix }) {
      return { objects: [...data.keys()].filter((k) => k.startsWith(prefix)).sort().map((key) => ({ key })), truncated: false };
    },
  };
}

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);
const graph = { format: 'fxgraph', version: '0.2', style_pack: 'stylized-mobile', layers: [{ type: 'sprite', texture: 'impact0' }] };
const hash = 'a'.repeat(32);

function bundle(installId: string, items: ContribBundle['items']): ContribBundle {
  return { format: 'fx-contrib', version: 1, id: randomUUID(), installId, app: { version: 'test' }, licence: 'CC0-1.0', createdAt: new Date().toISOString(), items };
}
const effect = (prompt: string | null = 'a big blue impact'): Extract<ContribBundle['items'][number], { kind: 'effect' }> => ({
  kind: 'effect', via: 'kept', hash, graph, prompt, look: 'stylized', stylePack: 'stylized-mobile', ai: true, bar: null, day: '2026-12-02',
});
const texture = (o: { prompt?: string; bytes?: Buffer; sha?: string } = {}): ContribBundle['items'][number] => {
  const b = o.bytes ?? PNG;
  return {
    kind: 'texture', assetKind: 'texture', sha256: o.sha ?? createHash('sha256').update(b).digest('hex'), mime: 'image/png', width: 64, height: 64,
    bytes: b.length, data: b.toString('base64'), prompt: o.prompt ?? 'a soft round glow', description: 'glow', tags: ['glow'], meta: null, model: null,
    embedModel: null, embedding: null, quality: { via: 'kept', score: 0.8 }, safety: { text: false, logo: false, face: false }, day: '2026-12-02',
  };
};

const key = 'b'.repeat(64);
const post = (env: Env, body: unknown, k = key) =>
  handle(new Request('https://collect.test/v1/bundles', { method: 'POST', headers: { 'content-type': 'application/json', 'x-install-key': k }, body: JSON.stringify(body) }), env);

describe('the upload API (infra/collect)', () => {
  it('says who runs it and how long it keeps data', async () => {
    const env: Env = { BUCKET: memoryBucket(), OPERATOR_CONTACT: 'privacy@example.org', RETENTION_DAYS: '365', REGION: 'EU' };
    const res = await handle(new Request('https://collect.test/v1/info'), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ service: 'fx-collect', operator: 'privacy@example.org', retentionDays: 365, region: 'EU' });
  });

  it('stores a valid bundle under its install id and counts it', async () => {
    const bucket = memoryBucket();
    const env: Env = { BUCKET: bucket };
    const id = randomUUID();
    const res = await post(env, bundle(id, [effect(), texture()]));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ accepted: 2, dropped: [] });
    const keys = [...bucket.data.keys()];
    expect(keys.filter((k) => k.startsWith(`bundles/${id}/`))).toHaveLength(1);
    const rec = JSON.parse(bucket.data.get(`installs/${id}.json`)!);
    expect(rec).toMatchObject({ bundles: 1, items: 2 });
    // the key is stored only as a hash
    expect(bucket.data.get(`installs/${id}.json`)).not.toContain(key);
  });

  it('refuses what does not fit the format, too large bodies and missing keys', async () => {
    const env: Env = { BUCKET: memoryBucket() };
    expect((await post(env, { format: 'fx-contrib', version: 1 })).status).toBe(400);
    expect((await post(env, bundle(randomUUID(), [{ ...effect(), graph: { ...graph, name: 'My secret project' } }]))).status).toBe(400);
    expect((await post(env, bundle(randomUUID(), [effect()]), 'nope')).status).toBe(401);
    const big = await handle(
      new Request('https://collect.test/v1/bundles', { method: 'POST', headers: { 'content-type': 'application/json', 'x-install-key': key, 'content-length': String(50 * 1024 * 1024) }, body: '{}' }),
      env,
    );
    expect(big.status).toBe(413);
  });

  it('leaves out items with personal data, safety flags or files that are not what they say', async () => {
    const bucket = memoryBucket();
    const env: Env = { BUCKET: bucket };
    const id = randomUUID();
    const res = await post(env, bundle(id, [effect('mail me at someone@example.com'), texture({ prompt: 'a company logo' }), texture({ sha: 'c'.repeat(64) }), texture({ bytes: Buffer.from('not a picture at all, just words') }), effect()]));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { accepted: number; dropped: { index: number; reason: string }[] };
    expect(body.accepted).toBe(1);
    expect(body.dropped.map((d) => d.index)).toEqual([0, 1, 2, 3]);
    const stored = JSON.parse([...bucket.data.entries()].find(([k]) => k.startsWith('bundles/'))![1]) as ContribBundle;
    expect(stored.items).toHaveLength(1);
    // nothing kept: 422
    expect((await post(env, bundle(id, [effect('see /home/someone/secret.png')]))).status).toBe(422);
  });

  it('keeps an install id to its key, rate limits, and caps uploads per day', async () => {
    const env: Env = { BUCKET: memoryBucket(), DAILY_BUNDLES: '2' };
    const id = randomUUID();
    expect((await post(env, bundle(id, [effect()]))).status).toBe(201);
    expect((await post(env, bundle(id, [effect()]), 'c'.repeat(64))).status).toBe(403);
    expect((await post(env, bundle(id, [effect()]))).status).toBe(201);
    expect((await post(env, bundle(id, [effect()]))).status).toBe(429);
    const blocked: Env = { BUCKET: memoryBucket(), LIMITER: { limit: async () => ({ success: false }) } };
    expect((await post(blocked, bundle(randomUUID(), [effect()]))).status).toBe(429);
  });

  it('shows and deletes everything of an install, with its key only, and leaves a tombstone', async () => {
    const bucket = memoryBucket();
    const env: Env = { BUCKET: bucket };
    const id = randomUUID();
    await post(env, bundle(id, [effect()]));
    await post(env, bundle(id, [effect(), texture()]));
    const other = randomUUID();
    await post(env, bundle(other, [effect()]), 'd'.repeat(64));
    const url = `https://collect.test/v1/installs/${id}`;
    expect((await handle(new Request(url, { method: 'DELETE', headers: { 'x-install-key': 'e'.repeat(64) } }), env)).status).toBe(403);
    const info = await handle(new Request(url, { headers: { 'x-install-key': key } }), env);
    expect(await info.json()).toMatchObject({ bundles: 2, items: 3 });
    const del = await handle(new Request(url, { method: 'DELETE', headers: { 'x-install-key': key } }), env);
    expect(await del.json()).toMatchObject({ removed: 2 });
    expect([...bucket.data.keys()].filter((k) => k.includes(id))).toEqual([`deleted/${id}`]);
    expect(bucket.data.get(`deleted/${id}`)).toBe('');
    // the other install is untouched
    expect([...bucket.data.keys()].filter((k) => k.startsWith(`bundles/${other}/`))).toHaveLength(1);
    expect((await handle(new Request(url, { method: 'DELETE', headers: { 'x-install-key': key } }), env)).status).toBe(404);
  });
});
