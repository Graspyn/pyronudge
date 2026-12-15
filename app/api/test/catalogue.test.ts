// The capability catalogue and the shape recipes (docs/any-shape-any-motion.md, step 3) stay true to the schema: every
// layer type has a line, every block a capability or recipe names exists, every recipe is a valid graph.
import { describe, expect, it } from 'vitest';
import { LAYER_TYPES, parseGraph } from '@fx/shared';
import { capabilityCatalogue, catalogueText, LAYER_DOCS, unknownBlocks } from '../src/agent/catalogue';
import { CAPABILITIES, planParts } from '../src/agent/parts';
import { playbookSections } from '../src/agent/prompt';
import { recipeGraph, SHAPE_RECIPES, shapeRecipesText } from '../src/agent/shape-recipes';

describe('capability catalogue', () => {
  const blocks = capabilityCatalogue();

  it('is generated from the schema: every layer type, curve source and mod, deformer and motion', () => {
    const ids = blocks.map((b) => b.id);
    for (const t of LAYER_TYPES) expect(ids).toContain(`layer:${t}`);
    for (const id of ['curve:helix', 'curve:strand', 'curve:chain', 'mod:wrap', 'mod:travel', 'deform:bend', 'deform:shatter', 'motion:knockback', 'motion:drag'])
      expect(ids).toContain(id);
    expect(blocks.find((b) => b.id === 'layer:sweep')!.fields).toEqual(expect.arrayContaining(['curves', 'profile', 'width', 'deform']));
    expect(blocks.find((b) => b.id === 'layer:sweep')!.fields).not.toContain('start');
  });

  it('says what every layer type is for, and only for layer types there are', () => {
    expect(LAYER_TYPES.filter((t) => !LAYER_DOCS[t])).toEqual([]);
    expect(Object.keys(LAYER_DOCS).filter((t) => !LAYER_TYPES.includes(t))).toEqual([]);
  });

  it('every block a capability or recipe names exists', () => {
    for (const c of CAPABILITIES) expect(unknownBlocks(c.blocks ?? []), c.part).toEqual([]);
    for (const r of SHAPE_RECIPES) expect(unknownBlocks(r.blocks), r.name).toEqual([]);
    const recipes = new Set(SHAPE_RECIPES.map((r) => r.name));
    for (const c of CAPABILITIES) if (c.recipe) expect(recipes.has(c.recipe), c.part).toBe(true);
  });

  it('can do almost everything: only a few named parts are impossible', () => {
    const none = CAPABILITIES.filter((c) => c.fit === 'none').map((c) => c.part);
    expect(none).toEqual(['text or numbers']);
  });

  it('reads as text for the plan', () => {
    const text = catalogueText(blocks);
    expect(text).toContain('Deformers');
    expect(text).toContain('helix (a coil');
    expect(text.split('\n')).toHaveLength(5);
  });
});

describe('shape recipes', () => {
  it('covers the hard parts of the specs', () => {
    expect(SHAPE_RECIPES.map((r) => r.name)).toEqual([
      'tentacles_grab', 'vines_grow_up', 'chain_binding', 'fire_serpent', 'swarm_hand', 'goo_eruption', 'ice_shell_shatter', 'vortex_lift',
      // spec 95a: the bodies semi-real fell short on
      'liquid_stream', 'fire_column',
      // spec 96a: fire that burns on the ground
      'fiery_landing', 'lava_fissure',
    ]);
  });

  it('every recipe is a valid graph with its stage motions', () => {
    for (const r of SHAPE_RECIPES) {
      const res = parseGraph(recipeGraph(r));
      expect(res.ok, `${r.name}: ${res.ok ? '' : res.issues.join("; ")}`).toBe(true);
    }
  });

  it('is a section of the playbook, for the agent and for MCP alike', () => {
    for (const target of ['agent', 'mcp'] as const) {
      const s = playbookSections({ rules: '', stock: [], limits: { toolCalls: 10, pictures: 1, flipbooks: 1, renders: 1, usd: 1 }, target });
      const shapes = s.find((x) => x.id === 'shapes')!;
      expect(shapes.body).toContain('Tentacles grabbing a target');
      expect(shapes.body).toContain(target === 'mcp' ? 'update_effect_layers' : 'update_layers');
    }
    expect(shapeRecipesText('update_layers')).toContain('compose it from these blocks');
  });

  it('plan_parts points the parts of the stress briefs at recipes and blocks', () => {
    const plan = planParts('tentacles wrap the target and drag it down; a fire serpent coils round the caster, then lunges');
    const m = plan.parts.flatMap((p) => p.matches);
    expect(m.map((x) => x.recipe)).toEqual(expect.arrayContaining(['tentacles_grab', 'fire_serpent']));
    expect(plan.cannot).toEqual([]);
    expect(plan.next).toContain('Recipes that build parts of it');
  });

  it('does not read goo into every brief that names the target', () => {
    const parts = planParts('A vortex funnel lifts the target and spins it').parts.flatMap((p) => p.matches.map((m) => m.part));
    expect(parts).not.toContain('goo, slime or liquid body');
    expect(planParts('a pool of tar bubbles up').parts.flatMap((p) => p.matches.map((m) => m.part))).toContain('goo, slime or liquid body');
  });

  // spec 93d: the eighteen prove briefs, each part named and no false match
  it('names the parts of the prove briefs', () => {
    const parts = (t: string) => planParts(t).parts.flatMap((p) => p.matches.map((m) => m.part));
    const brief = (t: string, has: string[], not: string[] = []) => {
      const got = parts(t);
      for (const h of has) expect(got, `${t}: ${h}`).toContain(h);
      for (const n of not) expect(got, `${t}: not ${n}`).not.toContain(n);
    };
    brief('The hero vanishes in a burst of cherry petals and reappears behind the target', ['vanishing, blinking or teleporting', 'petals or flowers']);
    brief('A healing rain of light and petals falls on the ally', ['rain or a shower from above']);
    brief('Ice crystals lock the target in place, then shatter', ['trapped, frozen or held in place', 'ice or crystals']);
    brief('A tornado lifts the target into the air', ['tornado or whirlwind', 'moving or lifting the character']);
    brief('A line of rock spikes erupts from the hero to the target', ['a line from the caster to the target', 'rocks and debris']);
    brief('Meteors fall from the sky around the target', ['rain or a shower from above'], ['wrapping around a character']);
    brief('Red streams drain the life out of the target into the hand', ['drain or siphon toward the caster']);
    brief("Streams of blood are drawn out of the target into the caster's hand", ['drain or siphon toward the caster']);
    brief('A treasure chest pops open and a fountain of coins and gems spills out', ['coins, gems or treasure', 'a box, chest or prop that opens'], ['water']);
    brief('A cartoon bomb with a fizzing fuse rolls to the target and explodes', ['a bomb or rolling object', 'explosion']);
    brief('A big soap bubble wraps the target and floats it up into the air', ['shield or dome', 'moving or lifting the character']);
    brief('A spring-loaded boxing glove punches out and knocks the target back', ['a punch or fist', 'moving or lifting the character'], ['a box, chest or prop that opens']);
    brief('A sticky honey puddle splats under the target and slows it down', ['a puddle or sticky pool', 'moving or lifting the character']);
    brief('A firework rocket whooshes up and bursts into colourful stars', ['a rocket or firework']);
    brief('Arrows rain down on the area', ['rain or a shower from above']);
    // a fountain of water is still water
    brief('a fountain of water bursts up', ['water']);
  });
});
