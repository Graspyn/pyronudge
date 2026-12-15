import type { FxLayer } from '@fx/shared';
import { describe, expect, it } from 'vitest';
import { layerName, layersAtOnce, playableGraph, setParam, snapTime } from '../src/studio/graph';

const sprite = (extra: Record<string, unknown> = {}): FxLayer => ({ type: 'sprite', textures: ['p_slash'], ...extra });

describe('setParam', () => {
  it('writes a changed value into the layer', () => {
    expect(setParam(sprite(), 'size_to', 2.5).size_to).toBe(2.5);
  });

  it('removes the key when the value is set back to the default', () => {
    const changed = setParam(sprite(), 'size_to', 3);
    expect(Object.hasOwn(changed, 'size_to')).toBe(true);
    // sprite size_to defaults to 1.0 in effects/schema/layers.json
    const back = setParam(changed, 'size_to', 1.0);
    expect(Object.hasOwn(back, 'size_to')).toBe(false);
  });

  it('treats a vector equal to the default as default', () => {
    const l = setParam(sprite({ offset: [1, 2, 3] }), 'offset', [0, 0, 0]);
    expect(Object.hasOwn(l, 'offset')).toBe(false);
  });

  it('rounds numbers to 6 decimals and ints to whole numbers', () => {
    expect(setParam(sprite(), 'size_to', 1.23456789).size_to).toBe(1.234568);
    expect(setParam({ type: 'sparks' }, 'count', 7.6).count).toBe(8);
  });

  it('keeps keys in schema order', () => {
    const l = setParam(sprite({ life: 0.3 }), 'size_from', 2);
    expect(Object.keys(l)).toEqual(['type', 'textures', 'size_from', 'life']);
  });

  it('ignores parameters the type does not have', () => {
    const l = sprite();
    expect(setParam(l, 'nope', 1)).toBe(l);
  });
});

describe('timeline snapping', () => {
  it('snaps to 1/60 s', () => {
    expect(snapTime(0.1)).toBeCloseTo(6 / 60, 6);
    expect(snapTime(0.109)).toBeCloseTo(7 / 60, 6);
    expect(snapTime(0.0249)).toBeCloseTo(1 / 60, 6);
  });
  it('does not snap with Alt held, but rounds to 6 decimals', () => {
    expect(snapTime(0.10912345678, true)).toBe(0.109123);
  });
  it('never goes below 0', () => {
    expect(snapTime(-0.2)).toBe(0);
    expect(snapTime(-0.2, true)).toBe(0);
  });
});

describe('layers', () => {
  it('names a layer by name, else type and first texture', () => {
    expect(layerName(sprite())).toBe('sprite · p_slash');
    expect(layerName({ type: 'hitflash' })).toBe('hitflash');
    expect(layerName({ type: 'shape', texture: 'slash' })).toBe('shape · slash');
    expect(layerName({ type: 'sprite', name: 'Core' })).toBe('Core');
    expect(layerName({ type: 'sprite', textures: ['asset:018f0000-0000-7000-8000-000000000000'] })).toBe('sprite · AI texture');
  });

  it('counts the layers active at once', () => {
    expect(
      layersAtOnce([
        { type: 'sprite', start: 0, life: 0.2 },
        { type: 'sprite', start: 0.1, life: 0.2 },
        { type: 'sprite', start: 0.25, life: 0.1 },
      ]),
    ).toBe(2);
  });

  it('leaves hidden layers out of the played graph only', () => {
    const g = { format: 'fxgraph' as const, version: '0.1' as const, layers: [sprite(), { type: 'hitflash' }] };
    expect(playableGraph(g, new Set([0])).layers).toEqual([{ type: 'hitflash' }]);
    expect(g.layers).toHaveLength(2);
  });
});
