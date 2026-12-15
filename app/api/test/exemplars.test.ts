import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stylePacks } from '../src/remix/style-packs';
import { EXEMPLAR_KINDS, EXEMPLAR_STYLES, loadExemplars, parseCard, rankExemplars, readRequest, withFigures } from '../src/tools/exemplars';

// Spec 80a: the hero exemplars and how a request finds the nearest one (kind 4, style 2, role 1, half a point per
// shared word), with a sentence that says why.

const all = loadExemplars();

describe('the bundled exemplars', () => {
  it('has one realistic and one stylized exemplar of every kind, six of each style pack (twelve anime), each with a card and a valid graph', () => {
    const packs = stylePacks();
    const per = (id: string) => (id === 'anime' ? 12 : 6); // spec 92a: two per element group
    expect(EXEMPLAR_STYLES.slice(2)).toEqual(packs.map((p) => p.id));
    expect(all).toHaveLength(EXEMPLAR_KINDS.length * 2 + packs.reduce((n, p) => n + per(p.id), 0));
    for (const style of ['realistic', 'stylized']) {
      expect(all.filter((e) => e.style === style).map((e) => e.kind).sort()).toEqual([...EXEMPLAR_KINDS].sort());
    }
    for (const p of packs) expect(all.filter((e) => e.style === p.id), p.id).toHaveLength(per(p.id));
    for (const e of all) {
      expect(e.name).toBe(`${e.style}__${e.kind}`);
      expect(e.graph.style_pack, e.name).toBe(e.style === 'realistic' ? 'realistic' : e.style === 'stylized' ? 'stylized-mobile' : e.style);
      expect(e.card, e.name).toMatch(/\*\*Why it works\.\*\*/);
      expect(e.card, e.name).toMatch(/\*\*Layer budget\.\*\*/);
      expect(e.layers, e.name).toBe(e.graph.layers.length);
      expect(e.words.length, e.name).toBeGreaterThan(3);
    }
  });

  it('mixes particle shapes in the realistic exemplars: at least two, at most one field of round dots', () => {
    type L = { type: string; textures?: string[]; stretch?: number };
    // the effects of a place (a torch, a campfire, mist) loop one quiet motif: the mix is a rule for hits and casts
    const places = ['torch', 'campfire', 'waterfall_mist'];
    for (const e of all.filter((x) => x.style === 'realistic' && !places.includes(x.kind))) {
      const layers = e.graph.layers as L[];
      // round dots: an embers layer, or a spark_field without stretch (its default stretch is 6)
      const dots = layers.filter((l) => l.type === 'embers' || (l.type === 'spark_field' && (l.stretch ?? 6) < 2));
      const shapes = new Set<string>();
      for (const l of layers) {
        if (l.type === 'spark_field' && (l.stretch ?? 6) >= 2) shapes.add('streak');
        if (l.type === 'debris') shapes.add('debris3d');
        if (l.type === 'sparks') shapes.add(l.textures?.[0] ?? 'spark');
        if (dots.includes(l)) shapes.add('dot');
      }
      expect(dots.length, e.name).toBeLessThanOrEqual(1);
      expect(shapes.size, `${e.name}: ${[...shapes].join(', ')}`).toBeGreaterThanOrEqual(2);
    }
  });

  it('keeps the stylized exemplars inside the mobile budget (the anticipation layers end at the hit)', () => {
    for (const e of all.filter((x) => x.style === 'stylized')) expect(e.layers, e.name).toBeLessThanOrEqual(18);
  });

  it('keeps the pack exemplars on the stylized look inside the budget plus their grade and stylize pass and two motifs', () => {
    const packs = stylePacks().filter((p) => p.base === 'stylized');
    const mobile = new Set(packs.map((p) => p.id));
    // a pack whose stylize pass is empty (anime: clean cel shapes, no screen pass) has none
    const noPass = new Set(packs.filter((p) => Object.keys(p.stylize).length === 0 && !p.outline.edges).map((p) => p.id));
    expect([...noPass]).toEqual(['anime']);
    for (const e of all.filter((x) => mobile.has(x.style))) {
      expect(e.layers, e.name).toBeLessThanOrEqual(18);
      expect(e.graph.layers.filter((l) => l.type === 'stylize'), e.name).toHaveLength(noPass.has(e.style) ? 0 : 1);
      expect(e.graph.layers.filter((l) => l.type === 'grade'), e.name).toHaveLength(1);
    }
  });
});

