import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assets, effects, effectVersions, projects } from '../src/db/schema';
import { newId } from '../src/ids';
import { call, effectsDir, fixture, makeApp, multipart, type TestApp } from './helpers';

let t: TestApp;
beforeAll(async () => {
  t = await makeApp();
});
afterAll(async () => {
  await t.close();
});

const knightPath = join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json');
const knight = async () => JSON.parse(await readFile(knightPath, 'utf8')) as Record<string, unknown>;

async function newProject(name = 'Boss pack') {
  const r = await call(t.app, { method: 'POST', url: '/api/projects', payload: { name } });
  expect(r.status).toBe(201);
  return r.json as { id: string; name: string };
}

async function upload(projectId: string, file: string, as = file, query = '') {
  const body = multipart(as, await fixture(file));
  return call(t.app, { method: 'POST', url: `/api/projects/${projectId}/assets${query}`, ...body });
}

describe('setup check', () => {
  it('GET /api/setup returns the doctor report as JSON', async () => {
    const r = await call(t.app, { method: 'GET', url: '/api/setup' });
    expect(r.status).toBe(200);
    const body = r.json as { checks: { id: string; ok: boolean }[]; ready: boolean; engineHash: string };
    expect(body.engineHash).toMatch(/^[0-9a-f]{64}$/);
    expect(body.checks.map((c) => c.id)).toContain('build');
    expect(typeof body.ready).toBe('boolean');
  });
});

describe('errors', () => {
  it('answers unknown routes with the error shape', async () => {
    const r = await call(t.app, { method: 'GET', url: '/api/nope' });
    expect(r.status).toBe(404);
    expect(r.json).toEqual({ error: { code: 'not_found', message: expect.any(String) } });
  });

  it('answers ids that are not UUIDs with 404', async () => {
    for (const url of ['/api/projects/abc', '/api/assets/abc', '/api/effects/abc', "/api/projects/1';drop/assets"]) {
      const r = await call(t.app, { method: 'GET', url });
      expect(r.status, url).toBe(404);
      expect(r.json.error.code).toBe('not_found');
    }
  });
});

describe('projects', () => {
  it('creates, lists, reads, renames, archives and restores', async () => {
    const p = await newProject('First');
    expect(p.name).toBe('First');

    let list = await call(t.app, { method: 'GET', url: '/api/projects' });
    expect(list.status).toBe(200);
    expect(list.json.items.map((x: { id: string }) => x.id)).toContain(p.id);

    const one = await call(t.app, { method: 'GET', url: `/api/projects/${p.id}` });
    expect(one.json).toMatchObject({ id: p.id, name: 'First', effectCount: 0, assetCount: 0, archivedAt: null });

    const renamed = await call(t.app, { method: 'PATCH', url: `/api/projects/${p.id}`, payload: { name: 'Renamed' } });
    expect(renamed.status).toBe(200);
    expect(renamed.json.name).toBe('Renamed');

    const archived = await call(t.app, { method: 'DELETE', url: `/api/projects/${p.id}` });
    expect(archived.status).toBe(200);
    expect(archived.json.archivedAt).not.toBeNull();
    list = await call(t.app, { method: 'GET', url: '/api/projects' });
    expect(list.json.items.map((x: { id: string }) => x.id)).not.toContain(p.id);
    list = await call(t.app, { method: 'GET', url: '/api/projects?archived=true' });
    expect(list.json.items.map((x: { id: string }) => x.id)).toContain(p.id);

    // the row is still there and can be restored
    const restored = await call(t.app, { method: 'PATCH', url: `/api/projects/${p.id}`, payload: { archived: false } });
    expect(restored.json.archivedAt).toBeNull();
  });

  it('refuses an empty name and unknown fields', async () => {
    let r = await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: '  ' } });
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe('bad_request');
    r = await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'x', colour: 'red' } });
    expect(r.status).toBe(400);
    r = await call(t.app, { method: 'POST', url: '/api/projects', payload: 'not json', headers: { 'content-type': 'application/json' } });
    expect(r.status).toBe(400);
  });

  it('refuses changes to an archived project', async () => {
    const p = await newProject();
    await call(t.app, { method: 'DELETE', url: `/api/projects/${p.id}` });
    const r = await upload(p.id, 'flare.png');
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe('project_archived');
  });
});

