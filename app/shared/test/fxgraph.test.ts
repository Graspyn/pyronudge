import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CURVE_SPEC, curveProblems, DEFORM_SPEC, deformProblems, LAYER_TYPES, MOTION_SPEC, motionProblems, MATERIAL_GROUPS, materialProblems, orderGraph, parseGraph, sheetWarnings, upgradeGraph } from '../src/fxgraph';

const root = join(import.meta.dirname, '../../../effects');
const load = (path: string): Record<string, unknown> => JSON.parse(readFileSync(path, 'utf8'));
const graphFiles = (dir: string) =>
  readdirSync(join(root, dir))
    .filter((f) => f.endsWith('.fx.json'))
    .map((f) => join(root, dir, f));

describe('fxgraph schema', () => {
  it('knows the layer types from effects/schema/layers.json', () => {
    expect(LAYER_TYPES).toContain('sprite');
    expect(LAYER_TYPES).toContain('sparks');
  });

  const stylized = graphFiles('stylized-mobile');
  it('finds all 115 graphs in effects/stylized-mobile', () => {
    expect(stylized).toHaveLength(115);
  });

  it.each([...stylized, ...graphFiles('samples'), ...graphFiles('samples/mesh')])('accepts %s', (file) => {
    const result = parseGraph(load(file));
    expect(result.ok ? [] : result.issues).toEqual([]);
  });

  const maelstrom = () => load(join(root, 'samples/realistic/realistic__tentacle_maelstrom__abyss.fx.json'));

  it('accepts tendril and water layers and a stage pull (docs/tendrils-water-pull.md)', () => {
    expect(LAYER_TYPES).toEqual(expect.arrayContaining(['tendril', 'water']));
    const result = parseGraph(maelstrom());
    expect(result.ok ? [] : result.issues).toEqual([]);
  });

  it('refuses a pull that ends before it starts or has unknown fields', () => {
    const g = maelstrom();
    const target = (g.stage as { target: Record<string, unknown> }).target;
    target.pull = { to: [0, -1, 0], start: 2, end: 1 };
    expect(parseGraph(g).ok).toBe(false);
    target.pull = { to: [0, -1, 0], start: 1, end: 2, speed: 3 };
    expect(parseGraph(g).ok).toBe(false);
    target.pull = { to: [0, -1, 0], start: 1, end: 2 };
    expect(parseGraph(g).ok).toBe(true);
  });

  const knight = () => load(join(root, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'));

  it('names the layer index and the parameter for a misspelled parameter', () => {
    const g = knight();
    const layers = g.layers as Record<string, unknown>[];
    const layer = layers[3]!;
    layer.size_fromm = layer.size_from;
    delete layer.size_from;
    const result = parseGraph(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toHaveLength(1);
      expect(result.issues[0]).toContain('layer 3');
      expect(result.issues[0]).toContain('"size_fromm"');
    }
  });

  it('refuses a parameter of the wrong type', () => {
    const g = knight();
    (g.layers as Record<string, unknown>[])[0]!.mirror = 'yes';
    const result = parseGraph(g);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues[0]).toMatch(/layer 0 \(sprite\): parameter "mirror" must be true or false/);
  });

  it('refuses a whole-number parameter with a fraction and a vector of the wrong length', () => {
    const g = knight();
    const layers = g.layers as Record<string, unknown>[];
    layers[4]!.count = 6.5;
    layers[1]!.offset = [0, 1];
    const result = parseGraph(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.some((i) => i.startsWith('layer 4 (sparks): parameter "count"'))).toBe(true);
      expect(result.issues.some((i) => i.startsWith('layer 1 (sprite): parameter "offset"'))).toBe(true);
    }
  });

  it('refuses an unknown layer type, a wrong format, a wrong version and an unknown top-level field', () => {
    const g = knight();
    (g.layers as Record<string, unknown>[])[2]!.type = 'glitter';
    g.format = 'fxgrahp';
    g.version = '0.3';
    g.colour = 'blue';
    const result = parseGraph(g);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      const text = result.issues.join('\n');
      expect(text).toContain('layer 2 (glitter): unknown layer type "glitter"');
      expect(text).toContain('format');
      expect(text).toContain('version');
      expect(text).toContain('"colour"');
    }
  });

  it('needs format, version and layers', () => {
    const result = parseGraph({ name: 'x' });
    expect(result.ok).toBe(false);
  });
});

