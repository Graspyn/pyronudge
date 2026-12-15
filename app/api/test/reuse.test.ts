import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assetUses, assets } from '../src/db/schema';
import { createCatalogue } from '../src/models';
import { createStandInProvider } from '../src/models/standin';
import type { Pipeline } from '../src/pipeline';
import { createTools } from '../src/tools';
import { AI_TOKEN, asAi, effectsDir, makeApp, type TestApp } from './helpers';

// Spec 24: what the AI made for one effect is found and used again for another effect of the same project.

const png = (w: number, h: number, grey = 200) =>
  sharp({ create: { width: w, height: h, channels: 4, background: { r: grey, g: grey, b: grey, alpha: 1 } } }).png().toBuffer();

const pipeline: Pipeline = {
  texturePrompt: async (text, kind) => ({ prompt: `TEX(${kind}) ${text}`, image_size: 'square_hd' }),
  flipbookPrompt: async (_kind, _mode, o) => ({ prompt: `FB ${o.story}` }),
  async texture(input, output, o) {
    await writeFile(output, await sharp(input).resize(32, 32).greyscale().ensureAlpha().png().toBuffer());
    return { kind: o.kind, bg: 'black', vlo: 0.42, vhi: 1, width: 32, height: 32 };
  },
  async flipbook() {
    throw new Error('not used');
  },
  async bake3d(outDir, o) {
    // 8 x 8 cells of 16 px, every cell a different grey, so a contact sheet can be checked
    const cells = Array.from({ length: 64 }, (_, i) => ({
      input: { create: { width: 16, height: 16, channels: 4 as const, background: { r: i * 3, g: 0, b: 0, alpha: 1 } } },
      left: (i % 8) * 16,
      top: Math.floor(i / 8) * 16,
    }));
    const composite = await Promise.all(cells.map(async (c) => ({ input: await sharp(c.input).png().toBuffer(), left: c.left, top: c.top })));
    await sharp({ create: { width: 128, height: 128, channels: 4, background: '#000' } }).composite(composite).png().toFile(join(outDir, 'flipbook.png'));
    await writeFile(join(outDir, 'flipbook_preview.webp'), await sharp(await png(16, 16, 9)).webp().toBuffer());
    return { kind: o.kind, seed: o.seed, frames: 64, grid: 8, cell: 16, anchor: 'center', ground: false, params: { lumps: 9 }, seconds: 0.1 };
  },
};

const SLASH = {
  prompt: 'one crescent slash, hard edge',
  kind: 'strip',
  description: 'thick crescent slash, hard edge, fades at the tail',
  tags: ['Slash', 'arc', 'crescent', 'hard-edge', 'arc'],
};

let t: TestApp;
let projectId: string;
let effectA: string;
let effectB: string;
const post = (url: string, payload: object) => t.app.inject({ method: 'POST', url, payload, headers: asAi });
const get = (url: string, headers: Record<string, string> = asAi) => t.app.inject({ url, headers });
const found = async (qs: string) => ((await get(`/api/internal/projects/${projectId}/assets/find${qs}`)).json().items ?? []) as { id: string; useCount: number }[];

beforeAll(async () => {
  t = await makeApp({ pipeline, catalogue: createCatalogue([createStandInProvider()]), generationLimitUsd: 20, aiTokens: [AI_TOKEN] });
  projectId = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id;
  const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
  const make = async (name: string) =>
    (await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name, graph } })).json().effect.id as string;
  effectA = await make('Sword slash');
  effectB = await make('Axe swing');
});
afterAll(() => t.close());

