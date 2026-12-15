import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { APP_URL, jsonOf, makeEnv, textOf, type TestEnv } from './helpers';

let env: TestEnv;
let mcp: Client;
let projectId: string;
let effectId: string;

const call = (name: string, args: Record<string, unknown> = {}) =>
  mcp.callTool({ name, arguments: args }) as Promise<CallToolResult>;

beforeAll(async () => {
  env = await makeEnv();
  mcp = await env.connect();
});
afterAll(() => env.close());

const ALL_TOOLS = [
  'get_open_effect',
  'list_projects',
  'get_playbook',
  'view_reference',
  'rank_variants',
  'finish_effect',
  'get_texture_brief',
  'import_image',
  'edit_texture',
  'create_project',
  'list_effects',
  'get_effect',
  'list_effect_versions',
  'get_effect_catalogue',
  'compose_effect',
  'get_layer_schema',
  'save_effect_version',
  'update_effect_layers',
  'get_studio_requests',
  'update_studio_request',
  'get_stage_options',
  'set_stage',
  'list_characters',
  'list_moves',
  'get_move_analysis',
  'rename_effect',
  'duplicate_effect',
  'retarget_effect',
  'delete_effect',
  'list_assets',
  'get_asset',
  'generate_image',
  'get_effect_references',
  'list_effect_assets',
  'find_assets',
  'use_shared_asset',
  'view_asset',
  'make_texture',
  'make_flipbook',
  'describe_flipbook_kinds',
  'make_shader',
  'make_mesh',
  'make_sim_flipbook',
  'describe_sim_kinds',
  'measure_perf',
  'measure_space',
  'check_bar',
  'look_check',
  'make_sound',
  'import_sound',
  'get_sound_cues',
  'set_sounds',
  'auto_sound',
  'set_layer_texture',
  'score_render',
  'render_frames',
  'render_clip',
  'list_recipes',
  'apply_recipe',
  'use_exemplar',
  'apply_style_pack',
  'remix_effect',
  'plan_parts',
];

describe('tool list', () => {
  it('lists every tool with a description, a JSON schema and hints', async () => {
    const { tools } = await mcp.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...ALL_TOOLS].sort());
    for (const t of tools) {
      expect(t.description!.length, t.name).toBeGreaterThan(60);
      expect(t.inputSchema.type).toBe('object');
    }
    const by = Object.fromEntries(tools.map((t) => [t.name, t]));
    for (const name of ['get_open_effect', 'list_projects', 'list_effects', 'get_effect', 'get_effect_catalogue', 'get_layer_schema', 'list_assets', 'get_asset', 'get_effect_references', 'list_effect_assets', 'describe_flipbook_kinds', 'get_texture_brief', 'get_stage_options', 'list_characters', 'list_moves', 'get_move_analysis']) {
      expect(by[name]!.annotations?.readOnlyHint, name).toBe(true);
    }
    expect(by.delete_effect!.annotations?.destructiveHint).toBe(true);
    expect(by.compose_effect!.annotations?.readOnlyHint).toBe(false);
    // inputs come from the shared zod schemas
    expect(Object.keys(by.compose_effect!.inputSchema.properties!)).toEqual(
      expect.arrayContaining(['projectId', 'name', 'archetype', 'element', 'weight', 'power', 'weapon', 'size', 'seed']),
    );
    // edits may be left out when graph fields are sent (spec 70); both are in the schema
    expect(by.update_effect_layers!.inputSchema.required).toEqual(expect.arrayContaining(['effectId']));
    expect(Object.keys(by.update_effect_layers!.inputSchema.properties!)).toEqual(expect.arrayContaining(['edits', 'graph', 'note']));
  });
});

