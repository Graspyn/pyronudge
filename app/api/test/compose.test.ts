import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseGraph } from '@fx/shared';
import { fitPlan, loadCatalogue, type Plan } from '../src/compose/catalogue';
import { createEngineComposer, DEFAULT_ENGINE_DIR } from '../src/compose/engine';
import { planWithRules } from '../src/compose/planner-rules';
import type { Composer } from '../src/compose';
import { projects } from '../src/db/schema';
import { newId } from '../src/ids';
import { effectsDir, makeApp, type TestApp } from './helpers';

const cat = loadCatalogue();

describe('catalogue', () => {
  it('lists archetypes and elements, none from another product', () => {
    expect(Object.keys(cat.archetypes).length).toBeGreaterThan(25);
    expect(Object.keys(cat.elements)).toContain('fire');
    expect(Object.keys(cat.archetypes).filter((a) => a.startsWith('hero_game_'))).toEqual([]);
  });

  it('forces a plan into the catalogue and marks a replaced choice as a poor fit', () => {
    const p = fitPlan(cat, {
      name: '  ',
      archetype: 'nonsense',
      element: 'plasma',
      weight: 9,
      power: -3,
      weapon: 'spoon',
      size: 40,
      seed: -12.7,
      fit: 'close',
      note: '',
      planner: 'model',
    });
    expect(p).toMatchObject({ archetype: 'aoe_blast', element: 'team_blue', weight: 2, power: 0, weapon: 'magic', size: 1.6, seed: 12, fit: 'poor' });
    expect(p.name).not.toBe('');
  });
});

describe('keyword planner', () => {
  const cases: [string, string, string][] = [
    ['A huge fire explosion', 'aoe_blast', 'fire'],
    ['meteors rain down on the area', 'hero_meteor_shower', 'fire'],
    ['chain lightning jumping between enemies', 'hero_chain_lightning', 'lightning'],
    ['ice shield around the hero', 'shield_dome', 'frost'],
    ['a quick sword slash, blue', 'melee_hit', 'team_blue'],
    ['green poison cloud that lingers', 'hero_plague_cloud', 'toxic'],
    ['Ein Blitz schlägt in den Boden ein', 'lightning_strike', 'lightning'],
    ['healing wave with golden light', 'heal_pulse', 'holy'],
  ];
  it.each(cases)('%s', (text, archetype, element) => {
    expect(planWithRules(cat, text)).toMatchObject({ archetype, element, planner: 'rules' });
  });

  it('reads size words and never claims a close fit', () => {
    const big = planWithRules(cat, 'massive boss explosion');
    const small = planWithRules(cat, 'small subtle explosion');
    expect(big.power).toBeGreaterThan(small.power);
    expect(big.size).toBeGreaterThan(small.size);
    expect(big.fit).not.toBe('close');
    expect(planWithRules(cat, 'something nice').fit).toBe('poor');
  });

  it('gives the same plan for the same text', () => {
    expect(planWithRules(cat, 'fire tornado')).toEqual(planWithRules(cat, 'fire tornado'));
  });
});

