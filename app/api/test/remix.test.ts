import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CUE_TYPE_NAMES, parseGraph, type FxGraph } from '@fx/shared';
import { describe, expect, it } from 'vitest';
import { forStyle, kitInText, loadElementKits, type ElementKit } from '../src/remix/kits';
import { impactPlace, isMark, layerBudget, layerTags, readChanges, remixDirections, ruleRank } from '../src/remix/remix';
import { loadExemplars } from '../src/tools/exemplars';

// Plan workstream B: element kits and the remix. "Icy slam" must bring shards and a frost mark, not a blue tint;
// "fire dash" must bring simulated fire; the exemplars are never changed by a remix.

const ROOT = resolve(import.meta.dirname, '../../..');
const TEX = join(ROOT, 'engine/tex');
const kits = loadElementKits();
const exemplars = loadExemplars();
const ex = (name: string) => exemplars.find((e) => e.name === name)!.graph;
type L = Record<string, unknown> & { type: string };
const layers = (g: FxGraph) => g.layers as L[];
const texOf = (l: L) => [...((l.textures as string[] | undefined) ?? []), ...(typeof l.texture === 'string' ? [l.texture] : [])];

/** Every texture name a kit can put into a graph, both styles. */
function kitTextures(kit: ElementKit): string[] {
  const out = new Set<string>();
  const walk = (v: unknown, key = '') => {
    if (typeof v === 'string' && (key === 'texture' || key === 'textures' || key === 'to' || key === 'shape' || key === 'puff' || key === 'single')) out.add(v);
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k === 'realistic' || k === 'stylized' ? key : k);
  };
  walk({ replace: kit.replace, mark: kit.mark, swaps: kit.swaps.map((s) => ({ to: s.to, set: s.set })), parts: kit.parts });
  return [...out].filter(Boolean);
}

describe('the element kits', () => {
  it('has one kit for every colour family of the composer', () => {
    const elements = Object.keys((JSON.parse(readFileSync(join(ROOT, 'effects/schema/composer.json'), 'utf8')) as { elements: object }).elements);
    expect([...kits.keys()].sort()).toEqual(elements.sort());
    for (const k of kits.values()) expect(elements, k.element).toContain(k.palette);
  });

  it('uses only textures the engine has, and sound cues the sound tools know', () => {
    for (const kit of kits.values()) {
      for (const t of kitTextures(kit)) expect(existsSync(join(TEX, `${t}.png`)), `${kit.element}: ${t}`).toBe(true);
      for (const c of kit.sound.cues) expect(CUE_TYPE_NAMES, `${kit.element}: cue ${c}`).toContain(c);
    }
  });

  it('gives every part a valid layer in each style that has one', () => {
    for (const kit of kits.values()) {
      for (const [name, part] of Object.entries(kit.parts)) {
        for (const style of ['realistic', 'stylized'] as const) {
          const layer = forStyle(part.layer, style);
          if (!layer) continue;
          const g = { ...ex('realistic__heavy_slam'), layers: [JSON.parse(JSON.stringify(layer, (_k, v) => forStyle(v, style)))] };
          expect(parseGraph(g).ok, `${kit.element}.${name} (${style})`).toBe(true);
        }
      }
    }
  });

  it('finds the element in a request', () => {
    expect(kitInText(kits, 'make it icier')?.kit.element).toBe('frost');
    expect(kitInText(kits, 'a fire dash')?.kit.element).toBe('fire');
    expect(kitInText(kits, 'giftiger bitte')?.kit.element).toBe('toxic');
    // whole words only: "reduce" is not red, "light hit" is not holy
    expect(kitInText(kits, 'reduce the light hit')).toBeNull();
  });
});

describe('reading a remix request', () => {
  it('reads element, size, time, debris, shake and move', () => {
    const c = readChanges('icier, much bigger, faster and less screen shake, more debris, on the dash move', kits);
    expect(c.element?.kit.element).toBe('frost');
    expect(c.scale).toBe(1.6);
    expect(c.time).toBe(0.75);
    expect(c.shake).toBe(0.5);
    expect(c.debris).toBe(1.6);
    expect(c.move).toBe('dash');
    expect(c.unread).toEqual([]);
  });

  it('says what it did not understand', () => {
    const c = readChanges('bigger and with a dragon roaring', kits);
    expect(c.scale).toBe(1.3);
    expect(c.unread).toEqual(['with dragon roaring']);
  });

  it('takes no shake and no debris as taking them out', () => {
    const c = readChanges('no screen shake, no debris', kits);
    expect(c.shake).toBe(0);
    expect(c.debris).toBe(0);
  });
});

