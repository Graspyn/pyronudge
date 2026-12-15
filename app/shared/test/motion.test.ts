import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseGraph, type FxGraph } from '../src/fxgraph';
import {
  graphForMove,
  HUMANOID,
  moveEventsInput,
  moveFacts,
  moveTimeWarp,
  NO_CHARACTER,
  phasesOf,
  pickMove,
  reachRatio,
  stageForPick,
  retargetGraph,
  trailOnFastWindow,
  withCorrections,
  type MoveAnalysis,
} from '../src/motion';
import { resolveStage } from '../src/stage';

// A strike effect made for the humanoid's strike_heavy (spec 50, "defaults from motion"). The engine plays the same
// graph in engine/tools/test_motion.gd and checks the trail at held frames. UPDATE_FIXTURES=1 writes it again.
const schema = join(import.meta.dirname, '../../../effects/schema');
const FIXTURE = join(schema, 'move_effect_fixture.json');
const RETARGET_FIXTURE = join(schema, 'retarget_fixture.json');
const humanoid: { moves: Record<string, MoveAnalysis> } = JSON.parse(readFileSync(join(schema, 'humanoid_moves.json'), 'utf8'));
const heavy = humanoid.moves.strike_heavy!;
const onMove = (name: string, source = HUMANOID) => {
  const a = humanoid.moves[name]!;
  return { source, animation: name, length: a.length, loop: a.loop, role: a.role, analysis: a };
};

const base: FxGraph = {
  format: 'fxgraph',
  version: '0.2',
  name: 'Heavy swing',
  length: 1,
  impact: 0.1,
  layers: [
    { type: 'trail', anchor_follow: 'continuous', width: 0.3 },
    { type: 'sprite', anchor: 'target:chest', start_at: 'impact', life: 0.3 },
    { type: 'trail', anchor: 'hand_r' },
  ],
} as FxGraph;

describe('an effect made for a move', () => {
  const g = graphForMove(base, onMove('strike_heavy'));

  it('has its stage, impact at the measured contact, the length and phases of the move', () => {
    expect(parseGraph(g).ok).toBe(true);
    expect(g.role).toBe('strike');
    expect(g.impact).toBeCloseTo(heavy.events.contact!.t, 3);
    expect(g.length).toBe(heavy.length);
    expect(g.phases).toEqual(heavy.phases);
    expect(g.stage?.performer).toMatchObject({ character: 'default:fighter', animation: 'strike_heavy', start: 0 });
    expect(g.stage?.performer?.events?.contact).toBe(heavy.events.contact!.t);
    const s = resolveStage(g);
    expect(s.performer.start).toBe(0);
    expect(s.warnings).toEqual([]);
  });

  it('runs a weapon-tip trail over the fast window and leaves other layers alone', () => {
    const [fw0, fw1] = heavy.shape.fast_window!;
    const trail = g.layers[0]! as { type: string; start: number; life: number };
    expect(trail.type).toBe('trail');
    expect(trail.start).toBeGreaterThanOrEqual(fw0);
    expect(trail.start - fw0).toBeLessThan(0.001);
    expect(trail.start + trail.life).toBeLessThanOrEqual(fw1 + 1e-9);
    expect(fw1 - (trail.start + trail.life)).toBeLessThan(0.002);
    expect(g.layers[1]).toEqual(base.layers[1]);
    expect(g.layers[2]).toEqual(base.layers[2]); // another anchor
    const timed = { type: 'trail', start_at: 'windup' } as FxGraph['layers'][number];
    expect(trailOnFastWindow(timed, heavy)).toBe(timed);
  });

  it('is the graph the engine test plays', () => {
    const text = `${JSON.stringify(g, null, 2)}\n`;
    if (process.env.UPDATE_FIXTURES || !existsSync(FIXTURE)) writeFileSync(FIXTURE, text);
    expect(readFileSync(FIXTURE, 'utf8')).toBe(text);
  });

  it('puts a hit move in the target slot and empties the stage for "none"', () => {
    const hit = graphForMove(base, onMove('hit_light'));
    expect(hit.role).toBe('hit');
    expect(hit.stage?.target).toMatchObject({ character: 'default:fighter', animation: 'hit_light' });
    expect(hit.stage?.performer).toBeUndefined();
    const none = graphForMove(base, { source: NO_CHARACTER, animation: '', length: 0, loop: false, role: 'idle', analysis: null });
    expect(none.role).toBe('area');
    expect(none.stage).toMatchObject({ performer: { character: 'none' }, target: { character: 'none' } });
    expect(none.impact).toBe(base.impact);
    expect(parseGraph(none).ok).toBe(true);
  });

  it('keeps a looping move from setting the length', () => {
    const idle = graphForMove(base, onMove('idle'));
    expect(idle.role).toBe('buff');
    expect(idle.length).toBe(base.length);
  });
});

