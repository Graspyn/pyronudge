import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FxGraph } from '@fx/shared';
import { DEFAULT_ELEMENTS_DIR, loadElementKits } from '../src/remix/kits';
import { readChanges, remixDirections, remixStyle } from '../src/remix/remix';
import { applyStylePack, isRealisticBased, packInText, packPalettes, stylePacks } from '../src/remix/style-packs';
import { loadExemplars, loadPalettes, rankExemplars, readRequest } from '../src/tools/exemplars';

// Workstream E: style packs. Each is a grade, a palette, a shading ramp and an outline rule over a base look.

const packs = stylePacks();
const all = loadExemplars();
const pack = (id: string) => packs.find((p) => p.id === id)!;
const base = (name: string) => all.find((e) => e.name === name)!.graph;

describe('the bundled packs', () => {
  it('has the six packs, each with an engine palette', () => {
    expect(packs.map((p) => p.id)).toEqual(['anime', 'anime_manga', 'painterly', 'pixel', 'scifi_hologram', 'dark_fantasy']);
    const engine = readFileSync(resolve(import.meta.dirname, '../../../engine/fx/fx_library.gd'), 'utf8');
    for (const p of packs) expect(engine, p.id).toContain(`_pal("${p.palette}"`);
    const names = loadPalettes().map((p) => p.name);
    for (const p of packs) expect(names).toContain(p.palette);
    // spec 92a: the anime pack's element palettes are engine palettes too
    for (const el of Object.values(pack('anime').palettes ?? {})) expect(engine, el).toContain(`_pal("${el}"`);
    expect(packPalettes()).toEqual(expect.arrayContaining(['anime_fire', 'anime_water', 'anime_ice', 'anime_lightning', 'anime_wind', 'anime_earth', 'anime_nature']));
  });

  it('names the same realistic-based packs as the engine', () => {
    const look = readFileSync(resolve(import.meta.dirname, '../../../engine/fx/fx_look.gd'), 'utf8');
    const listed = /REALISTIC_BASED := \[([^\]]*)\]/.exec(look)![1]!.match(/"(\w+)"/g)!.map((s) => s.slice(1, -1));
    expect(listed.sort()).toEqual(['realistic', ...packs.filter((p) => p.base === 'realistic').map((p) => p.id)].sort());
    expect(isRealisticBased('dark_fantasy')).toBe(true);
    expect(isRealisticBased('anime')).toBe(false);
    expect(remixStyle({ style_pack: 'scifi_hologram' })).toBe('realistic');
  });
});

