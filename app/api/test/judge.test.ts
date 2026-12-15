import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { askedStyleOf, styleFamily, styleInText } from '@fx/shared';
import { contactSheet, createStandInRenderer, fiveFrames } from '../src/agent/render';
import { agentRuns, generationJobs, judgeRenders, judgeSignals } from '../src/db/schema';
import { newId } from '../src/ids';
import { canonical, darkFrames, defaultJudgeConcurrency, heldOutPair, userHash } from '../src/judge';
import { createPythonEmbedder, createStandInEmbedder, embedderAdvice, type Embedder } from '../src/judge/embed';
import { CLIP_MAX_BYTES, evenly, temporalFeatures } from '../src/judge/clip';
import type { JudgePython } from '../src/judge/python';
import type { Renderer } from '../src/agent/render';
import { loadConfig } from '../src/config';
import { createJudgePython } from '../src/judge/python';
import { DEFAULT_PIPELINE_DIR } from '../src/pipeline';
import { call, effectsDir, makeApp, type TestApp } from './helpers';

// The judge model, part a (spec 60): signals from use, ratings, the embeddings job and the rating page.

const sample = async () => JSON.parse(await readFile(join(effectsDir, 'samples/knight__melee_hit__team_blue.fx.json'), 'utf8'));

describe('styles', () => {
  it('names the family of a style pack and reads styles from words', () => {
    expect(styleFamily('stylized-mobile')).toBe('stylized');
    expect(styleFamily('realistic-hd')).toBe('realistic');
    expect(styleFamily('')).toBe('stylized');
    expect(styleInText('a realistic fire burst')).toBe('realistic');
    expect(styleInText('ein comichafter Treffer')).toBe('stylized');
    expect(styleInText('realistic but comic')).toBeNull();
    expect(styleInText('a fire burst')).toBeNull();
  });

  it('takes the asked style from the most direct source', () => {
    expect(askedStyleOf({ task: 'make it photoreal', description: 'comic slash', stylePack: 'stylized-mobile' })).toEqual({ style: 'realistic', from: 'task' });
    expect(askedStyleOf({ description: 'comic slash', stylePack: 'realistic-hd' })).toEqual({ style: 'stylized', from: 'description' });
    expect(askedStyleOf({ description: 'a slash', referencesStyle: 'realistic', stylePack: 'stylized-mobile' })).toEqual({ style: 'realistic', from: 'references' });
    expect(askedStyleOf({ description: 'a slash', stylePack: 'stylized-mobile' })).toEqual({ style: 'stylized', from: 'style_pack' });
  });

  it('compares graphs whatever the key order, and holds pairs out by the pair alone', () => {
    expect(canonical({ a: 1, b: [{ y: 2, x: 1 }] })).toBe(canonical({ b: [{ x: 1, y: 2 }], a: 1 }));
    const ids = Array.from({ length: 300 }, () => newId());
    const held = ids.slice(1).filter((id, i) => heldOutPair(ids[i]!, id)).length;
    expect(held).toBeGreaterThan(60);
    expect(held).toBeLessThan(140);
    expect(heldOutPair(ids[0]!, ids[1]!)).toBe(heldOutPair(ids[1]!, ids[0]!));
    expect(userHash('x')).toBe(userHash('x'));
    expect(userHash('x')).not.toContain('x');
  });
});