describe('projects and effects', () => {
  it('creates a project and lists it', async () => {
    const r = await call('create_project', { name: 'Frost pack' });
    expect(r.isError).toBeFalsy();
    projectId = jsonOf(r).id;
    expect(textOf(r)).toContain(`${APP_URL}/p/${projectId}`);
    const list = jsonOf(await call('list_projects'));
    expect(list).toContainEqual(expect.objectContaining({ id: projectId, name: 'Frost pack', effects: 0 }));
  });

  it('reads the catalogue as a tool and as a resource', async () => {
    const cat = jsonOf(await call('get_effect_catalogue'));
    expect(Object.keys(cat.archetypes)).toContain('hero_frost_prison');
    const res = await mcp.readResource({ uri: 'fx://catalogue' });
    expect(JSON.parse((res.contents[0] as { text: string }).text)).toEqual(cat);
  });

  it('composes an effect from catalogue choices', async () => {
    const r = await call('compose_effect', { projectId, name: 'Frost prison', archetype: 'hero_frost_prison', element: 'frost' });
    expect(r.isError, textOf(r)).toBeFalsy();
    const out = jsonOf(r);
    effectId = out.effectId;
    expect(out).toMatchObject({ name: 'Frost prison', version: 1, plan: { planner: 'caller', archetype: 'hero_frost_prison' } });
    expect(out.layers).toBe('0:sprite 1:sprite 2:sprite 3:sprite 4:sparks 5:hitflash');
    expect(textOf(r)).toContain(`${APP_URL}/p/${projectId}/e/${effectId}`);
    // the stand-in composer gives the knight's melee hit: the humanoid's strike_light, and the answer says why
    expect(out.move).toEqual({ move: 'strike_light', why: 'the melee_hit type is a strike' });
    expect(out.notes).toContain("On the humanoid's strike light: the melee_hit type is a strike.");
  });

  it('refuses a name that is not in the catalogue', async () => {
    const r = await call('compose_effect', { projectId, name: 'x', archetype: 'rainbow_unicorn', element: 'frost' });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('Unknown effect type "rainbow_unicorn"');
  });

  it('lists effects and reads one with the latest graph, compact', async () => {
    expect(jsonOf(await call('list_effects', { projectId }))).toEqual([
      expect.objectContaining({ id: effectId, name: 'Frost prison', latestVersion: 1 }),
    ]);
    const r = await call('get_effect', { effectId });
    expect(textOf(r)).not.toContain('\n  '); // no indentation
    const got = jsonOf(r);
    expect(got.version).toBe(1);
    expect(got.effect.projectId).toBe(projectId);
    expect(got.graph.layers).toHaveLength(6);
  });

  it('reads the layer schema: the types, one or several types, an unknown type and the whole resource', async () => {
    const index = jsonOf(await call('get_layer_schema'));
    expect(index.types).toContain('sprite');
    expect(index.sprite).toBeUndefined();
    const one = jsonOf(await call('get_layer_schema', { layerType: 'hitflash' }));
    expect(Object.keys(one)).toEqual(['hitflash']);
    const two = jsonOf(await call('get_layer_schema', { layerType: 'sprite, hitflash' }));
    expect(Object.keys(two)).toEqual(['sprite', 'hitflash']);
    expect(two.sprite.size_from[0]).toBe('float');
    const bad = await call('get_layer_schema', { layerType: 'nope' });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain('Known:');
    const res = await mcp.readResource({ uri: 'fx://layer-schema' });
    const all = JSON.parse((res.contents[0] as { text: string }).text);
    expect(Object.keys(all)).toEqual(index.types);
    expect(all.sprite).toEqual(two.sprite);
  });

  it('saves a whole edited graph and refuses a bad one with a readable error', async () => {
    const { graph } = jsonOf(await call('get_effect', { effectId }));
    graph.length = 1.5;
    const ok = await call('save_effect_version', { effectId, graph, note: 'shorter' });
    expect(ok.isError, textOf(ok)).toBeFalsy();
    expect(jsonOf(ok).version).toBe(2);
    expect(textOf(ok)).toContain(`/e/${effectId}`);

    graph.layers[0].size_fromm = 2;
    graph.layers[5].strength = 'very';
    const bad = await call('save_effect_version', { effectId, graph });
    expect(bad.isError).toBe(true);
    const text = textOf(bad);
    expect(text).toContain('layer 0 (sprite)');
    expect(text).toContain('size_fromm');
    expect(text).toContain('layer 5 (hitflash)');

    const notObject = await call('save_effect_version', { effectId, graph: 'hello' });
    expect(notObject.isError).toBe(true);
    expect(jsonOf(await call('get_effect', { effectId })).version).toBe(2);
  });

  it('lists versions newest first', async () => {
    const list = jsonOf(await call('list_effect_versions', { effectId }));
    expect(list.map((v: { number: number }) => v.number)).toEqual([2, 1]);
    expect(list[0].note).toBe('shorter');
    expect(list[0].graph).toBeUndefined();
  });
});

