import { describe, expect, it } from 'vitest';
import { exemplarCloseness, graphLikeness, layerRole, SKELETON_LIMIT, skeletonOf, skeletonOverlap, TOO_CLOSE } from '../src/agent/skeleton';
import { loadExemplars } from '../src/tools/exemplars';

// Spec 93b: the exemplars of a look are each their own idea. Their skeletons (the jobs their layers do) may not overlap
// above SKELETON_LIMIT, and an effect that keeps nearly all of its exemplar's layers is told to make it its own.

const all = loadExemplars();
const LOOKS: Record<string, string[]> = { anime: ['anime'], realistic: ['realistic'], stylized: ['stylized'] };

describe('the skeletons of the exemplars', () => {
  for (const [look, styles] of Object.entries(LOOKS)) {
    it(`no two ${look} exemplars share a skeleton`, () => {
      const ex = all.filter((e) => styles.includes(e.style));
      expect(ex.length).toBeGreaterThanOrEqual(12);
      const shared: string[] = [];
      for (let i = 0; i < ex.length; i++) {
        for (let j = i + 1; j < ex.length; j++) {
          const o = skeletonOverlap(skeletonOf(ex[i]!.graph), skeletonOf(ex[j]!.graph));
          if (o > SKELETON_LIMIT) shared.push(`${ex[i]!.name} ~ ${ex[j]!.name}: ${o.toFixed(2)}`);
        }
      }
      expect(shared).toEqual([]);
    });
  }

  it('anime has glyph circles in at most 3 of its 12 effects, and glints only where a glint belongs', () => {
    const anime = all.filter((e) => e.style === 'anime');
    expect(anime).toHaveLength(12);
    const withGlyph = anime.filter((e) => e.graph.layers.some((l) => l.type === 'glyph')).map((e) => e.kind);
    expect(withGlyph.length).toBeLessThanOrEqual(3);
    const withGlint = anime.filter((e) => e.graph.layers.some((l) => l.type === 'glint')).map((e) => e.kind);
    expect(withGlint.length).toBeLessThanOrEqual(4);
  });

  it('reads the job of a layer from its type and texture', () => {
    expect(layerRole({ type: 'shake' })).toBeNull();
    expect(layerRole({ type: 'glyph' })).toBe('circle');
    expect(layerRole({ type: 'sprite', textures: ['lib_cel_fire_burst'] })).toBe('fire_body');
    expect(layerRole({ type: 'sprite', textures: ['lib_cel_electric_burst'] })).toBe('bolt');
    expect(layerRole({ type: 'sprite', textures: ['ring_ck'], mode: 1 })).toBe('ring');
    expect(layerRole({ type: 'sparks', textures: ['lib_shape_petal_toon'] })).toBe('motes');
    expect(layerRole({ type: 'puff', ring: 0.6 })).toBe('puff_ring');
    expect(layerRole({ type: 'slash', arc_deg: 340 })).toBe('ring');
    expect(skeletonOverlap(new Map([['ring', 1]]), new Map([['ring', 1]]))).toBe(1);
    expect(skeletonOverlap(new Map([['ring', 1], ['sparks', 0.5]]), new Map([['fire_body', 1], ['sparks', 0.5]]))).toBeCloseTo(0.5 / 2.5);
  });
});

describe('too close to its exemplar', () => {
  const ex = all.find((e) => e.name === 'stylized__area_fire')!;
  const others = all.filter((e) => e.style === 'stylized').map((e) => ({ name: e.name, graph: e.graph }));

  it('an exemplar recoloured and retimed is still its exemplar', () => {
    const copy = structuredClone(ex.graph);
    copy.palette = 'frost';
    copy.length = 2.4;
    const c = exemplarCloseness(copy, others)!;
    expect(c.exemplar).toBe('stylized__area_fire');
    expect(c.likeness).toBe(1);
    expect(c.tooClose).toBe(true);
    expect(c.advice).toMatch(/make it its own/);
  });

  it('an effect that changed its layers to the request is its own', () => {
    const own = structuredClone(ex.graph);
    own.layers = own.layers.map((l) => {
      const m: Record<string, unknown> = { ...l };
      for (const [k, v] of Object.entries(m)) if (typeof v === 'number' && k !== 'start') m[k] = v * 1.6 + 0.3;
      return m as typeof l;
    });
    own.layers.push({ type: 'lightning2', anchor: 'target:ground' } as (typeof own.layers)[number]);
    const c = exemplarCloseness(own, others)!;
    expect(c.likeness).toBeLessThan(TOO_CLOSE);
    expect(c.tooClose).toBe(false);
    expect(c.advice).toBe('');
  });

  it('likeness counts visible layers only and is 0 for nothing in common', () => {
    expect(graphLikeness({ layers: [{ type: 'shake' }] as never }, ex.graph)).toBe(0);
    expect(exemplarCloseness(ex.graph, [])).toBeNull();
  });
});
