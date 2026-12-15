// The MCP path works like the effect agent inside the app: one playbook (app/api/src/agent/prompt.ts) for both, and a
// twin on the MCP server for every tool the agent has. These tests fail when the two drift apart.

import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FxGraph } from '@fx/shared';
import { createAgent, DEFAULT_LIMITS, type AgentJudge } from '@fx/api/src/agent';
import { MCP_TWINS, playbookSections, readRules, stockTextures } from '@fx/api/src/agent/prompt';
import { createStandInRenderer } from '@fx/api/src/agent/render';
import { createStandInClient } from '@fx/api/src/agent/standin';
import { DEFAULT_ENGINE_DIR } from '@fx/api/src/compose/engine';
import { mcpPlaybook, serverInstructions, skillMarkdown, toolNamesIn } from '../src/playbook';
import { jsonOf, makeEnv, repo, textOf, type TestEnv } from './helpers';

let env: TestEnv;
let mcp: Client;
let mcpTools: string[];

const call = (name: string, args: Record<string, unknown> = {}, client = mcp) => client.callTool({ name, arguments: args }) as Promise<CallToolResult>;

/** A judge that ranks by a number the test sets per graph (the graph's scale), so the order is known. */
const fakeJudge: AgentJudge = {
  scoreRender: async () => ({ available: false, reason: 'test' }) as never,
  scoreGraph: async (_u, input) => {
    const s = typeof input.graph.scale === 'number' ? input.graph.scale : 1;
    const sheet = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#808080' } }).png().toBuffer();
    return { quality: { score: s / 2, uncertainty: 0.1 }, match: { score: s / 2, uncertainty: 0.1 }, gotStyle: 'stylized', rules: null, sheet } as never;
  },
};

beforeAll(async () => {
  env = await makeEnv();
  mcp = await env.connect(env.user, { renderer: createStandInRenderer(), judge: { scoreRender: fakeJudge.scoreRender, scoreGraph: fakeJudge.scoreGraph } });
  mcpTools = (await mcp.listTools()).tools.map((t) => t.name);
});
afterAll(() => env.close());

/** The tool names the effect agent offers the model, with the judge and a renderer (so variants are on). */
async function agentToolNames(): Promise<string[]> {
  const standIn = createStandInClient(() => ({ tools: [{ name: 'finish', input: { note: 'Nothing to change in this one.' } }] }));
  const agent = createAgent(env.deps, env.tools, {
    client: standIn.client,
    model: 'claude-opus-5-5',
    limitUsdPerRun: 1,
    renderer: createStandInRenderer(),
    engineDir: DEFAULT_ENGINE_DIR,
    judge: fakeJudge,
  });
  const project = await env.tools.createProject(env.user, { name: 'Parity' });
  const made = await env.tools.createEffect(env.user, { projectId: project.id, name: 'Spark', description: 'a small spark hit' });
  const r = await agent.start(env.user, { effectId: made.effect.id });
  await agent.settle(r.id);
  return standIn.requests[0]!.tools.map((t) => t.name);
}

describe('tool parity', () => {
  it('every tool of the in-app agent has a twin on the MCP server', async () => {
    const agentTools = await agentToolNames();
    expect(agentTools).toContain('rank_variants');
    const missing = agentTools.filter((n) => !(n in MCP_TWINS));
    expect(missing, `agent tools without an entry in MCP_TWINS (app/api/src/agent/prompt.ts): ${missing.join(', ')}`).toEqual([]);
    const stale = Object.keys(MCP_TWINS).filter((n) => !agentTools.includes(n));
    expect(stale, 'MCP_TWINS names tools the agent no longer has').toEqual([]);
    const noTwin = Object.entries(MCP_TWINS).filter(([, m]) => !mcpTools.includes(m));
    expect(noTwin, 'twins that are not MCP tools').toEqual([]);
  });
});