describe('reusable AI assets', () => {
  let textureId: string;

  it('asks for a description and 2 to 8 tags on every make tool', async () => {
    const url = `/api/internal/projects/${projectId}/textures`;
    const bad = [
      { prompt: 'a slash', kind: 'strip' },
      { prompt: 'a slash', kind: 'strip', description: 'a slash', tags: ['slash'] },
      { prompt: 'a slash', kind: 'strip', description: 'a slash', tags: ['a', 'a'] },
      { prompt: 'a slash', kind: 'strip', description: 'a slash', tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] },
      { prompt: 'a slash', kind: 'strip', description: '', tags: ['a', 'b'] },
    ];
    for (const payload of bad) expect((await post(url, payload)).statusCode, JSON.stringify(payload)).toBe(400);
    expect((await post(`/api/internal/projects/${projectId}/flipbooks`, { source: 'render3d', kind: 'puff' })).statusCode).toBe(400);
    expect((await post(`/api/internal/projects/${projectId}/sounds`, { prompt: 'a crack' })).statusCode).toBe(400);
  });

  it('makes a texture for effect A and stores description, lower-case tags and how it was made', async () => {
    const r = await post(`/api/internal/projects/${projectId}/textures`, { ...SLASH, effectId: effectA });
    expect(r.statusCode, r.body).toBe(201);
    const a = r.json();
    textureId = a.id;
    expect(a).toMatchObject({
      kind: 'texture',
      origin: 'ai',
      effectId: effectA,
      description: 'thick crescent slash, hard edge, fades at the tail',
      tags: ['slash', 'arc', 'crescent', 'hard-edge'],
      madeFrom: { tool: 'make_texture', kind: 'strip', prompt: 'one crescent slash, hard edge', model: expect.any(String) },
    });
  });

  it('finds it from effect B by a word of the description, a word beginning, a tag, and the prompt', async () => {
    for (const qs of ['?query=crescent', '?query=fades%20tail', '?query=cresc', '?tags=slash,arc', '?query=jagged,crescent&kind=texture', '?query=hard-edge']) {
      expect((await found(qs)).map((x) => x.id), qs).toEqual([textureId]);
    }
    for (const qs of ['?query=explosion', '?tags=slash,fire', '?kind=flipbook', '?kind=sound']) {
      expect(await found(qs), qs).toEqual([]);
    }
    const [one] = (await get(`/api/internal/projects/${projectId}/assets/find?query=slash`)).json().items;
    expect(one).toMatchObject({
      id: textureId,
      texture: `asset:${textureId}`,
      kind: 'texture',
      useCount: 0,
      effectId: effectA,
      thumb: `/api/assets/${textureId}/thumb`,
      tags: ['slash', 'arc', 'crescent', 'hard-edge'],
    });
    // the raw picture behind the texture is not an asset to reuse
    expect((await found('')).every((x) => x.id === textureId)).toBe(true);
    // the studio reads the same list as the user
    const mine = await get(`/api/projects/${projectId}/ai-assets?query=crescent&limit=5`, {});
    expect(mine.statusCode).toBe(200);
    expect(mine.json().items.map((x: { id: string }) => x.id)).toEqual([textureId]);
    // newest first, limited
    const fb = await post(`/api/internal/projects/${projectId}/flipbooks`, { source: 'render3d', kind: 'puff', effectId: effectA, description: 'grey smoke puff, soft', tags: ['smoke', 'puff'] });
    expect(fb.statusCode, fb.body).toBe(201);
    expect((await found('')).map((x) => x.id)).toEqual([fb.json().id, textureId]);
    expect((await found('?limit=1')).map((x) => x.id)).toEqual([fb.json().id]);
    expect(fb.json().madeFrom).toMatchObject({ tool: 'make_flipbook', source: 'render3d', kind: 'puff', model: 'blender-bake3d', seed: 1 });
  });

  it('records the uses when a layer of B and of A points at the asset', async () => {
    const onB = await post(`/api/internal/effects/${effectB}/layer-texture`, { layer: 0, assetId: textureId });
    expect(onB.statusCode, onB.body).toBe(201);
    let rows = await t.database.db.select().from(assetUses).where(eq(assetUses.assetId, textureId));
    expect(rows.map((r) => r.effectId)).toEqual([effectB]);
    expect((await found('?query=slash'))[0]!.useCount).toBe(1);

    const onA = await post(`/api/internal/effects/${effectA}/layer-texture`, { layer: 0, assetId: textureId });
    expect(onA.statusCode).toBe(201);
    rows = await t.database.db.select().from(assetUses).where(eq(assetUses.assetId, textureId));
    expect(rows.map((r) => r.effectId).sort()).toEqual([effectA, effectB].sort());
    expect((await found('?query=slash'))[0]!.useCount).toBe(2);
    // listEffectAssets keeps its meaning and gains the new fields
    const mine = (await t.app.inject({ url: `/api/effects/${effectB}/assets` })).json();
    expect(mine.assets).toEqual([expect.objectContaining({ id: textureId, useCount: 2, description: expect.any(String), tags: expect.any(Array), madeFrom: expect.any(Object) })]);
    expect(mine.usedBy).toEqual({ [textureId]: [0] });
  });

  it('keeps the asset when the effect it was made for is deleted, and refuses to delete it while B uses it', async () => {
    expect((await t.app.inject({ method: 'DELETE', url: `/api/effects/${effectA}` })).statusCode).toBe(200);
    expect((await t.app.inject({ url: `/api/assets/${textureId}` })).statusCode).toBe(200);
    expect((await found('?query=slash'))[0]).toMatchObject({ id: textureId, useCount: 1 });
    const refused = await t.app.inject({ method: 'DELETE', url: `/api/assets/${textureId}` });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error).toMatchObject({ code: 'asset_in_use', details: ['Axe swing'] });
    expect(refused.json().error.message).toContain('"Axe swing"');
    expect((await t.app.inject({ url: `/api/assets/${textureId}` })).statusCode).toBe(200);
  });

  it('lets the asset go once no effect uses it any more', async () => {
    const off = await t.app.inject({
      method: 'POST',
      url: `/api/effects/${effectB}/edits`,
      payload: { edits: [{ op: 'set', layer: 0, param: 'textures', value: null }] },
    });
    expect(off.statusCode, off.body).toBe(201);
    expect((await found('?query=slash'))[0]!.useCount).toBe(0);
    expect((await t.app.inject({ method: 'DELETE', url: `/api/assets/${textureId}` })).statusCode).toBe(200);
    expect(await found('?query=slash')).toEqual([]);
  });

  it('shows a texture as a picture and a flipbook as a contact sheet of 8 frames; sounds have no picture', async () => {
    const [fb] = await found('?kind=flipbook');
    const sheet = await get(`/api/internal/assets/${fb!.id}/view`);
    expect(sheet.statusCode).toBe(200);
    expect(sheet.headers['content-type']).toBe('image/png');
    const meta = await sharp(sheet.rawPayload).metadata();
    expect([meta.width, meta.height]).toEqual([4 * 192, 2 * 192]);
    // it makes no generation: nothing new was stored
    const count = async () => (await t.database.db.select().from(assets)).length;
    const before = await count();
    await get(`/api/internal/assets/${fb!.id}/view`);
    expect(await count()).toBe(before);

    const tex = await post(`/api/internal/projects/${projectId}/textures`, { ...SLASH, prompt: 'another slash', effectId: effectB });
    const pic = await get(`/api/internal/assets/${tex.json().id}/view`);
    expect(pic.headers['content-type']).toBe('image/png');
    expect((await sharp(pic.rawPayload).metadata()).width).toBeLessThanOrEqual(768);

    const tools = createTools({ db: t.database.db, storage: t.storage, tmpDir: t.dir, media: t.media });
    // a reference or a raw picture is not an AI asset to reuse
    const raw = (await t.database.db.select().from(assets).where(eq(assets.kind, 'generated')))[0]!;
    await expect(tools.viewAsset(t.user, { assetId: raw.id })).rejects.toMatchObject({ status: 404 });
  });

  it('answers 404 on every new route for another user\'s project and asset, and 403 on the AI routes without the token', async () => {
    const other = await t.otherUser();
    const tools = createTools({ db: t.database.db, storage: t.storage, tmpDir: t.dir, media: t.media });
    const theirs = await tools.createProject(other, { name: 'Theirs' });
    const [mine] = await found('');
    for (const url of [`/api/projects/${theirs.id}/ai-assets`, `/api/internal/projects/${theirs.id}/assets/find?query=slash`]) {
      expect((await get(url)).statusCode, url).toBe(404);
    }
    expect((await post(`/api/internal/projects/${theirs.id}/textures`, { ...SLASH })).statusCode).toBe(404);
    await expect(tools.findAssets(other, { projectId })).rejects.toMatchObject({ status: 404 });
    await expect(tools.viewAsset(other, { assetId: mine!.id })).rejects.toMatchObject({ status: 404 });
    await expect(tools.findAssets(t.user, { projectId: theirs.id })).rejects.toMatchObject({ status: 404 });
    expect((await t.app.inject({ url: `/api/internal/projects/${projectId}/assets/find` })).statusCode).toBe(403);
    expect((await t.app.inject({ url: `/api/internal/assets/${mine!.id}/view` })).statusCode).toBe(403);
    expect((await get(`/api/internal/assets/not-an-id/view`)).statusCode).toBe(404);
  });
});

