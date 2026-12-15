import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assets, globalAssets } from '../src/db/schema';
import type { Embedder } from '../src/judge/embed';
import { SAFETY_SENTENCES } from '../src/library/safety';
import { createTools } from '../src/tools';
import { AI_TOKEN, asAi, effectsDir, makeApp, type TestApp } from './helpers';

// The global library, contribution side: opt-in with terms, per-asset keep private, the quality gate, the licence
// list, dedupe by embedding, the safety check, withdrawing, and the admin's review.

const DIM = 19;
const FACE = 18;

/**
 * A stand-in CLIP: a picture's vector comes from its bytes (equal pictures, equal vectors; different ones are far
 * apart), except pure red pictures, which "show a face". The safety sentences point at their own axes.
 */
const embedder: Embedder = {
  label: 'test clip',
  describe: async () => ({ name: 'test-clip', dim: DIM, text: true, available: true, note: 'test' }),
  async embed({ images, texts }) {
    const vecs = await Promise.all(
      images.map(async (file) => {
        const bytes = await readFile(file);
        const { channels } = await sharp(bytes).removeAlpha().stats();
        const v = new Array<number>(DIM).fill(0);
        if (channels[0]!.mean > 250 && channels[1]!.mean < 5) {
          v[FACE] = 1;
          v[0] = 0.05;
        } else {
          const h = createHash('sha256').update(bytes).digest();
          for (let i = 0; i < 16; i++) v[i] = (h[i]! + 20) / 275;
        }
        const n = Math.hypot(...v);
        return v.map((x) => x / n);
      }),
    );
    const sentence = (t: string) => {
      const i = SAFETY_SENTENCES.indexOf(t);
      const v = new Array<number>(DIM).fill(0);
      if (i >= 0 && i < 3) v[16 + i] = 1;
      else for (let k = 0; k < 16; k++) v[k] = 1 / 4;
      return v;
    };
    return { model: 'test-clip', dim: DIM, images: vecs, texts: texts.map(sentence) };
  },
};

let clock = Date.parse('2026-11-22T10:00:00Z');
const minutes = (n: number) => (clock += n * 60_000);
const judgeScores = new Map<string, number>();
const scored: string[] = [];

let t: TestApp;
let tools: ReturnType<typeof createTools>;
let projectId: string;
let n = 0;

const patch = (url: string, payload: object) => t.app.inject({ method: 'PATCH', url, payload });
const del = (url: string) => t.app.inject({ method: 'DELETE', url });
const get = (url: string) => t.app.inject({ url });
const optIn = () => patch('/api/me/library', { contribute: true, acceptTerms: true });
const rows = () => t.database.db.select().from(globalAssets);
const exists = async (key: string | null) => {
  if (!key) return false;
  try {
    await t.storage.get(key);
    return true;
  } catch {
    return false;
  }
};

type Made = { id: string; effectId: string };

/** An AI texture the way the make tools store it, with a picture of this colour, in a fresh effect. */
async function makeAsset(
  o: {
    rgb?: [number, number, number];
    description?: string;
    tags?: string[];
    prompt?: string;
    model?: string | null;
    kind?: 'texture' | 'flipbook';
    sourceAssetId?: string | null;
    project?: string;
    effectId?: string;
  } = {},
): Promise<Made> {
  n += 1;
  const project = o.project ?? projectId;
  const rgb = o.rgb ?? [(n * 37) % 200, (n * 91) % 200, 100 + n];
  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer();
  const effectId = o.effectId ?? (await makeEffect(project));
  const kind = o.kind ?? 'texture';
  const meta =
    kind === 'flipbook'
      ? { flipbook: { kind: 'burst' as const, grid: [2, 2] as [number, number], frames: 4, cellPx: 32 } }
      : { texture: { kind: 'glow' as const, bg: 'black', vlo: 0, vhi: 1 } };
  const { asset } = await tools.uploadAsset(t.user, {
    projectId: project,
    fileName: `tex-${n}.png`,
    stream: Readable.from(png),
    derived: { kind, sourceAssetId: o.sourceAssetId ?? null, meta },
    ai: { effectId },
  });
  const model = o.model === undefined ? 'fal-ai/nano-banana' : o.model;
  await t.database.db
    .update(assets)
    .set({
      description: o.description ?? 'a soft round glow, neutral colour',
      tags: o.tags ?? ['glow', 'soft'],
      madeFrom: { tool: kind === 'flipbook' ? 'make_flipbook' : 'make_texture', kind: 'glow', prompt: o.prompt ?? `glow number ${n}`, ...(model ? { model } : {}) },
    })
    .where(eq(assets.id, asset.id));
  return { id: asset.id, effectId };
}

