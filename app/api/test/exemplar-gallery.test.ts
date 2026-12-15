// The exemplar gallery (spec 80a, the studio's side): the exemplars with their looping clips and stills, a new effect
// from one in a colour and on a move, and one as the next version of an open effect.
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Renderer } from '../src/agent/render';
import { createStandInRenderer } from '../src/agent/render';
import { graphHash, readClipIndex } from '../src/exemplar-clips';
import { DEFAULT_EXEMPLARS_DIR, loadExemplars, loadPalettes } from '../src/tools/exemplars';
import { call, makeApp, type TestApp } from './helpers';

const WEBM = '1a45dfa3'; // EBML header
const all = loadExemplars();

let t: TestApp;
let projectId: string;
let humanoidMoves: { id: string; animation: string }[];
beforeAll(async () => {
  t = await makeApp();
  projectId = (await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'Gallery' } })).json.id;
  const chars = (await call(t.app, { method: 'GET', url: `/api/projects/${projectId}/characters` })).json.items;
  const humanoid = chars.find((c: { source: string }) => c.source === 'default:humanoid');
  humanoidMoves = (await call(t.app, { method: 'GET', url: `/api/characters/${humanoid.id}` })).json.moves;
});
afterAll(async () => {
  await t.close();
});
const moveId = (animation: string) => humanoidMoves.find((m) => m.animation === animation)!.id;

describe('the gallery list', () => {
  it('lists the 90 exemplars with their clip, still and card, and the palettes with swatches', async () => {
    const r = await call(t.app, { method: 'GET', url: '/api/exemplars' });
    expect(r.status).toBe(200);
    expect(r.json.items).toHaveLength(90);
    const spin = r.json.items.find((e: { name: string }) => e.name === 'stylized__spin_strike');
    expect(spin).toMatchObject({
      style: 'stylized',
      kind: 'spin_strike',
      move: 'strike_spin',
      palette: 'lightning',
      clip: '/api/exemplars/stylized__spin_strike/clip',
      poster: '/api/exemplars/stylized__spin_strike/poster',
    });
    expect(spin.card).toMatch(/\*\*What\.\*\*/);
    expect(['ready', 'on_request', 'unavailable']).toContain(spin.clipState);
    expect(r.json.palettes.map((p: { name: string }) => p.name)).toContain('team_red');
    for (const p of r.json.palettes) expect(p.colors, p.name).toHaveLength(3);
  });

  it('ships a clip and a still for every exemplar, stamped with its graph', () => {
    const index = readClipIndex(join(DEFAULT_EXEMPLARS_DIR, 'clips'));
    for (const e of all) expect(index[e.name]?.hash, `${e.name}: run npm run exemplar-clips`).toMatch(/^[0-9a-f]{16}$/);
  });

  it('serves a shipped clip as webm and its still as JPEG', async () => {
    const index = readClipIndex(join(DEFAULT_EXEMPLARS_DIR, 'clips'));
    const fresh = all.find((e) => index[e.name]?.hash === graphHash(e.graph));
    expect(fresh, 'at least one shipped clip shows its exemplar as it is').toBeDefined();
    const clip = await call(t.app, { method: 'GET', url: `/api/exemplars/${fresh!.name}/clip` });
    expect(clip.status).toBe(200);
    expect(clip.headers['content-type']).toBe('video/webm');
    expect(clip.body.subarray(0, 4).toString('hex')).toBe(WEBM);
    const still = await call(t.app, { method: 'GET', url: `/api/exemplars/${fresh!.name}/poster` });
    expect(still.headers['content-type']).toBe('image/jpeg');
    expect(still.body.subarray(0, 2).toString('hex')).toBe('ffd8');
    expect((await call(t.app, { method: 'GET', url: '/api/exemplars/nope/clip' })).status).toBe(404);
  });

  it('reads the palettes from the catalogue and the engine', () => {
    const fire = loadPalettes().find((p) => p.name === 'fire');
    expect(fire).toEqual({ name: 'fire', description: expect.stringContaining('flames'), colors: ['#ff7a12', '#ffd04a', '#fff8e0'] });
  });
});