describe('assets', () => {
  let projectId: string;
  beforeAll(async () => {
    projectId = (await newProject('Library')).id;
  });

  it('uploads a PNG with size and a WebP thumbnail', async () => {
    const r = await upload(projectId, 'flare.png');
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ kind: 'picture', mime: 'image/png', width: 640, height: 400, hasThumb: true, duplicate: false });

    const thumb = await call(t.app, { method: 'GET', url: `/api/assets/${r.json.id}/thumb` });
    expect(thumb.status).toBe(200);
    expect(thumb.headers['content-type']).toBe('image/webp');
    const sharp = (await import('sharp')).default;
    const meta = await sharp(thumb.body).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.width).toBe(320);

    const file = await call(t.app, { method: 'GET', url: `/api/assets/${r.json.id}/file` });
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(file.body, await fixture('flare.png'))).toBe(0);
  });

  it('stores files under owner/project/asset/name', async () => {
    const r = await upload(projectId, 'flare.jpg', 'my flare (1).jpg');
    expect(r.status).toBe(201);
    const [row] = await t.database.db.select().from(assets).where((await import('drizzle-orm')).eq(assets.id, r.json.id));
    expect(row!.storageKey).toBe(`${t.user.id}/${projectId}/${r.json.id}/my_flare_1_.jpg`);
    expect(row!.fileName).toBe('my flare (1).jpg');
  });

  it('accepts WebP, and keyframe or texture as the kind of a picture', async () => {
    const r = await upload(projectId, 'flare.webp', 'flare.webp', '?kind=keyframe');
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ kind: 'keyframe', mime: 'image/webp' });
  });

  it('refuses a video as kind texture', async () => {
    const r = await upload(projectId, 'clip.webm', 'clip.webm', '?kind=texture');
    expect(r.status).toBe(400);
  });

  it('uploads MP4, WebM and MOV videos with size, duration and a poster', async () => {
    for (const [file, mime] of [['clip.mp4', 'video/mp4'], ['clip.webm', 'video/webm'], ['clip.mov', 'video/quicktime']] as const) {
      const r = await upload(projectId, file);
      expect(r.status, file).toBe(201);
      expect(r.json).toMatchObject({ kind: 'video', mime });
      if (t.media.ffprobe) {
        expect(r.json.width).toBeGreaterThan(0);
        expect(r.json.durationS).toBeGreaterThan(0.5);
      }
      if (t.media.ffmpeg) expect(r.json.hasThumb).toBe(true);
    }
  });

  it('still takes a video when ffmpeg and ffprobe are missing', async () => {
    const bare = await makeApp({ media: { ffmpeg: null, ffprobe: null } });
    try {
      const p = await call(bare.app, { method: 'POST', url: '/api/projects', payload: { name: 'x' } });
      const body = multipart('clip.mp4', await fixture('clip.mp4'));
      const r = await call(bare.app, { method: 'POST', url: `/api/projects/${p.json.id}/assets`, ...body });
      expect(r.status).toBe(201);
      expect(r.json).toMatchObject({ kind: 'video', width: null, height: null, durationS: null, hasThumb: false });
      const thumb = await call(bare.app, { method: 'GET', url: `/api/assets/${r.json.id}/thumb` });
      expect(thumb.status).toBe(404);
    } finally {
      await bare.close();
    }
  });

  it('serves byte ranges of a file', async () => {
    const r = await upload(projectId, 'clip.mp4', 'range.mp4');
    const id = r.status === 201 ? r.json.id : r.json.id;
    const part = await call(t.app, { method: 'GET', url: `/api/assets/${id}/file`, headers: { range: 'bytes=0-99' } });
    expect(part.status).toBe(206);
    expect(part.body.length).toBe(100);
    expect(part.headers['content-range']).toBe(`bytes 0-99/${r.json.bytes}`);
    const bad = await call(t.app, { method: 'GET', url: `/api/assets/${id}/file`, headers: { range: 'bytes=999999999-' } });
    expect(bad.status).toBe(416);
  });

  it('returns the existing asset when the same file is uploaded twice', async () => {
    const p = await newProject('Twice');
    const a = await upload(p.id, 'flare.png');
    const b = await upload(p.id, 'flare.png', 'same-bytes-other-name.png');
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.json.id).toBe(a.json.id);
    expect(b.json.duplicate).toBe(true);
    const list = await call(t.app, { method: 'GET', url: `/api/projects/${p.id}/assets` });
    expect(list.json.items).toHaveLength(1);
  });

  it('refuses a .exe renamed to .png, and text, by the real file type', async () => {
    const exe = Buffer.concat([Buffer.from('MZ\x90\x00\x03\x00\x00\x00', 'latin1'), Buffer.alloc(5000, 1)]);
    let r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/assets`, ...multipart('tool.png', exe, 'image/png') });
    expect(r.status).toBe(415);
    expect(r.json.error.code).toBe('unsupported_type');
    expect(r.json.error.message).toContain('tool.png is not a supported file');

    r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/assets`, ...multipart('a.png', Buffer.from('hello')) });
    expect(r.status).toBe(415);
    r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/assets`, ...multipart('empty.png', Buffer.alloc(0)) });
    expect(r.status).toBe(415);
    // sounds are stored only when generated, not uploaded
    const mp3 = Buffer.concat([Buffer.from('ID3\x04\x00', 'latin1'), Buffer.alloc(5000, 0)]);
    r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/assets`, ...multipart('a.mp3', mp3) });
    expect(r.status).toBe(415);
  });

  it('refuses a PNG header with a broken picture behind it', async () => {
    const png = await fixture('flare.png');
    const broken = Buffer.concat([png.subarray(0, 64), Buffer.alloc(8000, 7)]);
    const r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/assets`, ...multipart('broken.png', broken) });
    expect(r.status).toBe(415);
    expect(r.json.error.code).toBe('unreadable_file');
  });

  it('refuses a picture over 25 MB', async () => {
    const png = await fixture('flare.png');
    const big = Buffer.concat([png, Buffer.alloc(26 * 1024 * 1024)]);
    const r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/assets`, ...multipart('big.png', big) });
    expect(r.status).toBe(413);
    expect(r.json.error.message).toContain('25 MB');
  });

  it('refuses a request without a file', async () => {
    const r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/assets`, payload: { a: 1 } });
    expect(r.status).toBe(400);
  });

  it('lists by kind, reads one and soft-deletes', async () => {
    const all = await call(t.app, { method: 'GET', url: `/api/projects/${projectId}/assets` });
    const videos = await call(t.app, { method: 'GET', url: `/api/projects/${projectId}/assets?kind=video` });
    expect(videos.json.items.length).toBeGreaterThan(0);
    expect(videos.json.items.every((a: { kind: string }) => a.kind === 'video')).toBe(true);
    expect(all.json.items.length).toBeGreaterThan(videos.json.items.length);
    const bad = await call(t.app, { method: 'GET', url: `/api/projects/${projectId}/assets?kind=poster` });
    expect(bad.status).toBe(400);

    const id = videos.json.items[0].id as string;
    expect((await call(t.app, { method: 'GET', url: `/api/assets/${id}` })).json.id).toBe(id);
    expect((await call(t.app, { method: 'DELETE', url: `/api/assets/${id}` })).status).toBe(200);
    expect((await call(t.app, { method: 'GET', url: `/api/assets/${id}` })).status).toBe(404);
    expect((await call(t.app, { method: 'GET', url: `/api/assets/${id}/file` })).status).toBe(404);
    const after = await call(t.app, { method: 'GET', url: `/api/projects/${projectId}/assets` });
    expect(after.json.items.map((a: { id: string }) => a.id)).not.toContain(id);
    // soft: the row is still in the table
    const rows = await t.database.db.select().from(assets);
    expect(rows.find((r) => r.id === id)?.deletedAt).toBeInstanceOf(Date);
  });

  it('counts assets on the project', async () => {
    const p = await call(t.app, { method: 'GET', url: `/api/projects/${projectId}` });
    const list = await call(t.app, { method: 'GET', url: `/api/projects/${projectId}/assets` });
    expect(p.json.assetCount).toBe(list.json.items.length);
  });
});

describe('effects', () => {
  let projectId: string;
  beforeAll(async () => {
    projectId = (await newProject('Effects')).id;
  });

  it('imports an effect graph file as version 1', async () => {
    const body = multipart('knight__melee_hit__team_blue.fx.json', await readFile(knightPath), 'application/json');
    const r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects/import`, ...body });
    expect(r.status).toBe(201);
    expect(r.json.effect).toMatchObject({
      name: 'knight__melee_hit__team_blue',
      stylePack: 'stylized-mobile',
      target: 'mobile',
      latestVersion: 1,
    });
    expect(r.json.version.number).toBe(1);
    expect(r.json.version.graph.layers).toHaveLength(6);
    // keys come back in the order of the file
    expect(JSON.stringify(r.json.version.graph)).toBe(JSON.stringify(await knight()));
  });

  it('imports a graph sent as a JSON body', async () => {
    const r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects/import`, payload: await knight() });
    expect(r.status).toBe(201);
  });

  it('refuses a graph with a misspelled parameter and names the layer and the parameter', async () => {
    const g = await knight();
    const layer = (g.layers as Record<string, unknown>[])[2]!;
    layer.size_too = layer.size_to;
    delete layer.size_to;
    const r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects/import`, payload: g });
    expect(r.status).toBe(422);
    expect(r.json.error.code).toBe('invalid_graph');
    expect(r.json.error.message).toContain('layer 2');
    expect(r.json.error.message).toContain('"size_too"');
    expect(r.json.error.details).toHaveLength(1);
  });

  it('refuses a file that is not JSON', async () => {
    const body = multipart('x.fx.json', Buffer.from('{ nope'));
    const r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects/import`, ...body });
    expect(r.status).toBe(400);
    expect(r.json.error.message).toContain('not a JSON file');
  });

  it('creates, lists, reads, renames and deletes effects, and adds and reads versions', async () => {
    const created = await call(t.app, {
      method: 'POST',
      url: `/api/projects/${projectId}/effects`,
      payload: { name: 'Hit', graph: await knight() },
    });
    expect(created.status).toBe(201);
    const id = created.json.effect.id as string;

    const list = await call(t.app, { method: 'GET', url: `/api/projects/${projectId}/effects` });
    expect(list.json.items.map((e: { id: string }) => e.id)).toContain(id);

    expect((await call(t.app, { method: 'GET', url: `/api/effects/${id}` })).json.name).toBe('Hit');
    const renamed = await call(t.app, { method: 'PATCH', url: `/api/effects/${id}`, payload: { name: 'Hit 2' } });
    expect(renamed.json.name).toBe('Hit 2');

    const g = await knight();
    g.seed = 7;
    const v2 = await call(t.app, { method: 'POST', url: `/api/effects/${id}/versions`, payload: { graph: g, note: 'seed 7' } });
    expect(v2.status).toBe(201);
    expect(v2.json.number).toBe(2);

    const bad = await call(t.app, { method: 'POST', url: `/api/effects/${id}/versions`, payload: { graph: { format: 'x' } } });
    expect(bad.status).toBe(422);

    const versions = await call(t.app, { method: 'GET', url: `/api/effects/${id}/versions` });
    expect(versions.json.items.map((v: { number: number }) => v.number)).toEqual([2, 1]);
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${id}/versions/1` })).json.graph.seed).toBe(100);
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${id}/versions/latest` })).json.number).toBe(2);
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${id}/versions/9` })).status).toBe(404);
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${id}/versions/x` })).status).toBe(404);
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${id}` })).json.latestVersion).toBe(2);

    expect((await call(t.app, { method: 'DELETE', url: `/api/effects/${id}` })).status).toBe(200);
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${id}` })).status).toBe(404);
  });

  it('creates an effect without a graph: empty but valid, version 1, with its description', async () => {
    const r = await call(t.app, {
      method: 'POST',
      url: `/api/projects/${projectId}/effects`,
      payload: { name: 'Untitled effect', description: 'a slow blue ring' },
    });
    expect(r.status).toBe(201);
    expect(r.json.version.number).toBe(1);
    expect(r.json.version.graph).toMatchObject({ format: 'fxgraph', version: '0.2', length: 1, impact: 0.3, layers: [] });
    const refs = await call(t.app, { method: 'GET', url: `/api/effects/${r.json.effect.id}/references` });
    expect(refs.json.description).toBe('a slow blue ring');
  });

  it('duplicates the latest version as version 1 of "<name> copy", with description and references', async () => {
    const png = await upload(projectId, 'flare.png');
    const created = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Dup me', graph: await knight() } });
    const id = created.json.effect.id as string;
    const g = await knight();
    g.seed = 7;
    await call(t.app, { method: 'POST', url: `/api/effects/${id}/versions`, payload: { graph: g } });
    await call(t.app, {
      method: 'PUT',
      url: `/api/effects/${id}/references`,
      payload: { description: 'hit with sparks', references: [{ assetId: png.json.id, role: 'style' }] },
    });

    const r = await call(t.app, { method: 'POST', url: `/api/effects/${id}/duplicate` });
    expect(r.status).toBe(201);
    const copy = r.json.effect;
    expect(copy.name).toBe('Dup me copy');
    expect(copy.latestVersion).toBe(1);
    expect(copy.id).not.toBe(id);
    expect(r.json.version.graph.seed).toBe(7);
    const refs = (await call(t.app, { method: 'GET', url: `/api/effects/${copy.id}/references` })).json;
    expect(refs.description).toBe('hit with sparks');
    expect(refs.references.map((x: { assetId: string; role: string }) => [x.assetId, x.role])).toEqual([[png.json.id, 'style']]);
    // the original is untouched
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${id}` })).json.latestVersion).toBe(2);
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${id}/references` })).json.references).toHaveLength(1);
  });

  it('answers 404 when duplicating an effect of another user, or one that is deleted', async () => {
    const created = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Mine' } });
    const id = created.json.effect.id as string;
    const other = await t.otherUser();
    const { createTools } = await import('../src/tools');
    const tools = createTools({ db: t.database.db, storage: t.storage, tmpDir: t.dir, media: t.media });
    await expect(tools.duplicateEffect(other, { id })).rejects.toMatchObject({ status: 404 });
    await call(t.app, { method: 'DELETE', url: `/api/effects/${id}` });
    expect((await call(t.app, { method: 'POST', url: `/api/effects/${id}/duplicate` })).status).toBe(404);
    expect((await call(t.app, { method: 'POST', url: '/api/effects/nope/duplicate' })).status).toBe(404);
  });

  it('applies layer edits to the latest version and saves a new one', async () => {
    const created = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Edits', graph: await knight() } });
    const id = created.json.effect.id as string;
    const r = await call(t.app, {
      method: 'POST',
      url: `/api/effects/${id}/edits`,
      payload: { edits: [{ op: 'set', layer: 5, param: 'strength', value: 0.25 }, { op: 'move', layer: 5, to: 0 }] },
    });
    expect(r.status).toBe(201);
    expect(r.json.number).toBe(2);
    expect(r.json.graph.layers[0]).toMatchObject({ type: 'hitflash', strength: 0.25 });
    const out = await call(t.app, { method: 'POST', url: `/api/effects/${id}/edits`, payload: { edits: [{ op: 'remove', layer: 6 }] } });
    expect(out.status).toBe(400);
    expect(out.json.error.message).toBe('Edit 1: there is no layer 6; the effect has 6 layers, numbered 0 to 5.');
    const bad = await call(t.app, { method: 'POST', url: `/api/effects/${id}/edits`, payload: { edits: [{ op: 'set', layer: 0, param: 'nope', value: 1 }] } });
    expect(bad.status).toBe(422);
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${id}` })).json.latestVersion).toBe(2);
  });

  it('numbers versions saved at the same moment one after the other', async () => {
    const created = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Race', graph: await knight() } });
    const id = created.json.effect.id as string;
    const g = await knight();
    const results = await Promise.all(
      [1, 2, 3, 4].map(() => call(t.app, { method: 'POST', url: `/api/effects/${id}/versions`, payload: { graph: g } })),
    );
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201]);
    expect(results.map((r) => r.json.number).sort()).toEqual([2, 3, 4, 5]);
  });
});