describe('what the agent reads about a move', () => {
  it('has events, phases and the slash settings, without tracks or arc points', () => {
    const f = moveFacts(heavy);
    expect(f.events.contact!.t).toBe(heavy.events.contact!.t);
    expect(f.phases).toEqual(heavy.phases);
    expect('tracks' in f).toBe(false);
    expect(f.shape.arc).toMatchObject({ direction: 'overhead', points: heavy.shape.arc!.points.length });
    expect(f.slash).toMatchObject({ polar: true });
    expect(f.slash!.polar_span).toBeGreaterThan(0);
    expect(f.slash!.polar_span).toBeLessThanOrEqual(1);
    expect(JSON.stringify(f).length).toBeLessThan(4000);
  });
});

describe('events set by hand', () => {
  it('phasesOf is the twin of the engine: it gives the stored phases of every humanoid move', () => {
    for (const [name, a] of Object.entries(humanoid.moves)) {
      const times = Object.fromEntries(Object.entries(a.events).map(([k, e]) => [k, e.t]));
      expect(phasesOf(a.role, times, a.length), name).toEqual(a.phases);
    }
  });

  it('wins over the measurement, moves the phases, and reaches an effect made for the move', () => {
    const c = withCorrections(heavy, { contact: 0.6 });
    expect(c.events.contact).toEqual({ t: 0.6, confidence: 1, source: 'user' });
    expect(c.events.windup).toEqual(heavy.events.windup);
    expect(c.phases.find((p) => p.name === 'follow_through')!.start).toBe(0.6);
    expect(c.phases.find((p) => p.name === 'strike')!.end).toBe(0.6);
    expect(withCorrections(heavy, {})).toBe(heavy);
    const g = graphForMove(base, { ...onMove('strike_heavy'), analysis: c });
    expect(g.impact).toBe(0.6);
    expect(g.stage?.performer?.events?.contact).toBe(0.6);
  });

  it('takes lower-case event names and times, null to take one back', () => {
    expect(moveEventsInput.safeParse({ events: { contact: 0.5, windup: null } }).success).toBe(true);
    expect(moveEventsInput.safeParse({ events: {} }).success).toBe(false);
    expect(moveEventsInput.safeParse({ events: { Contact: 0.5 } }).success).toBe(false);
    expect(moveEventsInput.safeParse({ events: { contact: -1 } }).success).toBe(false);
  });
});

