import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCatalogue } from '../src/models';
import { createStandInProvider } from '../src/models/standin';
import type { Pipeline } from '../src/pipeline';
import { effectsDir, fixture, makeApp, multipart, type TestApp } from './helpers';

// Spec 13: references are the user's, textures, flipbooks and sounds are made by the AI.

const MCP_TOKEN = 'test-mcp-token';
const asMcp = { authorization: `Bearer ${MCP_TOKEN}` };

/** A pipeline stand-in that answers a small texture and flipbook. */
const pipeline: Pipeline = {
  texturePrompt: async (text) => ({ prompt: `TEX ${text}`, image_size: 'square_hd' }),
  flipbookPrompt: async (_k, _m, o) => ({ prompt: `FB ${o.story}` }),
  async texture(input, output, o) {
    await sharp(input).resize(32, 32).greyscale().ensureAlpha().png().toFile(output);
    return { kind: o.kind, bg: 'black', vlo: 0.42, vhi: 1, width: 32, height: 32 };
  },
  async flipbook(input, outDir, o) {
    await sharp(input).resize(64, 64).png().toFile(join(outDir, `${o.name}.png`));
    await sharp(input).resize(16, 16).webp().toFile(join(outDir, `${o.name}_preview.webp`));
    return { name: o.name, grid: [8, 8], cells: 64, cell_px: 8 };
  },
};

