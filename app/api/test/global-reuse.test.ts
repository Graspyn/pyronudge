import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assets, globalAssets, librarySavings } from '../src/db/schema';
import { createCatalogue } from '../src/models';
import { createStandInProvider } from '../src/models/standin';
import type { Pipeline } from '../src/pipeline';
import { createTools } from '../src/tools';
import { createTestClip, mix } from './clip-test';
import { AI_TOKEN, asAi, effectsDir, makeApp, type TestApp } from './helpers';

// The global library, reading side: a close match stands in for a new paid picture, find_assets and view_asset see
// shared entries, use_shared_asset copies one into a project, and the savings are booked.

const pipeline: Pipeline = {
  texturePrompt: async (text, kind) => ({ prompt: `TEX(${kind}) ${text}`, image_size: 'square_hd' }),
  flipbookPrompt: async (_kind, _mode, o) => ({ prompt: `FB ${o.story}` }),
  async texture(input, output, o) {
    await writeFile(output, await sharp(input).resize(32, 32).greyscale().ensureAlpha().png().toBuffer());
    return { kind: o.kind, bg: 'black', vlo: 0.42, vhi: 1, width: 32, height: 32 };
  },
  async flipbook(input, outDir, o) {
    const sheet = await sharp(input).resize(128, 128).png().toBuffer();
    await mkdir(outDir, { recursive: true });
    await writeFile(join(outDir, 'flipbook.png'), sheet);
    await writeFile(join(outDir, 'flipbook_preview.webp'), await sharp(sheet).resize(32, 32).webp().toBuffer());
    return { name: 'flipbook', sheet: 'flipbook.png', preview: 'flipbook_preview.webp', kind: o.kind, mode: o.mode, seed: o.seed, grid: [2, 2], cells: 4, cell_px: 64 } as never;
  },
  async bake3d() {
    throw new Error('not used');
  },
};

const clip = createTestClip();
let clock = Date.parse('2026-11-22T10:00:00Z');
let t: TestApp;
let tools: ReturnType<typeof createTools>;
let projectA: string;
let projectB: string;
let effectA: string;
let effectB: string;
let sourceId: string;
let entryId: string;
let entryVec: number[];

const SLASH = { description: 'thick crescent slash, hard edge, fades at the tail', tags: ['slash', 'arc'] };
const post = (url: string, payload: object) => t.app.inject({ method: 'POST', url, payload, headers: asAi });
const get = (url: string, headers: Record<string, string> = asAi) => t.app.inject({ url, headers });
const pictures = async () => (await t.database.db.select().from(assets).where(eq(assets.kind, 'generated'))).length;
const spent = async () => (await get('/api/generation/budget', {})).json().spentUsd as number;
// the library remembers the vector of a query text, so every request words its description a little differently
let seq = 0;
const info = () => ({ description: `${SLASH.description} (${++seq})`, tags: SLASH.tags });
const makeTexture = (projectId: string, effectId: string, o: Record<string, unknown> = {}) =>
  post(`/api/internal/projects/${projectId}/textures`, { ...info(), prompt: 'one crescent slash', kind: 'strip', effectId, ...o });

const effect = async (project: string, name: string) => {
  const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
  return (await t.app.inject({ method: 'POST', url: `/api/projects/${project}/effects`, payload: { name, graph } })).json().effect.id as string;
};

beforeAll(async () => {
  t = await makeApp({
    aiTokens: [AI_TOKEN],
    pipeline,
    catalogue: createCatalogue([createStandInProvider()]),
    generationLimitUsd: 20,
    globalLibrary: { embedder: clip, models: ['fal-ai/nano-banana'], holdMinutes: 60, reuseSimilarity: 0.28, now: () => clock },
  });
  tools = createTools({
    db: t.database.db, storage: t.storage, tmpDir: join(t.dir, 'tmp'), media: t.media, pipeline,
    catalogue: createCatalogue([createStandInProvider()]), generationLimitUsd: 20,
    libraryOptions: { embedder: clip, models: ['fal-ai/nano-banana'], reuseSimilarity: 0.28 },
  });
  projectA = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'A' } })).json().id;
  projectB = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'B' } })).json().id;
  effectA = await effect(projectA, 'Sword slash');
  effectB = await effect(projectB, 'Axe swing');
  await t.app.inject({ method: 'PATCH', url: '/api/me/library', payload: { contribute: true, acceptTerms: true } });
});
afterAll(() => t.close());