// "Use on another character" (spec 50, section 3). test_slow.glb's attack_overhead (effects/schema/test_slow_moves.json,
// written by engine/tools/analyse_move.gd and checked by test_motion.gd) swings slower than strike_heavy and lands later.
// engine/tools/test_motion.gd plays retarget_fixture.json on test_slow and checks the trail on its weapon tip.
describe('an effect used on another character', () => {
  const slowMoves: { moves: Record<string, MoveAnalysis> } = JSON.parse(readFileSync(join(schema, 'test_slow_moves.json'), 'utf8'));
  const slow = slowMoves.moves.attack_overhead!;
  const SLOW = 'asset:test_slow';
  const toSlow = { source: SLOW, animation: 'attack_overhead', length: slow.length, loop: slow.loop, role: slow.role, analysis: slow };
  const made = graphForMove(base, onMove('strike_heavy'));
  const r = retargetGraph(made, heavy, toSlow);

  it('lands on the new move: impact at its contact, its stage, length and phases', () => {
    expect(parseGraph(r).ok).toBe(true);
    expect(slow.events.contact!.t).toBeGreaterThan(heavy.events.contact!.t);
    expect(r.impact).toBeCloseTo(slow.events.contact!.t, 6);
    expect(r.stage?.performer).toMatchObject({ character: SLOW, animation: 'attack_overhead', start: 0 });
    expect(r.stage?.performer?.events?.contact).toBe(slow.events.contact!.t);
    expect(r.length).toBe(slow.length);
    expect(r.phases).toEqual(slow.phases);
    expect(made.impact).toBeCloseTo(heavy.events.contact!.t, 6); // the original stays
  });

  it('keeps anchors and start_at, puts the weapon-tip trail on the new fast window, scales by reach', () => {
    const [fw0, fw1] = slow.shape.fast_window!;
    const trail = r.layers[0]! as { type: string; anchor_follow: string; start: number; life: number };
    expect(trail).toMatchObject({ type: 'trail', anchor_follow: 'continuous' });
    expect(trail.start).toBeGreaterThanOrEqual(fw0);
    expect(trail.start + trail.life).toBeLessThanOrEqual(fw1 + 1e-9);
    expect(trail.life).toBeGreaterThan((made.layers[0]! as unknown as { life: number }).life); // a slower swing, a longer window
    expect(r.layers[1]).toEqual(made.layers[1]); // target:chest at impact: start_at follows the new events
    expect(r.layers[2]).toEqual(made.layers[2]);
    expect(r.scale).toBeCloseTo(slow.shape.reach / heavy.shape.reach, 3);
    expect(reachRatio(heavy, heavy)).toBe(1);
    expect(reachRatio(null, slow)).toBe(1);
  });

  it('moves plain times through the events both moves have', () => {
    const warp = moveTimeWarp(heavy, slow);
    for (const k of ['windup', 'contact', 'recover']) expect(warp(heavy.events[k]!.t), k).toBeCloseTo(slow.events[k]!.t, 9);
    expect(warp(0)).toBe(0);
    expect(warp(heavy.length)).toBeCloseTo(slow.length, 9);
    expect(warp(heavy.length + 0.2)).toBeCloseTo(slow.length + 0.2, 9);
    const mid = (heavy.events.windup!.t + heavy.events.contact!.t) / 2;
    expect(warp(mid)).toBeCloseTo((slow.events.windup!.t + slow.events.contact!.t) / 2, 9);
    expect(moveTimeWarp(null, slow)(0.3)).toBe(0.3);

    const timed = {
      ...made,
      layers: [{ type: 'sprite', start: heavy.events.windup!.t, life: heavy.events.contact!.t - heavy.events.windup!.t }],
      sounds: [{ asset: 'lib:whoosh', start: heavy.events.contact!.t }, { asset: 'lib:hit', start_at: 'contact' }],
      camera: { keys: [{ t: heavy.events.contact!.t, position: [0, 1, 4], target: [0, 1, 0], fov: 50 }], shake: [{ t: heavy.events.recover!.t, strength: 0.2 }] },
    } as FxGraph;
    const t = retargetGraph(timed, heavy, toSlow);
    expect(t.layers[0]).toMatchObject({ start: slow.events.windup!.t });
    expect((t.layers[0]! as unknown as { life: number }).life).toBeCloseTo(slow.events.contact!.t - slow.events.windup!.t, 5);
    expect(t.sounds![0]!.start).toBeCloseTo(slow.events.contact!.t, 6);
    expect(t.sounds![1]).toEqual({ asset: 'lib:hit', start_at: 'contact' });
    expect(t.camera!.keys[0]!.t).toBeCloseTo(slow.events.contact!.t, 6);
    expect(t.camera!.shake![0]!.t).toBeCloseTo(slow.events.recover!.t, 6);
  });

  it('is the graph the engine test plays', () => {
    const text = `${JSON.stringify(r, null, 2)}\n`;
    if (process.env.UPDATE_FIXTURES || !existsSync(RETARGET_FIXTURE)) writeFileSync(RETARGET_FIXTURE, text);
    expect(readFileSync(RETARGET_FIXTURE, 'utf8')).toBe(text);
  });

  it('to the humanoid and back gives the same times', () => {
    const back = retargetGraph(r, slow, onMove('strike_heavy'));
    expect(back.impact).toBeCloseTo(made.impact!, 6);
    expect(back.layers[0]).toEqual(made.layers[0]);
    expect(back.scale ?? 1).toBeCloseTo(1, 2);
  });
});