describe('migration 0006', () => {
  it('fills description, tags and made_from of existing AI assets, and the uses of saved graphs', async () => {
    const src = join(import.meta.dirname, '../drizzle');
    const dir = await mkdtemp(join(tmpdir(), 'fx-mig-'));
    const before = join(dir, 'before');
    await cp(src, before, { recursive: true });
    const journal = JSON.parse(await readFile(join(before, 'meta/_journal.json'), 'utf8'));
    journal.entries = journal.entries.filter((e: { tag: string }) => e.tag < '0006');
    await writeFile(join(before, 'meta/_journal.json'), JSON.stringify(journal));

    const client = new PGlite();
    const db = drizzle({ client });
    await migrate(db, { migrationsFolder: before });
    const id = (n: number) => `018f0000-0000-7000-8000-0000000000${String(n).padStart(2, '0')}`;
    const [user, project, effect, raw, tex, fb, sound, reference] = [1, 2, 3, 10, 11, 12, 13, 14].map(id) as [string, string, string, string, string, string, string, string];
    await db.execute(sql`insert into users (id, email, name) values (${user}, 'a@b', 'A')`);
    await db.execute(sql`insert into projects (id, owner_id, name) values (${project}, ${user}, 'P')`);
    await db.execute(sql`insert into effects (id, owner_id, project_id, name, style_pack, target) values (${effect}, ${user}, ${project}, 'E', 's', 'mobile')`);
    const insert = (assetId: string, kind: string, origin: string, extra: { prompt?: string; model?: string; source?: string; meta?: object }) =>
      db.execute(sql`insert into assets (id, owner_id, project_id, kind, file_name, mime, bytes, sha256, storage_key, origin, prompt, model, source_asset_id, meta)
        values (${assetId}, ${user}, ${project}, ${kind}, ${kind}, 'image/png', 1, ${`sha${assetId}`}, 'k', ${origin}, ${extra.prompt ?? null}, ${extra.model ?? null},
        ${extra.source ?? null}, ${extra.meta ? JSON.stringify(extra.meta) : null}::jsonb)`);
    await insert(raw, 'generated', 'ai', { prompt: 'a fast slash', model: 'fal-ai/flux/dev' });
    await insert(tex, 'texture', 'ai', { source: raw, meta: { texture: { kind: 'strip', bg: 'black', vlo: 0.4, vhi: 1 } } });
    await insert(fb, 'flipbook', 'ai', { model: 'blender-bake3d', prompt: '3D render: dust, seed 4', meta: { flipbook: { source: 'render3d', kind: 'dust', seed: 4, params: { lumps: 12 }, grid: [8, 8], frames: 64, cellPx: 8 } } });
    await insert(sound, 'sound', 'ai', { prompt: 'a short icy crack', model: 'elevenlabs/sfx' });
    await insert(reference, 'picture', 'user', {});
    await db.execute(sql`insert into effect_versions (id, effect_id, number, graph) values (${id(20)}, ${effect}, 1,
      ${JSON.stringify({ layers: [{ type: 'sprite', textures: [`asset:${tex}`] }] })}::jsonb)`);

    await migrate(db, { migrationsFolder: src });
    const rows = (await db.execute<{ id: string; description: string; tags: string[]; made_from: Record<string, unknown> | null }>(
      sql`select id, description, tags, made_from from assets`,
    )).rows;
    const by = (assetId: string) => rows.find((r) => r.id === assetId)!;
    expect(by(tex)).toMatchObject({
      description: 'a fast slash',
      tags: expect.arrayContaining(['texture', 'strip']),
      made_from: { tool: 'make_texture', prompt: 'a fast slash', model: 'fal-ai/flux/dev', kind: 'strip', sourceAssetId: raw },
    });
    expect(by(fb)).toMatchObject({
      tags: expect.arrayContaining(['flipbook', 'dust', 'render3d']),
      made_from: { tool: 'make_flipbook', source: 'render3d', kind: 'dust', seed: 4, params: { lumps: 12 }, model: 'blender-bake3d' },
    });
    expect(by(sound)).toMatchObject({ description: 'a short icy crack', tags: ['sound'], made_from: { tool: 'make_sound', prompt: 'a short icy crack' } });
    // references and raw pictures are left as they were
    expect(by(reference)).toMatchObject({ description: '', tags: [], made_from: null });
    expect(by(raw)).toMatchObject({ description: '', tags: [], made_from: null });
    const uses = (await db.execute<{ asset_id: string; effect_id: string }>(sql`select asset_id, effect_id from asset_uses`)).rows;
    expect(uses).toEqual([{ asset_id: tex, effect_id: effect }]);
    await client.close();
    await rm(dir, { recursive: true, force: true });
  });
});
