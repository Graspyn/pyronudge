// Characters and their moves (spec 50): every project has the humanoid and "none", an uploaded .glb becomes a
// character with one move per animation, every effect belongs to a move, the measured motion is served per move, an
// older database is brought up to date without losing anything, and an effect made for a move starts cut to it.
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkGlb, HUMANOID, MOTION_VERSION, NO_ANIMATION, NO_CHARACTER, type MoveAnalysis } from '@fx/shared';
import { ensureDefaultCharacters } from '../src/characters';
import sharp from 'sharp';
import { createMotionAnalyser, type MotionAnalyser } from '../src/characters/analyse';
import { createTurntableRenderer } from '../src/characters/turntable';
import { DEFAULT_ENGINE_DIR } from '../src/compose/engine';
import { openDatabase } from '../src/db';
import * as schema from '../src/db/schema';
import { newId } from '../src/ids';
import { call, effectsDir, fixture, makeApp, multipart, type TestApp } from './helpers';

const FRAME = 1 / 60;
const sample = async (name: string) => JSON.parse(await readFile(join(effectsDir, name), 'utf8'));

/** A stand-in for the engine: every asked move gets a contact at 0.5 s. */
const fakeMotion: MotionAnalyser = async (req) => {
  calls.push(req.character);
  return Object.fromEntries(
    (req.moves ?? []).map((m) => [
      m,
      {
        version: MOTION_VERSION,
        move: m,
        length: 0.8,
        loop: false,
        role: 'strike',
        events: { contact: { t: 0.5, confidence: 0.9, source: 'measured' } },
        phases: [{ name: 'strike', start: 0, end: 0.5 }],
        shape: {
          reach: 1,
          swing_anchor: 'weapon_tip',
          peak_speed: 3,
          peak_t: 0.45,
          fast_window: [0.4, 0.5],
          arc: null,
          ground_contacts: [],
        },
        tracks: { rate: 30, anchors: { hips: { p: [[0, 1, 0]], v: [[0, 0, 0]], s: [0] } } },
      } satisfies MoveAnalysis,
    ]),
  );
};
let calls: string[] = [];

let t: TestApp;
let projectId: string;
beforeAll(async () => {
  t = await makeApp({ motion: fakeMotion });
  projectId = (await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'Heroes' } })).json.id;
});
afterAll(async () => {
  await t.close();
});

const characters = async (p = projectId) => (await call(t.app, { method: 'GET', url: `/api/projects/${p}/characters` })).json.items;
const character = async (id: string) => (await call(t.app, { method: 'GET', url: `/api/characters/${id}` })).json;