describe('reading a request', () => {
  it('finds the kind, the style and the colour in the words', () => {
    const r = readRequest({ text: 'A realistic frost nova that freezes everything around the target' });
    expect(r.kind?.value).toBe('area_ice');
    expect(r.style).toEqual({ value: 'realistic', from: '"realistic"' });
    expect(r.element?.value).toBe('frost');
    expect(readRequest({ text: 'cartoon fireball' })).toMatchObject({ kind: { value: 'projectile' }, style: { value: 'stylized' } });
  });

  it('falls back to the style pack, then to stylized', () => {
    expect(readRequest({ text: 'a heal', stylePack: 'realistic' }).style).toEqual({ value: 'realistic', from: "the effect's style pack" });
    expect(readRequest({ text: 'a heal' }).style.value).toBe('stylized');
    expect(readRequest({ text: 'a cartoon heal', style: 'realistic' }).style).toEqual({ value: 'realistic', from: 'asked for' });
  });
});

describe('ranking', () => {
  const cases: [string, string][] = [
    ['a quick light sword hit', 'stylized__light_hit'],
    ['realistic heavy ground slam with a hammer', 'realistic__heavy_slam'],
    ['spinning lightning blade strike, cinematic', 'realistic__spin_strike'],
    ['fire projectile', 'stylized__projectile'],
    ['a realistic ice area burst', 'realistic__area_ice'],
    ['fire explosion around the enemy, stylized', 'stylized__area_fire'],
    ['call a lightning bolt from the sky', 'stylized__lightning_strike'],
    ['soft green healing aura', 'stylized__heal_aura'],
    ['a toxic gas cloud that lingers', 'stylized__poison_cloud'],
    ['shield block, realistic', 'realistic__shield_block'],
    ['charge up and release an arcane blast', 'stylized__charge_release'],
    ['a fast dash strike', 'stylized__dash'],
  ];
  it.each(cases)('"%s" starts from %s', (text, name) => {
    const [first] = rankExemplars(all, { text });
    expect(first?.exemplar.name).toBe(name);
    expect(first?.why).toMatch(/^kind /);
  });

  it('says why, and which palette the words ask for', () => {
    const [m] = rankExemplars(all, { text: 'a holy projectile, realistic' });
    expect(m?.exemplar.name).toBe('realistic__projectile');
    expect(m?.palette).toBe('holy');
    expect(m?.why).toContain('kind projectile');
    expect(m?.why).toContain('realistic (from "realistic")');
    expect(m?.why).toContain('palette holy');
  });

  it('reads the colour the bench briefs ask for, not sparks or the verb "fires"', () => {
    const el = (text: string) => readRequest({ text }).element?.value ?? null;
    expect(el('one bright slash arc with a small spark burst')).toBeNull();
    expect(el('a healing aura: soft green light rising, plus-shaped sparkles')).toBe('nature');
    expect(el('a slowly billowing green cloud')).toBe('toxic');
    expect(el('a shield block: a blue shield flash with a few sparks')).toBe('team_blue');
    expect(el('energy gathers into a purple orb, then a forward blast fires from it')).toBe('arcane');
    expect(el('a fireball')).toBe('fire');
  });

  // spec 93d: the prove briefs start from the nearest kind and take the look's own palette
  it('reads the prove briefs: kinds, pink petals and the anime palettes', () => {
    const first = (text: string, style?: 'anime' | 'stylized') => rankExemplars(all, { text, ...(style ? { style } : {}) })[0]!;
    expect(first('A treasure chest pops open and a fountain of coins and gems spills out', 'stylized').exemplar.kind).toBe('pickup');
    expect(first('A cartoon bomb with a fizzing fuse rolls to the target and explodes', 'stylized').exemplar.kind).toBe('projectile');
    expect(first('A firework rocket whooshes up and bursts into colourful stars', 'stylized').exemplar.kind).toBe('projectile');
    expect(first('A big soap bubble wraps the target and floats it up into the air', 'stylized').exemplar.kind).toBe('shield_block');
    expect(first('A sticky honey puddle splats under the target and slows it down', 'stylized').exemplar.kind).toBe('debuff');
    expect(first('A line of rock spikes erupts from the hero to the target', 'anime').exemplar.kind).toBe('heavy_slam');
    expect(readRequest({ text: 'vanish in a burst of cherry petals' }).element?.value).toBe('sakura');
    // the anime look's own palette for the element, whether the exemplar is anime or put into the anime pack
    const ice = first('ice crystals lock the target in place, then shatter', 'anime');
    expect(ice.palette ?? ice.exemplar.palette).toBe('anime_ice');
    expect(first('vanish in a burst of cherry petals', 'anime').palette).toBe('anime_sakura');
  });

  it('still answers something for words it does not know, the style first', () => {
    const r = rankExemplars(all, { text: 'zzz', style: 'realistic' });
    expect(r[0]?.exemplar.style).toBe('realistic');
    expect(r[0]?.why).toMatch(/^closest kind/);
  });
});