describe('update_effect_layers', () => {
  const graph = async () => jsonOf(await call('get_effect', { effectId }));

  it('sets a parameter and saves a new version', async () => {
    const r = await call('update_effect_layers', { effectId, edits: [{ op: 'set', layer: 0, param: 'size_to', value: 3.5 }] });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(jsonOf(r)).toMatchObject({ version: 3, note: 'Edited layers: layer 0 size_to = 3.5' });
    const g = await graph();
    expect(g.version).toBe(3);
    expect(g.graph.layers[0].size_to).toBe(3.5);
  });

  it('sets null to go back to the default', async () => {
    await call('update_effect_layers', { effectId, edits: [{ op: 'set', layer: 0, param: 'size_to', value: null }] });
    expect((await graph()).graph.layers[0]).not.toHaveProperty('size_to');
  });

  it('adds, moves and removes layers in order', async () => {
    const r = await call('update_effect_layers', {
      effectId,
      edits: [
        { op: 'add', layer: { type: 'hitflash', strength: 0.5 }, at: 0 },
        { op: 'move', layer: 0, to: 6 },
        { op: 'remove', layer: 1 },
      ],
      note: 'flash last',
    });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(jsonOf(r).layers).toBe('0:sprite 1:sprite 2:sprite 3:sparks 4:hitflash 5:hitflash');
    const g = (await graph()).graph;
    expect(g.layers[5]).toEqual({ type: 'hitflash', strength: 0.5 });
    expect(jsonOf(await call('list_effect_versions', { effectId }))[0].note).toBe('flash last');
  });

  it('refuses an out-of-range layer and saves nothing', async () => {
    const before = (await graph()).version;
    for (const edits of [
      [{ op: 'set', layer: 9, param: 'size_to', value: 1 }],
      [{ op: 'remove', layer: 6 }],
      [{ op: 'move', layer: 0, to: 6 }],
      [{ op: 'add', layer: { type: 'hitflash' }, at: 7 }],
      [{ op: 'remove', layer: 0 }, { op: 'set', layer: 5, param: 'strength', value: 1 }],
    ]) {
      const r = await call('update_effect_layers', { effectId, edits });
      expect(r.isError, JSON.stringify(edits)).toBe(true);
      expect(textOf(r)).toMatch(/^Edit \d+: .*numbered 0 to \d+|last position is 6/);
    }
    expect(textOf(await call('update_effect_layers', { effectId, edits: [{ op: 'remove', layer: 0 }, { op: 'set', layer: 5, param: 'strength', value: 1 }] }))).toBe(
      'Edit 2: there is no layer 5; the effect has 5 layers, numbered 0 to 4.',
    );
    expect((await graph()).version).toBe(before);
  });

  it('refuses an unknown parameter, a wrong value type and an unknown layer type', async () => {
    let r = await call('update_effect_layers', { effectId, edits: [{ op: 'set', layer: 0, param: 'glow', value: 1 }] });
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('layer 0 (sprite)');
    expect(textOf(r)).toContain('glow');
    r = await call('update_effect_layers', { effectId, edits: [{ op: 'set', layer: 0, param: 'size_to', value: 'big' }] });
    expect(textOf(r)).toContain('size_to');
    r = await call('update_effect_layers', { effectId, edits: [{ op: 'add', layer: { type: 'laser' } }] });
    expect(r.isError).toBe(true);
    r = await call('update_effect_layers', { effectId, edits: [{ op: 'set', layer: 0, param: 'type', value: 'sparks' }] });
    expect(textOf(r)).toContain('cannot be changed');
    r = await call('update_effect_layers', { effectId, edits: [] });
    expect(r.isError).toBe(true);
  });
});

describe('assets', () => {
  let assetId: string;

  it('generates a reference picture and returns its thumbnail; textures are make_texture\'s', async () => {
    expect((await call('generate_image', { projectId, prompt: 'an ice shard on black', use: 'texture' })).isError).toBe(true);
    const r = await call('generate_image', { projectId, prompt: 'an ice shard on black', use: 'keyframe' });
    expect(r.isError, textOf(r)).toBeFalsy();
    const img = r.content.find((c) => c.type === 'image') as { data: string; mimeType: string };
    expect(img.mimeType).toBe('image/webp');
    expect(Buffer.from(img.data, 'base64').subarray(8, 12).toString()).toBe('WEBP');
    assetId = jsonOf({ content: r.content.filter((c) => c.type === 'text') }).id;
    expect(textOf(r)).toContain(`${APP_URL}/p/${projectId}`);
  });

  it('lists and reads assets', async () => {
    const list = jsonOf(await call('list_assets', { projectId, kind: 'generated' }));
    expect(list).toEqual([expect.objectContaining({ id: assetId, kind: 'generated', origin: 'user', prompt: 'an ice shard on black' })]);
    expect(jsonOf(await call('list_assets', { projectId, origin: 'ai' }))).toEqual([]);
    expect(jsonOf(await call('list_assets', { projectId, kind: 'video' }))).toEqual([]);
    const r = await call('get_asset', { assetId });
    expect(r.content[0]!.type).toBe('image');
    expect(textOf(r)).toContain('"width"');
  });
});

