// Plan workstream F: the timing facts of an effect in motion and the critic's checks of them.
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { FxGraph } from '@fx/shared';
import { createStandInRenderer, liftExposure } from '../src/agent/render';
import { checkTiming, frameStats, measureMotion, probeGraph, readExemplarTimings, shakeOf, timingCurve, timingFacts, verdictLine, type FrameStat, type TimingFacts } from '../src/agent/timing';
import { graphHash } from '../src/exemplar-clips';
import { DEFAULT_EXEMPLARS_DIR, exemplarTools, loadExemplars } from '../src/tools/exemplars';

const FPS = 30;
const timesFor = (seconds: number) => Array.from({ length: Math.round(seconds * FPS) + 1 }, (_, i) => i / FPS);
/** Frames whose energy follows `e(t)` (0 to 1); coverage and light follow it. */
const curve = (seconds: number, e: (t: number) => number): { stats: FrameStat[]; times: number[] } => {
  const times = timesFor(seconds);
  return { times, stats: times.map((t) => ({ energy: 0.2 * e(t), coverage: 0.3 * e(t), light: 0.1 * e(t), white: 0 })) };
};
const graph = (o: Partial<FxGraph> = {}) => ({ format: 'fxgraph', version: '0.2', layers: [], length: 1.5, impact: 0.5, role: 'strike', ...o }) as FxGraph;

/** A good hit: a dim gather from 0.2 s, full on the impact frame, a short hold, then an ease-out fade by 1.3 s. */
const goodHit = (impact = 0.5) => (t: number) => {
  if (t < impact - 1e-6) return t >= impact - 0.3 ? 0.12 : 0;
  if (t < impact + 0.15) return 1;
  const x = (t - impact - 0.15) / 0.65;
  return x >= 1 ? 0 : (1 - x) ** 3;
};

describe('timingFacts', () => {
  it('reads a well-timed hit: anticipation, the impact frame, a quick rise, hold and an ease-out fade', () => {
    const { stats, times } = curve(1.8, goodHit());
    const f = timingFacts(stats, times, graph());
    expect(f.empty).toBe(false);
    expect(f.impactFrame).toBeCloseTo(0.5, 2);
    expect(f.riseFrames).toBe(1);
    expect(f.anticipation).toMatchObject({ present: true, from: 0.2 });
    expect(f.anticipation.seconds).toBeGreaterThanOrEqual(0.2);
    expect(f.holdS).toBeGreaterThan(0.15);
    expect(f.fadeShape).toBe('ease_out');
    expect(f.atEnd).toBe(0);
    expect(f.endsAt).toBeLessThanOrEqual(1.5);
    expect(f.peak).toMatchObject({ coverage: 0.3, light: 0.1 });
  });

  it('sees a swell without a hit, a late drop and an effect that pops off at its end', () => {
    // grows evenly to 1 at 1.0 s, stays, then cut at 1.5 s (the end)
    const { stats, times } = curve(1.8, (t) => (t <= 1.5 + 1e-6 ? Math.min(1, t) : 0));
    const f = timingFacts(stats, times, graph());
    expect(f.impactFrame).toBeNull();
    expect(f.atEnd).toBe(1);
    const lingers = curve(1.8, (t) => (t < 0.5 ? 0 : t < 1.2 ? 1 - (t - 0.5) * 0.3 : t < 1.3 ? 0.05 : 0));
    const late = timingFacts(lingers.stats, lingers.times, graph());
    expect(late.fadeShape).toBe('late_drop');
  });

  it('sets a full-screen flash of a frame or two aside from the body, and lists the beats', () => {
    const { stats, times } = curve(1.8, goodHit());
    // a one-frame colour pop over the whole screen on the impact frame
    const k = times.findIndex((t) => Math.abs(t - 0.5) < 1e-6);
    stats[k] = { energy: 0.9, coverage: 1, light: 0.5, white: 0 };
    const f = timingFacts(stats, times, graph());
    expect(f.flashFrames).toBe(1);
    expect(f.floodFrames).toBe(0);
    expect(f.impactFrame).toBeCloseTo(0.5, 2);
    expect(f.peak.coverage).toBe(0.3); // the body, not the flash
    expect(f.beats[0]).toMatchObject({ t: 0.5 });
    // a body that fills the frame for longer is no flash
    for (let i = k; i < k + 8; i++) stats[i] = { ...stats[i]!, coverage: 0.7 };
    const big = timingFacts(stats, times, graph());
    expect(big.flashFrames).toBe(0);
    expect(big.floodFrames).toBe(8);
  });

  it('says when nothing is on screen', () => {
    const { stats, times } = curve(1, () => 0);
    const f = timingFacts(stats, times, graph());
    expect(f.empty).toBe(true);
    expect(checkTiming(f, { graph: graph() })).toEqual([expect.objectContaining({ check: 'visible', verdict: 'fail' })]);
  });

  it('gives the curves every second frame in percent', () => {
    const { stats, times } = curve(1, goodHit());
    const c = timingCurve(stats, times[1]!);
    expect(c.step).toBeCloseTo(2 / 30, 3);
    expect(c.energy).toHaveLength(Math.ceil(stats.length / 2));
    expect(Math.max(...c.energy)).toBe(100);
    expect(Math.max(...c.coverage)).toBe(30);
  });
});