describe('one playbook', () => {
  const sections = (target: 'agent' | 'mcp') =>
    playbookSections({ rules: readRules(), stock: stockTextures(DEFAULT_ENGINE_DIR), limits: { ...DEFAULT_LIMITS, usd: 1.5 }, variants: true, target });

  it('is the agent\'s playbook: the parts that do not name tools are the same text', () => {
    const a = Object.fromEntries(sections('agent').map((s) => [s.id, s.body]));
    const m = Object.fromEntries(sections('mcp').map((s) => [s.id, s.body]));
    expect(Object.keys(m)).toEqual(Object.keys(a));
    for (const id of ['effect', 'stage', 'worked', 'rules', 'honesty']) expect(m[id], id).toBe(a[id]);
    expect(m.rules).toContain('# '); // the rules document is in it
  });

  it('names only MCP tools, and every one it names exists', () => {
    const text = mcpPlaybook();
    const known = new Set([...mcpTools, ...Object.keys(MCP_TWINS)]);
    const named = toolNamesIn(text, known);
    expect(named.filter((n) => !mcpTools.includes(n)), 'agent-only names in the MCP playbook').toEqual([]);
    for (const twin of new Set(Object.values(MCP_TWINS))) expect(named, twin).toContain(twin);
  });

  it('reaches the client the same way everywhere: instructions, resource, get_playbook, prompts and the skill', async () => {
    const full = mcpPlaybook();
    // instructions: condensed, from the same parts
    const instructions = mcp.getInstructions()!;
    expect(instructions).toBe(serverInstructions());
    expect(instructions.length).toBeLessThan(full.length / 3);
    for (const id of ['intro', 'workflow']) {
      const s = sections('mcp').find((x) => x.id === id)!;
      expect(instructions).toContain(s.body);
      expect(full).toContain(s.body);
    }
    expect(instructions).toContain('get_playbook');
    // the resource and the tool answer the whole playbook
    const res = await mcp.readResource({ uri: 'fx://playbook' });
    expect((res.contents[0] as { text: string }).text).toBe(full);
    expect(textOf(await call('get_playbook'))).toBe(full);
    const parts = textOf(await call('get_playbook', { parts: ['worked', 'rules'] }));
    expect(parts.startsWith('# What worked')).toBe(true);
    expect(parts).toContain('# The rules');
    expect(parts).not.toContain('# Your tools');
    // both prompts carry it whole
    for (const [name, args] of [
      ['make_effect', { wish: 'a frost prison' }],
      ['change_effect', { effectId: 'e1', change: 'icier' }],
    ] as const) {
      const p = await mcp.getPrompt({ name, arguments: args });
      expect((p.messages[0]!.content as { text: string }).text, name).toContain(full);
    }
    // the Claude Code skill is generated from it (npm run skill)
    const skill = await readFile(join(repo, '.claude/skills/pyronudge/SKILL.md'), 'utf8');
    expect(skill, 'the skill is out of date: run npm run skill').toBe(skillMarkdown());
    expect(skill).toContain(full);
  });
});