const graph = async () => JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
async function makeEffect(project: string): Promise<string> {
  const r = await t.app.inject({ method: 'POST', url: `/api/projects/${project}/effects`, payload: { name: `Effect ${n}-${Math.random()}`, graph: await graph() } });
  return r.json().effect.id as string;
}
const useOnLayer = (effectId: string, assetId: string) =>
  t.app.inject({ method: 'POST', url: `/api/internal/effects/${effectId}/layer-texture`, payload: { layer: 0, assetId }, headers: asAi });

/** Marks the asset good the way a user does: puts it on a layer and exports the effect. */
async function exportIt(a: Made) {
  expect((await useOnLayer(a.effectId, a.id)).statusCode).toBe(201);
  expect((await get(`/api/effects/${a.effectId}/export`)).statusCode).toBe(200);
}
const global = async (assetId: string) => (await t.database.db.select().from(globalAssets).where(eq(globalAssets.sourceAssetId, assetId)))[0];

beforeAll(async () => {
  t = await makeApp({
    aiTokens: [AI_TOKEN],
    globalLibrary: {
      embedder,
      models: ['fal-ai/nano-banana'],
      holdMinutes: 60,
      qualityThreshold: 0.7,
      now: () => clock,
      qualityScore: async (_user, effectId) => {
        scored.push(effectId);
        return judgeScores.get(effectId) ?? null;
      },
    },
  });
  tools = createTools({ db: t.database.db, storage: t.storage, tmpDir: t.dir, media: t.media });
  projectId = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id;
});
afterAll(() => t.close());

describe('consent', () => {
  it('is off by default and shows the terms', async () => {
    const s = (await get('/api/me/library')).json();
    expect(s).toMatchObject({ contribute: false, termsAcceptedAt: null, available: true, note: null, shared: 0, held: 0, removed: 0 });
    expect(s.terms.length).toBeGreaterThan(3);
    expect(s.terms.join(' ')).toMatch(/never shared/);
  });

  it('needs the terms accepted to turn on, then remembers them', async () => {
    const no = await patch('/api/me/library', { contribute: true });
    expect(no.statusCode).toBe(400);
    expect(no.json().error.code).toBe('terms_required');
    expect((await patch('/api/me/library', { contribute: true, acceptTerms: false })).statusCode).toBe(400);
    const yes = await optIn();
    expect(yes.json()).toMatchObject({ contribute: true, termsAcceptedAt: expect.any(String) });
    // off and on again does not ask again
    expect((await patch('/api/me/library', { contribute: false })).json().contribute).toBe(false);
    expect((await patch('/api/me/library', { contribute: true })).json()).toMatchObject({ contribute: true, termsAcceptedAt: expect.any(String) });
  });

  it('rejects unknown fields', async () => {
    expect((await patch('/api/me/library', { contribute: true, admin: true })).statusCode).toBe(400);
  });
});