describe('ownership and edits', () => {
  it('answers "not found" for rows of another user', async () => {
    const other = await env.connect(await env.otherUser());
    const tries: [string, Record<string, unknown>][] = [
      ['list_effects', { projectId }],
      ['get_effect', { effectId }],
      ['list_effect_versions', { effectId }],
      ['save_effect_version', { effectId, graph: { format: 'fxgraph' } }],
      ['update_effect_layers', { effectId, edits: [{ op: 'remove', layer: 0 }] }],
      ['rename_effect', { effectId, name: 'mine' }],
      ['duplicate_effect', { effectId }],
      ['delete_effect', { effectId }],
      ['list_assets', { projectId }],
      ['compose_effect', { projectId, name: 'x', archetype: 'aoe_blast', element: 'fire' }],
      ['generate_image', { projectId, prompt: 'a ring' }],
      ['get_effect', { effectId: 'not-a-uuid' }],
      ['list_characters', { projectId }],
      ['get_move_analysis', { effectId }],
    ];
    for (const [name, args] of tries) {
      const r = (await other.callTool({ name, arguments: args })) as CallToolResult;
      expect(r.isError, name).toBe(true);
      expect(textOf(r), name).toMatch(/not found/);
    }
    expect(jsonOf(await other.callTool({ name: 'list_projects', arguments: {} }))).toEqual([]);
  });

  it('duplicates an effect as "<name> copy"', async () => {
    const r = await call('duplicate_effect', { effectId });
    expect(r.isError, textOf(r)).toBeFalsy();
    const out = jsonOf(r);
    expect(out).toMatchObject({ name: 'Frost prison copy', latestVersion: 1 });
    expect(out.id).not.toBe(effectId);
    expect(textOf(r)).toContain(`/e/${out.id}`);
  });

  it('renames and deletes', async () => {
    const r = await call('rename_effect', { effectId, name: 'Ice cage' });
    expect(jsonOf(r).name).toBe('Ice cage');
    expect(textOf(r)).toContain(`/e/${effectId}`);
    const d = await call('delete_effect', { effectId });
    expect(textOf(d)).toContain('Deleted the effect "Ice cage"');
    expect(textOf(await call('get_effect', { effectId }))).toBe('Effect not found');
  });

  it('answers bad arguments with an error result', async () => {
    const r = await call('create_project', { name: 'x', colour: 'red' });
    expect(r.isError).toBe(true);
  });
});

describe('prompt', () => {
  it('walks through making an effect', async () => {
    const { prompts } = await mcp.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(['make_effect', 'change_effect', 'studio_requests']);
    const p = await mcp.getPrompt({ name: 'make_effect', arguments: { wish: 'a frost prison' } });
    const text = (p.messages[0]!.content as { text: string }).text;
    for (const step of ['get_effect_references', 'view_reference', 'get_effect_catalogue', 'use_exemplar', 'find_assets', 'update_effect_layers', 'render_clip', 'rank_variants', 'finish_effect']) {
      expect(text).toContain(step);
    }
    // in the playbook's order: references, the exemplar, reuse, the critic, then finish
    const at = (w: string) => text.indexOf(w, text.indexOf('# Order of work'));
    expect(at('view_reference')).toBeLessThan(at('use_exemplar'));
    expect(at('use_exemplar')).toBeLessThan(at('find_assets'));
    expect(at('find_assets')).toBeLessThan(at('Critic: render_clip'));
    expect(at('Critic: render_clip')).toBeLessThan(at('finish_effect'));
  });
});

describe('without a composer', () => {
  it('says that composing is not set up', async () => {
    const bare = await makeEnv({ composer: null });
    const c = await bare.connect();
    const r = (await c.callTool({ name: 'get_effect_catalogue', arguments: {} })) as CallToolResult;
    expect(r.isError).toBe(true);
    expect(textOf(r)).toContain('not set up');
    await bare.close();
  });
});