describe('the twins', () => {
  let projectId: string;
  let effectId: string;
  beforeAll(async () => {
    projectId = jsonOf(await call('create_project', { name: 'Twins' })).id;
    effectId = jsonOf(await call('compose_effect', { projectId, name: 'Twin hit', archetype: 'melee_hit', element: 'fire' })).effectId;
  });

  it('view_reference shows a reference in full, numbered as get_effect_references lists them', async () => {
    const { asset: pic } = await env.tools.uploadAsset(env.user, {
      projectId,
      fileName: 'flare.png',
      stream: createReadStream(join(repo, 'app/fixtures/flare.png')),
    });
    await env.tools.putEffectReferences(env.user, { effectId, description: 'a fire hit', references: [{ assetId: pic.id, role: 'style', note: 'the colours' }] });
    const r = await call('view_reference', { effectId, number: 1 });
    expect(r.isError, textOf(r)).toBeFalsy();
    expect(textOf(r)).toContain('Style picture 1');
    expect(textOf(r)).toContain('the colours');
    expect(r.content.some((c) => c.type === 'image')).toBe(true);
    const missing = await call('view_reference', { effectId, number: 2 });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toContain('numbered 1 to 1');
  });

  it('render: true puts the strip and the timing checks in the edit\'s answer', async () => {
    const r = await call('update_effect_layers', { effectId, edits: [{ op: 'set', layer: 0, param: 'start', value: 0 }], render: true });
    expect(r.isError, textOf(r)).toBeFalsy();
    const lines = textOf(r).split('\n');
    expect(JSON.parse(lines[0]!).version).toBeGreaterThan(1);
    const check = JSON.parse(lines.find((l) => l.startsWith('check: '))!.slice(7));
    expect(check).toHaveProperty('verdict');
    expect(check.facts).toHaveProperty('impactFrame');
    expect(check.checks.every((c: { verdict: string }) => c.verdict !== 'ok')).toBe(true);
    expect(check).not.toHaveProperty('curve'); // compact: no curves
    expect(r.content.filter((c) => c.type === 'image')).toHaveLength(1);
    // without render the answer stays as it was: text only
    const plain = await call('update_effect_layers', { effectId, edits: [{ op: 'set', layer: 0, param: 'start', value: 0.01 }] });
    expect(plain.content.every((c) => c.type === 'text')).toBe(true);
  });

  it('builds variants from one base with fromVersion and ranks them with the judge', async () => {
    const base = jsonOf(await call('update_effect_layers', { effectId, graph: { scale: 1 } })).version;
    const a = jsonOf(await call('update_effect_layers', { effectId, fromVersion: base, graph: { scale: 1.4 } })).version;
    const b = jsonOf(await call('update_effect_layers', { effectId, fromVersion: base, graph: { scale: 0.9 } })).version;
    expect(b).toBe(a + 1);
    // b is the latest; the judge prefers a (bigger scale scores higher here), so a comes back as the next version
    const r = await call('rank_variants', { effectId, versions: [a, b], labels: ['big', 'small'] });
    expect(r.isError, textOf(r)).toBeFalsy();
    const head = jsonOf(r);
    expect(head.ranking.map((x: { version: number }) => x.version)).toEqual([a, b]);
    expect(head.best).toBe(a);
    expect(head.version).toBe(b + 1);
    const g = jsonOf(await call('get_effect', { effectId })).graph as FxGraph;
    expect(g.scale).toBe(1.4);
    expect(r.content.some((c) => c.type === 'image')).toBe(true);
    // fromVersion with no edits brings a version back
    const back = jsonOf(await call('update_effect_layers', { effectId, fromVersion: base })).version;
    expect((jsonOf(await call('get_effect', { effectId })).graph as FxGraph).scale).toBe(1);
    expect(back).toBe(b + 2);
  });

  it('rank_variants without a judge says so', async () => {
    const bare = await env.connect();
    const r = await call('rank_variants', { effectId, versions: [1, 2] }, bare);
    expect(jsonOf(r)).toMatchObject({ available: false });
  });

  it('finish_effect checks the timing and saves the latest version with the note', async () => {
    const before = jsonOf(await call('get_effect', { effectId }));
    // the latest version was only seen from the game camera (rank_variants' sheet) or not at all: held back once with
    // a grid from three directions, then the second call saves
    const held = await call('finish_effect', { effectId, note: 'A short fire hit with one flash and sparks.' });
    expect(jsonOf(held)).toMatchObject({ saved: false, views: ['three_quarter', 'side', 'top'] });
    expect(held.content.filter((c) => c.type === 'image')).toHaveLength(1);
    const r = await call('finish_effect', { effectId, note: 'A short fire hit with one flash and sparks.' });
    expect(r.isError, textOf(r)).toBeFalsy();
    const head = jsonOf(r);
    expect(head).toMatchObject({ saved: true, version: before.version + 1 });
    expect(typeof head.timing).toBe('string');
    const versions = jsonOf(await call('list_effect_versions', { effectId }));
    expect(JSON.stringify(versions)).toContain('AI: A short fire hit');
  });
});