describe('rows of another user', () => {
  it('give 404 on every route', async () => {
    const other = await t.otherUser();
    const db = t.database.db;
    const projectId = newId();
    const assetId = newId();
    const effectId = newId();
    await db.insert(projects).values({ id: projectId, ownerId: other.id, name: 'Not yours' });
    await db.insert(assets).values({
      id: assetId,
      ownerId: other.id,
      projectId,
      kind: 'picture',
      fileName: 'secret.png',
      mime: 'image/png',
      bytes: 10,
      sha256: 'x',
      storageKey: `${other.id}/${projectId}/${assetId}/secret.png`,
      thumbKey: `${other.id}/${projectId}/${assetId}/thumb-320.webp`,
    });
    await db.insert(effects).values({ id: effectId, ownerId: other.id, projectId, name: 'Hidden', stylePack: 's', target: 'mobile' });
    await db.insert(effectVersions).values({ id: newId(), effectId, number: 1, graph: await knight() });

    const png = multipart('flare.png', await fixture('flare.png'));
    const graph = await knight();
    const routes: [string, string, object?][] = [
      ['GET', `/api/projects/${projectId}`],
      ['PATCH', `/api/projects/${projectId}`, { payload: { name: 'Mine now' } }],
      ['DELETE', `/api/projects/${projectId}`],
      ['GET', `/api/projects/${projectId}/assets`],
      ['POST', `/api/projects/${projectId}/assets`, png],
      ['GET', `/api/assets/${assetId}`],
      ['DELETE', `/api/assets/${assetId}`],
      ['GET', `/api/assets/${assetId}/file`],
      ['GET', `/api/assets/${assetId}/thumb`],
      ['GET', `/api/projects/${projectId}/effects`],
      ['POST', `/api/projects/${projectId}/effects`, { payload: { name: 'x', graph } }],
      ['POST', `/api/projects/${projectId}/effects/import`, { payload: graph }],
      ['GET', `/api/effects/${effectId}`],
      ['PATCH', `/api/effects/${effectId}`, { payload: { name: 'x' } }],
      ['DELETE', `/api/effects/${effectId}`],
      ['GET', `/api/effects/${effectId}/versions`],
      ['POST', `/api/effects/${effectId}/versions`, { payload: { graph } }],
      ['GET', `/api/effects/${effectId}/versions/1`],
      ['POST', `/api/effects/${effectId}/edits`, { payload: { edits: [{ op: 'remove', layer: 0 }] } }],
    ];
    for (const [method, url, extra] of routes) {
      const r = await call(t.app, { method: method as 'GET', url, ...(extra ?? {}) });
      expect(r.status, `${method} ${url}`).toBe(404);
      expect(r.json.error.code, `${method} ${url}`).toBe('not_found');
    }
    const list = await call(t.app, { method: 'GET', url: '/api/projects?archived=true' });
    expect(list.json.items.map((p: { id: string }) => p.id)).not.toContain(projectId);

    // nothing changed
    const [p] = await db.select().from(projects).where((await import('drizzle-orm')).eq(projects.id, projectId));
    expect(p).toMatchObject({ name: 'Not yours', archivedAt: null });
  });
});

describe('local signed links', () => {
  it('serve the file until they expire, and refuse a wrong signature', async () => {
    const p = await newProject('Links');
    const up = await upload(p.id, 'flare.webp');
    const [row] = await t.database.db.select().from(assets).where((await import('drizzle-orm')).eq(assets.id, up.json.id));
    const url = await t.storage.signedUrl(row!.storageKey, { expiresInS: 60 });
    const ok = await call(t.app, { method: 'GET', url });
    expect(ok.status).toBe(200);
    expect(Buffer.compare(ok.body, await fixture('flare.webp'))).toBe(0);
    const bad = await call(t.app, { method: 'GET', url: url.replace(/sig=.{4}/, 'sig=AAAA') });
    expect(bad.status).toBe(404);
    const expired = await t.storage.signedUrl(row!.storageKey, { expiresInS: -1 });
    expect((await call(t.app, { method: 'GET', url: expired })).status).toBe(404);
  });
});