describe('orderGraph', () => {
  it('gives back the key order of the file after the keys were shuffled', async () => {
    const { orderGraph } = await import('../src/fxgraph');
    const text = readFileSync(join(root, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8');
    const g = JSON.parse(text) as Record<string, unknown>;
    const shuffle = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).reverse());
    const shuffled = shuffle({ ...g, layers: (g.layers as Record<string, unknown>[]).map(shuffle) });
    expect(JSON.stringify(orderGraph(shuffled))).toBe(JSON.stringify(g));
  });

  describe('format 0.2', () => {
    const knight = () => load(join(root, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'));
    const full = () => ({
      ...knight(),
      version: '0.2',
      role: 'strike',
      stage: {
        performer: { character: 'default:fighter', animation: 'strike_heavy', start: -0.3, speed: 1, position: [-1.1, 0, 0], facing: 0 },
        target: { character: 'asset:abc_123', events: { contact: 0.1 } },
        ground: 'none',
        backdrop: 'dark',
      },
      phases: [{ name: 'charge', start: 0, end: 0.2 }],
      sounds: [{ asset: 'lib:whoosh_01', start: 0.1, start_at: 'contact', gain: -3, pitch: 0, bus: 'impact' }],
      camera: { keys: [{ t: 0, position: [0, 4, 5], target: 'target:chest', fov: 38, ease: 'inout', cut: false }] },
    });

    it('accepts stage, role and the reserved fields', () => {
      const r = parseGraph(full());
      expect(r.ok ? [] : r.issues).toEqual([]);
    });

    it('accepts camera keys on an orbit and a shake, and refuses a key with both or neither', () => {
      const g = full() as Record<string, unknown>;
      g.camera = {
        keys: [
          { t: 0, position: [0, 4, 5], target: 'target:chest', fov: 38, ease: 'inout', cut: false },
          { t: 0.2, start_at: 'contact', orbit: { around: 'root', yaw: 20, pitch: 15, distance: 6 }, target: [0, 1, 0], fov: 35 },
        ],
        shake: [{ t: 0, start_at: 'contact', strength: 0.1, decay: 6, frequency: 18 }],
      };
      const r = parseGraph(g);
      expect(r.ok ? [] : r.issues).toEqual([]);
      const both = full() as Record<string, unknown>;
      both.camera = { keys: [{ t: 0, position: [0, 4, 5], orbit: { yaw: 0 }, target: 'chest', fov: 38 }] };
      expect(parseGraph(both).ok).toBe(false);
      const neither = full() as Record<string, unknown>;
      neither.camera = { keys: [{ t: 0, target: 'chest', fov: 38 }] };
      expect(parseGraph(neither).ok).toBe(false);
    });

    it('refuses an unknown version, role, character or stage field', () => {
      expect(parseGraph({ ...knight(), version: '0.3' }).ok).toBe(false);
      expect(parseGraph({ ...full(), role: 'dance' }).ok).toBe(false);
      const g = full();
      g.stage.target.character = 'hero:7';
      expect(parseGraph(g).ok).toBe(false);
      const h = full() as Record<string, unknown>;
      (h.stage as Record<string, unknown>).lights = 'on';
      expect(parseGraph(h).ok).toBe(false);
    });

    it('checks the anchor parameters against their choices', () => {
      const g = knight() as { layers: Record<string, unknown>[] };
      g.layers[0]!.anchor = 'target:chest';
      g.layers[0]!.anchor_follow = 'continuous';
      g.layers[0]!.start_at = 'contact';
      expect(parseGraph(g).ok).toBe(true);
      g.layers[0]!.anchor = 'elbow';
      const r = parseGraph(g);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.issues[0]).toContain('"anchor" must be one of');
    });

    it('upgrades a 0.1 graph by its version only', () => {
      const old = load(join(root, 'samples/knight__melee_hit__team_blue.fx.json')) as { version: string };
      expect(old.version).toBe('0.1');
      const up = upgradeGraph(old);
      expect(up.version).toBe('0.2');
      expect({ ...up, version: '0.1' }).toEqual(old);
    });

    it('orders role after class and stage after tags', () => {
      const keys = Object.keys(orderGraph(full()));
      expect(keys.indexOf('role')).toBe(keys.indexOf('class') + 1);
      expect(keys.slice(keys.indexOf('tags'), keys.indexOf('layers') + 1)).toEqual(['tags', 'stage', 'phases', 'sounds', 'camera', 'layers']);
    });
  });

  describe('material stack (mesh layer)', () => {
    it('reads the groups from the schema', () => {
      expect(Object.keys(MATERIAL_GROUPS)).toEqual(expect.arrayContaining(['base', 'mask', 'distort', 'erode', 'fresnel', 'gradient', 'vertex']));
      expect(MATERIAL_GROUPS.erode?.edge?.type).toBe('float');
    });

    it('accepts a full stack with keys', () => {
      expect(
        materialProblems({
          base: { tex: 'noise_fbm', scale: [2, 1], scroll: [0, -1], polar: true },
          mask: { tex: 'band_soft', power: 0.5 },
          erode: { amount: 0.2, edge: 0.06 },
          keys: { 'erode.amount': [[0, 0], [1, 1, 2]], 'base.scroll': [[0, [0, 0]], [1, [1, 0]]] },
        }),
      ).toEqual([]);
    });

    it('names unknown groups, fields, wrong types and bad keys', () => {
      const p = materialProblems({
        bas: {},
        mask: { texture: 'x' },
        erode: { amount: 'lots' },
        keys: { 'base.tex': [[0, 'a']], 'erode.amount': [[0]] },
      });
      expect(p).toHaveLength(5);
      expect(p.join('\n')).toMatch(/unknown material group "bas"/);
      expect(p.join('\n')).toMatch(/unknown field "texture" in material.mask/);
      expect(p.join('\n')).toMatch(/material.erode.amount must be a number/);
      expect(p.join('\n')).toMatch(/"base.tex" is not an animatable field/);
      expect(p.join('\n')).toMatch(/keys\["erode.amount"\] must be a list/);
    });

    it('takes the cel group (spec 92a) with its light direction as a vec3, also keyed', () => {
      expect(MATERIAL_GROUPS.cel?.light?.type).toBe('vec3');
      expect(MATERIAL_GROUPS.cel?.steps?.type).toBe('float');
      expect(
        materialProblems({
          cel: { steps: 3, light: [-0.4, 0.8, 0.4], rim: 0.3, core: 0.25, outline: 0.08 },
          keys: { 'cel.rim': [[0, 0], [1, 0.4]], 'cel.light': [[0, [0, 1, 0]], [1, [1, 0, 0]]] },
        }),
      ).toEqual([]);
      const p = materialProblems({ cel: { light: [1, 0] } });
      expect(p.join('\n')).toMatch(/material.cel.light must be an array of 3 numbers/);
    });

    it('reports a bad material on the layer that carries it', () => {
      const result = parseGraph({ format: 'fxgraph', version: '0.2', layers: [{ type: 'mesh', material: { erode: { amont: 1 } } }] });
      expect(result.ok).toBe(false);
    });
  });

  describe('curves (docs/any-shape-any-motion.md)', () => {
    it('reads sources and mods from the schema', () => {
      expect(Object.keys(CURVE_SPEC.sources)).toEqual(expect.arrayContaining(['line', 'points', 'path', 'helix', 'orbit', 'spiral', 'wander', 'chain', 'strand', 'join']));
      expect(Object.keys(CURVE_SPEC.mods)).toEqual(expect.arrayContaining(['grow', 'retract', 'travel', 'wiggle', 'noise', 'seek', 'wrap', 'pin', 'move', 'jitter', 'lash']));
      expect(CURVE_SPEC.sources.helix?.from?.type).toBe('point');
      expect(CURVE_SPEC.mods.seek?.amount?.doc).toBeTruthy();
    });

    it('accepts curves with anchors, mods, keys, copies and joins', () => {
      expect(
        curveProblems({
          source: 'helix',
          from: 'target:ground',
          to: { anchor: 'target:head', offset: [0, 0.2, 0] },
          radius: 0.4,
          count: 2,
          keys: { radius: [[0, 0.8], [1, 0.3, 2]] },
          mods: [{ type: 'grow', in: 0.3 }, { type: 'wiggle', amount: 0.1, keys: { amount: [[0, 0], [1, 0.2]] } }],
        }),
      ).toEqual([]);
      expect(
        curveProblems({ source: 'join', parts: [{ source: 'orbit', center: 'chest' }, { source: 'path', to: 'target:chest', arc: 1 }] }),
      ).toEqual([]);
    });

    it('names an unknown source, mod or field and a bad point', () => {
      expect(curveProblems({ source: 'spline' }).join('\n')).toMatch(/unknown source "spline"/);
      const p = curveProblems({ source: 'helix', radus: 1, from: 5, mods: [{ type: 'wobble' }, { type: 'grow', speed: 2 }] });
      expect(p.join('\n')).toMatch(/unknown field "radus"/);
      expect(p.join('\n')).toMatch(/curve.from must be a point/);
      expect(p.join('\n')).toMatch(/unknown mod type "wobble"/);
      expect(p.join('\n')).toMatch(/unknown field "speed" for mod "grow"/);
    });

    it('checks the curves of sweep, instances, trail and beam layers', () => {
      const good = parseGraph({
        format: 'fxgraph',
        version: '0.2',
        layers: [
          { type: 'sweep', curves: [{ source: 'strand', count: 6, place: 'ring', mods: [{ type: 'wrap', from: 'target:hips' }] }], profile: 'star' },
          { type: 'instances', curves: [{ source: 'orbit' }], assemble: 0.3 },
          { type: 'trail', curve: { source: 'path', to: 'target:chest' } },
          { type: 'beam', curve: { source: 'path', sag: 0.4 } },
          { type: 'spark_field', emit: 'path', emit_curve: { source: 'line' } },
        ],
      });
      expect(good.ok).toBe(true);
      const bad = parseGraph({ format: 'fxgraph', version: '0.2', layers: [{ type: 'sweep', curves: [{ source: 'helix', mods: [{ type: 'grwo' }] }] }] });
      expect(bad.ok).toBe(false);
    });
  });

  describe('deformers, blobs and stage motions (docs/any-shape-any-motion.md)', () => {
    it('reads the deformer and motion types the engine writes', () => {
      expect(Object.keys(DEFORM_SPEC.types)).toEqual(
        expect.arrayContaining(['bend', 'twist', 'taper', 'wave', 'noise', 'squash', 'inflate', 'melt', 'shatter', 'curve']),
      );
      expect(DEFORM_SPEC.max).toBe(6);
      expect(Object.keys(MOTION_SPEC.types)).toEqual(
        expect.arrayContaining(['knockback', 'lift', 'spin', 'slam', 'freeze', 'scale', 'sink', 'drag', 'shake']),
      );
      expect(LAYER_TYPES).toContain('blobs');
    });

    it('accepts deform lists and refuses wrong ones', () => {
      expect(
        deformProblems([
          { type: 'bend', amount: 60, dir: [0, 0, 1], keys: { amount: [[0, 0], [1, 90]] } },
          { type: 'curve', curve: { source: 'helix', from: 'ground', to: 'head', turns: 2 } },
          { type: 'shatter', at: 0.4, cells: 30, axis: 'y' },
        ]),
      ).toEqual([]);
      const p = deformProblems([{ type: 'bendd' }, { type: 'twist', amout: 3 }, { type: 'taper', axis: 'w' }, { type: 'curve', curve: { source: 'nope' } }]).join('\n');
      expect(p).toMatch(/unknown deformer type "bendd"/);
      expect(p).toMatch(/unknown field "amout"/);
      expect(p).toMatch(/axis must be x, y or z/);
      expect(p).toMatch(/unknown source "nope"/);
      expect(deformProblems(new Array(7).fill({ type: 'noise' })).join('\n')).toMatch(/at most 6/);
    });

    it('checks deform on layers, blobs layers and motions on the stage', () => {
      const good = parseGraph({
        format: 'fxgraph',
        version: '0.2',
        stage: {
          target: {
            motions: [
              { type: 'knockback', start: 0.5, end: 1.2, distance: 3, tumble: 80 },
              { type: 'freeze', start: 1.2, end: 2 },
              { type: 'drag', start: 0, end: 1, curve: { source: 'helix', from: [0, 0, 0], to: [0, 2, 0] } },
            ],
          },
          performer: { motions: [{ type: 'lift', start: 0, end: 1, height: 1 }, { type: 'scale', start: 1, end: 2, to: [1, 0.3, 1] }] },
        },
        layers: [
          { type: 'mesh', deform: [{ type: 'melt', amount: 0.7 }] },
          { type: 'blobs', mode: 'erupt', count: 10, gather: [[0, 0], [0.9, 1]] },
        ],
      });
      expect(good.ok).toBe(true);
      const bad = parseGraph({
        format: 'fxgraph',
        version: '0.2',
        stage: { target: { motions: [{ type: 'teleport' }] } },
        layers: [{ type: 'mesh', deform: [{ type: 'bend', amount: 'lots' }] }],
      });
      expect(bad.ok).toBe(false);
      const m = motionProblems([{ type: 'spin', axis: 'diagonal', start: 2, end: 1 }, { type: 'scale', to: 'small' }, { type: 'lift', heigth: 1 }]).join('\n');
      expect(m).toMatch(/axis must be up, forward or side/);
      expect(m).toMatch(/end must not be before start/);
      expect(m).toMatch(/to must be a number or \[x, y, z\]/);
      expect(m).toMatch(/unknown field "heigth"/);
    });
  });
});

describe('sheetWarnings', () => {
  it('names a sparks layer that draws a 4 x 4 shape sheet whole, and nothing else', () => {
    const w = sheetWarnings({
      layers: [
        { type: 'sparks', textures: ['lib_anime_spark'] },
        { type: 'sparks', textures: ['lib_anime_petal'], cells: [4, 4] },
        { type: 'sparks', textures: ['spark'] },
        { type: 'sparks', textures: ['lib_shape_rock_toon'], cells: [1, 1] },
        { type: 'sprite', textures: ['lib_anime_leaf'] },
      ],
    });
    expect(w).toHaveLength(2);
    expect(w[0]).toMatch(/^layer 0 \(sparks\): lib_anime_spark .*cells \[4, 4\]/);
    expect(w[1]).toMatch(/^layer 3 /);
  });

  it('no exemplar or sample draws a shape sheet whole', () => {
    for (const dir of ['exemplars/anime', 'exemplars/stylized', 'exemplars/realistic'])
      for (const f of graphFiles(dir)) expect(sheetWarnings(load(f)), f).toEqual([]);
  });
});
