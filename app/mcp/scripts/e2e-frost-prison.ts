// End-to-end run through MCP, the way an outside agent works: starts the stdio server as a child process with a
// fresh data folder, creates a project, reads the catalogue, composes "frost prison" with the real engine, changes
// the size of one layer with update_effect_layers and reads the effect back.
//
//   GODOT_PATH=/path/to/godot npm run e2e -w @fx/mcp

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

if (!process.env.GODOT_PATH) {
  console.error('Set GODOT_PATH to a Godot 4.7 program.');
  process.exit(2);
}

const text = (r: unknown) => ((r as CallToolResult).content.find((c) => c.type === 'text') as { text: string }).text;
const first = (r: unknown) => JSON.parse(text(r).split('\n')[0]!);
const short = (s: string, n = 300) => (s.length > n ? `${s.slice(0, n)}… (${s.length} characters)` : s);

const dir = await mkdtemp(join(tmpdir(), 'fx-mcp-e2e-'));
const client = new Client({ name: 'e2e', version: '1' });
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', join(import.meta.dirname, '../src/stdio.ts')],
    env: { ...(process.env as Record<string, string>), DATA_DIR: dir },
    stderr: 'inherit',
  }),
);

async function step(name: string, args: Record<string, unknown> = {}) {
  const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
  console.log(`\n> ${name} ${JSON.stringify(args)}`);
  console.log(short(text(r)));
  if (r.isError) throw new Error(`${name} failed`);
  return r;
}

try {
  const { tools } = await client.listTools();
  console.log(`${tools.length} tools: ${tools.map((t) => t.name).join(', ')}`);

  const project = first(await step('create_project', { name: 'MCP end-to-end' }));
  const cat = first(await step('get_effect_catalogue'));
  if (!('hero_frost_prison' in cat.archetypes)) throw new Error('hero_frost_prison is not in the catalogue');

  const made = first(
    await step('compose_effect', {
      projectId: project.id,
      name: 'Frost prison',
      archetype: 'hero_frost_prison',
      element: 'frost',
      weight: 1,
      power: 3,
      weapon: 'magic',
      size: 1,
      seed: 1,
    }),
  );

  const before = first(await step('get_effect', { effectId: made.effectId }));
  const layer = before.graph.layers.findIndex((l: Record<string, unknown>) => typeof l.size_to === 'number');
  const oldSize = before.graph.layers[layer].size_to as number;
  const newSize = Math.round(oldSize * 1.5 * 100) / 100;

  await step('update_effect_layers', {
    effectId: made.effectId,
    edits: [{ op: 'set', layer, param: 'size_to', value: newSize }],
  });

  const after = first(await step('get_effect', { effectId: made.effectId }));
  const now = after.graph.layers[layer].size_to;
  console.log(`\nversion ${before.version} -> ${after.version}; layer ${layer} (${after.graph.layers[layer].type}) size_to ${oldSize} -> ${now}`);
  if (after.version !== 2 || now !== newSize) throw new Error('the change did not arrive');
  console.log('OK');
} finally {
  await client.close();
  await rm(dir, { recursive: true, force: true });
}