describe('checkTiming (the critic)', () => {
  const facts = (e: (t: number) => number, g = graph()) => {
    const { stats, times } = curve(1.8, e);
    return timingFacts(stats, times, g);
  };

  it('passes a well-timed hit', () => {
    const checks = checkTiming(facts(goodHit()), { graph: graph() });
    expect(checks.filter((c) => c.verdict === 'fail' || c.verdict === 'warn')).toEqual([]);
    expect(verdictLine(checks)).toBe('Timing checks pass.');
  });

  it('fails a hit off the impact by more than two frames, and says how many frames', () => {
    const checks = checkTiming(facts(goodHit(0.7)), { graph: graph() });
    const hit = checks.find((c) => c.check === 'impact_frame')!;
    expect(hit.verdict).toBe('fail');
    expect(hit.say).toContain('6 frames late');
    expect(verdictLine(checks)).toContain('1 failing');
  });

  it('only warns a missed impact for roles without a hit', () => {
    const g = graph({ role: 'buff' });
    expect(checkTiming(facts(goodHit(0.7), g), { graph: g }).find((c) => c.check === 'impact_frame')!.verdict).toBe('warn');
  });

  it('fails an effect that pops off and warns a late drop', () => {
    const pops = checkTiming(facts((t) => (t >= 0.5 && t <= 1.5 + 1e-6 ? 1 : 0)), { graph: graph() });
    expect(pops.find((c) => c.check === 'pops_off')).toMatchObject({ verdict: 'fail' });
  });

  it('compares with the exemplar: no anticipation where it builds one, a hold and fade far from its own', () => {
    const exemplar = { name: 'realistic__heavy_slam', facts: facts(goodHit()) };
    const blunt: TimingFacts = facts((t) => (t < 0.5 ? 0 : t < 0.55 ? 1 : Math.max(0, 1 - (t - 0.55) * 8)));
    const checks = checkTiming(blunt, { graph: graph(), exemplar });
    expect(checks.find((c) => c.check === 'anticipation')).toMatchObject({ verdict: 'warn' });
    expect(checks.find((c) => c.check === 'anticipation')!.say).toContain('realistic__heavy_slam');
    expect(checks.find((c) => c.check === 'vs_exemplar_hold')!.verdict).toBe('warn');
    expect(checks.find((c) => c.check === 'vs_exemplar_fade')!.verdict).toBe('warn');
    expect(checks.find((c) => c.check === 'vs_exemplar_coverage')!.verdict).toBe('ok');
    // the same effect is fine next to itself
    const same = checkTiming(exemplar.facts, { graph: graph(), exemplar });
    expect(same.filter((c) => c.verdict !== 'ok')).toEqual([]);
  });

  it('accepts a hit away from impact, a slow swell or a late drop where the exemplar does the same', () => {
    // a dash: its burst at the start, 11 frames before impact
    const dash = (t: number) => (t < 0.1 ? 0 : t < 0.3 ? 1 : Math.max(0, 1 - (t - 0.3) * 3) ** 2);
    const g = graph({ impact: 0.45 });
    const alone = checkTiming(facts(dash, g), { graph: g }).find((c) => c.check === 'impact_frame')!;
    expect(alone.verdict).toBe('warn'); // far from impact: another beat, not a mistimed hit
    const exemplar = { name: 'realistic__dash', facts: facts(dash, g) };
    const like = checkTiming(facts(dash, g), { graph: g, exemplar }).find((c) => c.check === 'impact_frame')!;
    expect(like).toMatchObject({ verdict: 'ok' });
    expect(like.say).toContain('as in the exemplar realistic__dash');
    const lingers = (t: number) => (t < 0.5 ? 0 : t < 1.2 ? 1 : t < 1.22 ? 0.3 : 0);
    expect(checkTiming(facts(lingers), { graph: graph() }).find((c) => c.check === 'fade_shape')!.verdict).toBe('warn');
    const asEx = { name: 'stylized__light_hit', facts: facts(lingers) };
    expect(checkTiming(facts(lingers), { graph: graph(), exemplar: asEx }).find((c) => c.check === 'fade_shape')!.verdict).toBe('ok');
  });

  it("names the move's anticipation phase when nothing builds there", () => {
    const blunt = facts((t) => (t < 0.5 ? 0 : t < 0.55 ? 1 : Math.max(0, 1 - (t - 0.55) * 3)));
    const g = graph({ phases: [{ name: 'anticipation', start: 0, end: 0.45 }] });
    const a = checkTiming(blunt, { graph: g }).find((c) => c.check === 'anticipation')!;
    expect(a.verdict).toBe('info');
    expect(a.say).toContain('winds up from 0.00 s to 0.45 s');
  });
});