describe('a move for an effect made without one', () => {
  const bare = (extra: Partial<FxGraph> = {}) => ({ format: 'fxgraph', version: '0.2', impact: 0.2, layers: [], ...extra }) as FxGraph;
  const pick = (text: string, extra: Partial<FxGraph> = {}) => pickMove(bare(extra), text);

  it('reads the move from the description when the role is only the fallback', () => {
    expect(pick('A quick sword slash with sparks')).toMatchObject({ animation: 'strike_light', role: 'strike', heavy: false });
    expect(pick('A quick slash with sparks')!.why).toBe('the description says "slash": a strike');
    expect(pick('A heavy overhead slam that cracks the ground')).toMatchObject({ animation: 'strike_heavy', heavy: true });
    expect(pick('massive sword strike')).toMatchObject({ animation: 'strike_heavy', heavy: true });
    expect(pick('A whirlwind of blades')).toMatchObject({ animation: 'strike_spin', role: 'strike' });
    expect(pick('A fireball flies at the enemy')).toMatchObject({ animation: 'shoot', role: 'shot' });
    expect(pick('Casting a frost spell')).toMatchObject({ animation: 'cast', role: 'cast' });
    expect(pick('A shield block that flashes')).toMatchObject({ animation: 'block', role: 'strike' });
    expect(pick('A soft glow')).toBeNull(); // nothing names a move: the stage's fallback stays
  });

  it('keeps a role from the file or the archetype and picks the move that fits it', () => {
    expect(pick('', { tags: ['melee_hit', 'p2'] })).toMatchObject({ animation: 'strike_light', why: 'the melee_hit type is a strike' });
    expect(pick('', { tags: ['heavy_slam'] })).toMatchObject({ animation: 'strike_heavy', heavy: true });
    expect(pick('', { tags: ['melee_hit', 'p3'] })).toMatchObject({ animation: 'strike_heavy', why: 'the melee_hit type is a strike, and power 3' });
    expect(pick('', { tags: ['hero_game_whirl'] })).toMatchObject({ animation: 'strike_spin' });
    expect(pick('a slash', { role: 'cast' })).toMatchObject({ animation: 'cast', why: 'role cast' });
    expect(pick('', { tags: ['projectile'] })).toMatchObject({ animation: 'shoot' });
    expect(pick('a slash', { tags: ['aoe_blast'] })).toBeNull(); // area: the stage's own choice
    expect(pick('a slash', { stage: { performer: { animation: 'idle' } } })).toBeNull(); // set already
  });

  it('sets the stage: role, the fighter on the move, the target by strength', () => {
    const g = stageForPick(bare(), pick('A heavy overhead slam'));
    expect(parseGraph(g).ok).toBe(true);
    expect(g.role).toBe('strike');
    expect(g.stage).toEqual({
      performer: { character: 'default:fighter', animation: 'strike_heavy' },
      target: { character: 'default:target', animation: 'hit_heavy' },
    });
    const s = resolveStage(g);
    expect([s.performer.animation, s.target.animation]).toEqual(['strike_heavy', 'hit_heavy']);
    // the stage syncs the move's contact to impact, so the graph's own times stay
    expect(s.performer.start).toBeCloseTo(0.2 - heavy.events.contact!.t, 2);
    expect(stageForPick(bare(), pick('a quick slash')).stage!.target!.animation).toBe('hit_light');
    expect(stageForPick(bare(), pick('casting a spell')).stage!.target).toBeUndefined();
    const kept = bare({ tags: ['melee_hit'] });
    expect(stageForPick(kept, pickMove(kept)).role).toBeUndefined(); // the archetype's role stays where it came from
    expect(stageForPick(kept, null)).toBe(kept);
  });
});

describe('a layer keyed to an event the move lacks (spec 93d)', () => {
  it('warns instead of playing it at the move start in silence', () => {
    const g = {
      layers: [{ type: 'sprite', start_at: 'contact' }, { type: 'sparks', start_at: 'contact' }, { type: 'sprite', start_at: 'release' }, { type: 'sprite', start_at: 'impact' }],
      role: 'cast' as const,
      impact: 0.5,
      length: 1.5,
    };
    const w = resolveStage(g as never).warnings;
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/layers 0, 1 start at 'contact', which the move cast does not have/);
    expect(w[0]).toMatch(/release/);
  });
});
