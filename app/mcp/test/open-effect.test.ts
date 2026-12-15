import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { APP_URL, jsonOf, makeEnv, repo, textOf, type TestEnv } from './helpers';

let env: TestEnv;
let mcp: Client;
const call = (name: string, args: Record<string, unknown> = {}) => mcp.callTool({ name, arguments: args }) as Promise<CallToolResult>;

beforeAll(async () => {
  env = await makeEnv();
  mcp = await env.connect();
});
afterAll(() => env.close());

describe('get_open_effect', () => {
  it('says so when the studio has nothing open', async () => {
    const r = await call('get_open_effect');
    expect(r.isError).toBeFalsy();
    expect(jsonOf(r)).toMatchObject({ open: false, effect: null });
  });

  it('answers what the studio shows, and the studio learns of the version the AI saves', async () => {
    const project = await env.tools.createProject(env.user, { name: 'Frost pack' });
    const graph = JSON.parse(await readFile(join(repo, 'effects/stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
    const { effect } = await env.tools.createEffectWithGraph(env.user, { projectId: project.id, name: 'Frost slam', note: '', graph });
    const tab = { tabId: 'tab-mcp-0001', projectId: project.id, effectId: effect.id };
    await env.tools.reportStudioTab(env.user, {
      ...tab,
      version: 1,
      selectedLayers: [{ index: 1, type: 'sprite', name: 'Ring' }],
      playhead: 0.3,
    });

    const r = await call('get_open_effect');
    const o = jsonOf(r);
    expect(o).toMatchObject({
      open: true,
      project: { id: project.id, name: 'Frost pack' },
      effect: { id: effect.id, name: 'Frost slam', latestVersion: 1 },
      version: 1,
      unsaved: false,
      selectedLayers: [{ index: 1, type: 'sprite', name: 'Ring' }],
      playhead: 0.3,
    });
    expect(textOf(r)).toContain(`${APP_URL}/p/${project.id}/e/${effect.id}`);

    // "make this layer bigger": the agent edits the selected layer; the tab's next report hears of version 2, from the AI
    const edit = await call('update_effect_layers', { effectId: o.effect.id, edits: [{ op: 'set', layer: 1, param: 'size_to', value: 2 }] });
    expect(edit.isError, textOf(edit)).toBeFalsy();
    const answer = await env.tools.reportStudioTab(env.user, { ...tab, version: 1 });
    expect(answer.latest).toMatchObject({ number: 2, madeHere: false, madeInStudio: false });
  });

  it('only sees the caller\'s own tabs', async () => {
    const other = await env.otherUser();
    const client = await env.connect(other);
    const r = (await client.callTool({ name: 'get_open_effect', arguments: {} })) as CallToolResult;
    expect(jsonOf(r).open).toBe(false);
  });

  it('effect tools point at it', async () => {
    const { tools } = await mcp.listTools();
    const by = Object.fromEntries(tools.map((t) => [t.name, t]));
    for (const name of ['get_effect', 'update_effect_layers', 'save_effect_version']) expect(by[name]!.description, name).toContain('get_open_effect');
    const effectIdField = (by.get_effect!.inputSchema.properties as Record<string, { description?: string }>).effectId!;
    expect(effectIdField.description).toContain('get_open_effect');
  });
});
