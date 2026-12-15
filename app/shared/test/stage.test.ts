import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseGraph } from '../src/fxgraph';
import { resolveGraph, resolveStage, roleOf } from '../src/stage';

// The shared fixture: engine/tools/test_stage.gd checks the same numbers against the reference in fx_stage.gd.
const fixture: {
  name: string;
  graph: Parameters<typeof resolveGraph>[0];
  expect: { role: string; preroll: number; performer_start: number; target_start: number; starts: number[]; warnings: number };
}[] = JSON.parse(readFileSync(join(import.meta.dirname, '../../../effects/schema/resolve_fixture.json'), 'utf8'));

describe('stage resolution (twin of fx_stage.gd)', () => {
  it.each(fixture.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(parseGraph(c.graph).ok).toBe(true);
    const s = resolveStage(c.graph);
    expect(s.role).toBe(c.expect.role);
    expect(s.preroll).toBeCloseTo(c.expect.preroll, 6);
    expect(s.performer.start).toBeCloseTo(c.expect.performer_start, 6);
    expect(s.target.start).toBeCloseTo(c.expect.target_start, 6);
    const r = resolveGraph(c.graph);
    expect(r.graph.layers.map((l) => (typeof l.start === 'number' ? l.start : 0))).toEqual(c.expect.starts);
    expect(r.graph.layers.some((l) => 'start_at' in l)).toBe(false);
    expect(r.warnings).toHaveLength(c.expect.warnings);
    expect(parseGraph(r.graph).ok).toBe(true);
  });

  it('infers the role from the archetype tag', () => {
    expect(roleOf({ tags: ['aoe_blast'], layers: [] }).role).toBe('area');
    expect(roleOf({ tags: ['ev_frost_hit'], layers: [] }).role).toBe('hit');
    expect(roleOf({ tags: ['something_new'], layers: [{ type: 'projectile' }] }).role).toBe('shot');
    expect(roleOf({ role: 'buff', tags: ['melee_hit'], layers: [] }).role).toBe('buff');
  });

  it('leaves a graph without start_at and without stage as it is', () => {
    const g = { format: 'fxgraph' as const, version: '0.2' as const, layers: [{ type: 'sprite', start: 0.2 }] };
    expect(resolveGraph(g).graph).toEqual(g);
  });
});