describe('references and AI assets', () => {
  let t: TestApp;
  let projectId: string;
  let effectId: string;
  const ids: Record<string, string> = {};

  const upload = async (name: string, mime: string, kind?: string, query = '') => {
    const body = multipart(name, await fixture(name), mime);
    const qs = [kind ? `kind=${kind}` : '', query].filter(Boolean).join('&');
    return t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/assets${qs ? `?${qs}` : ''}`, ...body });
  };
  const refs = (payload: object, id = effectId) => t.app.inject({ method: 'PUT', url: `/api/effects/${id}/references`, payload });

  beforeAll(async () => {
    t = await makeApp({
      pipeline,
      catalogue: createCatalogue([createStandInProvider()]),
      mcpToken: MCP_TOKEN,
    });
    projectId = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id;
    const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
    effectId = (await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Hit', graph } })).json().effect.id;
    ids.png = (await upload('flare.png', 'image/png')).json().id;
    ids.jpg = (await upload('flare.jpg', 'image/jpeg', 'keyframe')).json().id;
    ids.webp = (await upload('flare.webp', 'image/webp', 'keyframe')).json().id;
    ids.video = (await upload('clip.mp4', 'video/mp4')).json().id;
  });
  afterAll(() => t.close());

  it('sets the origin on the server; a request cannot choose it', async () => {
    const a = (await t.app.inject({ url: `/api/assets/${ids.png}` })).json();
    expect(a).toMatchObject({ origin: 'user', effectId: null });
    // an origin in the query is not read; the same file comes back as the existing reference
    const again = await upload('flare.png', 'image/png', undefined, 'origin=ai');
    expect(again.json()).toMatchObject({ id: ids.png, origin: 'user', duplicate: true });
    // generate takes no origin or effect field
    const gen = await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/assets/generate`, payload: { prompt: 'a ring', origin: 'ai' } });
    expect(gen.statusCode).toBe(400);
    const gen2 = await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/assets/generate`, payload: { prompt: 'a ring', effectId } });
    expect(gen2.statusCode).toBe(400);
    const ok = await t.app.inject({ method: 'POST', url: `/api/projects/${projectId}/assets/generate`, payload: { prompt: 'a blue ring' } });
    expect(ok.json()).toMatchObject({ kind: 'generated', origin: 'user', effectId: null });
    ids.generated = ok.json().id;
  });

  it('refuses uploads of kind texture, flipbook or sound', async () => {
    for (const kind of ['texture', 'flipbook', 'sound']) {
      const r = await upload('flare.png', 'image/png', kind);
      expect(r.statusCode, kind).toBe(400);
      expect(r.json().error.message).toMatch(/made by the AI/);
    }
    expect((await upload('flare.png', 'image/png', 'other')).statusCode).toBe(400);
  });

  it('lets only the AI make assets: 403 for a normal request, made for the effect with the MCP token', async () => {
    const url = `/api/internal/projects/${projectId}/assets/generate`;
    const payload = { prompt: 'an ice shard', use: 'texture', textureKind: 'opaque', effectId };
    expect((await t.app.inject({ method: 'POST', url, payload })).statusCode).toBe(403);
    const r = await t.app.inject({ method: 'POST', url, payload, headers: asMcp });
    expect(r.statusCode).toBe(201);
    const tex = r.json();
    expect(tex).toMatchObject({ kind: 'texture', origin: 'ai', effectId, meta: { texture: { kind: 'opaque' } } });
    ids.texture = tex.id;
    const raw = (await t.app.inject({ url: `/api/assets/${tex.sourceAssetId}` })).json();
    expect(raw).toMatchObject({ kind: 'generated', origin: 'ai', effectId });
    // a user's reference converted by the AI: the source stays a reference, the texture is the AI's
    const conv = await t.app.inject({
      method: 'POST',
      url: `/api/internal/projects/${projectId}/assets/${ids.png}/convert`,
      payload: { as: 'texture', kind: 'glow' },
      headers: asMcp,
    });
    expect(conv.json()).toMatchObject({ origin: 'ai', effectId: null, sourceAssetId: ids.png });
    // the AI makes no videos (they are references) and needs an effect of this project
    expect((await t.app.inject({ method: 'POST', url, payload: { prompt: 'a burst', kind: 'video' }, headers: asMcp })).statusCode).toBe(400);
    const other = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Q' } })).json().id;
    const wrong = await t.app.inject({ method: 'POST', url: `/api/internal/projects/${other}/assets/generate`, payload, headers: asMcp });
    expect(wrong.statusCode).toBe(404);

    // the Library lists references only; origin=ai lists what the AI made
    const lib = (await t.app.inject({ url: `/api/projects/${projectId}/assets` })).json().items;
    expect(lib.every((a: { origin: string }) => a.origin === 'user')).toBe(true);
    expect(lib.map((a: { kind: string }) => a.kind).sort()).toEqual(['generated', 'keyframe', 'keyframe', 'picture', 'video']);
    const ai = (await t.app.inject({ url: `/api/projects/${projectId}/assets?origin=ai` })).json().items;
    expect(ai.map((a: { kind: string }) => a.kind).sort()).toEqual(['generated', 'texture', 'texture']);
    expect((await t.app.inject({ url: `/api/projects/${projectId}/assets?origin=robot` })).statusCode).toBe(400);
  });

  it('puts an AI texture on a layer and lists it as made for the effect, with the layer', async () => {
    const r = await t.app.inject({
      method: 'POST',
      url: `/api/internal/effects/${effectId}/layer-texture`,
      payload: { layer: 0, assetId: ids.texture },
      headers: asMcp,
    });
    expect(r.statusCode, r.body).toBe(201);
    const layer0 = r.json().graph.layers[0];
    expect(Object.values(layer0).flat()).toContain(`asset:${ids.texture}`);
    expect((await t.app.inject({ method: 'POST', url: `/api/internal/effects/${effectId}/layer-texture`, payload: { layer: 0, assetId: ids.texture } })).statusCode).toBe(403);
    // a reference is not a texture
    const bad = await t.app.inject({ method: 'POST', url: `/api/internal/effects/${effectId}/layer-texture`, payload: { layer: 0, assetId: ids.png }, headers: asMcp });
    expect(bad.json().error.message).toMatch(/make_texture/);

    const made = (await t.app.inject({ url: `/api/effects/${effectId}/assets` })).json();
    expect(made.assets.map((a: { id: string }) => a.id)).toContain(ids.texture);
    expect(made.assets.every((a: { origin: string }) => a.origin === 'ai')).toBe(true);
    expect(made.usedBy[ids.texture!]).toEqual([0]);
  });

  it('stores the description and the references in order, and reads them back', async () => {
    const r = await refs({
      description: 'A blue slash with ice shards',
      references: [
        { assetId: ids.png, role: 'style', note: 'the colours' },
        { assetId: ids.generated, role: 'style' },
        { assetId: ids.webp, role: 'keyframe', time: 0 },
        { assetId: ids.jpg, role: 'keyframe', time: 0.5 },
        { assetId: ids.png, role: 'keyframe', time: 1, note: 'the end' },
        { assetId: ids.video, role: 'motion', startS: 0.2, endS: 0.8, note: 'this motion' },
      ],
    });
    expect(r.statusCode, r.body).toBe(200);
    const back = (await t.app.inject({ url: `/api/effects/${effectId}/references` })).json();
    expect(back.description).toBe('A blue slash with ice shards');
    const byRole = (role: string) => back.references.filter((x: { role: string }) => x.role === role);
    expect(byRole('style').map((x: { assetId: string; position: number }) => [x.assetId, x.position])).toEqual([
      [ids.png, 0],
      [ids.generated, 1],
    ]);
    expect(byRole('keyframe').map((x: { assetId: string; time: number }) => [x.assetId, x.time])).toEqual([
      [ids.webp, 0],
      [ids.jpg, 0.5],
      [ids.png, 1],
    ]);
    expect(byRole('motion')[0]).toMatchObject({ assetId: ids.video, startS: 0.2, endS: 0.8, note: 'this motion', asset: { kind: 'video' } });
    expect((await t.app.inject({ url: `/api/effects/${effectId}` })).json().description).toBe('A blue slash with ice shards');

    // the description alone leaves the references as they are; an empty list clears them
    await refs({ description: 'Shorter' });
    expect((await t.app.inject({ url: `/api/effects/${effectId}/references` })).json().references).toHaveLength(6);
    const cleared = (await refs({ references: [] })).json();
    expect(cleared).toMatchObject({ description: 'Shorter', references: [] });
  });

  it('refuses AI assets as references, kinds that do not fit the role and bad trims', async () => {
    const ai = await refs({ references: [{ assetId: ids.texture, role: 'style' }] });
    expect(ai.statusCode).toBe(400);
    expect(ai.json().error.message).toMatch(/made by the AI/);
    expect((await refs({ references: [{ assetId: ids.video, role: 'style' }] })).json().error.message).toMatch(/must be a picture/);
    expect((await refs({ references: [{ assetId: ids.png, role: 'motion' }] })).json().error.message).toMatch(/must be a video/);
    expect((await refs({ references: [{ assetId: ids.png, role: 'style', time: 0.5 }] })).statusCode).toBe(400);
    expect((await refs({ references: [{ assetId: ids.video, role: 'motion', startS: 2, endS: 1 }] })).statusCode).toBe(400);
    expect((await refs({ references: [{ assetId: ids.png, role: 'style' }, { assetId: ids.png, role: 'style' }] })).statusCode).toBe(400);
    expect((await refs({ references: [{ assetId: ids.png, role: 'style', origin: 'user' }] })).statusCode).toBe(400);
    expect((await refs({ references: [{ assetId: '018f0000-0000-7000-8000-000000000000', role: 'style' }] })).statusCode).toBe(404);
    // an asset of another project
    const q = (await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'Other' } })).json().id;
    const up = multipart('flare.png', await fixture('flare.png'), 'image/png');
    const foreign = (await t.app.inject({ method: 'POST', url: `/api/projects/${q}/assets`, ...up })).json().id;
    expect((await refs({ references: [{ assetId: foreign, role: 'style' }] })).statusCode).toBe(404);
    // nothing was changed by the refused calls
    expect((await t.app.inject({ url: `/api/effects/${effectId}/references` })).json().references).toEqual([]);
  });

  it('answers 404 for effects of another user and leaves deleted assets out', async () => {
    await refs({ references: [{ assetId: ids.jpg, role: 'keyframe' }, { assetId: ids.webp, role: 'keyframe' }] });
    await t.app.inject({ method: 'DELETE', url: `/api/assets/${ids.jpg}` });
    const back = (await t.app.inject({ url: `/api/effects/${effectId}/references` })).json().references;
    expect(back.map((r: { assetId: string; position: number }) => [r.assetId, r.position])).toEqual([[ids.webp, 0]]);
    const other = await t.otherUser();
    const { createTools } = await import('../src/tools');
    const tools = createTools({ db: t.database.db, storage: t.storage, tmpDir: t.dir, media: t.media });
    await expect(tools.getEffectReferences(other, { effectId })).rejects.toMatchObject({ status: 404 });
    await expect(tools.listEffectAssets(other, { effectId })).rejects.toMatchObject({ status: 404 });
  });
});

describe('migration 0004', () => {
  it('backfills origin: textures, flipbooks and sounds are the AI\'s, the rest are references', async () => {
    const src = join(import.meta.dirname, '../drizzle');
    const dir = await mkdtemp(join(tmpdir(), 'fx-mig-'));
    const before = join(dir, 'before');
    await cp(src, before, { recursive: true });
    // the migrations up to 0003, as a database made before this package has them
    const journal = JSON.parse(await readFile(join(before, 'meta/_journal.json'), 'utf8'));
    journal.entries = journal.entries.filter((e: { tag: string }) => e.tag < '0004');
    await writeFile(join(before, 'meta/_journal.json'), JSON.stringify(journal));

    const client = new PGlite();
    const db = drizzle({ client });
    await migrate(db, { migrationsFolder: before });
    const user = '018f0000-0000-7000-8000-000000000001';
    const project = '018f0000-0000-7000-8000-000000000002';
    await db.execute(sql`insert into users (id, email, name) values (${user}, 'a@b', 'A')`);
    await db.execute(sql`insert into projects (id, owner_id, name) values (${project}, ${user}, 'P')`);
    const kinds = ['picture', 'video', 'keyframe', 'texture', 'generated', 'sound', 'other', 'flipbook'];
    for (const [i, kind] of kinds.entries()) {
      await db.execute(sql`insert into assets (id, owner_id, project_id, kind, file_name, mime, bytes, sha256, storage_key)
        values (${`018f0000-0000-7000-8000-00000000010${i}`}, ${user}, ${project}, ${kind}, ${kind}, 'image/png', 1, ${`sha${i}`}, 'k')`);
    }
    await migrate(db, { migrationsFolder: src });
    const rows = (await db.execute<{ kind: string; origin: string }>(sql`select kind, origin from assets order by kind`)).rows;
    expect(Object.fromEntries(rows.map((r) => [r.kind, r.origin]))).toEqual({
      picture: 'user',
      video: 'user',
      keyframe: 'user',
      texture: 'ai',
      generated: 'user',
      sound: 'ai',
      other: 'user',
      flipbook: 'ai',
    });
    const eff = (await db.execute<{ column_name: string }>(sql`select column_name from information_schema.columns where table_name = 'effects' and column_name = 'description'`)).rows;
    expect(eff).toHaveLength(1);
    await client.close();
    await rm(dir, { recursive: true, force: true });
  });
});