describe('before anything is shared', () => {
  it('makes a new picture (and pays for it) when the library has nothing', async () => {
    const before = await pictures();
    const r = await makeTexture(projectA, effectA);
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().reuse).toBeUndefined();
    expect(r.json().costAmount ?? 0).toBe(0); // the texture; its picture carries the cost
    expect(await pictures()).toBe(before + 1);
    sourceId = r.json().id;
  });

  it('shares it once it is kept (exported) and the hold time has passed', async () => {
    expect((await post(`/api/internal/effects/${effectA}/layer-texture`, { layer: 0, assetId: sourceId })).statusCode).toBe(201);
    expect((await get(`/api/effects/${effectA}/export`, {})).statusCode).toBe(200);
    clock += 61 * 60_000;
    await t.app.library.tick();
    const [g] = await t.database.db.select().from(globalAssets).where(eq(globalAssets.sourceAssetId, sourceId));
    expect(g).toMatchObject({ status: 'approved', model: 'fal-ai/nano-banana' });
    entryId = g!.id;
    entryVec = g!.embedding!;
    // the words of the request point at this picture
    clip.aliases.set('crescent', entryVec);
  });
});

describe('make_texture and make_flipbook reuse a close match', () => {
  it('copies the entry instead of paying for a picture, and says so and what it saved', async () => {
    const pics = await pictures();
    const before = await spent();
    const r = await makeTexture(projectB, effectB);
    expect(r.statusCode, r.body).toBe(201);
    const a = r.json();
    expect(a.reuse).toMatchObject({ reused: true, globalAssetId: entryId, similarity: expect.any(Number) });
    expect(a.reuse.similarity).toBeGreaterThan(0.99);
    expect(a.reuse.savedUsd).toBeCloseTo(0.0398, 3);
    expect(a.reuse.message).toMatch(/^Reused a texture from the shared library/);
    expect(a.reuse.message).toMatch(/saved about \$0\.040/);
    // an asset of project B for effect B, the AI's, with no cost, and never offered back
    expect(a).toMatchObject({
      kind: 'texture', origin: 'ai', projectId: projectB, effectId: effectB, model: null, costAmount: null,
      description: expect.stringContaining('thick crescent slash'), tags: SLASH.tags,
      madeFrom: { tool: 'global_library', kind: 'strip', globalAssetId: entryId },
    });
    expect(a.madeFrom.similarity).toBeGreaterThan(0.99);
    // no picture was generated and nothing was spent
    expect(await pictures()).toBe(pics);
    expect(await spent()).toBeCloseTo(before, 6);
    // the books
    const [row] = await t.database.db.select().from(librarySavings).where(eq(librarySavings.assetId, a.id));
    expect(row).toMatchObject({ globalAssetId: entryId, projectId: projectB, effectId: effectB, via: 'make_texture' });
    expect(row!.savedUsd).toBeCloseTo(0.0398, 3);
    expect((await t.database.db.select().from(globalAssets).where(eq(globalAssets.id, entryId)))[0]!.reuseCount).toBe(1);
  });

  it('puts the copy on a layer like any asset of the project', async () => {
    const [copy] = await t.database.db.select().from(assets).where(and(eq(assets.projectId, projectB), eq(assets.origin, 'ai'), eq(assets.kind, 'texture')));
    expect((await post(`/api/internal/effects/${effectB}/layer-texture`, { layer: 0, assetId: copy!.id })).statusCode).toBe(201);
  });

  it('a copy is never shared again', async () => {
    const [copy] = await t.database.db.select().from(assets).where(and(eq(assets.projectId, projectB), eq(assets.origin, 'ai')));
    await get(`/api/effects/${effectB}/export`, {});
    clock += 61 * 60_000;
    await t.app.library.tick();
    expect((await t.database.db.select().from(globalAssets).where(eq(globalAssets.sourceAssetId, copy!.id)))).toEqual([]);
    expect((await t.database.db.select().from(assets).where(eq(assets.id, copy!.id)))[0]!.libraryOutcome).toBe('blocked');
  });

  it('makes a new picture when fresh is asked for, when the kind differs, or when nothing is close', async () => {
    const pics = await pictures();
    const fresh = await makeTexture(projectB, effectB, { fresh: true, prompt: 'one crescent slash, again' });
    expect(fresh.statusCode, fresh.body).toBe(201);
    expect(fresh.json().reuse).toBeUndefined();
    expect(await pictures()).toBe(pics + 1);
    // a different texture kind does not fit an entry made as "strip"
    const glow = await makeTexture(projectB, effectB, { kind: 'glow', prompt: 'a crescent glow' });
    expect(glow.json().reuse).toBeUndefined();
    // words that point at nothing
    const other = await makeTexture(projectB, effectB, { description: 'a swirling vortex of mist', tags: ['mist', 'swirl'], prompt: 'mist swirl' });
    expect(other.json().reuse).toBeUndefined();
    expect(await pictures()).toBe(pics + 3);
  });

  it('uses the threshold: a partial match below it is not reused, above it is', async () => {
    clip.aliases.set('crescent', mix(entryVec, 0.2));
    const pics = await pictures();
    const below = await makeTexture(projectB, effectB, { prompt: 'a different crescent prompt' });
    expect(below.json().reuse).toBeUndefined();
    expect(await pictures()).toBe(pics + 1);
    clip.aliases.set('crescent', mix(entryVec, 0.5));
    const above = await makeTexture(projectB, effectB, { prompt: 'another crescent prompt' });
    expect(above.json().reuse).toMatchObject({ reused: true, similarity: expect.closeTo(0.5, 2) });
    expect(await pictures()).toBe(pics + 1);
    clip.aliases.set('crescent', entryVec);
  });

  it('never reuses a held, removed or withdrawn entry', async () => {
    const pics = await pictures();
    for (const status of ['pending', 'removed'] as const) {
      await t.database.db.update(globalAssets).set({ status }).where(eq(globalAssets.id, entryId));
      const r = await makeTexture(projectB, effectB, { prompt: `crescent while ${status}` });
      expect(r.json().reuse, status).toBeUndefined();
    }
    expect(await pictures()).toBe(pics + 2);
    await t.database.db.update(globalAssets).set({ status: 'approved' }).where(eq(globalAssets.id, entryId));
  });

  it('carries on and generates when the embedder fails', async () => {
    clip.broken = true;
    const pics = await pictures();
    const r = await makeTexture(projectB, effectB, { prompt: 'crescent with a broken embedder' });
    clip.broken = false;
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().reuse).toBeUndefined();
    expect(await pictures()).toBe(pics + 1);
  });

  it('does not look in the library for a texture made from a stored picture', async () => {
    const [raw] = await t.database.db.select().from(assets).where(eq(assets.kind, 'generated'));
    const calls = clip.calls;
    const r = await post(`/api/internal/projects/${raw!.projectId}/textures`, { ...SLASH, sourceAssetId: raw!.id, kind: 'strip', effectId: raw!.projectId === projectA ? effectA : effectB });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().reuse).toBeUndefined();
    expect(clip.calls).toBe(calls);
  });

  it('reuses a flipbook of the same kind from a prompt', async () => {
    const info = { description: 'a round puff of smoke rising slowly', tags: ['smoke', 'puff'] };
    const info2 = { description: 'a round smoke puff, rising and spreading', tags: ['smoke', 'puff'] };
    const made = await post(`/api/internal/projects/${projectA}/flipbooks`, { ...info, prompt: 'a puff of smoke', kind: 'puff', effectId: effectA });
    expect(made.statusCode, made.body).toBe(201);
    const fbId = made.json().id as string;
    expect(made.json().reuse).toBeUndefined();
    await post(`/api/internal/effects/${effectA}/layer-texture`, { layer: 0, assetId: fbId });
    await get(`/api/effects/${effectA}/export`, {});
    clock += 61 * 60_000;
    await t.app.library.tick();
    const [g] = await t.database.db.select().from(globalAssets).where(eq(globalAssets.sourceAssetId, fbId));
    expect(g).toMatchObject({ status: 'approved', kind: 'flipbook' });
    clip.aliases.set('smoke', g!.embedding!);
    const pics = await pictures();
    const again = await post(`/api/internal/projects/${projectB}/flipbooks`, { ...info2, prompt: 'smoke rising', kind: 'puff', effectId: effectB });
    expect(again.statusCode, again.body).toBe(201);
    expect(again.json()).toMatchObject({ kind: 'flipbook', reuse: { reused: true, globalAssetId: g!.id }, texture: expect.stringMatching(/^asset:/) });
    expect(again.json().meta.flipbook).toMatchObject({ grid: [2, 2], frames: 4 });
    expect(await pictures()).toBe(pics);
    // another flipbook kind does not fit
    const burst = await post(`/api/internal/projects/${projectB}/flipbooks`, { ...info2, description: 'a smoke burst, sharp', prompt: 'smoke burst', kind: 'burst', effectId: effectB });
    expect(burst.json().reuse).toBeUndefined();
  });
});

