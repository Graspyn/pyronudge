import { describe, expect, it } from 'vitest';
import { applyStage, resolveGraph, resolveStage, setStageInput, stageCharactersOf, stageOptions, type FxGraph } from '../src';

const strike = { format: 'fxgraph', version: '0.2', name: 's', length: 1.2, impact: 0.5, tags: ['ev_jab'], layers: [] } as unknown as FxGraph;
const hero = stageCharactersOf([
  {
    id: 'h1',
    kind: 'character',
    fileName: 'Hero.glb',
    meta: {
      character: {
        triangles: 1, bones: ['a'], parents: {}, materials: 1, height: 1.7, mapping: {}, mappedBy: 'names', missing: [], warnings: [],
        animations: [
          { name: 'idle', length: 2, loop: true, events: {} },
          { name: 'swing', length: 0.8, loop: false, events: { contact: 0.4 } },
        ],
      },
    },
  },
]);

describe('stage edits', () => {
  it('lists roles with what they show, characters with moves, and user characters', () => {
    const o = stageOptions(hero);
    expect(o.roles.find((r) => r.role === 'strike')?.shows).toBe('strike: fighter strike light, target hit light');
    expect(o.characters.map((c) => c.id)).toEqual(['default:fighter', 'default:target', 'none', 'asset:h1']);
    expect(o.characters[3]!.name).toBe('Hero');
    expect(o.characters[0]!.moves.map((m) => m.name)).toContain('strike_heavy');
  });

  it('sets the role, a move and the backdrop, and null goes back to Automatic', () => {
    let g = applyStage(strike, { role: 'strike', performer: { animation: 'strike_heavy' }, backdrop: 'dark' });
    expect(g.role).toBe('strike');
    expect(g.stage).toEqual({ performer: { animation: 'strike_heavy' }, backdrop: 'dark' });
    expect(resolveStage(g).why).toBe('strike: fighter strike heavy, target hit light');
    g = applyStage(g, { role: null, performer: { animation: null }, backdrop: null });
    expect(g.role).toBeUndefined();
    expect(g.stage).toBeUndefined();
    expect(strike.stage).toBeUndefined();
  });

  it('sets and removes a pull on the target, and resolveStage carries it', () => {
    const pull = { to: [0, -1.5, 0] as [number, number, number], start: 0.6, end: 1.1, ease: 0.5 };
    let g = applyStage(strike, { target: { pull } });
    expect(g.stage).toEqual({ target: { pull } });
    expect(resolveStage(g).target.pull).toEqual(pull);
    expect(setStageInput.safeParse({ target: { pull: { ...pull, end: 0.2 } } }).success).toBe(false);
    g = applyStage(g, { target: { pull: null } });
    expect(g.stage).toBeUndefined();
  });

  it('sets and removes motions on a slot, and resolveStage carries them', () => {
    const motions = [
      { type: 'knockback', start: 0.5, end: 1.2, distance: 2.5, tumble: 70 },
      { type: 'freeze', start: 1.2, end: 2 },
    ];
    let g = applyStage(strike, { target: { motions } });
    expect(g.stage).toEqual({ target: { motions } });
    expect(resolveStage(g).target.motions).toEqual(motions);
    expect(resolveGraph({ ...g, layers: [{ type: 'light' }] } as FxGraph).graph.stage?.target?.motions).toEqual(motions);
    expect(setStageInput.safeParse({ target: { motions: [{ type: 'fly', start: 0, end: 1 }] } }).success).toBe(false);
    g = applyStage(g, { target: { motions: null } });
    expect(g.stage).toBeUndefined();
  });

  it('puts a user character in a slot with its events, so the file stands alone', () => {
    const g = applyStage(strike, { performer: { character: 'asset:h1', animation: 'swing' } }, hero);
    expect(g.stage?.performer).toEqual({ character: 'asset:h1', animation: 'swing', events: { contact: 0.4 } });
    const r = resolveStage(g, { 'asset:h1': hero['asset:h1']!.moves });
    expect(r.performer.start).toBeCloseTo(0.1);
    expect(r.warnings).toEqual([]);
  });

  it('refuses unknown characters and moves, naming what there is', () => {
    expect(() => applyStage(strike, { performer: { animation: 'dance' } })).toThrow(/has no animation "dance". It has: .*strike_light/);
    expect(() => applyStage(strike, { target: { character: 'asset:zz' } }, hero)).toThrow(/not a character of this project.*asset:h1/);
    expect(setStageInput.safeParse({ performer: { character: 'goblin' } }).success).toBe(false);
    expect(setStageInput.safeParse({ role: 'dance' }).success).toBe(false);
  });
});