describe('remix: an icy slam', () => {
  for (const name of ['realistic__heavy_slam', 'stylized__heavy_slam']) {
    it(`${name}: every direction gains ice shards and a frost mark, and loses the rocks`, () => {
      const g = ex(name);
      const out = remixDirections(g, readChanges('icy slam', kits), kits);
      expect(out.map((r) => r.direction)).toEqual(['close', 'bold', 'other']);
      for (const r of out) {
        const ls = layers(r.graph);
        expect(r.graph.palette, r.label).toBe('frost');
        expect(parseGraph(r.graph).ok, r.label).toBe(true);
        expect(r.graph.layers.length, r.label).toBeLessThanOrEqual(layerBudget(g));
        // shards: an ice shape thrown, or crystals growing
        expect(ls.some((l) => layerTags(l).has('shards')), `${r.label}: shards`).toBe(true);
        // a frost mark on the ground
        const marks = ls.filter(isMark);
        expect(marks.length, `${r.label}: mark`).toBeGreaterThan(0);
        for (const m of marks) expect(texOf(m).join(' '), r.label).toMatch(/frost/);
        // no rock shapes left, the dust became mist
        expect(ls.flatMap(texOf).filter((t) => /rock|dust/.test(t)), r.label).toEqual([]);
        expect(r.gained, r.label).toContain('shards');
        expect(r.sound?.cues[0]).toBe('shatter');
      }
      // the three takes differ
      const keys = out.map((r) => JSON.stringify(r.graph.layers));
      expect(new Set(keys).size).toBe(3);
      expect(out[1]!.graph.layers.length).toBeGreaterThan(out[0]!.graph.layers.length - 1);
    });
  }

  it('keys the new layers on the hit: the slam\'s contact, on the ground under the target', () => {
    const g = ex('realistic__heavy_slam');
    expect(impactPlace(g)).toEqual({ startAt: 'contact', hit: 'target:ground', ground: 'target:ground', hasGround: true });
    const [close] = remixDirections(g, readChanges('icier', kits), kits);
    // (a layer spawned at another layer's events is placed by its events)
    const added = layers(close!.graph).filter((l) => !l.spawn_from && /crystal|smoke_puff/.test(texOf(l).join(' ')));
    expect(added.length).toBeGreaterThan(0);
    for (const l of added) expect([l.anchor, l.start_at]).toEqual(['target:ground', 'contact']);
  });
});

describe('remix: other requests', () => {
  it('a fire dash swaps in simulated fire', () => {
    for (const name of ['realistic__dash', 'stylized__dash']) {
      for (const r of remixDirections(ex(name), readChanges('fire dash', kits), kits)) {
        expect(parseGraph(r.graph).ok).toBe(true);
        expect(layers(r.graph).flatMap(texOf).some((t) => /^lib_sim_(fire_body|explosion)/.test(t)), `${name} ${r.label}`).toBe(true);
        expect(r.graph.palette).toBe('fire');
      }
    }
  });

  it('bigger scales the effect, faster shortens the layers, less shake halves it, more debris adds pieces', () => {
    const g = ex('realistic__heavy_slam');
    const [close, bold] = remixDirections(g, readChanges('bigger, faster, less screen shake, more debris', kits), kits);
    expect(close!.graph.scale).toBeCloseTo(1.3);
    expect(bold!.graph.scale).toBeGreaterThan(1.3);
    const life = (x: FxGraph, type: string) => layers(x).find((l) => l.type === type)!.life as number;
    expect(life(close!.graph, 'ground_mark')).toBeCloseTo(life(g, 'ground_mark') * 0.75);
    expect(layers(close!.graph).find((l) => l.type === 'shake')!.amplitude).toBeCloseTo(0.11);
    expect(layers(close!.graph).find((l) => l.type === 'debris')!.count).toBe(26);
    // the slam stays keyed on the move: its length and impact do not change
    expect([close!.graph.length, close!.graph.impact]).toEqual([g.length, g.impact]);
    // no element asked: close keeps the palette and adds nothing
    expect(close!.graph.palette).toBe('gold');
    expect(close!.graph.layers.length).toBe(g.layers.length);
  });

  it('no screen shake takes the shake layer out', () => {
    const [close] = remixDirections(ex('stylized__heavy_slam'), readChanges('no screen shake', kits), kits);
    expect(layers(close!.graph).some((l) => l.type === 'shake')).toBe(false);
  });

  it('the other direction uses the element\'s second sub-style', () => {
    const out = remixDirections(ex('realistic__heavy_slam'), readChanges('icier', kits), kits);
    expect(out[2]!.label).toBe('other: frost, blizzard');
  });

  it('ranks by what the request gained, then by room in the budget', () => {
    const g = ex('realistic__heavy_slam');
    const ranked = ruleRank(remixDirections(g, readChanges('icier', kits), kits), g);
    expect(ranked).toHaveLength(3);
    for (let i = 1; i < ranked.length; i++) expect(ranked[i - 1]!.points).toBeGreaterThanOrEqual(ranked[i]!.points);
  });
});

describe('remix over every exemplar and element', () => {
  it('makes three different takes for every exemplar and element, also when its layer budget is full', () => {
    const same: string[] = [];
    for (const e of exemplars) {
      for (const kit of kits.values()) {
        const out = remixDirections(e.graph, readChanges(kit.words[0]!.replace('*', ''), kits), kits);
        if (new Set(out.map((r) => JSON.stringify(r.graph))).size !== 3) same.push(`${e.name} ${kit.element}`);
      }
    }
    expect(same).toEqual([]);
  });

  it('gives valid graphs inside the budget and never changes the exemplar', () => {
    for (const e of exemplars) {
      const before = JSON.stringify(e.graph);
      for (const kit of kits.values()) {
        for (const r of remixDirections(e.graph, readChanges(`${kit.words[0]!.replace('*', '')} and bigger`, kits), kits)) {
          expect(parseGraph(r.graph).ok, `${e.name} ${r.label}`).toBe(true);
          expect(r.graph.layers.length, `${e.name} ${r.label}`).toBeLessThanOrEqual(layerBudget(e.graph));
          expect(r.graph.palette).toBe(kit.palette);
        }
      }
      expect(JSON.stringify(e.graph), e.name).toBe(before);
    }
  });
});