describe('another user', () => {
  it('reuses what the first one shared and pays nothing', async () => {
    const other = await t.otherUser();
    const project = await tools.createProject(other, { name: 'Other' });
    const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
    const { effect: e } = await tools.createEffect(other, { projectId: project.id, name: 'Theirs', graph });
    const pics = await pictures();
    const made = await tools.makeTexture(other, { projectId: project.id, effectId: e.id, prompt: 'a crescent slash for me', kind: 'strip', ...info() });
    expect(made.reuse).toMatchObject({ reused: true, globalAssetId: entryId });
    expect(await pictures()).toBe(pics);
    expect(await tools.libraryReuse.savingsOf(other)).toMatchObject({ reuses: 1 });
    expect((await tools.libraryReuse.savingsOf(other)).savedUsd).toBeCloseTo(0.0398, 3);
    // the copy is theirs: another user cannot read it
    const [copy] = await t.database.db.select().from(assets).where(eq(assets.id, made.id));
    expect(copy!.ownerId).toBe(other.id);
    expect(copy!.projectId).toBe(project.id);
  });
});

describe('find_assets and view_asset', () => {
  it('lists shared entries after the project\'s own, matched by meaning, free and without a texture name', async () => {
    const found = (await get(`/api/internal/projects/${projectB}/assets/find?query=crescent&source=global`)).json().items as {
      id: string; global?: boolean; texture: string | null; similarity?: number; description: string; kind: string; thumb: string | null;
    }[];
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ id: `global:${entryId}`, global: true, texture: null, kind: 'texture', description: expect.stringContaining('thick crescent slash') });
    expect(found[0]!.similarity).toBeGreaterThan(0.99);
    expect(found[0]!.thumb).toBe(`/api/library/global/${entryId}/thumb`);
    // "all" has the project's assets first, then the shared ones
    const all = (await get(`/api/internal/projects/${projectB}/assets/find?query=crescent`)).json().items as { id: string; global?: boolean }[];
    expect(all.at(-1)).toMatchObject({ id: `global:${entryId}`, global: true });
    expect(all.slice(0, -1).every((x) => !x.global)).toBe(true);
    // the studio's project list never shows them
    const mine = (await get(`/api/projects/${projectB}/ai-assets?query=crescent`, {})).json().items as { global?: boolean }[];
    expect(mine.every((x) => !x.global)).toBe(true);
    // without words there is nothing to match, and no sounds are shared
    expect((await get(`/api/internal/projects/${projectB}/assets/find?source=global`)).json().items).toEqual([]);
    expect((await get(`/api/internal/projects/${projectB}/assets/find?query=crescent&source=global&kind=sound`)).json().items).toEqual([]);
    expect((await get(`/api/internal/projects/${projectB}/assets/find?query=crescent&source=global&kind=flipbook`)).json().items).toEqual([]);
    expect((await get(`/api/internal/projects/${projectB}/assets/find?query=unrelated%20words&source=global`)).json().items).toEqual([]);
  });

  it('shows a shared entry as a picture, and 404 for an unknown or held one', async () => {
    const seen = await get(`/api/internal/assets/global:${entryId}/view`);
    expect(seen.statusCode, seen.body).toBe(200);
    expect(seen.headers['content-type']).toBe('image/png');
    expect((await get(`/api/internal/assets/global:${'0'.repeat(8)}-0000-7000-8000-000000000000/view`)).statusCode).toBe(404);
    await t.database.db.update(globalAssets).set({ status: 'pending' }).where(eq(globalAssets.id, entryId));
    expect((await get(`/api/internal/assets/global:${entryId}/view`)).statusCode).toBe(404);
    expect((await get(`/api/internal/projects/${projectB}/assets/find?query=crescent&source=global`)).json().items).toEqual([]);
    await t.database.db.update(globalAssets).set({ status: 'approved' }).where(eq(globalAssets.id, entryId));
  });
});