describe('clips of a changed exemplar', () => {
  let dir: string;
  beforeAll(async () => {
    // one exemplar without shipped clips, as after an edit that nobody rendered yet
    dir = await mkdtemp(join(tmpdir(), 'fx-exemplars-'));
    await mkdir(join(dir, 'stylized'), { recursive: true });
    for (const f of ['stylized__dash.fx.json', 'stylized__dash.md']) await copyFile(join(DEFAULT_EXEMPLARS_DIR, 'stylized', f), join(dir, 'stylized', f));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('says how to get one when the server cannot render', async () => {
    const a = await makeApp({ exemplarsDir: dir });
    try {
      const list = await call(a.app, { method: 'GET', url: '/api/exemplars' });
      expect(list.json.items[0].clipState).toBe('unavailable');
      const r = await call(a.app, { method: 'GET', url: '/api/exemplars/stylized__dash/clip' });
      expect(r.status).toBe(404);
      expect(r.json.error.code).toBe('clip_missing');
      expect(r.json.error.message).toMatch(/GODOT_PATH|npm run exemplar-clips/);
    } finally {
      await a.close();
    }
  });

  it('renders it once on request and keeps it', async () => {
    const stand = createStandInRenderer();
    let renders = 0;
    const renderer: Renderer = {
      ...stand,
      clip: async (g, o) => {
        renders += 1;
        return stand.clip!(g, o);
      },
    };
    const a = await makeApp({ exemplarsDir: dir, judge: { renderer } });
    try {
      if (!a.media.ffmpeg) return; // encoding needs ffmpeg
      expect((await call(a.app, { method: 'GET', url: '/api/exemplars' })).json.items[0].clipState).toBe('on_request');
      const [clip, still] = await Promise.all([
        call(a.app, { method: 'GET', url: '/api/exemplars/stylized__dash/clip' }),
        call(a.app, { method: 'GET', url: '/api/exemplars/stylized__dash/poster' }),
      ]);
      expect(clip.status).toBe(200);
      expect(clip.body.subarray(0, 4).toString('hex')).toBe(WEBM);
      expect(still.body.subarray(0, 2).toString('hex')).toBe('ffd8');
      expect(renders).toBe(1);
      expect((await call(a.app, { method: 'GET', url: '/api/exemplars' })).json.items[0].clipState).toBe('ready');
      await call(a.app, { method: 'GET', url: '/api/exemplars/stylized__dash/clip' });
      expect(renders).toBe(1);
    } finally {
      await a.close();
    }
  });
});

describe('a new effect from an exemplar', () => {
  const create = (payload: object) => call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects/from-exemplar`, payload });

  it('takes the exemplar as it is: its graph as version 1, on the humanoid move it is made on', async () => {
    const e = all.find((x) => x.name === 'realistic__spin_strike')!;
    const r = await create({ exemplar: e.name });
    expect(r.status).toBe(201);
    expect(r.json.effect).toMatchObject({ name: 'Spin lightning strike', stylePack: 'realistic', target: 'desktop', moveId: moveId('strike_spin') });
    expect(r.json.warnings).toEqual([]);
    const v = r.json.version;
    expect(v.number).toBe(1);
    expect(v.note).toBe('From exemplar realistic__spin_strike');
    expect(v.graph.layers).toEqual(e.graph.layers);
    expect(v.graph.camera).toEqual(e.graph.camera);
    expect(v.graph.impact).toBe(e.graph.impact);
  });

  it('plays it in another colour and sets it up on another move', async () => {
    const e = all.find((x) => x.name === 'stylized__spin_strike')!;
    const r = await create({ exemplar: e.name, name: 'Fire spin', palette: 'fire', moveId: moveId('strike_heavy'), description: 'A spin in fire' });
    expect(r.status).toBe(201);
    expect(r.json.effect).toMatchObject({ name: 'Fire spin', description: 'A spin in fire', moveId: moveId('strike_heavy') });
    const g = r.json.version.graph;
    expect(g.palette).toBe('fire');
    expect(g.stage.performer.animation).toBe('strike_heavy');
    expect(g.layers).toHaveLength(e.graph.layers.length);
    expect(r.json.version.note).toBe('From exemplar stylized__spin_strike, palette fire, fire kit, on Humanoid strike heavy');
  });

  it('refuses an unknown exemplar or palette, naming the choices', async () => {
    const a = await create({ exemplar: 'stylized__nope' });
    expect(a.status).toBe(400);
    expect(a.json.error.message).toContain('stylized__dash');
    const b = await create({ exemplar: 'stylized__dash', palette: 'pink' });
    expect(b.status).toBe(400);
    expect(b.json.error.message).toContain('team_blue');
  });
});

describe('an exemplar as the next version', () => {
  it('saves it on the open effect, keeps the sounds, and moves the effect to the exemplar\'s move', async () => {
    const made = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Open one' } });
    const id = made.json.effect.id;
    const r = await call(t.app, { method: 'POST', url: `/api/effects/${id}/exemplar`, payload: { exemplar: 'stylized__projectile', palette: 'frost' } });
    expect(r.status).toBe(201);
    expect(r.json.version.number).toBe(2);
    expect(r.json.version.graph.palette).toBe('frost');
    expect(r.json.version.graph.name).toBe('Open one');
    expect(r.json.effect.moveId).toBe(moveId('shoot'));
    expect(r.json.version.note).toBe('From exemplar stylized__projectile, palette frost, frost kit');
    const bad = await call(t.app, { method: 'POST', url: `/api/effects/${id}/exemplar`, payload: {} });
    expect(bad.status).toBe(400);
  });

  it('is not open to another user', async () => {
    const made = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Mine' } });
    const other = await t.otherUser();
    const { createTools } = await import('../src/tools');
    const tools = createTools({ db: t.database.db, storage: t.storage, tmpDir: t.dir, media: t.media });
    await expect(tools.useExemplar(other, { effectId: made.json.effect.id, exemplar: 'stylized__dash' })).rejects.toMatchObject({ status: 404 });
    await expect(tools.createEffectFromExemplar(other, { projectId, exemplar: 'stylized__dash' })).rejects.toMatchObject({ status: 404 });
  });
});
