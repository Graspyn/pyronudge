// The bar of each look (spec 92e): the rubric, the north stars, the side-by-side moments and the calibration from picks.
import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import type { FxGraph } from '@fx/shared';
import {
  AT_BAR,
  BODY_MIN,
  CRITERIA,
  MATERIAL_CAP,
  namedBodies,
  PALETTE_BODY,
  rampShare,
  DEFAULT_BAR_WEIGHTS,
  barVector,
  graphFeatures,
  isPlace,
  lookOf,
  LOOKS,
  MAIN_VIEW,
  scoreBar,
  screenStats,
  type ScreenStats,
} from '../src/agent/bar';
import { compareTimes, exemplarBar, northStars, readExemplarBars, readNorthStarFile } from '../src/agent/north-star';
import { bradleyTerry, calibrateBar, exemplarOfKey, fitBarWeights } from '../src/judge/bar';
import { loadExemplars } from '../src/tools/exemplars';
import { createStandInRenderer } from '../src/agent/render';
import { checkBar } from '../src/agent/check-bar';
import type { TimingFacts } from '../src/agent/timing';
import { proveFixtures } from '../src/agent/bar-fixtures';
import { graphHash } from '../src/exemplar-clips';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const graph = (style_pack: string, layers: Record<string, unknown>[], extra: Record<string, unknown> = {}): FxGraph =>
  ({ format: 'fxgraph', version: '0.2', name: 't', style_pack, length: 1.6, impact: 0.5, layers, ...extra }) as unknown as FxGraph;

const facts = (o: Partial<TimingFacts> = {}): TimingFacts => ({
  step: 1 / 30,
  length: 1.6,
  impact: 0.5,
  empty: false,
  onset: 0.3,
  impactFrame: 0.5,
  beats: [],
  riseFrames: 2,
  anticipation: { present: true, from: 0.3, seconds: 0.2, level: 0.3 },
  peak: { t: 0.55, coverage: 0.2, light: 0.05, white: 0.01 },
  holdS: 0.2,
  fadeS: 0.6,
  fadeShape: 'ease_out',
  endsAt: 1.4,
  atEnd: 0.02,
  flashFrames: 0,
  floodFrames: 0,
  burnFrames: 0,
  ...o,
});

const screen = (o: Partial<ScreenStats> = {}): ScreenStats => ({
  view: 'three_quarter',
  peakCoverage: 0.18,
  meanCoverage: 0.08,
  contrast: 0.35,
  visibleS: 1.2,
  saturation: 0.55,
  value: 0.7,
  white: 0.08,
  dark: 0.1,
  accent: 0.8,
  hueSpread: 30,
  warm: 0.8,
  washed: 0.01,
  ...o,
});