describe('use_shared_asset', () => {
  it('copies an entry into the project for an effect and books the saving once', async () => {
    const project = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'C' } })).json().id as string;
    const eff = await effect(project, 'Third');
    const first = await post(`/api/internal/projects/${project}/shared-assets`, { globalId: `global:${entryId}`, effectId: eff });
    expect(first.statusCode, first.body).toBe(201);
    const { asset, reuse } = first.json();
    expect(asset).toMatchObject({ kind: 'texture', origin: 'ai', projectId: project, effectId: eff, madeFrom: { tool: 'global_library', globalAssetId: entryId } });
    expect(reuse).toMatchObject({ reused: true, globalAssetId: entryId });
    expect(reuse.savedUsd).toBeCloseTo(0.0398, 3);
    expect((await post(`/api/internal/effects/${eff}/layer-texture`, { layer: 0, assetId: asset.id })).statusCode).toBe(201);
    const rows = async () => t.database.db.select().from(librarySavings).where(eq(librarySavings.projectId, project));
    expect(await rows()).toHaveLength(1);
    // the same entry again: the same asset, nothing more saved
    const again = await post(`/api/internal/projects/${project}/shared-assets`, { globalId: `global:${entryId}`, effectId: eff });
    expect(again.json().asset.id).toBe(asset.id);
    expect(again.json().reuse.savedUsd).toBe(0);
    expect(await rows()).toHaveLength(1);
  });

  it('refuses a plain id, an unknown entry, another user\'s project, and callers that are not the AI', async () => {
    const url = `/api/internal/projects/${projectB}/shared-assets`;
    expect((await post(url, { globalId: entryId })).statusCode).toBe(404);
    expect((await post(url, { globalId: `global:${'0'.repeat(8)}-0000-7000-8000-000000000000` })).statusCode).toBe(404);
    expect((await post(url, { globalId: `global:${entryId}`, extra: 1 })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'POST', url, payload: { globalId: `global:${entryId}` } })).statusCode).toBe(403);
    const other = await t.otherUser();
    await expect(tools.useSharedAsset(other, { projectId: projectB, globalId: `global:${entryId}` })).rejects.toMatchObject({ status: 404 });
  });
});

