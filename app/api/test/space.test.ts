// The space meter and keeping an effect's look: the agent iterates on 3D numbers from every camera instead
// of one camera's pictures, keeps an effect in its own look and never saves a change that scores below its start.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FxGraph } from '@fx/shared';
import { DEFAULT_ENGINE_DIR } from '../src/compose/engine';
import { againstStart, animeMarks, asksForOtherLook, lookDrift } from '../src/agent/keep-look';
import { createGodotSpaceMeter, createStandInSpaceMeter, spaceAnswer, spaceDelta, spaceReport, SPACE_VIEWS, type EngineSpace, type ScreenBox, type SpaceView } from '../src/agent/space';
import { effectsDir } from './helpers';

const views = (f: (v: SpaceView) => ScreenBox) => Object.fromEntries(SPACE_VIEWS.map((v) => [v, f(v)])) as Record<SpaceView, ScreenBox>;

/** Two layers over three frames: 0 a vertical card across the attack line (a line from the front), 1 a ground decal. */
function engine(o: { topShare?: number } = {}): EngineSpace {
  const card = { min: [-1, 0, -0.01] as [number, number, number], max: [1, 2, 0.01] as [number, number, number], screen: views((v) => (v === 'front' ? [0.002, 0.004, 0.2, 1] : v === 'top' ? [o.topShare ?? 0.05, 0.2, 0.004, 1] : [0.08, 0.2, 0.2, 1])) };
  const decal = { min: [-1.5, 0, -1.5] as [number, number, number], max: [1.5, 0.05, 1.5] as [number, number, number], screen: views((v) => (v === 'side' || v === 'front' ? [0.002, 0.3, 0.003, 1] : [0.1, 0.3, 0.3, 1])) };
  const all = views((v) => (v === 'top' ? [o.topShare ?? 0.12, 0.3, 0.3, 1] : [0.15, 0.3, 0.3, 1]));
  return {
    format: 'fxspace',
    name: 'card',
    style_pack: 'stylized-mobile',
    length: 1,
    impact: 0.5,
    fps: 15,
    size: [1280, 720],
    stage: { role: 'area', performer: { position: [-1.1, 0, 0], shown: 'default:fighter' }, target: { position: [0, 0, 0], shown: 'default:target' } },
    views: Object.fromEntries(SPACE_VIEWS.map((v) => [v, { yaw: 0, pitch: 0, distance: 30 }])) as EngineSpace['views'],
    kinds: { '0': 'sprite', '1': 'sprite', '2': 'light' },
    frames: [
      { t: 0, layers: {}, screen: views(() => [0, 0, 0, 1]) },
      { t: 0.5, layers: { '0': card, '1': decal }, screen: all },
      { t: 0.9, layers: { '1': decal }, screen: all },
    ],
  };
}