describe('the looks', () => {
  it('maps style packs to the three looks and their main cameras', () => {
    expect(lookOf('anime')).toBe('anime');
    expect(lookOf('anime_manga')).toBe('anime');
    expect(lookOf('realistic')).toBe('semi_real');
    expect(lookOf('dark_fantasy')).toBe('semi_real');
    expect(lookOf('stylized-mobile')).toBe('stylized');
    expect(lookOf('pixel')).toBe('stylized');
    expect(MAIN_VIEW.semi_real).toBe('iso');
    for (const l of LOOKS) expect(Object.values(DEFAULT_BAR_WEIGHTS[l]).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
  });
});

describe('the rubric', () => {
  const anime = graph('anime', [
    { type: 'slash' },
    { type: 'glint' },
    { type: 'glyph' },
    { type: 'sparks' },
    { type: 'smoke', cel: { steps: 3 } },
    { type: 'impact_frame', hitstop: 0.08 },
    { type: 'sprite', textures: ['lib_anime_petal'] },
  ]);

  it('reads the look vocabulary from the graph', () => {
    const f = graphFeatures(anime);
    expect(f.animeVocab).toEqual(expect.arrayContaining(['crescent slash', 'star glints', 'glyph circle', 'cel volumes', 'petals or feathers']));
    expect(f.manga).toEqual([]);
    expect(f.holdFrames).toBe(true);
    const manga = graphFeatures(graph('anime', [{ type: 'sprite', textures: ['lib_speed_lines'] }, { type: 'impact_frame', style: 'ink' }]));
    expect(manga.manga).toEqual(expect.arrayContaining(['speed lines', 'inked impact frame']));
    // the cel flipbooks are anime vocabulary, the soft lit ones are not
    expect(graphFeatures(graph('anime', [{ type: 'sprite', textures: ['lib_cel_fire_burst'] }])).animeVocab).toEqual(['cel flipbooks']);
    expect(graphFeatures(graph('anime', [{ type: 'sprite', textures: ['lib_lit_fire_burst'] }])).animeVocab).toEqual([]);
  });

  it('puts a well made effect at the bar and says what to fix on a weak one', () => {
    const good = scoreBar({ graph: anime, timing: facts(), screen: screen() });
    expect(good.look).toBe('anime');
    expect(good.score).toBeGreaterThanOrEqual(AT_BAR);
    expect(good.verdict).toBe('at the bar');
    expect(good.criteria.find((c) => c.criterion === 'perf')!.verdict).toBe('n/a');
    const weak = scoreBar({
      graph: graph('anime', [{ type: 'sprite', textures: ['impact0', 'impact1'] }, { type: 'sprite', textures: ['lib_speed_lines'] }, { type: 'sprite', textures: ['ring_ck'] }]),
      timing: facts({ riseFrames: 8, fadeS: 0.05, fadeShape: 'late_drop', atEnd: 0.4, anticipation: { present: false, from: null, seconds: 0, level: 0 } }),
      screen: screen({ saturation: 0.1, white: 0.6, hueSpread: 120, washed: 0.2, peakCoverage: 0.01 }),
    });
    expect(weak.verdict).toBe('below the bar');
    expect(weak.score).toBeLessThan(good.score);
    expect(weak.fix.length).toBeGreaterThan(0);
    expect(weak.fix.join(' ')).toMatch(/manga|vocabulary|crisp|colour/);
  });

  it('holds flare streaks to the effect (spec 93a)', () => {
    const lens = graph('realistic', [{ type: 'flare', size: 1.4, streak: 8 }, { type: 'flare', size: 1.8, streak: 3 }, { type: 'flare', size: 0.6, streak: 2 }]);
    expect(graphFeatures(lens).wideFlares).toBe(2); // 8 m past 3 m; 2 m past 2.5 x 0.6
    const shape = (g: FxGraph) => scoreBar({ graph: g, timing: facts(), screen: screen({ view: 'iso' }) }).criteria.find((c) => c.criterion === 'shape')!;
    const wide = shape(lens);
    expect(wide.parts.find((p) => p.part === 'flares bound to the effect')!.say).toMatch(/lens line/);
    const bound = shape(graph('realistic', [{ type: 'flare', size: 1.4, streak: 3 }]));
    expect(bound.parts.find((p) => p.part === 'flares bound to the effect')!.score).toBe(1);
    expect(shape(graph('realistic', [{ type: 'sparks' }])).parts.some((p) => p.part === 'flares bound to the effect')).toBe(false);
  });

  it('judges an effect of a place as a loop (spec 93a)', () => {
    const stage = { performer: { character: 'none' }, target: { character: 'none' } };
    const torch = graph('realistic', [{ type: 'smoke' }, { type: 'light' }], { stage });
    expect(isPlace(torch)).toBe(true);
    expect(isPlace(graph('realistic', [{ type: 'smoke' }]))).toBe(false);
    const timing = (g: FxGraph, o: Partial<TimingFacts>) => scoreBar({ graph: g, timing: facts(o), screen: screen({ view: 'iso' }) }).criteria.find((c) => c.criterion === 'timing')!;
    // a steady loop holds to its last frame: right for a torch, a pop-off for a hit
    const steady = { impactFrame: null, atEnd: 0.9, holdS: 2.2, length: 2.4, fadeS: 0, fadeShape: 'none' as const };
    expect(timing(torch, steady).score).toBe(10);
    expect(timing(graph('realistic', [{ type: 'smoke' }]), steady).score).toBeLessThan(7);
    const fading = timing(torch, { impactFrame: null, atEnd: 0.02, holdS: 0.6, length: 2.4 });
    expect(fading.score).toBeLessThan(5);
    expect(fading.parts.map((p) => p.part)).toEqual(['loops', 'holds steady']);
  });

  it('judges each look by its own bar', () => {
    const chunky = graph('stylized-mobile', [{ type: 'puff', pop_in: 0.1, pop_ease: 'back' }, { type: 'debris', toon: true, land_squash: 0.5 }, { type: 'sprite' }]);
    const toonInSemiReal = scoreBar({ graph: { ...chunky, style_pack: 'realistic' } as FxGraph, timing: facts(), screen: screen({ view: 'iso' }) });
    const toonInStylized = scoreBar({ graph: chunky, timing: facts(), screen: screen({ view: 'game', dark: 0.05 }) });
    const shape = (r: ReturnType<typeof scoreBar>) => r.criteria.find((c) => c.criterion === 'shape')!.score!;
    expect(shape(toonInStylized)).toBeGreaterThan(shape(toonInSemiReal));
  });

  it('turns a report into a vector in criteria order', () => {
    const v = barVector(scoreBar({ graph: anime, timing: facts(), screen: screen() }));
    expect(v).toHaveLength(CRITERIA.length);
    expect(v[CRITERIA.indexOf('perf')]).toBe(0.5);
  });
});

describe('the screen numbers', () => {
  it('measures coverage and colour of the effect against the bare stage', async () => {
    const bare = await sharp({ create: { width: 80, height: 60, channels: 3, background: '#203020' } }).png().toBuffer();
    const disc = (r: number, colour: string) =>
      sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="100%" height="100%" fill="#203020"/><circle cx="40" cy="30" r="${r}" fill="${colour}"/></svg>`)).png().toBuffer();
    const frames = [bare, await disc(10, '#ff7a10'), await disc(18, '#ff7a10'), await disc(8, '#ff7a10')];
    const s = await screenStats('game', frames, [bare, bare, bare, bare], [0, 0.1, 0.2, 0.3]);
    expect(s.peakCoverage).toBeGreaterThan(0.15);
    expect(s.saturation).toBeGreaterThan(0.8);
    expect(s.hueSpread).toBeLessThan(10);
    expect(s.warm).toBe(1);
    expect(s.white).toBe(0);
  });
});

describe('the north stars', () => {
  it('names three existing exemplars of each look', () => {
    const file = readNorthStarFile();
    const exemplars = loadExemplars();
    for (const look of LOOKS) {
      expect(file.looks[look]).toHaveLength(3);
      for (const s of file.looks[look]) {
        const e = exemplars.find((x) => x.name === s.name);
        expect(e, s.name).toBeDefined();
        expect(lookOf(e!.graph.style_pack)).toBe(look);
        expect(s.why.length).toBeGreaterThan(20);
      }
    }
  });

  it('ships measurements for every north star, fresh and at the bar', () => {
    const bars = readExemplarBars();
    for (const look of LOOKS) {
      for (const s of northStars(look)) {
        expect(bars[s.name], s.name).toBeDefined();
        const r = exemplarBar(s.name, { bars });
        expect(r!.score, s.name).toBeGreaterThanOrEqual(AT_BAR);
      }
    }
  });

  it('lines rows up beat by beat', () => {
    const t = compareTimes({ length: 2, impact: 0.5 });
    expect(t).toHaveLength(6);
    expect(t[0]).toBeLessThan(0.5);
    expect(t[1]).toBeGreaterThanOrEqual(0.5);
    expect(t.every((x, i) => i === 0 || x >= t[i - 1]!)).toBe(true);
  });

  it('checks a graph against the bar with a stand-in renderer', async () => {
    const r = await checkBar(
      { renderer: createStandInRenderer(), tmpDir: '/tmp/fx-bar-test', writeTextures: async () => undefined },
      graph('stylized-mobile', [{ type: 'puff' }, { type: 'sparks' }]),
      { compare: true },
    );
    expect(r.report.look).toBe('stylized');
    expect(r.answer.northStars).toHaveLength(3);
    expect(r.sheet).not.toBeNull();
  });
});

describe('the calibration from picks', () => {
  it('reads exemplar names from bench keys', () => {
    expect(exemplarOfKey('sample:exemplars/anime/anime__area_fire.fx.json')).toBe('anime__area_fire');
    expect(exemplarOfKey('sample:samples/tick.fx.json')).toBeNull();
    expect(exemplarOfKey(null)).toBeNull();
  });

  it('ranks the item that wins most first', () => {
    const picks = [
      { a: 'x', b: 'y', outcome: 1 },
      { a: 'x', b: 'z', outcome: 1 },
      { a: 'y', b: 'z', outcome: 1 },
      { a: 'x', b: 'y', outcome: 1 },
    ];
    const s = bradleyTerry(['x', 'y', 'z'], picks);
    expect(s.get('x')!).toBeGreaterThan(s.get('y')!);
    expect(s.get('y')!).toBeGreaterThan(s.get('z')!);
  });

  it('moves weight to the criterion that explains the picks', () => {
    // the picks follow palette (index 1) only; the other criteria are noise
    const pairs = Array.from({ length: 40 }, (_, i) => {
      const a = CRITERIA.map((_, c) => (c === 1 ? 0.9 : ((i * 7 + c * 3) % 10) / 10));
      const b = CRITERIA.map((_, c) => (c === 1 ? 0.3 : ((i * 3 + c * 7) % 10) / 10));
      return i % 2 ? { a, b, outcome: 1 } : { a: b, b: a, outcome: 0 };
    });
    const fit = fitBarWeights(pairs, DEFAULT_BAR_WEIGHTS.anime);
    expect(fit.weights.palette).toBeGreaterThan(DEFAULT_BAR_WEIGHTS.anime.palette);
    expect(fit.accuracyAfter!).toBeGreaterThanOrEqual(fit.accuracyBefore!);
    expect(Object.values(fit.weights).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2);
  });

  it('keeps the curated north stars until a look has enough picks', () => {
    const exemplars = ['a', 'b', 'c', 'd'].map((n) => ({ name: `anime__${n}`, look: 'anime' as const, vector: null }));
    const current = { anime: [{ name: 'anime__a', why: 'curated' }], semi_real: [], stylized: [] };
    const few = calibrateBar({ picks: [{ a: 'anime__d', b: 'anime__a', outcome: 1 }], exemplars, current });
    expect(few.northStars?.anime).toBeUndefined();
    expect(few.picks.anime).toBe(1);
    const many = Array.from({ length: 24 }, (_, i) => {
      const pairs = [['anime__d', 'anime__a'], ['anime__c', 'anime__a'], ['anime__b', 'anime__a'], ['anime__d', 'anime__b'], ['anime__c', 'anime__b'], ['anime__d', 'anime__c']];
      const [a, b] = pairs[i % pairs.length]!;
      return { a: a!, b: b!, outcome: 1 };
    });
    const out = calibrateBar({ picks: many, exemplars, current });
    expect(out.northStars!.anime!.map((s) => s.name)).toEqual(['anime__d', 'anime__c', 'anime__b']);
    expect(out.report.join(' ')).toMatch(/anime: 24 picks/);
  });
});

describe('spec 93d: the bar on what the prove runs found', () => {
  const stylized = (extra: Record<string, unknown>[] = [], g: Record<string, unknown> = {}) =>
    graph('stylized-mobile', [{ type: 'puff' }, { type: 'debris', toon: true }, { type: 'sparks' }, ...extra], g);
  const shape = (g: FxGraph) => scoreBar({ graph: g, timing: facts(), screen: screen({ view: 'game' }) }).criteria.find((c) => c.criterion === 'shape')!;

  it('marks a full-screen impact frame down in the stylized look', () => {
    const clean = shape(stylized([{ type: 'impact_frame', style: 'none', hitstop: 0.1 }]));
    expect(clean.parts.find((p) => p.part === 'no full-screen impact frame')!.score).toBe(1);
    for (const frame of [{ style: 'ink', frames: 2 }, { style: 'invert' }, { style: 'flash', frames: 1, strength: 0.55 }, {}]) {
      const g = stylized([{ type: 'impact_frame', ...frame }]);
      expect(graphFeatures(g).screenFrames.length, JSON.stringify(frame)).toBe(1);
      const s = shape(g);
      expect(s.parts.find((p) => p.part === 'no full-screen impact frame')!.say).toMatch(/manga device/);
      expect(s.score!).toBeLessThan(clean.score! - 2);
    }
    // a lift of the scene for one frame is allowed
    expect(graphFeatures(stylized([{ type: 'impact_frame', style: 'flash', frames: 1, strength: 0.3 }])).screenFrames).toEqual([]);
  });

  it('keeps the stylized exemplars free of full-screen frames', () => {
    for (const e of loadExemplars().filter((x) => x.style === 'stylized')) expect(graphFeatures(e.graph).screenFrames, e.name).toEqual([]);
  });

  it('holds an aura or a shower to a clean build, not a crisp hit', () => {
    const slow = facts({ riseFrames: 9 });
    const timing = (g: FxGraph) => scoreBar({ graph: g, timing: slow, screen: screen({ view: 'game' }) }).criteria.find((c) => c.criterion === 'timing')!;
    const hit = timing(stylized([], { role: 'area' }));
    const aura = timing(stylized([], { role: 'buff' }));
    const rain = timing(stylized([{ type: 'sparks', id: 'drops', count: 30, origin_radius: 1.5 }, { type: 'sprite', spawn_from: 'drops', spawn_on: 'hit' }], { role: 'area' }));
    expect(graphFeatures(stylized([], { role: 'buff' })).swells).toBe(true);
    expect(aura.score!).toBeGreaterThan(hit.score!);
    expect(rain.score!).toBeGreaterThan(hit.score!);
  });

  it('reads an effect far smaller than its north stars as weak', () => {
    const g = stylized();
    const read = (starCoverage: number | null) =>
      scoreBar({ graph: g, timing: facts(), screen: screen({ view: 'game', peakCoverage: 0.05 }), starCoverage }).criteria.find((c) => c.criterion === 'readability')!;
    expect(read(null).parts.some((p) => p.part === 'size next to the north stars')).toBe(false);
    expect(read(0.06).parts.find((p) => p.part === 'size next to the north stars')!.score).toBe(1);
    const small = read(0.3);
    expect(small.parts.find((p) => p.part === 'size next to the north stars')!.score).toBeLessThan(0.3);
    expect(small.score!).toBeLessThan(read(0.06).score!);
  });
});

describe('the bar against the eye (spec 95b)', () => {
  const fixtures = proveFixtures();
  const verdicts = fixtures.map((f) => ({ ...f, bar: scoreBar(f.inputs).verdict.split(' ')[0] as 'at' | 'near' | 'below' }));

  it('has a measure for every brief of the prove bench, taken on the graph as it is', () => {
    expect(fixtures).toHaveLength(18);
    for (const f of fixtures) expect(f.hash, f.id).toBe(graphHash(f.inputs.graph));
  });

  it('agrees with the eye on at least 17 of the 18 and never puts an effect the eye called below at the bar', () => {
    const agree = verdicts.filter((v) => v.bar === v.eye);
    expect(agree.length, verdicts.filter((v) => v.bar !== v.eye).map((v) => `${v.id}: eye ${v.eye}, bar ${v.bar}`).join('; ')).toBeGreaterThanOrEqual(17);
    for (const v of verdicts) if (v.eye === 'below') expect(v.bar, v.id).not.toBe('at');
  });

  it('asks a stream or a column for its body', () => {
    const siphon = graph('realistic', [{ type: 'sweep', shading: 'unshaded', width: 0.2 }], { name: 'Blood siphon' });
    expect(graphFeatures(siphon).body).toEqual({ asked: 'stream', has: false, found: [] });
    expect(graphFeatures(graph('realistic', [{ type: 'sweep', width: 0.08 }], { name: 'Blood siphon' })).body.has).toBe(true);
    const pillar = graph('realistic', [{ type: 'smoke', texture: 'lib_lit_fire_burst' }], { name: 'Holy fire pillar' });
    expect(graphFeatures(pillar).body).toMatchObject({ asked: 'column', has: false });
    const solid = graph('realistic', [{ type: 'mesh', shape: 'cylinder', size: [0.5, 3, 0.5], material: { base: { scroll: [0, -1.3] } } }], { name: 'Holy fire pillar' });
    expect(graphFeatures(solid).body.has).toBe(true);
    expect(graphFeatures(graph('anime', [{ type: 'sweep' }], { name: 'Water whip' })).body.asked).toBeNull();
    // without its body the shape fails and the effect is below the bar, however well the rest is made
    const r = scoreBar({ graph: pillar, timing: facts(), screen: screen({ view: 'iso' }) });
    expect(r.criteria.find((c) => c.criterion === 'shape')!.score).toBeLessThanOrEqual(3);
    expect(r.verdict).toBe('below the bar');
  });

  it('finds flat cards that stand up as walls from the side', () => {
    const crack = { type: 'sweep', profile: 'ribbon', curves: [{ source: 'path', from: [-2, 0.03, 0], to: [0, 0.03, 0] }] };
    expect(graphFeatures(graph('realistic', [crack])).walls).toEqual(['ribbon sweep along the ground']);
    expect(graphFeatures(graph('realistic', [{ ...crack, face: 'up' }])).walls).toEqual([]);
    expect(graphFeatures(graph('realistic', [{ ...crack, material: { view: { fade: 0.3 } } }])).walls).toEqual([]);
    expect(graphFeatures(graph('realistic', [{ type: 'mesh', shape: 'quad', size: [2, 1, 1] }])).walls).toEqual(['upright quad']);
    expect(graphFeatures(graph('realistic', [{ type: 'mesh', shape: 'quad', size: [2, 1, 1], rotate_deg: [-90, 0, 0] }])).walls).toEqual([]);
  });

  it('reads a washed-out body from the side and an effect cut by the frame', () => {
    const g = graph('realistic', [{ type: 'smoke' }]);
    const part = (r: ReturnType<typeof scoreBar>, c: string, p: string) => r.criteria.find((x) => x.criterion === c)!.parts.find((x) => x.part === p);
    const clean = scoreBar({ graph: g, timing: facts(), screen: screen({ view: 'iso', pale: 0.05, border: 0 }), side: screen({ view: 'side', pale: 0.08, border: 0 }) });
    expect(part(clean, 'palette', 'colour holds from every side')!.score).toBe(1);
    expect(part(clean, 'readability', 'in the frame')!.score).toBe(1);
    const pale = scoreBar({ graph: g, timing: facts(), screen: screen({ view: 'iso', pale: 0.05, border: 0.4 }), side: screen({ view: 'side', pale: 0.6, border: 0 }) });
    expect(part(pale, 'palette', 'colour holds from every side')!.say).toMatch(/side view/);
    expect(part(pale, 'readability', 'in the frame')!.score).toBe(0);
    // measurements from before spec 95 have neither: the parts are left out
    expect(part(scoreBar({ graph: g, timing: facts(), screen: screen({ view: 'iso' }) }), 'palette', 'colour holds from every side')).toBeUndefined();
  });
});

describe('materials that read (spec 96a)', () => {
  const part = (r: ReturnType<typeof scoreBar>, c: string, p: string) => r.criteria.find((x) => x.criterion === c)!.parts.find((x) => x.part === p);
  const rerun = proveFixtures(undefined, 'run95');
  const verdicts = rerun.map((f) => ({ ...f, bar: scoreBar(f.inputs).verdict.split(' ')[0] as 'at' | 'near' | 'below' }));

  it('agrees with the eye on the 95c rerun far more than the 95b rubric did (9 of 18)', () => {
    expect(rerun).toHaveLength(18);
    for (const f of rerun) expect(f.hash, f.id).toBe(graphHash(f.inputs.graph));
    const agree = verdicts.filter((v) => v.bar === v.eye);
    expect(agree.length, verdicts.filter((v) => v.bar !== v.eye).map((v) => `${v.id}: eye ${v.eye}, bar ${v.bar}`).join('; ')).toBeGreaterThanOrEqual(14);
    for (const v of verdicts) if (v.eye === 'below') expect(v.bar, v.id).not.toBe('at');
    // the semi-real reruns the eye put near (a stream as a ribbon, a column as glow, fire as dust) are near, not at
    for (const id of ['semi_real/01-meteor-shower', 'semi_real/02-blood-siphon', 'semi_real/03-lava-fissure', 'semi_real/06-holy-fire-pillar'])
      expect(verdicts.find((v) => v.id === id)!.bar, id).toBe('near');
  });

  it('asks a stream for a liquid surface, a column for flame tongues and ground fire for flames that burn', () => {
    const tube = { type: 'sweep', width: 0.09 };
    const plain = graphFeatures(graph('realistic', [tube], { name: 'Blood siphon' })).materials;
    expect(plain).toEqual([expect.objectContaining({ body: 'the stream', reads: 0.3 })]);
    const wet = graphFeatures(graph('realistic', [{ ...tube, material: { liquid: { amount: 1 } } }], { name: 'Blood siphon' })).materials;
    expect(wet[0]!.reads).toBe(1);
    const cyl = { type: 'mesh', shape: 'cylinder', size: [0.8, 3, 0.8], material: { base: { scroll: [0, -1] } } };
    expect(graphFeatures(graph('realistic', [cyl], { name: 'Fire pillar' })).materials[0]!.reads).toBeLessThan(0.5);
    expect(graphFeatures(graph('realistic', [{ ...cyl, material: { ...cyl.material, flame: { amount: 1 } } }], { name: 'Fire pillar' })).materials[0]!.reads).toBe(1);
    const loop = { type: 'smoke', texture: 'lib_lit_fire_loop', sheet_glow: 3.2, fire: 1 };
    expect(graphFeatures(graph('realistic', [{ ...loop, fire: 0 }], { name: 'Lava fissure' })).materials[0]!.reads).toBeLessThan(0.5);
    expect(graphFeatures(graph('realistic', [loop], { name: 'Lava fissure' })).materials[0]!.reads).toBe(1);
    // only the semi-real look asks fire on the ground for lit fire sheets
    expect(graphFeatures(graph('stylized-mobile', [], { name: 'Lava fissure' })).materials).toEqual([]);
    // a body that does not read keeps the effect from the bar: near at best
    const r = scoreBar({ graph: graph('realistic', [tube], { name: 'Blood siphon' }), timing: facts(), screen: screen({ view: 'iso' }) });
    expect(r.criteria.find((c) => c.criterion === 'shape')!.score).toBeLessThanOrEqual(MATERIAL_CAP);
    expect(r.verdict).not.toBe('at the bar');
  });

  it('asks props to do their action on screen', () => {
    const body = { type: 'mesh', glb: 'asset:body' };
    const lid = { type: 'mesh', glb: 'asset:lid', life: 2, rotate_keys: [[0, [0, 0, 0]], [0.2, [0, 0, 0]], [0.3, [-110, 0, 0], 'back', 0.4]] };
    const spill = (start: number) => ({ type: 'debris', start });
    expect(graphFeatures(graph('stylized-mobile', [body, lid, spill(0.5)], { name: 'Treasure chest' })).acts).toEqual([expect.stringMatching(/before the lid is open/)]);
    expect(graphFeatures(graph('stylized-mobile', [body, lid, spill(0.7)], { name: 'Treasure chest' })).acts).toEqual([]);
    expect(graphFeatures(graph('stylized-mobile', [body, spill(0.7)], { name: 'Treasure chest' })).acts).toEqual(['the lid never swings open']);
    const ball = { type: 'instances', glb: 'asset:bomb', curves: [{ source: 'line' }] };
    expect(graphFeatures(graph('stylized-mobile', [ball], { name: 'A bomb rolls to the target' })).acts).toEqual([expect.stringMatching(/slides/)]);
    expect(graphFeatures(graph('stylized-mobile', [{ ...ball, spin: [0, 0, -600] }], { name: 'A bomb rolls to the target' })).acts).toEqual([]);
  });

  it('names the bodies a brief is about and checks their own size at the main camera', () => {
    const layers = [{ type: 'sparks' }, { type: 'instances', id: 'arrows', glb: 'asset:a' }, { type: 'projectile', id: 'bomb' }];
    expect(namedBodies(layers, 'A volley of arrows rains down')).toEqual([{ body: 'arrows', layers: [1] }]);
    expect(namedBodies(layers, 'A cartoon bomb rolls')).toEqual([{ body: 'bomb', layers: [2] }]);
    expect(namedBodies(layers, 'A healing rain')).toEqual([]);
    const g = graph('stylized-mobile', layers, { name: 'Cartoon bomb' });
    const small = scoreBar({ graph: g, timing: facts(), screen: screen({ view: 'game' }), bodies: [{ body: 'bomb', coverage: BODY_MIN.stylized * 0.3, view: 'game' }] });
    expect(part(small, 'readability', 'named bodies big enough')!.score).toBe(0);
    expect(part(small, 'readability', 'named bodies big enough')!.say).toMatch(/bomb is too small/);
    const big = scoreBar({ graph: g, timing: facts(), screen: screen({ view: 'game' }), bodies: [{ body: 'bomb', coverage: BODY_MIN.stylized * 2, view: 'game' }] });
    expect(part(big, 'readability', 'named bodies big enough')!.score).toBe(1);
  });

  it('counts a disc of saturated colour that floods the main camera', () => {
    const g = graph('realistic', [{ type: 'smoke' }]);
    const flood = scoreBar({ graph: g, timing: facts(), screen: screen({ view: 'iso', colourFlood: 0.75 }) });
    expect(part(flood, 'readability', 'no colour flood')!.score).toBe(0);
    // penalty only: no flood adds no part
    expect(part(scoreBar({ graph: g, timing: facts(), screen: screen({ view: 'iso', colourFlood: 0.1 }) }), 'readability', 'no colour flood')).toBeUndefined();
    // measurements from before spec 96 have no colour flood: the part is left out
    expect(part(scoreBar({ graph: g, timing: facts(), screen: screen({ view: 'iso' }) }), 'readability', 'no colour flood')).toBeUndefined();
  });

  it('judges a pale anime palette against its own ramp', () => {
    expect(rampShare('anime_fire')).toBe(1);
    expect(rampShare('anime_sakura')).toBeLessThan(0.8);
    expect(rampShare('unknown_palette')).toBe(1);
    const s = screen({ saturation: 0.3 });
    const fire = part(scoreBar({ graph: graph('anime', [], { palette: 'anime_fire' }), timing: facts(), screen: s }), 'palette', 'saturated element colour')!;
    const sakura = part(scoreBar({ graph: graph('anime', [], { palette: 'anime_sakura' }), timing: facts(), screen: s }), 'palette', 'saturated element colour')!;
    expect(sakura.score).toBeGreaterThan(fire.score);
  });

  it('keeps its palette table in step with the engine', () => {
    const gd = readFileSync(resolve(import.meta.dirname, '../../../engine/fx/fx_library.gd'), 'utf8');
    for (const [id, body] of Object.entries(PALETTE_BODY)) {
      const m = new RegExp(`_pal\\("${id}", \\[([^\\]]+)\\]`).exec(gd);
      expect(m, id).not.toBeNull();
      const hexes = m![1]!.split(',').map((x) => x.trim().replace(/"/g, ''));
      expect(hexes.slice(2, 5), id).toEqual(body);
    }
  });
});
