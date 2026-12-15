import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { APIRequestContext, Page } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { AI_TOKEN } from '../playwright.config';
import { createProject, effectsDir, expect, test } from './fixtures';

// Spec 94a: the studio sees the MCP client live (the pill), the AI box switches to it, and a request typed in the
// studio comes back as a version made over MCP. The client here is a stand-in: the MCP SDK's own client over HTTP.

const KNIGHT = join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json');

async function importKnight(request: APIRequestContext, name: string) {
  const projectId = await createProject(request, name);
  const res = await request.post(`/api/projects/${projectId}/effects/import`, { data: JSON.parse(readFileSync(KNIGHT, 'utf8')) });
  expect(res.status()).toBe(201);
  return { projectId, effectId: ((await res.json()) as { effect: { id: string } }).effect.id };
}

async function standIn(name: string) {
  const client = new Client({ name, version: '0.9' });
  const transport = new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3101/mcp'), {
    requestInit: { headers: { authorization: `Bearer ${AI_TOKEN}` } },
  });
  await client.connect(transport);
  /** Leaves as a client that quits cleanly does: the session ends, the pill sees it at once. */
  const leave = async () => {
    await transport.terminateSession();
    await client.close();
  };
  return { client, leave };
}

const callJson = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
  const text = (r.content as { type: string; text?: string }[]).find((c) => c.type === 'text')?.text ?? '';
  expect(r.isError, text).toBeFalsy();
  return JSON.parse(text.split('\n')[0]!);
};

async function openStudio(page: Page, projectId: string, effectId: string) {
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: 'not found' }));
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await expect(page.getByTestId('studio')).toBeVisible();
  await expect(page.getByTestId('version-button')).toContainText('v1');
}

test('the pill follows the client live and the AI box switches to MCP while one is connected', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'MCP pill');
  await openStudio(page, projectId, effectId);
  const pill = page.getByTestId('mcp-pill');
  const mode = page.getByTestId('ai-mode');

  // nothing connected: not set up, the box talks to the in-app AI, the panel opens on the setup steps
  await expect(pill).toHaveAttribute('data-state', 'not_set_up');
  await expect(pill).toHaveText(/^MCP: not (set up|connected)$/);
  await expect(mode).toHaveAttribute('data-mode', 'app');
  await pill.click();
  const panel = page.getByTestId('mcp-panel');
  await expect(panel.getByTestId('mcp-setup')).toHaveAttribute('open', '');
  await expect(panel.getByTestId('mcp-setup')).toContainText('claude mcp add pyronudge -- npm run mcp --silent --prefix');
  await panel.getByRole('button', { name: 'Claude Desktop' }).click();
  await expect(panel.getByTestId('mcp-setup')).toContainText('"mcpServers"');
  await panel.getByTestId('mcp-test').click();
  await expect(panel.getByTestId('mcp-test-result')).toContainText('No MCP client is connected');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);

  // a client connects: the pill turns to it without a reload, and the box switches to MCP
  const mcp = await standIn('Stand-in Client');
  try {
    await expect(pill).toHaveAttribute('data-state', 'connected', { timeout: 10_000 });
    await expect(pill).toHaveText('MCP: connected (Stand-in Client)');
    await expect(mode).toHaveAttribute('data-mode', 'mcp');
    await expect(page.getByLabel('Change')).toHaveAttribute('placeholder', /Tell Stand-in Client what to change/);
    await expect(page.getByTestId('ai-submit')).toHaveText('Send');

    // Test connection: a ping round trip to the client over its open event stream
    await pill.click();
    await expect(panel.getByTestId('mcp-clients')).toContainText('Stand-in Client');
    await panel.getByTestId('mcp-test').click();
    await expect(panel.getByTestId('mcp-test-result')).toContainText(/Stand-in Client is connected \(\d+ ms round trip\)/);
    await page.keyboard.press('Escape');

    // a tool call on this effect: working on this effect, with the tool in words
    await callJson(mcp.client, 'get_effect', { effectId });
    await expect(pill).toHaveAttribute('data-state', 'working', { timeout: 10_000 });
    await expect(pill).toContainText('MCP: working on this effect');

    // the choice is the user's and is kept for the project
    await mode.getByRole('button', { name: 'In-app AI' }).click();
    await expect(mode).toHaveAttribute('data-mode', 'app');
    await expect(page.getByTestId('ai-submit')).toHaveText('Apply');
    await page.reload();
    await expect(page.getByTestId('mcp-pill')).toHaveAttribute('data-state', 'working');
    await expect(mode).toHaveAttribute('data-mode', 'app');
    await mode.getByRole('button', { name: 'MCP' }).click();
    await expect(mode).toHaveAttribute('data-mode', 'mcp');
  } finally {
    await mcp.leave();
  }
  // the client leaves: the pill says so at once; the box keeps the user's choice (requests wait for a client)
  await expect(pill).toHaveAttribute('data-state', 'not_set_up', { timeout: 10_000 });
  await expect(pill).toHaveText('MCP: not connected');
  await expect(mode).toHaveAttribute('data-mode', 'mcp');
});