describe('compose route', () => {
  let t: TestApp;
  let projectId: string;
  const plans: Plan[] = [];
  const composer: Composer = {
    planner: 'rules',
    catalogue: cat,
    plan: async (text) => fitPlan(cat, planWithRules(cat, text)),
    build: async (plan) => {
      plans.push(plan);
      const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
      return { ...graph, name: plan.name };
    },
  };

  beforeAll(async () => {
    t = await makeApp({ composer });
    const r = await t.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } });
    projectId = r.json().id;
  });
  afterAll(() => t.close());

  it('creates an effect with version 1 and returns graph, notes and plan', async () => {
    const r = await t.app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/effects/compose`,
      payload: { text: 'A huge fire explosion' },
    });
    expect(r.statusCode).toBe(201);
    const body = r.json();
    expect(body.plan).toMatchObject({ archetype: 'aoe_blast', element: 'fire' });
    expect(body.effect.latestVersion).toBe(1);
    expect(body.version.note).toContain('A huge fire explosion');
    expect(parseGraph(body.graph).ok).toBe(true);
    // the stand-in composer builds the knight's melee hit: a strike, and "huge" makes it the heavy one
    expect(body.picked).toEqual({ move: 'strike_heavy', why: 'the melee_hit type is a strike, and the description says "huge"' });
    expect(body.notes).toEqual([expect.any(String), `On the humanoid's strike heavy: ${body.picked.why}.`]);
    expect(body.graph.stage.performer).toEqual({ character: 'default:fighter', animation: 'strike_heavy' });
    expect(plans.at(-1)?.power).toBe(4);
  });

  it('with save false only returns the graph', async () => {
    const before = (await t.app.inject({ url: `/api/projects/${projectId}/effects` })).json().items.length;
    const r = await t.app.inject({
      method: 'POST',
      url: `/api/projects/${projectId}/effects/compose`,
      payload: { text: 'frost shield', target: 'showcase', save: false },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().effect).toBeUndefined();
    expect(r.json().notes.join(' ')).toContain('Mobile detail level');
    const after = (await t.app.inject({ url: `/api/projects/${projectId}/effects` })).json().items.length;
    expect(after).toBe(before);
  });

  it('builds exactly what the caller chose, without the planner', async () => {
    const url = `/api/projects/${projectId}/effects/compose`;
    const r = await t.app.inject({
      method: 'POST',
      url,
      payload: { choice: { name: 'Ice wall', archetype: 'hero_frost_prison', element: 'frost', power: 3 }, save: false },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().plan).toMatchObject({ archetype: 'hero_frost_prison', element: 'frost', power: 3, weight: 1, planner: 'caller' });
    expect(plans.at(-1)).toMatchObject({ archetype: 'hero_frost_prison', seed: 1 });
    const bad = await t.app.inject({ method: 'POST', url, payload: { choice: { name: 'x', archetype: 'nope', element: 'frost' } } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.message).toContain('nope');
    expect((await t.app.inject({ method: 'POST', url, payload: { text: 'fire blast', choice: { name: 'x', archetype: 'aoe_blast', element: 'fire' } } })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'POST', url, payload: {} })).statusCode).toBe(400);
  });

  it('serves the catalogue', async () => {
    const r = await t.app.inject({ url: '/api/compose/catalogue' });
    expect(r.statusCode).toBe(200);
    expect(Object.keys(r.json().archetypes)).toContain('aoe_blast');
  });

  it('refuses an empty description and unknown fields', async () => {
    const url = `/api/projects/${projectId}/effects/compose`;
    expect((await t.app.inject({ method: 'POST', url, payload: { text: ' ' } })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'POST', url, payload: { text: 'fire', extra: 1 } })).statusCode).toBe(400);
  });

  it("answers 404 for another user's project and 422 when the engine returns a bad graph", async () => {
    const other = await t.otherUser();
    const foreign = newId();
    await t.database.db.insert(projects).values({ id: foreign, ownerId: other.id, name: 'Not yours' });
    const r = await t.app.inject({ method: 'POST', url: `/api/projects/${foreign}/effects/compose`, payload: { text: 'fire blast' } });
    expect(r.statusCode).toBe(404);
    const bad = await makeApp({ composer: { ...composer, build: async () => ({ format: 'nope' }) } });
    const p = (await bad.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id;
    const rr = await bad.app.inject({ method: 'POST', url: `/api/projects/${p}/effects/compose`, payload: { text: 'fire blast' } });
    expect(rr.statusCode).toBe(422);
    await bad.close();
  });

  it('answers 503 when no composer is set up', async () => {
    const none = await makeApp();
    const p = (await none.app.inject({ method: 'POST', url: '/api/projects', payload: { name: 'P' } })).json().id;
    const r = await none.app.inject({ method: 'POST', url: `/api/projects/${p}/effects/compose`, payload: { text: 'fire blast' } });
    expect(r.statusCode).toBe(503);
    expect(r.json().error.code).toBe('compose_unavailable');
    await none.close();
  });
});

// Needs Godot: GODOT_PATH=/path/to/godot npm test
describe.skipIf(!process.env.GODOT_PATH)('engine composer', () => {
  const build = createEngineComposer({ godotPath: process.env.GODOT_PATH ?? '', engineDir: DEFAULT_ENGINE_DIR });
  const base = { weight: 1, power: 2, weapon: 'magic', size: 1, seed: 5, fit: 'close', note: '', planner: 'rules' } as const;

  it('builds a valid graph for every archetype in the catalogue', async () => {
    const elements = Object.keys(cat.elements);
    let i = 0;
    for (const archetype of Object.keys(cat.archetypes)) {
      const element = elements[i++ % elements.length]!;
      const r = parseGraph(await build({ ...base, name: archetype, archetype, element }));
      expect(r.ok ? [] : r.issues, `${archetype} ${element}`).toEqual([]);
    }
  }, 240_000);

  it('reports a missing Godot clearly', async () => {
    const broken = createEngineComposer({ godotPath: '/nonexistent/godot', engineDir: DEFAULT_ENGINE_DIR });
    await expect(broken({ ...base, name: 'x', archetype: 'aoe_blast', element: 'fire' })).rejects.toMatchObject({ code: 'engine_missing' });
  });
});

describe('model planner', () => {
  it('sends the catalogue and the description, and returns the parsed plan', async () => {
    const { createModelPlanner } = await import('../src/compose/planner-model');
    const calls: Record<string, unknown>[] = [];
    const client = {
      messages: {
        parse: async (req: Record<string, unknown>) => {
          calls.push(req);
          return {
            stop_reason: 'end_turn',
            parsed_output: { name: 'Fire burst', archetype: 'aoe_blast', element: 'fire', weight: 1, power: 3, weapon: 'magic', size: 1.2, seed: 77, fit: 'partial', note: 'No green flames.' },
          };
        },
      },
    };
    const plan = await createModelPlanner(cat, { model: 'test-model', client: client as never })('green fire explosion');
    expect(plan).toMatchObject({ archetype: 'aoe_blast', fit: 'partial', planner: 'model' });
    const req = calls[0]!;
    expect(req.model).toBe('test-model');
    expect(JSON.stringify(req.system)).toContain('hero_meteor_shower');
    expect(JSON.stringify(req.messages)).toContain('green fire explosion');
  });

  it('turns a refusal into a 422', async () => {
    const { createModelPlanner } = await import('../src/compose/planner-model');
    const client = { messages: { parse: async () => ({ stop_reason: 'refusal', parsed_output: null }) } };
    await expect(createModelPlanner(cat, { model: 'm', client: client as never })('x y z')).rejects.toMatchObject({ code: 'model_declined' });
  });
});
