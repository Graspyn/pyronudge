// Several cameras in one look (render_clip and render_frames views), the second angle finish_effect asks for, and the
// planning step for briefs with several parts (plan_parts).

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStandInRenderer, DEFAULT_CHECK_VIEWS, VIEWS } from '@fx/api/src/agent/render';
import { enoughViews, graphKey, lookKey } from '@fx/api/src/agent/views-seen';
import { planParts, splitBrief } from '@fx/api/src/agent/parts';
import { mcpPlaybook } from '../src/playbook';
import { jsonOf, makeEnv, textOf, type TestEnv } from './helpers';

let env: TestEnv;
let mcp: Client;
let effectId: string;

const call = (name: string, args: Record<string, unknown> = {}) => mcp.callTool({ name, arguments: args }) as Promise<CallToolResult>;
const imageOf = (r: CallToolResult) => {
  const img = r.content.find((c) => c.type === 'image');
  return img && img.type === 'image' ? Buffer.from(img.data, 'base64') : null;
};

beforeAll(async () => {
  env = await makeEnv();
  mcp = await env.connect(env.user, { renderer: createStandInRenderer() });
  const project = await env.tools.createProject(env.user, { name: 'Views' });
  const made = await env.tools.createEffect(env.user, { projectId: project.id, name: 'Coil', description: 'a fire hit' });
  effectId = made.effect.id;
});
afterAll(() => env.close());

describe('views', () => {
  it('render_clip with views answers one labelled grid: a row per view, the same moments in each', async () => {
    const r = await call('render_clip', { effectId, views: ['three_quarter', 'side', 'top', 'side'] });
    expect(r.isError, textOf(r)).toBeFalsy();
    const head = jsonOf(r);
    expect(head.views).toEqual(['three_quarter', 'side', 'top']);
    expect(head.times).toHaveLength(6);
    expect(head.timing).toHaveProperty('verdict');
    const meta = await sharp(imageOf(r)!).metadata();
    // 6 columns of 360 px, 3 rows (each a label and a 4:3 tile)
    expect(meta.width).toBe(6 * 360);
    expect(meta.height).toBe(3 * (22 + 270));
  });

  it('render_clip with views and without timing still answers the grid', async () => {
    const r = await call('render_clip', { effectId, views: ['front', 'game'], frames: 20, timing: false });
    const head = jsonOf(r);
    expect(head.views).toEqual(['front', 'game']);
    expect(head.times).toHaveLength(8); // at most 8 moments with views
    expect(head).not.toHaveProperty('timing');
  });

  it('render_clip without views is as before: one strip, 12 moments', async () => {
    const r = await call('render_clip', { effectId, timing: false });
    const head = jsonOf(r);
    expect(head).not.toHaveProperty('views');
    expect(head.times).toHaveLength(12);
  });

  it('render_frames with views puts one stage row per view', async () => {
    const one = await call('render_frames', { effectId });
    const many = await call('render_frames', { effectId, views: ['side', 'top'] });
    expect(jsonOf(many).views).toEqual(['side', 'top']);
    const h1 = (await sharp(imageOf(one)!).metadata()).height!;
    const h2 = (await sharp(imageOf(many)!).metadata()).height!;
    expect(h2 - h1).toBe(h1 / 3); // dark, bright, stage -> dark, bright, side, top
  });

  it('rejects an unknown view', async () => {
    const r = await call('render_clip', { effectId, views: ['under'] });
    expect(r.isError).toBe(true);
  });

  it('finish_effect saves at once when a second direction was seen', async () => {
    const edited = jsonOf(await call('update_effect_layers', { effectId, graph: { scale: 0.95 } })).version;
    await call('render_clip', { effectId, views: ['three_quarter', 'side'], timing: false });
    const r = await call('finish_effect', { effectId, note: 'A fire hit, checked from two sides.' });
    expect(jsonOf(r)).toMatchObject({ saved: true, version: edited + 1 });
  });

  it('finish_effect holds back once when only the game camera and the three-quarter view were seen', async () => {
    jsonOf(await call('update_effect_layers', { effectId, graph: { scale: 0.9 } }));
    await call('render_frames', { effectId });
    await call('render_clip', { effectId, timing: false });
    const held = await call('finish_effect', { effectId, note: 'A fire hit, checked from one side.' });
    const head = jsonOf(held);
    expect(head.saved).toBe(false);
    expect(head.critic).toContain('game and three_quarter');
    expect(head.views).toEqual(DEFAULT_CHECK_VIEWS);
    expect(imageOf(held)).not.toBeNull();
    const saved = await call('finish_effect', { effectId, note: 'A fire hit, checked from one side.' });
    expect(jsonOf(saved).saved).toBe(true);
  });

  it('a second direction is needed: game and three_quarter look from the same side', () => {
    expect(enoughViews(['game', 'three_quarter'])).toBe(false);
    expect(enoughViews(['side'])).toBe(false);
    expect(enoughViews(['three_quarter', 'top'])).toBe(true);
    expect(enoughViews(['front', 'side'])).toBe(true);
    expect(DEFAULT_CHECK_VIEWS.every((v) => VIEWS.includes(v))).toBe(true);
    expect(enoughViews(DEFAULT_CHECK_VIEWS)).toBe(true);
  });
});