describe('stage', () => {
  let stageEffect: string;
  beforeAll(async () => {
    const r = await call('compose_effect', { projectId, name: 'Stage check', archetype: 'hero_frost_prison', element: 'frost' });
    stageEffect = jsonOf(r).effectId;
  });

  it('reads the options and what the effect shows now', async () => {
    const o = jsonOf(await call('get_stage_options', { effectId: stageEffect }));
    expect(o.roles.map((r: { role: string }) => r.role)).toEqual(['strike', 'cast', 'shot', 'hit', 'area', 'buff']);
    expect(o.characters.map((c: { id: string }) => c.id)).toEqual(['default:fighter', 'default:target', 'none']);
    expect(o.anchors.map((a: { name: string }) => a.name)).toContain('weapon_tip');
    expect(typeof o.current.shows).toBe('string');
  });

  it('sets the role and a move, saves a version, and refuses a move the character does not have', async () => {
    const r = await call('set_stage', { effectId: stageEffect, role: 'strike', performer: { animation: 'strike_heavy' }, backdrop: 'dark' });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(jsonOf(r).shows).toBe('strike: fighter strike heavy, target hit light');
    const g = jsonOf(await call('get_effect', { effectId: stageEffect })).graph;
    expect(g.role).toBe('strike');
    expect(g.stage).toEqual({ performer: { animation: 'strike_heavy' }, backdrop: 'dark' });
    const bad = await call('set_stage', { effectId: stageEffect, performer: { animation: 'dance' } });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toContain('has no animation "dance"');
    const back = await call('set_stage', { effectId: stageEffect, role: null, performer: null, backdrop: null });
    expect(back.isError, textOf(back)).toBeFalsy();
    const g2 = jsonOf(await call('get_effect', { effectId: stageEffect })).graph;
    expect(g2.role).toBeUndefined();
    expect(g2.stage).toBeUndefined();
  });
});

describe('characters and moves', () => {
  let retargeted = '';
  it('lists the characters, their moves, and reads the measured motion of a move and of an effect', async () => {
    const chars = jsonOf(await call('list_characters', { projectId }));
    expect(chars.map((c: { source: string }) => c.source)).toEqual(['default:humanoid', 'default:none']);
    const moves = jsonOf(await call('list_moves', { characterId: chars[0].id }));
    expect(moves.character.name).toBeTruthy();
    const heavy = moves.moves.find((m: { name: string }) => m.name === 'strike_heavy');
    expect(heavy).toMatchObject({ role: 'strike', loop: false });
    expect(heavy.events.contact.t).toBeGreaterThan(0.4);

    const a = jsonOf(await call('get_move_analysis', { moveId: heavy.id }));
    expect(a.move.name).toBe('strike_heavy');
    expect(a.analysis.shape.fast_window).toHaveLength(2);
    expect(a.analysis.slash.polar).toBe(true);
    expect(a.analysis.tracks).toBeUndefined();
    const w = jsonOf(await call('get_move_analysis', { moveId: heavy.id, from: 0.4, to: 0.5 }));
    expect(w.analysis.tracks.anchors.weapon_tip.p).toHaveLength(4);

    const made = jsonOf(await call('compose_effect', { projectId, name: 'Move check', archetype: 'hero_frost_prison', element: 'frost' }));
    const e = jsonOf(await call('get_move_analysis', { effectId: made.effectId }));
    expect(e.move).not.toBeNull();
    expect(e.analysis.events).toBeTruthy();

    const both = await call('get_move_analysis', { moveId: heavy.id, effectId: made.effectId });
    expect(both.isError).toBe(true);
    expect(textOf(both)).toContain('either moveId or effectId');

    // used on another move: a new effect with impact at that move's contact
    const name = e.move.name === 'strike_light' ? 'strike_heavy' : 'strike_light';
    const light = moves.moves.find((m: { name: string }) => m.name === name);
    const r = await call('retarget_effect', { effectId: made.effectId, moveId: light.id });
    expect(r.isError, textOf(r)).toBeFalsy();
    const out = jsonOf(r);
    expect(out.id).not.toBe(made.effectId);
    expect(out.name).toMatch(new RegExp(`on .+ ${name.replace('_', ' ')}$`));
    expect(out.impact).toBe(light.events.contact.t);
    expect(out.warnings).toEqual([]);
    expect(textOf(r)).toContain(`/e/${out.id}`);
    retargeted = out.id;
  });

  it('answers "not found" for characters and moves of another user', async () => {
    const chars = jsonOf(await call('list_characters', { projectId }));
    const moves = jsonOf(await call('list_moves', { characterId: chars[0].id }));
    const other = await env.connect(await env.otherUser());
    for (const [name, args] of [
      ['list_moves', { characterId: chars[0].id }],
      ['get_move_analysis', { moveId: moves.moves[0].id }],
      ['retarget_effect', { effectId: retargeted, moveId: moves.moves[0].id }],
    ] as const) {
      const r = (await other.callTool({ name, arguments: args })) as CallToolResult;
      expect(r.isError, name).toBe(true);
      expect(textOf(r), name).toMatch(/not found/);
    }
  });
});