describe('characters of a project', () => {
  it('has the humanoid and "none" from the start', async () => {
    const list = await characters();
    expect(list.map((c: { source: string }) => c.source)).toEqual([HUMANOID, NO_CHARACTER]);
    const h = await character(list[0].id);
    expect(h.name).toBe('Humanoid');
    expect(h.moves.map((m: { name: string }) => m.name)).toEqual([
      'block', 'cast', 'hit_heavy', 'hit_light', 'idle', 'knockdown', 'shoot', 'strike_heavy', 'strike_light', 'strike_spin',
    ]);
    const heavy = h.moves.find((m: { name: string }) => m.name === 'strike_heavy');
    expect(heavy.role).toBe('strike');
    expect(heavy.analysisVersion).toBe(MOTION_VERSION);
    expect(Math.abs(heavy.events.contact.t - 0.49)).toBeLessThanOrEqual(2 * FRAME);
    expect(heavy.phases.map((p: { name: string }) => p.name)).toEqual(['anticipation', 'strike', 'follow_through', 'recovery']);
    const none = await character(list[1].id);
    expect(none.moves.map((m: { name: string; animation: string }) => [m.name, m.animation])).toEqual([[NO_ANIMATION, '']]);
  });

  it('serves the measured motion of a move, with tracks only when asked', async () => {
    const h = await character((await characters())[0].id);
    const light = h.moves.find((m: { name: string }) => m.name === 'strike_light');
    const r = await call(t.app, { method: 'GET', url: `/api/moves/${light.id}/analysis` });
    expect(r.status).toBe(200);
    expect(r.json.character.source).toBe(HUMANOID);
    expect(r.json.analysis.shape.arc.direction).toBe('overhead');
    expect(r.json.analysis.tracks).toBeUndefined();
    const w = await call(t.app, { method: 'GET', url: `/api/moves/${light.id}/analysis?from=0.2&to=0.4` });
    const tip = w.json.analysis.tracks.anchors.weapon_tip;
    expect(tip.p.length).toBe(7); // 0.2 to 0.4 s at 30 Hz
    expect(w.json.analysis.tracks.from).toBeCloseTo(0.2);
  });

  it('makes a character with one move per animation from an uploaded .glb and measures it', async () => {
    calls = [];
    const file = multipart('slow.glb', await fixture('characters/test_slow.glb'));
    const up = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/assets`, ...file });
    expect(up.status).toBe(201);
    const list = await characters();
    expect(list.map((c: { source: string }) => c.source)).toEqual([HUMANOID, NO_CHARACTER, `asset:${up.json.id}`]);
    const c = await character(list[2].id);
    expect(c.name).toBe('slow');
    expect(c.moves.map((m: { name: string }) => m.name)).toEqual(['attack_overhead', 'idle']);
    expect(c.moves[0].role).toBe('strike');
    const move = c.moves[0];
    const a = await call(t.app, { method: 'GET', url: `/api/moves/${move.id}/analysis` });
    expect(a.json.analysis.events.contact.t).toBe(0.5);
    expect(calls.length).toBeGreaterThanOrEqual(1);
    // a changed mapping forgets the measurement; it is measured again on the next use
    const asset = (await call(t.app, { method: 'GET', url: `/api/assets/${up.json.id}` })).json;
    await call(t.app, { method: 'PATCH', url: `/api/assets/${up.json.id}/character`, payload: { mapping: asset.meta.character.mapping } });
    expect((await character(list[2].id)).moves[0].analysisVersion).toBeNull();
    calls = [];
    await call(t.app, { method: 'GET', url: `/api/moves/${move.id}/analysis` });
    expect(calls).toEqual([`asset:${up.json.id}`]);
    // deleting the file archives the character
    await call(t.app, { method: 'DELETE', url: `/api/assets/${up.json.id}` });
    expect((await characters()).length).toBe(2);
  });

  it('answers 503 when an uploaded character must be measured and there is no engine', async () => {
    const bare = await makeApp();
    const p = (await call(bare.app, { method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json.id;
    const file = multipart('hero.glb', await fixture('characters/test_profile.glb'));
    await call(bare.app, { method: 'POST', url: `/api/projects/${p}/assets`, ...file });
    const list = (await call(bare.app, { method: 'GET', url: `/api/projects/${p}/characters` })).json.items;
    const c = (await call(bare.app, { method: 'GET', url: `/api/characters/${list[2].id}` })).json;
    const r = await call(bare.app, { method: 'GET', url: `/api/moves/${c.moves[0].id}/analysis` });
    expect(r.status).toBe(503);
    expect(r.json.error.code).toBe('engine_missing');
    await bare.close();
  });

  it("answers 404 for another user's characters and moves", async () => {
    const other = await t.otherUser();
    const foreign = newId();
    await t.database.db.insert(schema.projects).values({ id: foreign, ownerId: other.id, name: 'Not yours' });
    await ensureDefaultCharacters(t.database.db, { id: foreign, ownerId: other.id });
    const [c] = await t.database.db.select().from(schema.characters).where(eq(schema.characters.projectId, foreign));
    const [m] = await t.database.db.select().from(schema.moves).where(eq(schema.moves.characterId, c!.id));
    expect((await call(t.app, { method: 'GET', url: `/api/projects/${foreign}/characters` })).status).toBe(404);
    expect((await call(t.app, { method: 'GET', url: `/api/characters/${c!.id}` })).status).toBe(404);
    expect((await call(t.app, { method: 'GET', url: `/api/moves/${m!.id}/analysis` })).status).toBe(404);
    expect((await call(t.app, { method: 'POST', url: `/api/characters/${c!.id}/analyse` })).status).toBe(404);
    expect((await call(t.app, { method: 'GET', url: '/api/characters/not-an-id' })).status).toBe(404);
  });
});

describe('effects belong to a move', () => {
  const moveOf = async (effect: { characterId: string; moveId: string }) => {
    const c = await character(effect.characterId);
    return [c.source, c.moves.find((m: { id: string }) => m.id === effect.moveId)?.name];
  };
  const create = async (graph: unknown, name = 'E') =>
    (await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name, graph } })).json.effect;

  it('follows the stage: performer move, the target for hits, "none" without anybody', async () => {
    const heavy = await sample('samples/warrior_king__heavy_slam__fire.fx.json');
    expect(await moveOf(await create(heavy))).toEqual([HUMANOID, 'strike_heavy']);
    const melee = await sample('samples/knight__melee_hit__team_blue.fx.json');
    expect(await moveOf(await create(melee))).toEqual([HUMANOID, 'strike_light']);
    expect(await moveOf(await create({ ...melee, role: 'buff' }))).toEqual([HUMANOID, 'idle']);
    expect(await moveOf(await create({ ...melee, role: 'hit' }))).toEqual([HUMANOID, 'hit_light']);
    expect(await moveOf(await create({ ...melee, role: 'area' }))).toEqual([HUMANOID, 'cast']);
    const nobody = { ...melee, role: 'hit', stage: { target: { character: 'none' } } };
    expect(await moveOf(await create(nobody))).toEqual([NO_CHARACTER, NO_ANIMATION]);
    // an empty effect has no role: the fallback is a hit on the target
    const empty = await create(undefined);
    expect(await moveOf(empty)).toEqual([HUMANOID, 'hit_light']);
  });

  it('keeps the move of the original in a copy', async () => {
    const melee = await sample('samples/knight__melee_hit__team_blue.fx.json');
    const e = await create(melee);
    const dup = (await call(t.app, { method: 'POST', url: `/api/effects/${e.id}/duplicate` })).json.effect;
    expect([dup.characterId, dup.moveId]).toEqual([e.characterId, e.moveId]);
  });

  it('counts effects per character and move', async () => {
    const list = await characters();
    const h = await character(list[0].id);
    expect(list[0].effectCount).toBeGreaterThanOrEqual(8);
    expect(h.moves.find((m: { name: string }) => m.name === 'strike_light').effectCount).toBeGreaterThanOrEqual(3);
  });
});

describe('an effect made for a move', () => {
  const heavyMove = async () => {
    const h = await character((await characters())[0].id);
    return h.moves.find((m: { name: string }) => m.name === 'strike_heavy');
  };
  const humanoid = async () => (await sample('schema/humanoid_moves.json')).moves.strike_heavy as MoveAnalysis;

  it('starts with the stage, impact, length and phases of the move, and a trail over the fast window', async () => {
    const move = await heavyMove();
    const a = await humanoid();
    const graph = { format: 'fxgraph', version: '0.2', length: 1, impact: 0.1, layers: [{ type: 'trail' }] };
    const r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Cut', graph, moveId: move.id } });
    expect(r.status).toBe(201);
    expect([r.json.effect.characterId, r.json.effect.moveId]).toEqual([move.characterId, move.id]);
    const g = r.json.version.graph;
    expect(g.role).toBe('strike');
    expect(g.impact).toBe(a.events.contact!.t);
    expect(g.length).toBe(a.length);
    expect(g.phases.map((p: { name: string }) => p.name)).toEqual(a.phases.map((p) => p.name));
    expect(g.stage.performer).toMatchObject({ character: 'default:fighter', animation: 'strike_heavy', start: 0 });
    const [fw0, fw1] = a.shape.fast_window!;
    expect(g.layers[0].start).toBeGreaterThanOrEqual(fw0);
    expect(g.layers[0].start + g.layers[0].life).toBeLessThanOrEqual(fw1 + 1e-9);

    // a trail added later gets the window too, unless it brings its own times
    const e = await call(t.app, {
      method: 'POST',
      url: `/api/effects/${r.json.effect.id}/edits`,
      payload: { edits: [{ op: 'add', layer: { type: 'trail' } }, { op: 'add', layer: { type: 'trail', start: 0.1 } }] },
    });
    expect(e.status).toBe(201);
    expect(e.json.graph.layers[1].start).toBe(g.layers[0].start);
    expect(e.json.graph.layers[2]).toEqual({ type: 'trail', start: 0.1 });

    // the move as the agent reads it: compact, tracks only for a window
    const m = await call(t.app, { method: 'GET', url: `/api/effects/${r.json.effect.id}/move-analysis` });
    expect(m.status).toBe(200);
    expect(m.json.move.name).toBe('strike_heavy');
    expect(m.json.analysis.events.contact.t).toBe(a.events.contact!.t);
    expect(m.json.analysis.slash.polar).toBe(true);
    expect(m.json.analysis.tracks).toBeUndefined();
    const w = await call(t.app, { method: 'GET', url: `/api/effects/${r.json.effect.id}/move-analysis?from=0.4&to=0.5` });
    expect(w.json.analysis.tracks.anchors.weapon_tip.p.length).toBe(4);
  });

  it('answers without analysis for an effect without a move, 404 for a foreign move, 400 for another project', async () => {
    const melee = await sample('samples/knight__melee_hit__team_blue.fx.json');
    const plain = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'P', graph: melee } });
    await t.database.db.update(schema.effects).set({ moveId: null }).where(eq(schema.effects.id, plain.json.effect.id));
    const none = await call(t.app, { method: 'GET', url: `/api/effects/${plain.json.effect.id}/move-analysis` });
    expect(none.json).toEqual({ move: null, character: null, analysis: null });

    const other = await t.otherUser();
    const foreign = newId();
    await t.database.db.insert(schema.projects).values({ id: foreign, ownerId: other.id, name: 'Not yours' });
    await ensureDefaultCharacters(t.database.db, { id: foreign, ownerId: other.id });
    const [c] = await t.database.db.select().from(schema.characters).where(eq(schema.characters.projectId, foreign));
    const [m] = await t.database.db.select().from(schema.moves).where(eq(schema.moves.characterId, c!.id));
    const payload = { name: 'X', moveId: m!.id };
    expect((await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload })).status).toBe(404);

    const second = (await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'Second' } })).json.id;
    const move = await heavyMove();
    const r = await call(t.app, { method: 'POST', url: `/api/projects/${second}/effects`, payload: { name: 'X', moveId: move.id } });
    expect(r.status).toBe(400);

    const [fe] = await t.database.db
      .insert(schema.effects)
      .values({ id: newId(), ownerId: other.id, projectId: foreign, name: 'F', stylePack: 'stylized-mobile', target: 'mobile' })
      .returning();
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${fe!.id}/move-analysis` })).status).toBe(404);
  });

  it('makes an effect for a move of an uploaded character even without the engine', async () => {
    const bare = await makeApp();
    const p = (await call(bare.app, { method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json.id;
    const up = await call(bare.app, { method: 'POST', url: `/api/projects/${p}/assets`, ...multipart('hero.glb', await fixture('characters/test_profile.glb')) });
    const list = (await call(bare.app, { method: 'GET', url: `/api/projects/${p}/characters` })).json.items;
    const c = (await call(bare.app, { method: 'GET', url: `/api/characters/${list[2].id}` })).json;
    const swing = c.moves.find((m: { name: string }) => m.name === 'swing');
    const r = await call(bare.app, { method: 'POST', url: `/api/projects/${p}/effects`, payload: { name: 'S', moveId: swing.id } });
    expect(r.status).toBe(201);
    expect(r.json.effect.moveId).toBe(swing.id);
    expect(r.json.version.graph.stage.performer).toMatchObject({ character: `asset:${up.json.id}`, animation: 'swing', start: 0 });
    await bare.close();
  });
});

describe('the character page (part 3)', () => {
  it('keeps event times set by hand: they win in the move, its phases and effects made for it; null takes one back', async () => {
    const h = await character((await characters())[0].id);
    const light = h.moves.find((m: { name: string }) => m.name === 'strike_light');
    const r = await call(t.app, { method: 'PATCH', url: `/api/moves/${light.id}/events`, payload: { events: { contact: 0.4 } } });
    expect(r.status).toBe(200);
    expect(r.json.events.contact).toEqual({ t: 0.4, confidence: 1, source: 'user' });
    expect(r.json.corrections).toEqual({ contact: 0.4 });
    expect(r.json.phases.find((p: { name: string }) => p.name === 'follow_through').start).toBe(0.4);
    const again = (await character(h.id)).moves.find((m: { id: string }) => m.id === light.id);
    expect(again.events.contact.t).toBe(0.4);
    const a = await call(t.app, { method: 'GET', url: `/api/moves/${light.id}/analysis` });
    expect(a.json.analysis.events.contact.source).toBe('user');
    const made = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Fixed', moveId: light.id } });
    expect(made.json.version.graph.impact).toBe(0.4);

    expect((await call(t.app, { method: 'PATCH', url: `/api/moves/${light.id}/events`, payload: { events: { contact: 9 } } })).status).toBe(400);
    expect((await call(t.app, { method: 'PATCH', url: `/api/moves/${light.id}/events`, payload: { events: {} } })).status).toBe(400);
    const back = await call(t.app, { method: 'PATCH', url: `/api/moves/${light.id}/events`, payload: { events: { contact: null } } });
    expect(back.json.events.contact.source).toBe('measured');
    expect(back.json.corrections).toEqual({});
  });

  it('renders the turntable of an uploaded character after the upload and serves it; 404 without one', async () => {
    const png = Buffer.from('89504e470d0a1a0a', 'hex');
    const asked: string[] = [];
    const app = await makeApp({ motion: fakeMotion, turntable: async (req) => (asked.push(req.character), png) });
    const p = (await call(app.app, { method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json.id;
    const up = await call(app.app, { method: 'POST', url: `/api/projects/${p}/assets`, ...multipart('hero.glb', await fixture('characters/test_profile.glb')) });
    const list = async () => (await call(app.app, { method: 'GET', url: `/api/projects/${p}/characters` })).json.items;
    await expect.poll(async () => (await list())[2]?.turntable, { timeout: 5000 }).toBe(true);
    expect(asked).toEqual([`asset:${up.json.id}`]);
    const [humanoid, , hero] = await list();
    expect(humanoid.turntable).toBe(false); // the web app has the humanoid's
    const r = await app.app.inject({ method: 'GET', url: `/api/characters/${hero.id}/turntable` });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/png');
    expect(r.rawPayload.equals(png)).toBe(true);
    expect((await app.app.inject({ method: 'GET', url: `/api/characters/${humanoid.id}/turntable` })).statusCode).toBe(404);
    await app.close();
  });

  it("answers 404 for another user's move events and turntables", async () => {
    const other = await t.otherUser();
    const foreign = newId();
    await t.database.db.insert(schema.projects).values({ id: foreign, ownerId: other.id, name: 'Not yours' });
    await ensureDefaultCharacters(t.database.db, { id: foreign, ownerId: other.id });
    const [c] = await t.database.db.select().from(schema.characters).where(eq(schema.characters.projectId, foreign));
    const [m] = await t.database.db.select().from(schema.moves).where(eq(schema.moves.characterId, c!.id));
    expect((await call(t.app, { method: 'PATCH', url: `/api/moves/${m!.id}/events`, payload: { events: { contact: 0.1 } } })).status).toBe(404);
    expect((await call(t.app, { method: 'GET', url: `/api/characters/${c!.id}/turntable` })).status).toBe(404);
  });
});

describe('an older database', () => {
  it('gets the default characters, a character per .glb and every effect assigned, and loses nothing', async () => {
    // a database at migration 0007 (before characters), with a project, effects and an uploaded character
    const dir = await mkdtemp(join(tmpdir(), 'fx-migrate-'));
    const old = join(dir, 'drizzle');
    const src = join(import.meta.dirname, '../drizzle');
    await cp(src, old, { recursive: true });
    const journal = JSON.parse(await readFile(join(old, 'meta/_journal.json'), 'utf8'));
    const keep = journal.entries.filter((e: { idx: number }) => e.idx <= 7);
    await writeFile(join(old, 'meta/_journal.json'), JSON.stringify({ ...journal, entries: keep }));
    for (const f of await readdir(old)) if (/^\d{4}_/.test(f) && Number(f.slice(0, 4)) > 7) await rm(join(old, f));
    const pgDir = join(dir, 'db');
    const client = new PGlite(pgDir);
    const db = drizzle({ client, schema });
    await migrate(db, { migrationsFolder: old });
    const user = { id: newId(), email: 'old@local', name: 'Old' };
    const project = { id: newId(), ownerId: user.id, name: 'Old project' };
    await client.query('insert into users (id, email, name) values ($1, $2, $3)', [user.id, user.email, user.name]);
    await client.query('insert into projects (id, owner_id, name) values ($1, $2, $3)', [project.id, user.id, project.name]);
    const glb = await fixture('characters/test_profile.glb');
    const check = checkGlb(new Uint8Array(glb));
    if (!check.ok) throw new Error('fixture');
    const assetId = newId();
    await client.query(
      `insert into assets (id, owner_id, project_id, kind, file_name, mime, bytes, sha256, storage_key, meta)
       values ($1, $2, $3, 'character', 'hero.glb', 'model/gltf-binary', $4, 'x', 'k', $5)`,
      [assetId, user.id, project.id, glb.length, JSON.stringify({ character: check.info })],
    );
    const files = (await readdir(join(effectsDir, 'stylized-mobile'))).filter((f) => f.endsWith('.fx.json')).slice(0, 20);
    const addEffect = async (name: string, graph: unknown) => {
      const id = newId();
      await client.query(
        `insert into effects (id, owner_id, project_id, name, style_pack, target)
         values ($1, $2, $3, $4, 'stylized-mobile', 'mobile')`,
        [id, user.id, project.id, name],
      );
      await client.query('insert into effect_versions (id, effect_id, number, graph) values ($1, $2, 1, $3)', [
        newId(),
        id,
        JSON.stringify(graph),
      ]);
      return id;
    };
    for (const f of files) await addEffect(f, await sample(`stylized-mobile/${f}`));
    // one effect on the uploaded character
    const melee = await sample('samples/knight__melee_hit__team_blue.fx.json');
    const own = await addEffect('own', { ...melee, stage: { performer: { character: `asset:${assetId}`, animation: 'swing' } } });
    const total =
      'select (select count(*) from effects)::int + (select count(*) from effect_versions)::int + (select count(*) from assets)::int as n';
    const before = await client.query<{ n: number }>(total);
    await client.close();

    // the new server opens it
    const opened = await openDatabase({ pgliteDir: pgDir });
    const ndb = opened.db;
    const chars = await ndb.select().from(schema.characters).where(eq(schema.characters.projectId, project.id));
    expect(chars.map((c) => c.source).sort()).toEqual([`asset:${assetId}`, HUMANOID, NO_CHARACTER].sort());
    const all = await ndb.select().from(schema.effects).where(eq(schema.effects.projectId, project.id));
    expect(all.length).toBe(21);
    expect(all.every((e) => e.characterId && e.moveId)).toBe(true);
    const ownRow = all.find((e) => e.id === own)!;
    expect(ownRow.characterId).toBe(chars.find((c) => c.source === `asset:${assetId}`)!.id);
    const [swing] = await ndb.select().from(schema.moves).where(eq(schema.moves.id, ownRow.moveId!));
    expect(swing!.animation).toBe('swing');
    const hum = await ndb.select().from(schema.moves).where(eq(schema.moves.characterId, chars.find((c) => c.source === HUMANOID)!.id));
    expect(hum.length).toBe(10);
    expect(hum.every((m) => m.analysisVersion === MOTION_VERSION)).toBe(true);
    // opening again changes nothing
    await opened.close();
    const again = await openDatabase({ pgliteDir: pgDir });
    expect((await again.db.select().from(schema.characters)).length).toBe(3);
    expect((await again.db.select().from(schema.moves)).length).toBe(10 + 1 + 2);
    const after = await again.db.execute<{ n: number }>(total);
    expect(after.rows[0]!.n).toBe(before.rows[0]!.n);
    await again.close();
    await rm(dir, { recursive: true, force: true });
  });
});

// Needs Godot: GODOT_PATH=/path/to/godot npm test
describe.skipIf(!process.env.GODOT_PATH)('the engine measures an uploaded character', () => {
  // the arm passes nearest the target's chest at 0.594 s (worked out in engine/tools/test_motion.gd)
  it('finds the contact of the slow test swing within 3 frames of its closest approach at 0.594 s', async () => {
    const motion = createMotionAnalyser({ godotPath: process.env.GODOT_PATH!, engineDir: DEFAULT_ENGINE_DIR });
    const glb = await fixture('characters/test_slow.glb');
    const check = checkGlb(new Uint8Array(glb));
    if (!check.ok) throw new Error('fixture');
    const out = await motion({
      character: 'asset:x',
      glb,
      mapping: check.info.mapping as Record<string, string>,
      loop: {},
      events: {},
      moves: ['attack_overhead'],
    });
    expect(Math.abs(out.attack_overhead!.events.contact!.t - 0.594)).toBeLessThanOrEqual(3 * FRAME);
    expect(out.attack_overhead!.version).toBe(MOTION_VERSION);
  }, 60_000);

  it('renders the turntable picture: 8 views of 160 x 200 side by side', async () => {
    const render = createTurntableRenderer({ godotPath: process.env.GODOT_PATH!, engineDir: DEFAULT_ENGINE_DIR });
    const glb = await fixture('characters/test_profile.glb');
    const check = checkGlb(new Uint8Array(glb));
    if (!check.ok) throw new Error('fixture');
    const png = await render({ character: 'asset:x', glb, mapping: check.info.mapping as Record<string, string> });
    const meta = await sharp(png).metadata();
    expect([meta.width, meta.height, meta.hasAlpha]).toEqual([1280, 200, true]);
  }, 60_000);
});

describe('use on another character (part 4)', () => {
  // the engine's analysis of test_slow.glb (effects/schema/test_slow_moves.json): a slower swing that lands later
  const slowMotion: MotionAnalyser = async (req) => {
    const stored = (await sample('schema/test_slow_moves.json')).moves as Record<string, MoveAnalysis>;
    return Object.fromEntries((req.moves ?? Object.keys(stored)).filter((m) => stored[m]).map((m) => [m, stored[m]!]));
  };
  let app: TestApp;
  let p: string;
  let heavyId: string;
  let slowId: string;
  let slowAsset: string;
  beforeAll(async () => {
    app = await makeApp({ motion: slowMotion });
    p = (await call(app.app, { method: 'POST', url: '/api/projects', payload: { name: 'Two' } })).json.id;
    const up = await call(app.app, { method: 'POST', url: `/api/projects/${p}/assets`, ...multipart('slow.glb', await fixture('characters/test_slow.glb')) });
    slowAsset = up.json.id;
    // as in engine/tools/test_motion.gd: the sword bone is the weapon tip (the guess makes it the grip)
    const mapping = { ...up.json.meta.character.mapping, weapon_tip: 'Sword' };
    delete mapping.weapon_grip;
    const set = await call(app.app, { method: 'PATCH', url: `/api/assets/${slowAsset}/character`, payload: { mapping } });
    expect(set.status).toBe(200);
    const list = (await call(app.app, { method: 'GET', url: `/api/projects/${p}/characters` })).json.items;
    const h = (await call(app.app, { method: 'GET', url: `/api/characters/${list[0].id}` })).json;
    heavyId = h.moves.find((m: { name: string }) => m.name === 'strike_heavy').id;
    const s = (await call(app.app, { method: 'GET', url: `/api/characters/${list[2].id}` })).json;
    slowId = s.moves.find((m: { name: string }) => m.name === 'attack_overhead').id;
  });
  afterAll(async () => {
    await app.close();
  });

  it('makes a new effect on the other move: impact at its contact, trail over its fast window, scaled by reach', async () => {
    const slow = (await sample('schema/test_slow_moves.json')).moves.attack_overhead as MoveAnalysis;
    const heavy = (await sample('schema/humanoid_moves.json')).moves.strike_heavy as MoveAnalysis;
    const graph = { format: 'fxgraph', version: '0.2', length: 1, layers: [{ type: 'trail', width: 0.3 }, { type: 'sprite', anchor: 'target:chest', start_at: 'impact' }] };
    const made = await call(app.app, { method: 'POST', url: `/api/projects/${p}/effects`, payload: { name: 'Heavy swing', graph, moveId: heavyId } });
    const r = await call(app.app, { method: 'POST', url: `/api/effects/${made.json.effect.id}/retarget`, payload: { moveId: slowId } });
    expect(r.status).toBe(201);
    expect(r.json.effect.name).toBe('Heavy swing on slow attack overhead');
    expect([r.json.effect.moveId, r.json.effect.id === made.json.effect.id]).toEqual([slowId, false]);
    expect(r.json.warnings).toEqual([]);
    const g = r.json.version.graph;
    expect(g.impact).toBe(slow.events.contact!.t);
    expect(g.stage.performer).toMatchObject({ character: `asset:${slowAsset}`, animation: 'attack_overhead', start: 0 });
    const [fw0, fw1] = slow.shape.fast_window!;
    expect(g.layers[0].start).toBeGreaterThanOrEqual(fw0);
    expect(g.layers[0].start + g.layers[0].life).toBeLessThanOrEqual(fw1 + 1e-9);
    expect(g.layers[1]).toEqual({ type: 'sprite', anchor: 'target:chest', start_at: 'impact' });
    expect(g.scale).toBeCloseTo(slow.shape.reach / heavy.shape.reach, 3);
    expect(r.json.version.note).toMatch(/used on slow attack overhead/);
    // the original stays as it was
    const orig = await call(app.app, { method: 'GET', url: `/api/effects/${made.json.effect.id}/versions/latest` });
    expect(orig.json.graph.impact).toBe(heavy.events.contact!.t);
    expect(orig.json.number).toBe(1);
  });

  it('refuses the same move, a move of another project, and answers 404 for what belongs to another user', async () => {
    const made = await call(app.app, { method: 'POST', url: `/api/projects/${p}/effects`, payload: { name: 'E', moveId: heavyId } });
    const id = made.json.effect.id;
    expect((await call(app.app, { method: 'POST', url: `/api/effects/${id}/retarget`, payload: { moveId: heavyId } })).status).toBe(400);
    expect((await call(app.app, { method: 'POST', url: `/api/effects/${id}/retarget`, payload: {} })).status).toBe(400);
    const second = (await call(app.app, { method: 'POST', url: '/api/projects', payload: { name: 'Other' } })).json.id;
    const list = (await call(app.app, { method: 'GET', url: `/api/projects/${second}/characters` })).json.items;
    const there = (await call(app.app, { method: 'GET', url: `/api/characters/${list[0].id}` })).json.moves[0].id;
    expect((await call(app.app, { method: 'POST', url: `/api/effects/${id}/retarget`, payload: { moveId: there } })).status).toBe(400);

    const other = await app.otherUser();
    const foreign = newId();
    await app.database.db.insert(schema.projects).values({ id: foreign, ownerId: other.id, name: 'Not yours' });
    await ensureDefaultCharacters(app.database.db, { id: foreign, ownerId: other.id });
    const [c] = await app.database.db.select().from(schema.characters).where(eq(schema.characters.projectId, foreign));
    const [m] = await app.database.db.select().from(schema.moves).where(eq(schema.moves.characterId, c!.id));
    expect((await call(app.app, { method: 'POST', url: `/api/effects/${id}/retarget`, payload: { moveId: m!.id } })).status).toBe(404);
    const [fe] = await app.database.db
      .insert(schema.effects)
      .values({ id: newId(), ownerId: other.id, projectId: foreign, name: 'F', stylePack: 'stylized-mobile', target: 'mobile' })
      .returning();
    expect((await call(app.app, { method: 'POST', url: `/api/effects/${fe!.id}/retarget`, payload: { moveId: slowId } })).status).toBe(404);
  });

  it('names weapon anchors a character has no bone for', async () => {
    const up = await call(app.app, { method: 'POST', url: `/api/projects/${p}/assets`, ...multipart('fox.glb', await fixture('characters/Fox.glb')) });
    const list = (await call(app.app, { method: 'GET', url: `/api/projects/${p}/characters` })).json.items;
    const fox = list.find((c: { source: string }) => c.source === `asset:${up.json.id}`);
    const moves = (await call(app.app, { method: 'GET', url: `/api/characters/${fox.id}` })).json.moves;
    const made = await call(app.app, { method: 'POST', url: `/api/projects/${p}/effects`, payload: { name: 'T', moveId: heavyId, graph: { format: 'fxgraph', version: '0.2', layers: [{ type: 'trail' }] } } });
    const r = await call(app.app, { method: 'POST', url: `/api/effects/${made.json.effect.id}/retarget`, payload: { moveId: moves[0].id } });
    expect(r.status).toBe(201);
    expect(r.json.warnings).toEqual([expect.stringMatching(/^weapon_tip: .*half a metre past the right hand/)]);
  });
});

describe('an effect made without a move', () => {
  it('goes on the humanoid move its description names, cut to it, and says why', async () => {
    const heavy = (await sample('schema/humanoid_moves.json')).moves.strike_heavy as MoveAnalysis;
    const h = await character((await characters())[0].id);
    const heavyId = h.moves.find((m: { name: string }) => m.name === 'strike_heavy').id;
    const r = await call(t.app, {
      method: 'POST',
      url: `/api/projects/${projectId}/effects`,
      payload: { name: 'Quake', description: 'A heavy overhead slam that cracks the ground' },
    });
    expect(r.status).toBe(201);
    expect(r.json.picked).toEqual({ move: 'strike_heavy', why: 'the description says "overhead": a heavy slam' });
    expect(r.json.effect.moveId).toBe(heavyId);
    const g = r.json.version.graph;
    expect(g.role).toBe('strike');
    expect(g.impact).toBe(heavy.events.contact!.t);
    expect(g.stage.performer).toMatchObject({ character: 'default:fighter', animation: 'strike_heavy', start: 0 });
    expect(g.stage.target).toEqual({ character: 'default:target', animation: 'hit_heavy' });
  });

  it('keeps the times of a graph with layers and the fallback when nothing names a move', async () => {
    const graph = { format: 'fxgraph', version: '0.2', impact: 0.15, length: 0.6, layers: [{ type: 'sprite', start: 0.15 }] };
    const r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Swipe', description: 'a quick slash', graph } });
    expect(r.json.picked.move).toBe('strike_light');
    const g = r.json.version.graph;
    expect([g.impact, g.layers[0].start]).toEqual([0.15, 0.15]);
    expect(g.stage.performer).toEqual({ character: 'default:fighter', animation: 'strike_light' });
    const glow = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Glow', description: 'a soft glow' } });
    expect(glow.json.picked).toBeNull();
    expect(glow.json.version.graph.stage).toBeUndefined();
  });
});