describe('graphKey', () => {
  it('ignores sounds, palette and name, so auto_sound before finish_effect keeps the views seen (spec 95c)', () => {
    const g = { name: 'a', palette: 'fire', length: 1, layers: [{ type: 'sprite' }] };
    expect(graphKey({ ...g, sounds: [{ asset: 'lib:whoosh', at: 0.2 }], palette: 'frost', name: 'b' })).toBe(graphKey(g));
    expect(graphKey({ ...g, length: 2 })).not.toBe(graphKey(g));
  });

  it('ignores light energy, opacity, glow, the grade and the finish pass, but not size or a ground mark lift (spec 96c)', () => {
    const g = { length: 1, layers: [{ type: 'light', energy: 1.4 }, { type: 'smoke', opacity: 1, sheet_glow: 3 }, { type: 'grade', lift: [0, 0, 0] }, { type: 'ground_mark', lift: 0.01 }] };
    const lit = { ...g, finish: { react: false }, layers: [{ type: 'light', energy: 0.8, color_at: 0.5 }, { type: 'smoke', opacity: 0.6, sheet_glow: 2 }, { type: 'grade', lift: [0, 0, 0.02], saturation: 1.2 }, { type: 'ground_mark', lift: 0.01 }] };
    expect(graphKey(lit)).toBe(graphKey(g));
    expect(graphKey({ ...g, layers: [...g.layers.slice(0, 3), { type: 'ground_mark', lift: 0.2 }] })).not.toBe(graphKey(g));
    expect(graphKey({ ...g, layers: [{ type: 'light', energy: 1.4 }, { type: 'smoke', opacity: 1, sheet_glow: 3, size: 2 }, ...g.layers.slice(2)] })).not.toBe(graphKey(g));
  });
});

describe('lookKey', () => {
  it('counts colour and light, so a recolour after a no in the look check is a new graph (spec 96c)', () => {
    const g = { name: 'a', palette: 'fire', length: 1, layers: [{ type: 'sweep', opacity: 0.3 }] };
    expect(lookKey({ ...g, name: 'b', sounds: [{ asset: 'lib:whoosh', at: 0.2 }] })).toBe(lookKey(g));
    expect(lookKey({ ...g, layers: [{ type: 'sweep', opacity: 0.5 }] })).not.toBe(lookKey(g));
    expect(lookKey({ ...g, palette: 'holy' })).not.toBe(lookKey(g));
  });
});