describe('the judge (spec 60, part a)', () => {
  let t: TestApp;
  let projectId: string;
  let benchOut: string;

  beforeAll(async () => {
    benchOut = await mkdtemp(join(tmpdir(), 'fx-judge-bench-'));
    t = await makeApp({
      judge: { embedder: createStandInEmbedder(), renderer: createStandInRenderer(), benchOutDir: benchOut, deleteWindowMs: 60_000 },
    });
    projectId = (await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'Judge' } })).json.id;
  });
  afterAll(async () => {
    await t.close();
    await rm(benchOut, { recursive: true, force: true });
  });

  const db = () => t.database.db;
  const signals = async () => db().select().from(judgeSignals);
  const clearSignals = async () => db().delete(judgeSignals);

  async function newEffect(name: string, description = '') {
    const graph = await sample();
    const r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name, graph, description } });
    expect(r.status).toBe(201);
    return { id: r.json.effect.id as string, graph };
  }

  /** Saves version 2 as the effect agent would, with its run. */
  async function aiVersion(effectId: string, graph: unknown, task: string | null, asked = 'stylized') {
    const v = await call(t.app, { method: 'POST', url: `/api/effects/${effectId}/versions`, payload: { graph, note: 'Effect agent: made it' } });
    expect(v.status).toBe(201);
    await db().insert(agentRuns).values({
      id: newId(),
      ownerId: t.user.id,
      projectId,
      effectId,
      task,
      askedStyle: asked,
      askedStyleFrom: task ? 'task' : 'style_pack',
      state: 'done',
      limitUsd: 1,
      versionNumber: v.json.number,
    });
    return v.json.number as number;
  }

  it('stores a rating with the asked and the got style, and nothing after opting out', async () => {
    await clearSignals();
    const e = await newEffect('Rated', 'a realistic fire burst');
    const r = await call(t.app, { method: 'POST', url: `/api/effects/${e.id}/rating`, payload: { rating: 'down', notAsked: true } });
    expect(r.status).toBe(201);
    expect(r.json).toEqual({ version: 1, stored: true });
    const [s] = await signals();
    expect(s).toMatchObject({ kind: 'rating', outcome: 0, notAsked: true, askedStyle: 'realistic', gotStyle: 'stylized', weight: 1, byOwner: true });
    expect(s!.userHash).toBe(userHash(t.user.id));
    expect(s!.userHash).not.toContain(t.user.id);

    const five = await call(t.app, { method: 'POST', url: `/api/effects/${e.id}/rating`, payload: { rating: 4 } });
    expect(five.status).toBe(201);
    expect((await signals()).map((x) => x.outcome).sort()).toEqual([0, 0.75]);
    expect((await call(t.app, { method: 'POST', url: `/api/effects/${e.id}/rating`, payload: { rating: 9 } })).status).toBe(400);

    expect((await call(t.app, { method: 'GET', url: '/api/me/judge' })).json).toEqual({ contribute: true, pairs: false });
    expect((await call(t.app, { method: 'PATCH', url: '/api/me/judge', payload: { contribute: false } })).json).toEqual({ contribute: false, pairs: false });
    const off = await call(t.app, { method: 'POST', url: `/api/effects/${e.id}/rating`, payload: { rating: 'up' } });
    expect(off.json.stored).toBe(false);
    expect(await signals()).toHaveLength(2);
    await call(t.app, { method: 'PATCH', url: '/api/me/judge', payload: { contribute: true } });
  });

  it('counts the first save after an AI change as kept (and applied), or as undone when it goes back', async () => {
    await clearSignals();
    const kept = await newEffect('Kept');
    const changed = { ...kept.graph, length: 0.9 };
    await aiVersion(kept.id, changed, 'make it longer');
    const edit = await call(t.app, { method: 'POST', url: `/api/effects/${kept.id}/versions`, payload: { graph: { ...changed, length: 1.1 } } });
    expect(edit.status).toBe(201);
    let rows = await signals();
    expect(rows.map((s) => s.kind).sort()).toEqual(['applied', 'kept']);
    expect(rows.find((s) => s.kind === 'applied')).toMatchObject({ outcome: 1, weight: 0.3 });
    expect(rows.find((s) => s.kind === 'applied')!.otherId).not.toBeNull();
    // only the first save after the AI's version counts
    await call(t.app, { method: 'POST', url: `/api/effects/${kept.id}/versions`, payload: { graph: kept.graph } });
    expect(await signals()).toHaveLength(2);

    await clearSignals();
    const undone = await newEffect('Undone');
    await aiVersion(undone.id, { ...undone.graph, length: 0.7 }, 'shorter');
    // the same graph as version 1, keys in another order
    const back = Object.fromEntries(Object.entries(undone.graph).reverse());
    await call(t.app, { method: 'POST', url: `/api/effects/${undone.id}/versions`, payload: { graph: back } });
    rows = await signals();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'undone', outcome: 0 });
  });

  it('counts deleting an effect soon after the AI made it against that version', async () => {
    await clearSignals();
    const e = await newEffect('Deleted');
    await aiVersion(e.id, { ...e.graph, length: 0.8 }, null);
    expect((await call(t.app, { method: 'DELETE', url: `/api/effects/${e.id}` })).status).toBe(200);
    const rows = await signals();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: 'deleted', outcome: 0 });

    // an effect the user made by hand is no signal
    await clearSignals();
    const own = await newEffect('Own');
    await call(t.app, { method: 'DELETE', url: `/api/effects/${own.id}` });
    expect(await signals()).toHaveLength(0);
  });

  it('downloads a version as a graph file and counts that as a weak good', async () => {
    await clearSignals();
    const e = await newEffect('Export me');
    const r = await call(t.app, { method: 'GET', url: `/api/effects/${e.id}/export` });
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toContain('Export_me.fx.json');
    expect(JSON.parse(r.body.toString()).format).toBe('fxgraph');
    expect((await signals())[0]).toMatchObject({ kind: 'exported', outcome: 1, weight: 0.3 });
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${e.id}/export?version=7` })).status).toBe(404);
  });

  it('embeds pending renders in a background job: five frames, the request and the references', async () => {
    const e = await newEffect('Embed me', 'a blue sword hit');
    await call(t.app, { method: 'POST', url: `/api/effects/${e.id}/rating`, payload: { rating: 'up' } });
    expect(await t.app.judge.pendingCount()).toBeGreaterThan(0);
    while ((await t.app.judge.tick()) > 0);
    const [r] = await db().select().from(judgeRenders).where(eq(judgeRenders.effectId, e.id));
    expect(r).toMatchObject({ state: 'done', embedModel: 'stand-in', dim: 5 });
    expect(r!.frames).toHaveLength(25);
    expect(r!.promptVec).toHaveLength(5);
    expect(r!.sheetKey).toBe(`judge/${r!.id}.png`);
    const jobs = await db().select().from(generationJobs).where(eq(generationJobs.kind, 'judge_embed'));
    expect(jobs.length).toBeGreaterThan(0);
    expect(jobs.every((j) => j.state === 'done' && j.projectId === null && j.costAmount === 0)).toBe(true);
    // the user's job list does not show them
    expect((await call(t.app, { method: 'GET', url: `/api/projects/${projectId}/jobs` })).json.items).toEqual([]);
    expect(await t.app.judge.pendingCount()).toBe(0);
  });

  it('cuts the five dark-plate frames out of a five-frame sheet', async () => {
    const out = await createStandInRenderer().render(await sample(), { texDir: tmpdir() });
    const five = await fiveFrames(out.sheet);
    const frames = await darkFrames(five);
    expect(frames).toHaveLength(5);
    const m = await sharp(frames[0]!).metadata();
    expect(m.width).toBe(m.height);
    // the dark plate, not the bright one below
    const s = await sharp(frames[0]!).stats();
    expect(s.channels[2]!.mean).toBeLessThan(120);
  });

  it('serves the rating page to admins only: bench import, pairs of one style, picks, held-out', async () => {
    await clearSignals();
    // a bench report with three briefs and pictures
    const run = join(benchOut, '2026-11-18');
    await mkdir(join(run, 'sheets'), { recursive: true });
    const tiles = (c: string) =>
      Promise.all(Array.from({ length: 8 }, () => sharp({ create: { width: 64, height: 64, channels: 3, background: c } }).png().toBuffer()));
    const results = [];
    for (const [i, c] of ['#d22', '#2d2', '#22d'].entries()) {
      const sheet = await fiveFrames(await contactSheet([{ name: 'dark', tiles: await tiles(c) }, { name: 'bright', tiles: await tiles('#999') }], [0, 1, 2, 3, 4, 5, 6, 7]));
      await writeFile(join(run, 'sheets', `b${i}.png`), sheet);
      results.push({ name: `b${i}`, description: `brief ${i}`, sheetFile: `sheets/b${i}.png`, graph: { style_pack: 'stylized-mobile' } });
    }
    results.push({ name: 'nosheet', description: 'x', sheetFile: null, graph: null });
    await writeFile(join(run, 'report.json'), JSON.stringify({ date: '2026-11-18', results }));

    const imp = await call(t.app, { method: 'POST', url: '/api/judge/import-bench' });
    expect(imp.json).toEqual({ imported: 3, reports: 1 });
    expect((await call(t.app, { method: 'POST', url: '/api/judge/import-bench' })).json.imported).toBe(0);

    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const p = await call(t.app, { method: 'GET', url: '/api/judge/pair' });
      expect(p.status).toBe(200);
      if (!p.json.pair) break;
      const { a, b, question } = p.json.pair;
      expect(question).toBe('quality');
      expect(a.gotStyle).toBe(b.gotStyle);
      const key = [a.id, b.id].sort().join(':');
      expect(seen.has(key)).toBe(false);
      seen.add(key);
      const pick = await call(t.app, { method: 'POST', url: '/api/judge/picks', payload: { a: a.id, b: b.id, choice: i % 4 === 3 ? 'S' : '1' } });
      expect(pick.status).toBe(201);
    }
    expect(seen.size).toBeGreaterThanOrEqual(3);
    const rows = await signals();
    expect(rows.every((s) => s.source === 'judge_page')).toBe(true);
    for (const s of rows) expect(s.heldOut).toBe(s.kind === 'pick' && heldOutPair(s.renderId, s.otherId!));

    const status = await call(t.app, { method: 'GET', url: '/api/judge/status' });
    expect(status.json).toMatchObject({ admin: true, embedder: { name: 'stand-in', available: true }, current: null, history: [] });
    expect(status.json.picksToday).toBe(rows.length);
    expect(status.json.signals.find((s: { style: string }) => s.style === 'stylized').strong).toBe(rows.filter((s) => s.kind === 'pick').length);

    const anyRender = rows[0]!.renderId;
    const sheet = await call(t.app, { method: 'GET', url: `/api/judge/renders/${anyRender}/sheet` });
    expect(sheet.headers['content-type']).toBe('image/png');
    expect((await sharp(sheet.body).metadata()).width).toBeGreaterThan(0);
  });

  it('asks the owner in the studio which of two versions is better, and stores the pick as theirs', async () => {
    // the studio question is off by default: the owner turns it on in Settings
    await call(t.app, { method: 'PATCH', url: '/api/me/judge', payload: { pairs: true } });
    const e = await newEffect('Two takes', 'a blue sword hit');
    // the stand-in renderer draws a bigger circle for more layers: the versions must differ in their layer count
    const second = { ...e.graph, layers: e.graph.layers.slice(0, -1) };
    expect((await call(t.app, { method: 'POST', url: `/api/effects/${e.id}/versions`, payload: { graph: second } })).status).toBe(201);
    // the renders are made in the background first
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${e.id}/judge-pair` })).json).toEqual({ pair: null });
    while ((await t.app.judge.tick()) > 0);
    const { pair } = (await call(t.app, { method: 'GET', url: `/api/effects/${e.id}/judge-pair` })).json;
    expect(pair).not.toBeNull();
    expect(pair.question).toBe('quality');
    expect(pair.a.id).not.toBe(pair.b.id);
    await clearSignals();
    const picked = await call(t.app, { method: 'POST', url: '/api/judge/picks', payload: { a: pair.a.id, b: pair.b.id, choice: '2', from: 'studio' } });
    expect(picked.status).toBe(201);
    const [s] = await signals();
    expect(s).toMatchObject({ kind: 'pick', renderId: pair.a.id, otherId: pair.b.id, outcome: 0, source: 'studio', heldOut: false, byOwner: true });
    // the sheet of one's own render is served too
    expect((await call(t.app, { method: 'GET', url: pair.a.sheetUrl.replace(/^\/api/, '/api') })).status).toBe(200);
    // never the same pair twice
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${e.id}/judge-pair` })).json).toEqual({ pair: null });

    // the switch: no more questions, the other setting unchanged
    const off = await call(t.app, { method: 'PATCH', url: '/api/me/judge', payload: { pairs: false } });
    expect(off.json).toEqual({ contribute: true, pairs: false });
    const third = { ...e.graph, layers: e.graph.layers.slice(0, -2) };
    await call(t.app, { method: 'POST', url: `/api/effects/${e.id}/versions`, payload: { graph: third } });
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${e.id}/judge-pair` })).json).toEqual({ pair: null });
    await call(t.app, { method: 'PATCH', url: '/api/me/judge', payload: { pairs: true } });
    // asking queues the new version's render; once it is made there is a new pair
    await call(t.app, { method: 'GET', url: `/api/effects/${e.id}/judge-pair` });
    while ((await t.app.judge.tick()) > 0);
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${e.id}/judge-pair` })).json.pair).not.toBeNull();
  });

  it('imports the admin\'s effects and the bundled graphs as renders, once, without signals', async () => {
    const samples = await mkdtemp(join(tmpdir(), 'fx-judge-samples-'));
    const knight = await readFile(join(effectsDir, 'samples/knight__melee_hit__team_blue.fx.json'), 'utf8');
    await mkdir(join(samples, 'samples/realistic'), { recursive: true });
    await mkdir(join(samples, 'schema'), { recursive: true });
    await writeFile(join(samples, 'samples/knight.fx.json'), knight);
    await writeFile(join(samples, 'samples/realistic/embers.fx.json'),
      await readFile(join(effectsDir, 'samples/realistic/realistic__embers__lightning.fx.json'), 'utf8'));
    await writeFile(join(samples, 'schema/not-an-effect.fx.json'), knight);
    const a = await makeApp({ judge: { embedder: createStandInEmbedder(), renderer: createStandInRenderer(), samplesDir: samples } });
    try {
      const pid = (await call(a.app, { method: 'POST', url: '/api/projects', payload: { name: 'Import' } })).json.id;
      const effectId = (await call(a.app, { method: 'POST', url: `/api/projects/${pid}/effects`, payload: { name: 'Mine', graph: await sample() } })).json.effect.id;
      await call(a.app, { method: 'POST', url: `/api/effects/${effectId}/versions`, payload: { graph: await sample() } });

      const first = await call(a.app, { method: 'POST', url: '/api/judge/import-effects' });
      expect(first.status).toBe(200);
      expect(first.json).toEqual({ effects: 1, samples: 2, queued: 3 });
      expect((await call(a.app, { method: 'GET', url: '/api/judge/status' })).json.renders.pending).toBe(3);
      // again: nothing new
      expect((await call(a.app, { method: 'POST', url: '/api/judge/import-effects' })).json).toEqual({ effects: 1, samples: 2, queued: 0 });

      while ((await a.app.judge.tick()) > 0);
      const rows = await a.database.db.select().from(judgeRenders);
      expect(rows).toHaveLength(3);
      expect(rows.map((r) => [r.benchKey, r.state, r.error])).toEqual(rows.map((r) => [r.benchKey, 'done', null]));
      // the latest version only, and the style family from the style pack
      const mine = rows.find((r) => r.effectId === effectId)!;
      expect(mine.effectVersionId).toBe((await call(a.app, { method: 'GET', url: `/api/effects/${effectId}/versions/2` })).json.id);
      expect(rows.find((r) => r.benchKey === 'sample:samples/realistic/embers.fx.json')!.gotStyle).toBe('realistic');
      expect(rows.find((r) => r.benchKey === 'sample:samples/knight.fx.json')!.gotStyle).toBe(styleFamily('stylized-mobile'));
      expect(await a.database.db.select().from(judgeSignals)).toEqual([]);
      // the rating page has a pair of the two stylized renders and names the sample
      const { pair } = (await call(a.app, { method: 'GET', url: '/api/judge/pair' })).json;
      expect(pair).not.toBeNull();
      expect([pair.a.label, pair.b.label]).toContain('Sample samples/knight');
    } finally {
      await a.close();
      await rm(samples, { recursive: true, force: true });
    }
  });

  it('refuses the rating page to others', async () => {
    const other = await makeApp({ judge: { adminEmails: ['someone@else'] } });
    try {
      for (const url of ['/api/judge/status', '/api/judge/pair']) {
        const r = await call(other.app, { method: 'GET', url });
        expect(r.status).toBe(403);
        expect(r.json.error.code).toBe('admin_only');
      }
      // picks are open to owners for their own renders (the studio question); others' or unknown renders are not found
      expect((await call(other.app, { method: 'POST', url: '/api/judge/picks', payload: { a: newId(), b: newId(), choice: '1' } })).status).toBe(404);
    } finally {
      await other.close();
    }
  });

  it('forgets a deleted user: their signals and renders go', async () => {
    const e = await newEffect('Forget');
    await call(t.app, { method: 'POST', url: `/api/effects/${e.id}/rating`, payload: { rating: 'up' } });
    expect((await signals()).length).toBeGreaterThan(0);
    const gone = await t.app.judge.forgetUser(t.user.id);
    expect(gone.signals).toBeGreaterThan(0);
    expect(await signals()).toHaveLength(0);
    expect(await db().select().from(judgeRenders).where(eq(judgeRenders.ownerId, t.user.id))).toHaveLength(0);
  });
});

describe('training, the gate, rollback and score_render (spec 60, part b)', () => {
  let t: TestApp;
  let projectId: string;
  const python = createJudgePython({ pythonPath: 'python3', pipelineDir: DEFAULT_PIPELINE_DIR, tmpDir: join(tmpdir(), 'fx-judge-py') });

  beforeAll(async () => {
    t = await makeApp({ judge: { embedder: createStandInEmbedder(), renderer: createStandInRenderer(), python, trainConfig: { ensemble: 2 } } });
    projectId = (await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'Judge b' } })).json.id;
  });
  afterAll(() => t.close());

  /** Renders with stand-in vectors (dim 5): the second number is how good they are. */
  async function seed(n: number) {
    const db = t.database.db;
    const rng = (i: number) => ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1;
    const rows = [];
    for (let i = 0; i < n; i++) {
      const q = rng(i);
      const frame = [0.5, q, 0.2 + 0.1 * rng(i + 99), 0.3, 0.05];
      rows.push({
        id: newId(),
        ownerId: t.user.id,
        stylePack: 'stylized-mobile',
        gotStyle: 'stylized',
        askedStyle: 'stylized',
        askedStyleFrom: 'style_pack',
        state: 'done',
        embedModel: 'stand-in',
        dim: 5,
        frames: Array.from({ length: 5 }, () => frame).flat(),
        q,
      });
    }
    await db.insert(judgeRenders).values(rows.map(({ q: _q, ...r }) => r));
    const signals = [];
    for (let i = 0; i < 90; i++) {
      const a = rows[i % n]!;
      const b = rows[(i * 7 + 3) % n]!;
      if (a.id === b.id) continue;
      signals.push({
        id: newId(),
        userHash: userHash(t.user.id),
        kind: 'pick',
        weight: 1,
        renderId: a.id,
        otherId: b.id,
        outcome: a.q > b.q ? 1 : 0,
        gotStyle: 'stylized',
        otherStyle: 'stylized',
        byOwner: true,
        source: 'judge_page',
        heldOut: i % 3 === 0,
      });
    }
    await db.insert(judgeSignals).values(signals);
  }

  it('answers available: false before any model, then trains, promotes, scores and rolls back', async () => {
    const effect = (await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name: 'Scored', graph: await sample() } })).json.effect;
    const before = await call(t.app, { method: 'GET', url: `/api/effects/${effect.id}/score` });
    expect(before.status).toBe(200);
    expect(before.json).toEqual({ available: false, reason: 'The judge has no trained model yet.' });

    await seed(30);
    const v1 = await call(t.app, { method: 'POST', url: '/api/judge/train' });
    expect(v1.status).toBe(201);
    expect(v1.json).toMatchObject({ version: 1, promoted: true, current: true, embedModel: 'stand-in', note: 'first version' });
    expect(v1.json.heldOutAccuracy).toBeGreaterThan(0.5);

    const score = await call(t.app, { method: 'GET', url: `/api/effects/${effect.id}/score` });
    expect(score.json).toMatchObject({ available: true, version: 1, modelVersion: 1, gotStyle: { pack: 'stylized' } });
    expect(score.json.quality.score).toBeGreaterThanOrEqual(0);
    expect(score.json.quality.score).toBeLessThanOrEqual(1);
    expect(score.json.quality.style).toBe('stylized');
    expect(score.json.rules).toMatchObject({ total: 72, grade: 'B' });
    expect((await call(t.app, { method: 'GET', url: `/api/effects/${effect.id}/score?version=4` })).status).toBe(404);

    const v2 = await call(t.app, { method: 'POST', url: '/api/judge/train' });
    expect(v2.json).toMatchObject({ version: 2, promoted: true, current: true });
    const status = await call(t.app, { method: 'GET', url: '/api/judge/status' });
    expect(status.json.current.version).toBe(2);
    expect(status.json.history.map((h: { version: number }) => h.version)).toEqual([2, 1]);
    expect(status.json.untilNextRound).toBe(300);

    const back = await call(t.app, { method: 'POST', url: '/api/judge/rollback', payload: {} });
    expect(back.json).toMatchObject({ version: 1, current: true });
    expect((await call(t.app, { method: 'GET', url: '/api/judge/status' })).json.current.version).toBe(1);
    expect((await call(t.app, { method: 'POST', url: '/api/judge/rollback', payload: {} })).status).toBe(409);
    expect((await call(t.app, { method: 'POST', url: '/api/judge/rollback', payload: { version: 2 } })).json.version).toBe(2);
    const jobs = await t.database.db.select().from(generationJobs).where(eq(generationJobs.kind, 'judge_train'));
    expect(jobs.map((j) => j.state)).toEqual(['done', 'done']);
  });

  it('refuses a round trained on shuffled labels', async () => {
    const db = t.database.db;
    const rows = await db.select().from(judgeSignals).where(eq(judgeSignals.heldOut, false));
    for (const [i, s] of rows.entries()) await db.update(judgeSignals).set({ outcome: i % 2 }).where(eq(judgeSignals.id, s.id));
    const v = await call(t.app, { method: 'POST', url: '/api/judge/train' });
    expect(v.json.promoted).toBe(false);
    expect(v.json.current).toBe(false);
    expect((await call(t.app, { method: 'GET', url: '/api/judge/status' })).json.current.version).toBe(2);
  });
});

describe('the render queue on the rating page', () => {
  const opts = { pythonPath: 'python3', pipelineDir: '/repo/pipeline', backend: 'auto' as const, modelDir: '/data/judge/clip' };

  it('says what to install when the embedder does not run, and how to get CLIP', () => {
    const none = (note: string) => embedderAdvice({ name: 'none', available: false, note }, opts);
    expect(none('python3 was not found.')).toMatch(/JUDGE_PYTHON_PATH.*cd \/repo\/pipeline && python3 -m pip install -r requirements.txt -r requirements-judge.txt/);
    expect(none('/usr/bin/python3: No module named fxjudge')).toMatch(/set PIPELINE_DIR/);
    expect(none("ModuleNotFoundError: No module named 'numpy'")).toContain('python3 -m pip install -r requirements.txt');
    expect(embedderAdvice({ name: 'clip-vit-b32', available: false, note: 'the model files are not in /data/judge/clip' }, opts)).toBe(
      'cd /repo/pipeline && python3 -m pip install -r requirements-judge.txt && python3 -m fxjudge fetch --model-dir /data/judge/clip',
    );
    expect(embedderAdvice({ name: 'basic-v1', available: true, note: 'measured colour and edge features, no text; CLIP is off: x' }, opts)).toMatch(/^For CLIP/);
    expect(embedderAdvice({ name: 'clip-vit-b32', available: true, note: 'MIT' }, opts)).toBeNull();
    // basic chosen on purpose: no nudge
    expect(embedderAdvice({ name: 'basic-v1', available: true, note: 'measured colour and edge features, no text; CLIP is off: x' }, { ...opts, backend: 'basic' })).toBeNull();
    // paths with spaces are quoted
    expect(embedderAdvice({ name: 'none', available: false, note: 'x was not found.' }, { ...opts, pythonPath: 'C:/Program Files/Python/python.exe' })).toContain(
      '"C:/Program Files/Python/python.exe" -m pip',
    );
  });

  it('diagnoses the real embedder: no Python, no fxjudge, no CLIP files', async () => {
    const real = { pipelineDir: DEFAULT_PIPELINE_DIR, backend: 'auto' as const, modelDir: join(tmpdir(), 'no-clip-here') };
    const noPython = await createPythonEmbedder({ ...real, pythonPath: '/no/such/python' }).describe();
    expect(noPython).toMatchObject({ name: 'none', available: false });
    expect(noPython.fix).toMatch(/JUDGE_PYTHON_PATH/);
    const noPackage = await createPythonEmbedder({ ...real, pythonPath: 'python3', pipelineDir: tmpdir() }).describe();
    expect(noPackage.available).toBe(false);
    expect(noPackage.fix).toMatch(/PIPELINE_DIR/);
    const auto = await createPythonEmbedder({ ...real, pythonPath: 'python3' }).describe();
    expect(auto).toMatchObject({ name: 'basic-v1', available: true });
    expect(auto.fix).toContain('-m fxjudge fetch --model-dir');
    const clip = await createPythonEmbedder({ ...real, pythonPath: 'python3', backend: 'clip' }).describe();
    expect(clip.available).toBe(false);
    expect(clip.fix).toContain('-m fxjudge fetch');
  });

  it('runs two at once on four or more cores, and reads JUDGE_CONCURRENCY', () => {
    expect(defaultJudgeConcurrency(8)).toBe(2);
    expect(defaultJudgeConcurrency(4)).toBe(2);
    expect(defaultJudgeConcurrency(2)).toBe(1);
    expect(loadConfig({ JUDGE_CONCURRENCY: '3' }).judge.concurrency).toBe(3);
    expect(loadConfig({}).judge.concurrency).toBeUndefined();
  });

  /** A samples folder of `n` copies of one graph, and an admin app on it. */
  async function queueApp(n: number, judge: Record<string, unknown>) {
    const dir = await mkdtemp(join(tmpdir(), 'fx-judge-queue-'));
    const knight = await readFile(join(effectsDir, 'samples/knight__melee_hit__team_blue.fx.json'), 'utf8');
    for (let i = 0; i < n; i++) await writeFile(join(dir, `k${i}.fx.json`), knight);
    const a = await makeApp({ judge: { embedder: createStandInEmbedder(), renderer: createStandInRenderer(), samplesDir: dir, ...judge } });
    expect((await call(a.app, { method: 'POST', url: '/api/judge/import-effects' })).json.queued).toBe(n);
    return {
      a,
      status: async () => (await call(a.app, { method: 'GET', url: '/api/judge/status' })).json,
      close: async () => {
        await a.close();
        await rm(dir, { recursive: true, force: true });
      },
    };
  }

  it('waits instead of using up every try when no embedder can run, and says why', async () => {
    const broken: Embedder = {
      label: 'broken',
      describe: async () => ({ name: 'none', dim: 0, text: false, available: false, note: 'python3 was not found.', fix: 'Install Python 3.11 or newer' }),
      embed: async () => {
        throw new Error('should not be asked');
      },
    };
    const q = await queueApp(3, { embedder: broken });
    try {
      expect(await q.a.app.judge.tick()).toBe(0);
      const rows = await q.a.database.db.select().from(judgeRenders);
      expect(rows.map((r) => [r.state, r.attempts])).toEqual([['pending', 0], ['pending', 0], ['pending', 0]]);
      expect(await q.a.database.db.select().from(generationJobs)).toEqual([]);
      const s = await q.status();
      expect(s.embedder).toEqual({ name: 'none', available: false, note: 'python3 was not found.', fix: 'Install Python 3.11 or newer' });
      expect(s.renders).toMatchObject({ pending: 3, running: 0, secondsLeft: null, paused: 'The embedder cannot run: python3 was not found.' });
    } finally {
      await q.close();
    }
  });

  it('says renders wait for a renderer when there is none', async () => {
    const q = await queueApp(2, { renderer: null });
    try {
      expect(await q.a.app.judge.tick()).toBe(0);
      expect((await q.status()).renders.paused).toBe('2 renders wait for a renderer: set GODOT_PATH to Godot 4 and restart.');
    } finally {
      await q.close();
    }
  });

  it('renders two at once and tells the time left from the average so far', async () => {
    let now = 0;
    let most = 0;
    const inner = createStandInRenderer();
    const slow: Renderer = {
      label: 'slow stand-in',
      async render(graph, o) {
        now += 1;
        most = Math.max(most, now);
        await new Promise((r) => setTimeout(r, 60));
        now -= 1;
        return inner.render(graph, o);
      },
    };
    const q = await queueApp(5, { renderer: slow, concurrency: 2, batch: 2 });
    try {
      expect(await q.a.app.judge.tick()).toBe(2);
      expect(most).toBe(2);
      const s = (await q.status()).renders;
      expect(s).toMatchObject({ done: 2, pending: 3, failed: 0, running: 0, concurrency: 2, paused: null, lastError: null });
      expect(s.secondsPerRender).toBeGreaterThan(0.05);
      // three left, two at once: two rounds of the average
      expect(s.secondsLeft).toBe(Math.round(2 * s.secondsPerRender));
      // two renders of one style are made: the rating page has its first pair already
      expect((await call(q.a.app, { method: 'GET', url: '/api/judge/pair' })).json.pair).not.toBeNull();
      while ((await q.a.app.judge.tick()) > 0);
      expect((await q.status()).renders).toMatchObject({ done: 5, pending: 0, secondsLeft: null });
    } finally {
      await q.close();
    }
  });

  it('shows the latest render error while it waits for another try', async () => {
    const failing: Renderer = {
      label: 'failing',
      render: async () => {
        throw new Error('godot: command not found');
      },
    };
    const q = await queueApp(1, { renderer: failing });
    try {
      await q.a.app.judge.tick();
      expect((await q.status()).renders).toMatchObject({ pending: 1, lastError: 'godot: command not found' });
    } finally {
      await q.close();
    }
  });
});

describe('pairs on the rating page', () => {
  it('spreads picks over the least-seen renders: 10 renders, 5 picks, none in more than 2 pairs', async () => {
    const a = await makeApp({ judge: { embedder: createStandInEmbedder(), renderer: createStandInRenderer() } });
    try {
      await a.database.db.insert(judgeRenders).values(
        Array.from({ length: 10 }, (_, i) => ({
          id: newId(),
          ownerId: a.user.id,
          benchKey: `test/r${i}`,
          stylePack: 'stylized-mobile',
          gotStyle: 'stylized',
          state: 'done',
          sheetKey: `judge/r${i}.png`,
        })),
      );
      for (let round = 0; round < 3; round++) {
        await a.database.db.delete(judgeSignals);
        const shown = new Map<string, number>();
        const keys: string[] = [];
        let last: string[] = [];
        for (let i = 0; i < 5; i++) {
          // as the page asks: the pairs already picked are excluded
          const url = `/api/judge/pair${keys.length ? `?exclude=${keys.join(',')}` : ''}`;
          const { pair } = (await call(a.app, { method: 'GET', url })).json;
          expect(pair).not.toBeNull();
          const ids = [pair.a.id as string, pair.b.id as string];
          // consecutive pairs share no render
          expect(ids.filter((id) => last.includes(id))).toEqual([]);
          for (const id of ids) shown.set(id, (shown.get(id) ?? 0) + 1);
          keys.push([...ids].sort().join(':'));
          last = ids;
          expect((await call(a.app, { method: 'POST', url: '/api/judge/picks', payload: { a: ids[0], b: ids[1], choice: '1' } })).status).toBe(201);
        }
        expect(Math.max(...shown.values())).toBeLessThanOrEqual(2);
      }
    } finally {
      await a.close();
    }
  });

  it('does not repeat a render of the pair on screen in the prefetched next pair', async () => {
    const a = await makeApp({ judge: { embedder: createStandInEmbedder(), renderer: createStandInRenderer() } });
    try {
      await a.database.db.insert(judgeRenders).values(
        Array.from({ length: 6 }, (_, i) => ({
          id: newId(),
          ownerId: a.user.id,
          benchKey: `test/p${i}`,
          stylePack: 'stylized-mobile',
          gotStyle: 'stylized',
          state: 'done',
          sheetKey: `judge/p${i}.png`,
        })),
      );
      const first = (await call(a.app, { method: 'GET', url: '/api/judge/pair' })).json.pair;
      const key = [first.a.id, first.b.id].sort().join(':');
      // nothing picked yet: the page prefetches with the pair on screen excluded
      const next = (await call(a.app, { method: 'GET', url: `/api/judge/pair?exclude=${key}` })).json.pair;
      expect([next.a.id, next.b.id].filter((id: string) => id === first.a.id || id === first.b.id)).toEqual([]);
    } finally {
      await a.close();
    }
  });
});

describe('judge in motion: looping clips', () => {
  const grey = (v: number) => sharp({ create: { width: 8, height: 8, channels: 3, background: { r: v, g: v, b: v } } }).png().toBuffer();

  it('reads the brightness curve, the peak against impact and the fade from the frames', async () => {
    // 1 s effect at 10 fps plus the tail: dark, a flash at 0.2 s, fading to the empty stage by 0.7 s
    const times = Array.from({ length: 14 }, (_, i) => i / 10);
    const levels = times.map((t) => (t < 0.2 ? 20 + 400 * t : t <= 0.7 ? 100 - (t - 0.2) * 160 : 20));
    const f = await temporalFeatures(await Promise.all(levels.map((l) => grey(Math.round(l)))), times, 0.2, 1);
    expect(f).toHaveLength(18);
    expect(Math.max(...f.slice(0, 16))).toBe(1);
    expect(f[16]).toBeCloseTo(0, 5); // brightest at impact
    expect(f[17]).toBeGreaterThan(0.35); // fades over most of half a second
    expect(f[17]).toBeLessThan(0.55);
    expect(evenly([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4)).toEqual([1, 4, 7, 10]);
  });

  it('records a clip after the render, embeds 16 frames, serves it, and fills in older renders', async () => {
    const t = await makeApp({ judge: { embedder: createStandInEmbedder(), renderer: createStandInRenderer() } });
    try {
      const pid = (await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'Clips' } })).json.id;
      const ids: string[] = [];
      for (let i = 0; i < 2; i++) {
        const e = (await call(t.app, { method: 'POST', url: `/api/projects/${pid}/effects`, payload: { name: `C${i}`, graph: await sample() } })).json.effect.id;
        await call(t.app, { method: 'POST', url: `/api/effects/${e}/rating`, payload: { rating: 'up' } });
        ids.push(e);
      }
      // the renders first (pairs come early), the clips after them
      expect(await t.app.judge.tick()).toBe(2);
      let rows = await t.database.db.select().from(judgeRenders);
      expect(rows.every((r) => r.state === 'done' && r.clipKey === null)).toBe(true);
      expect((await call(t.app, { method: 'GET', url: '/api/judge/status' })).json.renders.clips).toEqual({ done: 0, waiting: 2, failed: 0, paused: null });
      expect(await t.app.judge.tick()).toBe(2);
      rows = await t.database.db.select().from(judgeRenders);
      for (const r of rows) {
        expect(r.clipKey).toBe(`judge/${r.id}.webm`);
        expect(r.motion).toHaveLength(16 * 5);
        expect(r.temporal).toHaveLength(18);
        expect(r.state).toBe('done');
      }
      const clip = await call(t.app, { method: 'GET', url: `/api/judge/renders/${rows[0]!.id}/clip` });
      expect(clip.status).toBe(200);
      expect(clip.headers['content-type']).toBe('video/webm');
      const bytes = clip.body;
      expect(bytes.subarray(0, 4).toString('hex')).toBe('1a45dfa3'); // a Matroska / WebM file
      expect(bytes.length).toBeLessThan(CLIP_MAX_BYTES);
      const { pair } = (await call(t.app, { method: 'GET', url: '/api/judge/pair' })).json;
      expect(pair.a.clipUrl).toBe(`/api/judge/renders/${pair.a.id}/clip`);
      expect((await call(t.app, { method: 'GET', url: '/api/judge/status' })).json.renders.clips).toMatchObject({ done: 2, waiting: 0 });
      const jobs = await t.database.db.select().from(generationJobs).where(eq(generationJobs.kind, 'judge_clip'));
      expect(jobs.map((j) => j.state)).toEqual(['done']);

      // an older render without a clip (made before clips existed) gets one in the background
      await t.database.db.update(judgeRenders).set({ clipKey: null, motion: null, temporal: null }).where(eq(judgeRenders.id, rows[0]!.id));
      expect(await t.app.judge.tick()).toBe(1);
      const [again] = await t.database.db.select().from(judgeRenders).where(eq(judgeRenders.id, rows[0]!.id));
      expect(again!.clipKey).not.toBeNull();
    } finally {
      await t.close();
    }
  });

  it('a failing clip never fails its render, and a renderer without clips says why', async () => {
    const inner = createStandInRenderer();
    const broken = { label: 'broken clips', render: inner.render, clip: async () => Promise.reject(new Error('stage_shots crashed')) };
    const t = await makeApp({ judge: { embedder: createStandInEmbedder(), renderer: broken } });
    try {
      const pid = (await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'C' } })).json.id;
      const e = (await call(t.app, { method: 'POST', url: `/api/projects/${pid}/effects`, payload: { name: 'C', graph: await sample() } })).json.effect.id;
      await call(t.app, { method: 'POST', url: `/api/effects/${e}/rating`, payload: { rating: 'up' } });
      for (let i = 0; i < 5; i++) await t.app.judge.tick();
      const [r] = await t.database.db.select().from(judgeRenders);
      expect(r).toMatchObject({ state: 'done', clipKey: null, clipAttempts: 3, clipError: 'stage_shots crashed' });
      expect((await call(t.app, { method: 'GET', url: '/api/judge/status' })).json.renders.clips).toEqual({ done: 0, waiting: 0, failed: 1, paused: null });
    } finally {
      await t.close();
    }
    const noClips = { label: 'no clips', render: inner.render };
    const u = await makeApp({ judge: { embedder: createStandInEmbedder(), renderer: noClips } });
    try {
      const pid = (await call(u.app, { method: 'POST', url: '/api/projects', payload: { name: 'C' } })).json.id;
      const e = (await call(u.app, { method: 'POST', url: `/api/projects/${pid}/effects`, payload: { name: 'C', graph: await sample() } })).json.effect.id;
      await call(u.app, { method: 'POST', url: `/api/effects/${e}/rating`, payload: { rating: 'up' } });
      while ((await u.app.judge.tick()) > 0);
      expect((await call(u.app, { method: 'GET', url: '/api/judge/status' })).json.renders.clips).toEqual({
        done: 0,
        waiting: 1,
        failed: 0,
        paused: 'This renderer makes no clips: set GODOT_PATH to Godot 4 and restart.',
      });
    } finally {
      await u.close();
    }
  });

  it('sends the clip vectors and numbers to training', async () => {
    let dataset: Record<string, unknown> | null = null;
    const python: JudgePython = {
      train: async (ds) => {
        dataset = ds;
        throw new Error('stop here');
      },
      score: async () => [],
    };
    const t = await makeApp({ judge: { embedder: createStandInEmbedder(), renderer: createStandInRenderer(), python } });
    try {
      const pid = (await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'T' } })).json.id;
      for (let i = 0; i < 2; i++) {
        const e = (await call(t.app, { method: 'POST', url: `/api/projects/${pid}/effects`, payload: { name: `T${i}`, graph: await sample() } })).json.effect.id;
        await call(t.app, { method: 'POST', url: `/api/effects/${e}/rating`, payload: { rating: 'up' } });
      }
      await t.app.judge.embedPending();
      await t.app.judge.embedPending();
      await call(t.app, { method: 'POST', url: '/api/judge/train' });
      const renders = (dataset as unknown as { renders: { motion: number[] | null; temporal: number[] | null }[] }).renders;
      expect(renders).toHaveLength(2);
      for (const r of renders) {
        expect(r.motion).toHaveLength(80);
        expect(r.temporal).toHaveLength(18);
      }
    } finally {
      await t.close();
    }
  });
});