describe('frames, probes and exposure', () => {
  const tile = (fill: string | null, bg = '#101010') =>
    sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="100%" height="100%" fill="${bg}"/>${fill ? `<rect x="0" y="0" width="40" height="30" fill="${fill}"/>` : ''}</svg>`)).png().toBuffer();

  it('measures a frame against the bare stage', async () => {
    const [s] = await frameStats([await tile('#ffffff')], [await tile(null)]);
    expect(s!.coverage).toBeCloseTo(0.25, 2);
    expect(s!.white).toBeCloseTo(0.25, 2);
    expect(s!.light).toBeGreaterThan(0.2);
    await expect(frameStats([await tile(null)], [])).rejects.toThrow('same frames');
  });

  it('leaves screen shake out of the probe and lists it from the graph', () => {
    const g = graph({ layers: [{ type: 'sprite' }, { type: 'shake', start: 0.5, life: 0.4 }] });
    expect(probeGraph(g).layers.map((l) => l.type)).toEqual(['sprite']);
    expect(shakeOf(g)).toEqual([{ start: 0.5, life: 0.4 }]);
  });

  it('measures the stand-in renderer as a well-timed hit', async () => {
    const m = await measureMotion(createStandInRenderer(), graph({ layers: [{ type: 'sprite' }] }), { texDir: '/nowhere' });
    expect(m.facts.impactFrame).toBeCloseTo(0.5, 1);
    expect(m.facts.anticipation.present).toBe(true);
    expect(m.facts.atEnd).toBeLessThan(0.15);
    expect(checkTiming(m.facts, { graph: graph() }).filter((c) => c.verdict === 'fail')).toEqual([]);
  });

  it('lifts a dark set by one gamma for the whole strip, and leaves a bright one alone', async () => {
    const dark = [await tile('#303030', '#000000'), await tile('#ffffff', '#000000')];
    const lifted = await liftExposure(dark);
    expect(lifted.gamma).toBeGreaterThanOrEqual(0.4);
    expect(lifted.gamma).toBeLessThan(1);
    const px = async (b: Buffer) => (await sharp(b).raw().toBuffer())[0]!;
    expect(await px(lifted.frames[0]!)).toBeGreaterThan(0x30); // the dark grey reads
    expect(await px(lifted.frames[1]!)).toBe(255); // white stays white
    const { data } = await sharp(lifted.frames[0]!).extract({ left: 70, top: 50, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    expect(data[0]).toBe(0); // black stays black
    const bright = await liftExposure([await tile('#ffffff', '#909090')]);
    expect(bright.gamma).toBeNull();
  });
});

describe('the exemplar timing table', () => {
  const tools = exemplarTools({} as never);
  const user = { id: 'u' } as never;

  it("finds the exemplar of the graph's own kind with its measured facts", () => {
    const ex = tools.timingExemplar(user, { graph: graph({ tags: ['heavy_slam', 'realistic'], style_pack: 'realistic' }) });
    expect(ex).toMatchObject({ name: 'realistic__heavy_slam', stale: false });
    expect(ex!.facts.impactFrame).toBeCloseTo(0.55, 1);
    expect(ex!.facts.anticipation.present).toBe(true);
  });

  it('passes every exemplar against its own measured timing, but for the two clouds cut at their end', () => {
    const table = readExemplarTimings(join(DEFAULT_EXEMPLARS_DIR, 'clips'));
    const failing: string[] = [];
    for (const e of loadExemplars()) {
      const f = table[e.name]?.facts;
      if (!f) continue;
      const bad = checkTiming(f, { graph: e.graph, exemplar: { name: e.name, facts: f } }).filter((c) => c.verdict === 'fail');
      if (bad.length) failing.push(`${e.name}: ${bad.map((c) => c.check).join(', ')}`);
    }
    // a finding of the critic, not a false alarm: the poison clouds' layers outlive the effect's length, so the cloud
    // vanishes at once on the last frame (the dark fantasy cloud is the realistic one in that pack)
    expect(failing).toEqual(['realistic__poison_cloud: pops_off', 'stylized__poison_cloud: pops_off', 'dark_fantasy__poison_cloud: pops_off']);
  });

  it('has fresh facts for every exemplar', () => {
    const table = readExemplarTimings(join(DEFAULT_EXEMPLARS_DIR, 'clips'));
    for (const e of loadExemplars()) {
      expect(table[e.name], e.name).toBeDefined();
      expect(table[e.name]!.hash, `${e.name} changed since it was measured: npm run exemplar-timing`).toBe(graphHash(e.graph));
    }
  });
});