describe('plan_parts', () => {
  const brief = 'Wiggling 3D tentacles coming from the ground, water emerging in the center between them, and they suck the enemy in';

  it('splits a complex brief into parts, each mapped to layers, with what is approximate and impossible', async () => {
    const r = await call('plan_parts', { text: brief });
    expect(r.isError, textOf(r)).toBeFalsy();
    const plan = jsonOf(r);
    expect(plan.complex).toBe(true);
    const names = plan.parts.flatMap((p: { matches: { part: string }[] }) => p.matches.map((m) => m.part));
    expect(names).toEqual(expect.arrayContaining(['tentacles or tendrils', 'water', 'pull or suction', 'emerging from the ground']));
    const tentacles = plan.parts.flatMap((p: { matches: { part: string; fit: string; limit?: string }[] }) => p.matches).find((m: { part: string }) => m.part === 'tentacles or tendrils');
    expect(tentacles.fit).toBe('direct');
    expect(tentacles.blocks).toEqual(expect.arrayContaining(['layer:sweep', 'curve:strand', 'mod:wrap']));
    expect(tentacles.recipe).toBe('tentacles_grab');
    const pull = plan.parts.flatMap((p: { matches: { part: string; fit: string }[] }) => p.matches).find((m: { part: string }) => m.part === 'pull or suction');
    expect(pull.fit).toBe('direct');
    expect(plan.cannot).toEqual([]);
    expect(plan.views.length).toBeGreaterThanOrEqual(2);
    expect(plan.next).toContain('never a reason to drop the others');
  });

  it('moves the character with stage motions, and names what stays approximate', () => {
    const plan = planParts('a vortex that lifts the enemy into the air and swallows them');
    const m = plan.parts.flatMap((p) => p.matches);
    expect(m.find((x) => x.part === 'moving or lifting the character')?.fit).toBe('direct');
    expect(m.find((x) => x.part === 'moving or lifting the character')?.blocks).toContain('motion:lift');
    expect(m.find((x) => x.part === 'swallowing or teleporting the character')?.fit).toBe('approximate');
    expect(plan.cannot).toEqual([]);
  });

  it('names what the engine cannot do instead of hiding it', () => {
    const plan = planParts('a fire hit with damage numbers flying up');
    expect(plan.cannot.map((c) => c.part)).toContain('text or numbers');
    expect(plan.next).toContain('cannot build');
  });

  it('gives the building blocks for a part nothing names, to compose it before calling it impossible', () => {
    const plan = planParts('a paper lantern drifts over the battlefield');
    expect(plan.unknown.length).toBeGreaterThan(0);
    expect(plan.catalogue).toContain('Curves');
    expect(plan.catalogue).toContain('Stage motions');
    expect(plan.next).toContain('compose them from the building blocks');
  });

  it('a brief of one thing is not complex', () => {
    const plan = planParts('a small fire hit');
    expect(plan.complex).toBe(false);
    expect(plan.parts).toHaveLength(1);
  });

  it('wrapping around a character maps to a coiling tendril on the target', () => {
    const plan = planParts('dark tendrils wrap around the enemy');
    const parts = plan.parts.flatMap((p) => p.matches.map((m) => m.part));
    expect(parts).toEqual(expect.arrayContaining(['tentacles or tendrils', 'wrapping around a character', 'darkness or shadow']));
  });

  it('reads the effect description when no text is given', async () => {
    const r = await call('plan_parts', { effectId });
    expect(JSON.stringify(jsonOf(r).parts)).toContain('"part":"fire"');
    const none = await call('plan_parts', {});
    expect(none.isError).toBe(true);
  });

  it('splits on joining words', () => {
    expect(splitBrief('fire and ice, with smoke while it spins')).toEqual(['fire', 'ice', 'smoke', 'it spins']);
  });

  it('the playbook asks for the parts and two views', () => {
    const text = mcpPlaybook();
    expect(text).toContain('plan_parts');
    expect(text).toContain('at least two views');
    expect(text).toContain('three_quarter, side and top');
  });
});