describe('the space report', () => {
  it('gives each layer in metres and per camera, and names a card that is a line from one view', () => {
    const r = spaceReport(engine());
    expect(r.mainView).toBe('game');
    expect(r.on).toEqual([0.5, 0.9]);
    expect(r.extent).toMatchObject({ min: [-1.5, 0, -1.5], max: [1.5, 2, 1.5], size: [3, 2, 3] });
    const [card, decal] = r.layers;
    expect(card).toMatchObject({ layer: 0, type: 'sprite', on: [0.5, 0.5], size: [2, 2, 0.02], flat: true, fromTarget: 0 });
    expect(card!.thinIn).toEqual(['front', 'top']);
    // a decal on the ground is a line from a level camera by design
    expect(decal!.thinIn).toBeUndefined();
    expect(r.checks.find((c) => c.check === 'edge_on')!.say).toContain('Layer 0 (sprite)');
    expect(r.checks.find((c) => c.check === 'one_side')).toMatchObject({ verdict: 'ok' });
  });

  it('warns when the effect covers far less from another camera than from the main one', () => {
    const r = spaceReport(engine({ topShare: 0.02 }));
    expect(r.checks.find((c) => c.check === 'one_side')).toMatchObject({ verdict: 'warn' });
    expect(r.checks.find((c) => c.check === 'one_side')!.say).toContain('top');
  });

  it('the answer leads with numbers and, for a change, the start beside them', () => {
    const a = spaceAnswer(spaceReport(engine()), spaceReport(engine({ topShare: 0.02 })));
    expect(a.units).toContain('metres');
    expect(a.vsStart!.views.top).toEqual({ before: 2, now: 12, change: 500 });
    expect(spaceDelta(spaceReport(engine()), spaceReport(engine())).layers).toEqual({ before: 2, now: 2 });
  });

  it('the stand-in meter measures without an engine', async () => {
    const graph = JSON.parse(readFileSync(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8')) as FxGraph;
    const r = spaceReport(await createStandInSpaceMeter().measure(graph, { texDir: '' }), graph);
    expect(r.layers.length).toBeGreaterThan(0);
    expect(Object.keys(r.views)).toHaveLength(6);
  });
});

describe('keeping the look', () => {
  it('reads whether a request asks for another look than the effect has', () => {
    expect(asksForOtherLook('Make the meteor shower better', 'stylized-mobile')).toBe(false);
    expect(asksForOtherLook('bigger meteors, more fire', 'stylized-mobile')).toBe(false);
    expect(asksForOtherLook('make it anime', 'stylized-mobile')).toBe(true);
    expect(asksForOtherLook('in a comic panel style with speed lines', 'stylized-mobile')).toBe(true);
    expect(asksForOtherLook('make it realistic', 'stylized-mobile')).toBe(true);
    expect(asksForOtherLook('more anime glints', 'anime')).toBe(false);
  });

  it('finds the anime parts a change added to an effect of another look', () => {
    const start = JSON.parse(readFileSync(join(effectsDir, 'stylized-mobile/hero__meteor_shower__fire.fx.json'), 'utf8')) as FxGraph;
    expect([...animeMarks(start)]).toEqual([]);
    expect(lookDrift(start, start)).toEqual([]);
    const now = {
      ...start,
      palette: 'anime_fire',
      layers: [...start.layers, { type: 'glint' }, { type: 'smoke', cel: 1 }, { type: 'sprite', texture: 'lib_cel_fire_burst' }],
    } as FxGraph;
    const drift = lookDrift(start, now).join(' ');
    expect(drift).toContain('palette anime_fire');
    expect(drift).toContain('glint layers');
    expect(drift).toContain('cel shading');
    expect(drift).toContain('lib_cel_fire sheets');
    expect(lookDrift(start, { ...start, style_pack: 'anime' } as FxGraph)[0]).toContain('from stylized-mobile to anime');
  });

  it('compares a change with its start by the bar, criterion by criterion', () => {
    const c = (score: number, shape: number) => ({ score, criteria: [{ criterion: 'shape', score: shape }, { criterion: 'timing', score: 7 }] }) as never;
    expect(againstStart(c(7.2, 8), c(7.2, 8))).toMatchObject({ worse: false, dropped: [] });
    expect(againstStart(c(7.2, 8), c(6.1, 5))).toMatchObject({ worse: true, start: 7.2, now: 6.1, dropped: [{ criterion: 'shape', start: 8, now: 5 }] });
    expect(againstStart(c(7.2, 8), c(7.18, 8)).worse).toBe(false);
  });
});

describe.skipIf(!process.env.GODOT_PATH)('the space meter in the engine', () => {
  it('measures the stock meteor shower in 3D: meteors fall from high up, billboards face every camera', async () => {
    const graph = JSON.parse(readFileSync(join(effectsDir, 'stylized-mobile/hero__meteor_shower__fire.fx.json'), 'utf8')) as FxGraph;
    const meter = createGodotSpaceMeter({ godotPath: process.env.GODOT_PATH!, engineDir: DEFAULT_ENGINE_DIR });
    const r = spaceReport(await meter.measure(graph, { texDir: join(DEFAULT_ENGINE_DIR, 'tex') }), graph);
    expect(r.layers.length).toBeGreaterThan(30);
    const meteors = r.layers.filter((l) => l.type === 'projectile');
    expect(meteors.length).toBe(4);
    for (const m of meteors) {
      expect(m.y[1]).toBeGreaterThan(4);
      expect(m.travel).toBeGreaterThan(2);
      expect(m.facesCamera).toBe(true);
    }
    for (const v of SPACE_VIEWS) expect(r.views[v].peak).toBeGreaterThan(0);
  }, 120_000);
});