describe('applyStylePack', () => {
  it('sets the pack, palette, backdrop and shading, and adds one grade and one stylize pass at the end', () => {
    const g = applyStylePack(base('stylized__light_hit'), pack('anime_manga'));
    expect(g).toMatchObject({ style_pack: 'anime_manga', target: 'mobile', palette: 'sunburst' });
    expect(g.stage).toMatchObject({ backdrop: 'meadow', ground: 'meadow' });
    const types = g.layers.map((l) => l.type);
    expect(types.slice(-2)).toEqual(['grade', 'stylize']);
    expect(g.layers.at(-1)).toMatchObject({ edges: 0.85, life: g.length, start: 0 });
    for (const l of g.layers as Record<string, unknown>[]) if (l.toon === true) expect(l.outline).toBe(0.3);
  });

  it('puts the anime look on: the element palette, cel shading on the volumes, a grade and no screen pass', () => {
    const g = applyStylePack(base('stylized__projectile'), pack('anime'));
    expect(g).toMatchObject({ style_pack: 'anime', target: 'mobile', palette: 'anime_fire' }); // fire -> anime_fire
    expect(applyStylePack(base('stylized__light_hit'), pack('anime')).palette).toBe('anime_earth'); // gold -> anime_earth
    expect(applyStylePack(base('stylized__light_hit'), pack('anime'), { palette: 'frost' }).palette).toBe('anime_ice');
    expect(applyStylePack(base('stylized__light_hit'), pack('anime'), { palette: 'anime_wind' }).palette).toBe('anime_wind');
    const types = g.layers.map((l) => l.type);
    expect(types.at(-1)).toBe('grade');
    expect(types).not.toContain('stylize');
    const withSmoke = applyStylePack({ ...base('stylized__projectile'), layers: [{ type: 'smoke' }] } as FxGraph, pack('anime'));
    expect((withSmoke.layers[0] as Record<string, unknown>).cel).toEqual(pack('anime').cel);
    const mesh = { type: 'mesh', shape: 'sphere', material: { fresnel: { amount: 1 } } };
    const withMesh = applyStylePack({ ...base('stylized__projectile'), layers: [mesh] } as FxGraph, pack('anime'));
    expect(withMesh.layers[0]).toMatchObject({ material: { fresnel: { amount: 1 }, cel: pack('anime').cel } });
    // a layer's own cel stays
    const own = applyStylePack({ ...base('stylized__projectile'), layers: [{ type: 'blob3d', cel: { steps: 2 } }] } as FxGraph, pack('anime'));
    expect(own.layers[0]).toMatchObject({ cel: { steps: 2 } });
  });

  it('is applied once however often: a second pack replaces the first one\'s passes', () => {
    const once = applyStylePack(base('stylized__light_hit'), pack('anime'));
    expect(applyStylePack(once, pack('anime'))).toEqual(once);
    const pixel = applyStylePack(once, pack('pixel'), { palette: 'fire' });
    expect(pixel.layers.filter((l) => l.type === 'stylize')).toHaveLength(1);
    expect(pixel).toMatchObject({ style_pack: 'pixel', palette: 'fire' });
  });

  it('leaves the backdrop out on the realistic-based packs on the dark set, so the dark set applies', () => {
    const g = applyStylePack(base('stylized__heal_aura'), pack('scifi_hologram')) as FxGraph & { stage: Record<string, unknown> };
    expect(g.stage.backdrop).toBeUndefined();
    expect(g.target).toBe('desktop');
  });

  it('puts the look-aware grounds on (spec 93a): grit for dark fantasy, calm for anime', () => {
    expect(applyStylePack(base('stylized__heal_aura'), pack('dark_fantasy')).stage).toMatchObject({ backdrop: 'grit', ground: 'grit' });
    expect(applyStylePack(base('stylized__light_hit'), pack('anime')).stage).toMatchObject({ backdrop: 'calm', ground: 'calm' });
  });
});

describe('asking for a pack', () => {
  it('reads the pack from the words', () => {
    expect(packInText('an anime sword slash')?.pack.id).toBe('anime');
    expect(packInText('a cel-shaded fire hit')?.pack.id).toBe('anime');
    expect(packInText('an anime slash with manga speed lines')?.pack.id).toBe('anime_manga'); // the variant wins
    expect(packInText('an inked comic panel hit')?.pack.id).toBe('anime_manga');
    expect(packInText('8-bit fireball')?.pack.id).toBe('pixel');
    expect(packInText('a sci-fi shield')?.pack.id).toBe('scifi_hologram');
    expect(packInText('a gothic curse')?.pack.id).toBe('dark_fantasy');
    expect(packInText('a fire hit')).toBeNull();
    expect(readRequest({ text: 'painterly heal' }).style).toEqual({ value: 'painterly', from: '"painterly"' });
  });

  it('starts from the pack\'s own exemplar, or from the base style put in the pack', () => {
    const [own] = rankExemplars(all, { text: 'an anime sword slash' });
    expect(own!.exemplar.name).toBe('anime__light_hit');
    expect(own!.stylePack).toBeNull();
    const [other] = rankExemplars(all, { text: 'an anime poison cloud' });
    expect(other!.exemplar.name).toBe('stylized__poison_cloud');
    expect(other!.stylePack).toBe('anime');
    expect(other!.why).toMatch(/put in the anime pack/);
  });

  it('remixes into a pack: every direction gets its look', () => {
    const kits = loadElementKits(DEFAULT_ELEMENTS_DIR);
    const c = readChanges('make it pixel art and bigger', kits);
    expect(c.pack?.pack.id).toBe('pixel');
    expect(c.unread).toEqual([]);
    for (const d of remixDirections(base('stylized__light_hit'), c, kits)) {
      expect(d.graph.style_pack).toBe('pixel');
      expect(d.graph.layers.filter((l) => l.type === 'stylize')).toHaveLength(1);
    }
  });
});
