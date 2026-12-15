import type { FxLayer } from '@fx/shared';
import { describe, expect, it } from 'vitest';
import {
  duplicateLayers,
  groupStarts,
  idRange,
  layerStart,
  removeLayers,
  setStarts,
  type LayerDoc,
} from '../src/studio/graph';
import { createHistory, record, redo, undo } from '../src/studio/history';

const layer = (type: string, extra: Record<string, unknown> = {}): FxLayer => ({ type, ...extra });
const make = (): LayerDoc => ({
  graph: {
    length: 1,
    layers: [layer('sprite', { name: 'a' }), layer('sparks', { start: 0.2 }), layer('lightning', { start: 0.4 }), layer('shake')],
  } as LayerDoc['graph'],
  ids: ['a', 'b', 'c', 'd'],
});
const counter = () => {
  let n = 0;
  return () => `n${++n}`;
};

describe('removeLayers', () => {
  it('deletes one layer as one undo step, and redo restores the result', () => {
    let h = createHistory(make());
    h = record(h, removeLayers(h.present, new Set(['b'])));
    expect(h.present.ids).toEqual(['a', 'c', 'd']);
    expect(h.past).toHaveLength(1);
    h = undo(h);
    expect(h.present.ids).toEqual(['a', 'b', 'c', 'd']);
    h = redo(h);
    expect(h.present.ids).toEqual(['a', 'c', 'd']);
  });

  it('deletes several layers as one undo step', () => {
    let h = createHistory(make());
    h = record(h, removeLayers(h.present, new Set(['a', 'c'])));
    expect(h.present.ids).toEqual(['b', 'd']);
    expect(h.present.graph.layers.map((l) => l.type)).toEqual(['sparks', 'shake']);
    expect(h.past).toHaveLength(1);
    h = undo(h);
    expect(h.present.graph.layers).toHaveLength(4);
    h = redo(h);
    expect(h.present.ids).toEqual(['b', 'd']);
  });
});

describe('duplicateLayers', () => {
  it('puts each copy after its original with a new id, as one undo step', () => {
    let h = createHistory(make());
    const { doc, newIds } = duplicateLayers(h.present, new Set(['a', 'c']), counter());
    h = record(h, doc);
    expect(h.present.ids).toEqual(['a', 'n1', 'b', 'c', 'n2', 'd']);
    expect(newIds).toEqual(['n1', 'n2']);
    expect(h.present.graph.layers[1]).toEqual(h.present.graph.layers[0]);
    expect(h.present.graph.layers[1]).not.toBe(h.present.graph.layers[0]);
    expect(h.past).toHaveLength(1);
    h = undo(h);
    expect(h.present.ids).toEqual(['a', 'b', 'c', 'd']);
    h = redo(h);
    expect(h.present.ids).toHaveLength(6);
  });
});

describe('group move', () => {
  it('keeps the distance of the bars and never goes before 0', () => {
    const origin = new Map([[1, 0.2], [2, 0.4]]);
    expect([...groupStarts(origin, 2, 0.5)]).toEqual([[1, 0.3], [2, 0.5]]);
    expect([...groupStarts(origin, 2, 0.1)]).toEqual([[1, 0], [2, 0.2]]);
  });

  it('moves all selected bars in one undo step', () => {
    let h = createHistory(make());
    // one drag: several edits of one group
    for (const target of [0.45, 0.5, 0.55]) {
      h = record(h, setStarts(h.present, groupStarts(new Map([[1, 0.2], [2, 0.4]]), 2, target)), 'bar:1');
    }
    const starts = h.present.graph.layers.map(layerStart);
    expect(starts[1]).toBeCloseTo(0.35);
    expect(starts[2]).toBeCloseTo(0.55);
    expect(h.past).toHaveLength(1);
    h = undo(h);
    expect(h.present.graph.layers.map(layerStart)).toEqual([0, 0.2, 0.4, 0]);
    h = redo(h);
    expect(layerStart(h.present.graph.layers[2]!)).toBeCloseTo(0.55);
  });
});

describe('idRange', () => {
  it('covers both ends in file order, either direction', () => {
    expect(idRange(['a', 'b', 'c', 'd'], 'b', 'd')).toEqual(['b', 'c', 'd']);
    expect(idRange(['a', 'b', 'c', 'd'], 'c', 'a')).toEqual(['a', 'b', 'c']);
    expect(idRange(['a', 'b'], 'a', 'x')).toEqual([]);
  });
});