test('idle shows how long the client has been quiet', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'MCP idle');
  const connectedAt = new Date(Date.now() - 20 * 60_000).toISOString();
  const client = {
    id: 'idle-1',
    name: 'Quiet Client',
    version: '1',
    transport: 'http',
    sampling: 'none',
    connectedAt,
    lastCallAt: connectedAt,
    lastTool: 'render_clip',
    effectId,
    reachable: true,
  };
  // an idle status (it takes five quiet minutes for real; the states over time have their own unit test)
  await page.route('**/api/mcp/status', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        state: 'idle',
        primary: client,
        clients: [client],
        lastSeenAt: null,
        quietMs: 7 * 60_000,
        sampling: 'none',
        setup: { appDir: '/app', httpUrl: null, localLink: true },
      }),
    }),
  );
  await page.route('**/api/mcp/stream', (route) => route.abort());
  await openStudio(page, projectId, effectId);
  const pill = page.getByTestId('mcp-pill');
  await expect(pill).toHaveAttribute('data-state', 'idle');
  await expect(pill).toHaveText('MCP: idle 7 min');
  await expect(pill).toHaveAttribute('title', /Quiet Client/);
  await pill.click();
  await expect(page.getByTestId('mcp-clients')).toContainText('Last: render clip on this effect');
});

test('a request typed in the studio is taken by the MCP client and comes back as its version, with Undo', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'MCP request');
  await openStudio(page, projectId, effectId);
  const mcp = await standIn('Stand-in Client');
  try {
    const mode = page.getByTestId('ai-mode');
    await expect(mode).toHaveAttribute('data-mode', 'mcp', { timeout: 10_000 });

    // the user sends it: queued, with the hint how the client picks it up
    await page.getByLabel('Change').fill('make the second layer bigger');
    await page.getByTestId('ai-submit').click();
    const row = page.getByTestId('studio-request');
    await expect(row).toHaveAttribute('data-state', 'queued');
    await expect(row.getByTestId('request-hint')).toContainText('Sent to your Claude. Say "go" there');
    await expect(page.getByLabel('Change')).toHaveValue('');

    // the client reads it (get_open_effect lists it, get_studio_requests takes it)
    await expect.poll(async () => (await callJson(mcp.client, 'get_open_effect')).effect?.id, { timeout: 10_000 }).toBe(effectId);
    const open = await callJson(mcp.client, 'get_open_effect');
    expect(open.requests).toEqual([expect.objectContaining({ text: 'make the second layer bigger', baseVersion: 1 })]);
    const taken = await callJson(mcp.client, 'get_studio_requests', { effectId });
    expect(taken.requests).toHaveLength(1);
    const requestId = taken.requests[0].id as string;
    await expect(row).toHaveAttribute('data-state', 'picked_up', { timeout: 10_000 });
    await expect(row).toContainText('Stand-in Client');

    // its tool calls stream in as steps
    await callJson(mcp.client, 'update_effect_layers', { effectId, edits: [{ op: 'set', layer: 1, param: 'size_to', value: 3.5 }] });
    await expect(row).toHaveAttribute('data-state', 'working', { timeout: 10_000 });
    await expect(row).toContainText('Changed layers');

    // done: version 2 opens by itself (nothing unsaved), with its note, Undo and the MCP badge
    await callJson(mcp.client, 'update_studio_request', { requestId, state: 'done', note: 'The second layer is bigger.' });
    await expect(row).toHaveAttribute('data-state', 'done', { timeout: 10_000 });
    await expect(row.getByTestId('request-note')).toContainText('Version 2. The second layer is bigger.');
    await expect(page.getByTestId('version-button')).toContainText('v2', { timeout: 15_000 });
    const versions = (await (await request.get(`/api/effects/${effectId}/versions`)).json()) as { items: { number: number; via?: string }[] };
    expect(versions.items.find((v) => v.number === 2)?.via).toBe('mcp');
    await page.getByTestId('version-button').click();
    await expect(page.getByTestId('version-mcp')).toHaveCount(1);
    await page.keyboard.press('Escape');

    // Undo saves the version it started from as a new one
    await row.getByTestId('request-undo').click();
    await expect(page.getByTestId('version-button')).toContainText('v3', { timeout: 15_000 });
    const v3 = (await (await request.get(`/api/effects/${effectId}/versions/3`)).json()) as { graph: { layers: { params?: Record<string, unknown> }[] } };
    const v1 = (await (await request.get(`/api/effects/${effectId}/versions/1`)).json()) as { graph: { layers: { params?: Record<string, unknown> }[] } };
    expect(v3.graph.layers[1]).toEqual(v1.graph.layers[1]);
  } finally {
    await mcp.leave();
  }
});

test('a request can be cancelled from the studio while it waits', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'MCP cancel');
  await openStudio(page, projectId, effectId);
  // no client: MCP is chosen by hand, the request waits until one connects
  await page.getByTestId('ai-mode').getByRole('button', { name: 'MCP' }).click();
  await page.getByLabel('Change').fill('more sparks at the base');
  await page.getByTestId('ai-submit').click();
  const row = page.getByTestId('studio-request');
  await expect(row).toHaveAttribute('data-state', 'queued');
  await expect(row.getByTestId('request-hint')).toContainText('No MCP client is connected');
  await row.getByRole('button', { name: 'Cancel' }).click();
  await expect(row).toHaveAttribute('data-state', 'cancelled');
  await expect(row.getByTestId('request-state')).toHaveText('Cancelled');
  const list = (await (await request.get(`/api/effects/${effectId}/requests`)).json()) as { items: { state: string }[] };
  expect(list.items[0]?.state).toBe('cancelled');
});