describe('loading', () => {
  it('reads front matter', () => {
    expect(parseCard('---\nkind: dash\nwords: a b\n---\nbody')).toEqual({ meta: { kind: 'dash', words: 'a b' }, body: 'body' });
    expect(parseCard('no front matter').meta).toEqual({});
  });

  it('says which file is wrong', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fx-exemplars-test-'));
    await mkdir(join(dir, 'realistic'));
    const graph = await readFile(join(import.meta.dirname, '../../../effects/exemplars/realistic/realistic__dash.fx.json'), 'utf8');
    await writeFile(join(dir, 'realistic', 'realistic__dash.fx.json'), graph);
    expect(() => loadExemplars(dir)).toThrow(/card realistic__dash\.md is missing/);
    await writeFile(join(dir, 'realistic', 'realistic__dash.md'), '---\nkind: sneeze\nstyle: realistic\n---\n');
    expect(() => loadExemplars(dir)).toThrow(/kind "sneeze"/);
    await writeFile(join(dir, 'realistic', 'realistic__dash.md'), '---\nkind: dash\nstyle: stylized\n---\n');
    expect(() => loadExemplars(dir)).toThrow(/style must be "realistic"/);
    await writeFile(join(dir, 'realistic', 'realistic__dash.md'), '---\nkind: dash\nstyle: realistic\nwords: dash rush\n---\nA dash.');
    expect(loadExemplars(dir).map((e) => e.name)).toEqual(['realistic__dash']);
    expect(loadExemplars(join(dir, 'nothing'))).toEqual([]);
  });
});

describe('an exemplar of a place used for an effect on someone (spec 93d)', () => {
  const campfire = all.find((e) => e.name === 'realistic__campfire')!;
  it('keeps the two characters when the request names the target or the hero', () => {
    const g = withFigures(structuredClone(campfire.graph), 'A pillar of holy fire erupts from the ground under the target');
    const stage = g.stage as { performer: { character: string }; target: { character: string } };
    expect(stage.performer.character).toBe('default:fighter');
    expect(stage.target.character).toBe('default:target');
  });
  it('leaves the empty stage of a place alone', () => {
    const g = withFigures(structuredClone(campfire.graph), 'A campfire burning at night');
    expect((g.stage as { target: { character: string } }).target.character).toBe('none');
  });
});