describe('savings', () => {
  it('adds up per user and for everyone, with counts only', async () => {
    const mine = (await t.app.inject({ url: '/api/me/library/savings' })).json();
    const rows = await t.database.db.select().from(librarySavings);
    const dev = rows.filter((r) => r.userId === t.user.id);
    expect(mine.reuses).toBe(dev.length);
    expect(mine.savedUsd).toBeCloseTo(dev.reduce((s, r) => s + r.savedUsd, 0), 4);
    const stats = (await t.app.inject({ url: '/api/library/stats' })).json();
    expect(stats.reuses).toBe(rows.length);
    expect(stats.savedUsd).toBeCloseTo(rows.reduce((s, r) => s + r.savedUsd, 0), 4);
    expect(stats).toMatchObject({ entries: 2, contributors: 1 });
    expect(Object.keys(stats).sort()).toEqual(['contributors', 'entries', 'reuses', 'savedUsd']);
    expect(stats.reuses).toBeGreaterThanOrEqual(4);
  });

  it('a withdrawn entry stays in the books but is gone from reuse', async () => {
    const before = (await t.app.inject({ url: '/api/library/stats' })).json();
    await t.app.inject({ method: 'DELETE', url: `/api/me/library/assets/${entryId}` });
    const after = (await t.app.inject({ url: '/api/library/stats' })).json();
    expect(after.reuses).toBe(before.reuses);
    expect(after.entries).toBe(before.entries - 1);
    const pics = await pictures();
    const r = await makeTexture(projectB, effectB, { prompt: 'crescent after withdrawal' });
    expect(r.json().reuse).toBeUndefined();
    expect(await pictures()).toBe(pics + 1);
  });
});