describe('the quality gate', () => {
  it('shares nothing until the user opts in', async () => {
    await patch('/api/me/library', { contribute: false });
    const a = await makeAsset();
    await exportIt(a);
    minutes(120);
    expect(await t.app.library.tick()).toBe(0);
    expect(await rows()).toEqual([]);
    // it was never shared; keep it out for good so later ticks leave it alone
    await patch(`/api/assets/${a.id}/private`, { private: true });
    await optIn();
  });

  it('does not share an asset nobody judged good', async () => {
    const a = await makeAsset();
    minutes(120);
    await t.app.library.tick();
    expect(await global(a.id)).toBeUndefined();
  });

  it('shares an exported asset only after the hold time, with the prompt kept and the owner hashed', async () => {
    const a = await makeAsset({ prompt: 'a soft round glow on black', description: 'soft round glow, neutral', tags: ['glow', 'round'] });
    await exportIt(a);
    minutes(30);
    await t.app.library.tick();
    expect(await global(a.id)).toBeUndefined();
    minutes(40);
    await t.app.library.tick();
    const g = (await global(a.id))!;
    expect(g).toMatchObject({
      status: 'approved',
      kind: 'texture',
      prompt: 'a soft round glow on black',
      description: 'soft round glow, neutral',
      tags: ['glow', 'round'],
      model: 'fal-ai/nano-banana',
      qualityVia: 'exported',
      embedModel: 'test-clip',
      dim: DIM,
    });
    expect(g.embedding).toHaveLength(DIM);
    expect(g.ownerHash).toMatch(/^[0-9a-f]{32}$/);
    expect(g.ownerHash).not.toContain(t.user.id.slice(0, 8));
    // the library keeps its own copy of the file
    expect(g.storageKey).toMatch(/^library\//);
    expect(await exists(g.storageKey)).toBe(true);
    expect((await get(`/api/library/global/${g.id}/thumb`)).statusCode).toBe(200);
    expect((await get('/api/me/library')).json()).toMatchObject({ shared: 1 });
    const [mine] = (await get('/api/me/library/assets')).json().items;
    expect(mine).toMatchObject({ id: g.id, status: 'approved', prompt: 'a soft round glow on black', reuseCount: 0 });
    // the project's asset list tells the studio which assets are private or shared
    const listed = (await get(`/api/projects/${projectId}/ai-assets`)).json().items as { id: string; shared: boolean; keepPrivate: boolean }[];
    expect(listed.find((x) => x.id === g.sourceAssetId)).toMatchObject({ shared: true, keepPrivate: false });
    // looked at once: nothing more to do
    expect((await t.database.db.select().from(assets).where(eq(assets.id, a.id)))[0]!.libraryOutcome).toBe('shared');
    expect(await t.app.library.tick()).toBe(0);
  });

  it('takes the stamp back when the effect is deleted inside the hold time', async () => {
    const a = await makeAsset();
    await exportIt(a);
    minutes(10);
    expect((await del(`/api/effects/${a.effectId}`)).statusCode).toBe(200);
    minutes(120);
    await t.app.library.tick();
    expect(await global(a.id)).toBeUndefined();
  });

  it('counts an asset good when the judge scores its effect above the threshold, and asks once', async () => {
    const good = await makeAsset();
    const bad = await makeAsset();
    judgeScores.set(good.effectId, 0.85);
    judgeScores.set(bad.effectId, 0.4);
    await useOnLayer(good.effectId, good.id);
    await useOnLayer(bad.effectId, bad.id);
    scored.length = 0;
    await t.app.library.tick(); // no hold time for a judge verdict
    expect((await global(good.id))).toMatchObject({ status: 'approved', qualityVia: 'judge', qualityScore: 0.85 });
    expect(await global(bad.id)).toBeUndefined();
    expect(scored.sort()).toEqual([good.effectId, bad.effectId].sort());
    scored.length = 0;
    await t.app.library.tick();
    expect(scored).toEqual([]);
  });

  it('asks the judge only about assets some effect uses', async () => {
    await makeAsset();
    scored.length = 0;
    await t.app.library.tick();
    expect(scored).toEqual([]);
  });
});

describe('what may be shared', () => {
  it('never shares a model whose licence is not on the list', async () => {
    const a = await makeAsset({ model: 'fal-ai/flux/dev' });
    await exportIt(a);
    minutes(120);
    await t.app.library.tick();
    expect(await global(a.id)).toBeUndefined();
    expect((await t.database.db.select().from(assets).where(eq(assets.id, a.id)))[0]!.libraryOutcome).toBe('blocked');
  });

  it('never shares what was made from a picture the user uploaded', async () => {
    const png = await sharp({ create: { width: 40, height: 40, channels: 3, background: '#c33' } }).png().toBuffer();
    const { asset: upload } = await tools.uploadAsset(t.user, { projectId, fileName: 'mine.png', stream: Readable.from(png) });
    expect(upload.origin).toBe('user');
    const a = await makeAsset({ sourceAssetId: upload.id, model: null });
    await exportIt(a);
    minutes(120);
    await t.app.library.tick();
    expect(await global(a.id)).toBeUndefined();
    // the upload itself has no switch and no way in
    expect((await patch(`/api/assets/${upload.id}/private`, { private: false })).statusCode).toBe(400);
    expect((await rows()).every((r) => r.sourceAssetId !== upload.id)).toBe(true);
  });

  it('shares what was made from an AI picture of an allowed model, and what needs no model', async () => {
    const raw = await makeAsset({ model: 'fal-ai/nano-banana' });
    await t.database.db.update(assets).set({ kind: 'generated' }).where(eq(assets.id, raw.id));
    const fromRaw = await makeAsset({ sourceAssetId: raw.id, model: null });
    const baked = await makeAsset({ model: null, kind: 'flipbook' });
    for (const a of [fromRaw, baked]) await exportIt(a);
    minutes(120);
    await t.app.library.tick();
    expect(await global(fromRaw.id)).toMatchObject({ status: 'approved' });
    expect(await global(baked.id)).toMatchObject({ status: 'approved', kind: 'flipbook' });
  });

  it('refuses a model chain with one model off the list', async () => {
    const raw = await makeAsset({ model: 'fal-ai/flux/dev' });
    await t.database.db.update(assets).set({ kind: 'generated' }).where(eq(assets.id, raw.id));
    const tex = await makeAsset({ sourceAssetId: raw.id, model: null });
    await exportIt(tex);
    minutes(120);
    await t.app.library.tick();
    expect(await global(tex.id)).toBeUndefined();
  });

  it('keeps an asset marked private out, and only the owner can mark it', async () => {
    const a = await makeAsset();
    expect((await patch(`/api/assets/${a.id}/private`, { private: true })).json()).toEqual({ id: a.id, keepPrivate: true });
    await exportIt(a);
    minutes(120);
    await t.app.library.tick();
    expect(await global(a.id)).toBeUndefined();
    const other = await t.otherUser();
    await expect(t.app.library.setKeepPrivate(other, { assetId: a.id, private: false })).rejects.toMatchObject({ status: 404 });
    expect((await patch(`/api/assets/${a.id}/private`, { private: 'yes' })).statusCode).toBe(400);
    expect((await patch(`/api/assets/${a.id}/private`, { private: false })).json().keepPrivate).toBe(false);
  });
});

describe('dedupe', () => {
  it('shares one of two equal pictures', async () => {
    const other = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Q' } })).json().id as string;
    const rgb: [number, number, number] = [11, 22, 233];
    const first = await makeAsset({ rgb });
    const second = await makeAsset({ rgb, project: other });
    await exportIt(first);
    await exportIt(second);
    minutes(120);
    await t.app.library.tick();
    const g = [await global(first.id), await global(second.id)];
    expect(g.filter(Boolean)).toHaveLength(1);
    const dup = [first, second].find((_, i) => !g[i])!;
    expect((await t.database.db.select().from(assets).where(eq(assets.id, dup.id)))[0]!.libraryOutcome).toBe('duplicate');
  });
});

describe('the safety check', () => {
  it('holds a picture the CLIP check sees as a face, with the reason', async () => {
    const a = await makeAsset({ rgb: [255, 0, 0] });
    await exportIt(a);
    minutes(120);
    await t.app.library.tick();
    const g = (await global(a.id))!;
    expect(g.status).toBe('pending');
    expect(g.safety).toMatchObject({ face: true, text: false, logo: false });
    expect((g.safety as { notes: string[] }).notes.join(' ')).toMatch(/face/);
    expect((await get('/api/me/library')).json()).toMatchObject({ held: expect.any(Number) });
  });

  it.each([
    ['text', 'letters spelling a word, glowing', 'text'],
    ['logo', 'a round company logo', 'logo'],
    ['face', 'a smiling face', 'face'],
  ])('holds an asset whose words say %s', async (_name, description, flag) => {
    const a = await makeAsset({ description, tags: ['glow', 'shape'] });
    await exportIt(a);
    minutes(120);
    await t.app.library.tick();
    const g = (await global(a.id))!;
    expect(g.status).toBe('pending');
    expect((g.safety as Record<string, unknown>)[flag]).toBe(true);
  });

  it('lets a clean asset in without review', async () => {
    const a = await makeAsset({ description: 'glowing ring of sparks', tags: ['ring', 'sparks'], prompt: 'a ring of sparks' });
    await exportIt(a);
    minutes(120);
    await t.app.library.tick();
    expect((await global(a.id))!.status).toBe('approved');
  });
});

describe('withdrawing', () => {
  it('lets the owner withdraw one entry: the file, prompt and vector are gone, the original stays private', async () => {
    const a = await makeAsset({ prompt: 'secret prompt words' });
    await exportIt(a);
    minutes(120);
    await t.app.library.tick();
    const g = (await global(a.id))!;
    const keys = [g.storageKey, g.thumbKey];
    const res = await del(`/api/me/library/assets/${g.id}`);
    expect(res.statusCode).toBe(200);
    const after = (await global(a.id))!;
    expect(after).toMatchObject({ status: 'withdrawn', prompt: null, embedding: null, storageKey: null, description: '', tags: [] });
    expect(after.withdrawnAt).not.toBeNull();
    for (const k of keys) expect(await exists(k)).toBe(false);
    expect((await get(`/api/library/global/${g.id}/thumb`)).statusCode).toBe(404);
    // the owner's own asset is still there, and is not offered again
    expect((await get(`/api/assets/${a.id}`)).statusCode).toBe(200);
    const src = (await t.database.db.select().from(assets).where(eq(assets.id, a.id)))[0]!;
    expect(src).toMatchObject({ keepPrivate: true, libraryOutcome: 'withdrawn', deletedAt: null });
    await t.app.library.tick();
    expect((await global(a.id))!.status).toBe('withdrawn');
    expect((await del(`/api/me/library/assets/${g.id}`)).statusCode).toBe(404);
  });

  it('withdraws an entry when its asset is marked private or deleted', async () => {
    const a = await makeAsset();
    const b = await makeAsset();
    for (const x of [a, b]) await exportIt(x);
    minutes(120);
    await t.app.library.tick();
    expect((await global(a.id))!.status).toBe('approved');
    expect((await global(b.id))!.status).toBe('approved');
    await patch(`/api/assets/${a.id}/private`, { private: true });
    expect((await global(a.id))!.status).toBe('withdrawn');
    // an effect that uses it has to let go first
    await t.app.inject({ method: 'DELETE', url: `/api/effects/${b.effectId}` });
    expect((await del(`/api/assets/${b.id}`)).statusCode).toBe(200);
    expect((await global(b.id))!.status).toBe('withdrawn');
  });

  it('only the owner can withdraw, and withdraw all clears everything', async () => {
    const a = await makeAsset();
    await exportIt(a);
    minutes(120);
    await t.app.library.tick();
    const g = (await global(a.id))!;
    const other = await t.otherUser();
    await expect(t.app.library.withdraw(other, { id: g.id })).rejects.toMatchObject({ status: 404 });
    expect(await t.app.library.listMine(other)).toEqual([]);
    const all = (await del('/api/me/library/assets')).json();
    expect(all.withdrawn).toBeGreaterThanOrEqual(1);
    expect((await rows()).filter((r) => r.status === 'approved' || r.status === 'pending')).toEqual([]);
  });

  it('turning sharing off keeps what is shared until it is withdrawn', async () => {
    await optIn();
    const a = await makeAsset();
    await exportIt(a);
    minutes(120);
    await t.app.library.tick();
    await patch('/api/me/library', { contribute: false });
    expect((await global(a.id))!.status).toBe('approved');
    const b = await makeAsset();
    await exportIt(b);
    minutes(120);
    await t.app.library.tick();
    expect(await global(b.id)).toBeUndefined();
    await optIn();
  });
});

describe('the admin review', () => {
  let heldId: string;

  it('lists held entries first, with the owner as a hash only', async () => {
    const a = await makeAsset({ description: 'a round company logo' });
    await exportIt(a);
    minutes(120);
    await t.app.library.tick();
    heldId = (await global(a.id))!.id;
    const items = (await get('/api/admin/library')).json().items as { id: string; status: string; ownerHash: string; safety: { logo: boolean } }[];
    expect(items[0]).toMatchObject({ id: heldId, status: 'pending', safety: { logo: true } });
    expect(items[0]!.ownerHash).toMatch(/^[0-9a-f]{32}$/);
    expect((await get('/api/admin/library?status=pending')).json().items.every((i: { status: string }) => i.status === 'pending')).toBe(true);
  });

  it('is for admins only', async () => {
    const other = await t.otherUser();
    await expect(t.app.library.adminList(other)).rejects.toMatchObject({ status: 403 });
    await expect(t.app.library.adminReview(other, { id: heldId, action: 'approve' })).rejects.toMatchObject({ status: 403 });
  });

  it('keeps a held entry from everyone but the owner and admins, and shows it once approved', async () => {
    const other = await t.otherUser();
    await expect(t.app.library.thumb(other, { id: heldId })).rejects.toMatchObject({ status: 404 });
    expect((await get(`/api/library/global/${heldId}/thumb`)).statusCode).toBe(200); // the owner (who is an admin here)
    const res = await patch(`/api/admin/library/${heldId}`, { action: 'approve' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ id: heldId, status: 'approved' });
    expect((await t.database.db.select().from(globalAssets).where(eq(globalAssets.id, heldId)))[0]!.reviewedBy).toMatch(/^[0-9a-f]{32}$/);
    expect((await t.app.library.thumb(other, { id: heldId })).length).toBeGreaterThan(0);
  });

  it('removes an entry: the file and vector are deleted and it is not offered again', async () => {
    const a = await makeAsset({ description: 'another round company logo' });
    await exportIt(a);
    minutes(120);
    await t.app.library.tick();
    const g = (await global(a.id))!;
    const res = await patch(`/api/admin/library/${g.id}`, { action: 'remove' });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('removed');
    const after = (await global(a.id))!;
    expect(after).toMatchObject({ status: 'removed', embedding: null, storageKey: null, prompt: null });
    expect(await exists(g.storageKey)).toBe(false);
    expect((await patch(`/api/admin/library/${g.id}`, { action: 'approve' })).statusCode).toBe(409);
    expect((await t.database.db.select().from(assets).where(eq(assets.id, a.id)))[0]!.libraryOutcome).toBe('blocked');
    expect((await get('/api/me/library')).json().removed).toBeGreaterThanOrEqual(1);
    expect((await patch(`/api/admin/library/${g.id}`, { action: 'delete' })).statusCode).toBe(400);
    expect((await patch('/api/admin/library/not-an-id', { action: 'remove' })).statusCode).toBe(404);
  });
});

describe('servers that cannot share', () => {
  it('says why and shares nothing without CLIP', async () => {
    const plain = await makeApp({ globalLibrary: { embedder: { ...embedder, describe: async () => ({ name: 'basic-v1', dim: 5, text: false, available: true, note: 'measured features' }) } } });
    try {
      const s = (await plain.app.inject({ url: '/api/me/library' })).json();
      expect(s).toMatchObject({ available: false });
      expect(s.note).toMatch(/CLIP/);
      expect(await plain.app.library.tick()).toBe(0);
    } finally {
      await plain.close();
    }
    const none = await makeApp({ globalLibrary: { embedder: null } });
    try {
      expect((await none.app.inject({ url: '/api/me/library' })).json().note).toMatch(/off/);
    } finally {
      await none.close();
    }
  });
});

describe('getting CLIP by itself', () => {
  it('downloads CLIP once sharing is switched on, and shares when it is there', async () => {
    let clip = false;
    let fetched = 0;
    let finish: () => void = () => undefined;
    const gate = new Promise<void>((r) => (finish = r));
    const fetching = await makeApp({
      globalLibrary: {
        embedder: {
          ...embedder,
          describe: async () =>
            clip ? embedder.describe() : { name: 'basic-v1', dim: 5, text: false, available: true, note: 'measured features; CLIP is off: the model files are not in x' },
          fetchModel: async () => {
            fetched += 1;
            await gate;
            clip = true;
          },
        },
      },
    });
    try {
      const before = (await fetching.app.inject({ url: '/api/me/library' })).json();
      // nobody shares yet: nothing is downloaded
      expect(before).toMatchObject({ available: false, preparing: false });
      expect(fetched).toBe(0);
      const on = (await fetching.app.inject({ method: 'PATCH', url: '/api/me/library', payload: { contribute: true, acceptTerms: true } })).json();
      expect(on).toMatchObject({ contribute: true, available: false, preparing: true });
      expect(on.note).toMatch(/Setting up sharing/);
      // asked again while it downloads: one download only
      await fetching.app.inject({ url: '/api/me/library' });
      expect(fetched).toBe(1);
      finish();
      await new Promise((r) => setTimeout(r, 10));
      expect((await fetching.app.inject({ url: '/api/me/library' })).json()).toMatchObject({ available: true, preparing: false, note: null });
    } finally {
      await fetching.close();
    }
  });

  it('says so when the download fails, and the tick tries again later', async () => {
    const failing = await makeApp({
      globalLibrary: {
        embedder: {
          ...embedder,
          describe: async () => ({ name: 'basic-v1', dim: 5, text: false, available: true, note: 'measured features' }),
          fetchModel: async () => {
            throw new Error('huggingface.co could not be reached');
          },
        },
      },
    });
    try {
      await failing.app.inject({ method: 'PATCH', url: '/api/me/library', payload: { contribute: true, acceptTerms: true } });
      await new Promise((r) => setTimeout(r, 10));
      const s = (await failing.app.inject({ url: '/api/me/library' })).json();
      expect(s).toMatchObject({ available: false, preparing: false });
      expect(s.note).toMatch(/download failed \(huggingface.co could not be reached\)/);
      expect(await failing.app.library.tick()).toBe(0);
    } finally {
      await failing.close();
    }
  });
});

describe('references and other people\'s files', () => {
  it('shows nobody else\'s library items and no raw rows', async () => {
    const other = await t.otherUser();
    expect(await t.app.library.listMine(other)).toEqual([]);
    const live = (await rows()).filter((r) => r.status === 'approved');
    expect(live.length).toBeGreaterThan(0);
    for (const r of live) {
      const own = await t.database.db.select().from(assets).where(and(eq(assets.id, r.sourceAssetId), eq(assets.origin, 'ai')));
      expect(own).toHaveLength(1);
    }
  });
});
