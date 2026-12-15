import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { elementInText, elementPresets, loadElementPresets } from '../src/remix/element-presets';
import { stylePacks } from '../src/remix/style-packs';

// Spec 92a: the anime pack's seven elements as data the agent reads.

const presets = elementPresets('anime')!;
const engine = readFileSync(resolve(import.meta.dirname, '../../../engine/fx/fx_library.gd'), 'utf8');
const layerKinds = Object.keys(
  (JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../effects/schema/layers.json'), 'utf8')) as { layers: Record<string, unknown> }).layers,
);

describe('the anime element presets', () => {
  it('has the seven elements, each on an engine palette the anime pack maps to', () => {
    expect(presets.pack).toBe('anime');
    expect(presets.elements.map((e) => e.id)).toEqual(['fire', 'water', 'ice', 'lightning', 'wind', 'earth', 'nature']);
    const mapped = new Set(Object.values(stylePacks().find((p) => p.id === 'anime')!.palettes ?? {}));
    for (const e of presets.elements) {
      expect(engine, e.id).toContain(`_pal("${e.palette}"`);
      expect(e.palette).toBe(`anime_${e.id}`);
      if (e.id !== 'wind') expect(mapped, e.id).toContain(e.palette); // wind has no older element palette to come from
    }
  });

  it('gives every element ready fragments of engine layers, and the rules', () => {
    expect(presets.rules.length).toBeGreaterThan(2);
    for (const e of presets.elements) {
      expect(e.fragments.length, e.id).toBeGreaterThanOrEqual(2);
      for (const f of e.fragments) expect(layerKinds, `${e.id}: ${f.layer.type}`).toContain(f.layer.type);
      expect(Object.keys(e.vocabulary).length, e.id).toBeGreaterThan(0);
    }
  });

  it('only the anime pack has presets', () => {
    expect(elementPresets('pixel')).toBeNull();
    expect(elementPresets(null)).toBeNull();
    expect(loadElementPresets('/nonexistent/anime-elements.json')).toBeNull();
  });

  it('reads the element from the words', () => {
    const el = (t: string) => elementInText(t, presets)?.id ?? null;
    expect(el('an anime fire slash')).toBe('fire');
    expect(el('a frost nova')).toBe('ice');
    expect(el('thunder from the sky')).toBe('lightning');
    expect(el('a gust of wind')).toBe('wind');
    expect(el('rock spikes from the ground')).toBe('earth');
    expect(el('a healing bloom of leaves')).toBe('nature');
    expect(el('a tidal wave')).toBe('water');
    expect(el('a quick hit')).toBeNull();
  });
});
