import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { APIRequestContext, Page } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { AI_TOKEN } from '../playwright.config';
import { createProject, effectsDir, expect, test } from './fixtures';

// An agent in a new chat asks the MCP server what the user has open, edits it, and the studio shows the new version.

const KNIGHT = join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json');

async function importKnight(request: APIRequestContext, name: string) {
  const projectId = await createProject(request, name);
  const res = await request.post(`/api/projects/${projectId}/effects/import`, { data: JSON.parse(readFileSync(KNIGHT, 'utf8')) });
  expect(res.status()).toBe(201);
  return { projectId, effectId: ((await res.json()) as { effect: { id: string } }).effect.id };
}

async function mcpClient() {
  const client = new Client({ name: 'e2e', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3101/mcp'), { requestInit: { headers: { authorization: `Bearer ${AI_TOKEN}` } } }),
  );
  return client;
}
const callJson = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = (await client.callTool({ name, arguments: args })) as CallToolResult;
  const text = (r.content as { type: string; text?: string }[]).find((c) => c.type === 'text')?.text ?? '';
  expect(r.isError, text).toBeFalsy();
  return JSON.parse(text.split('\n')[0]!);
};

const withoutPlayer = (page: Page) => page.route('**/player/**', (route) => route.fulfill({ status: 404, body: 'not found' }));

test('get_open_effect names the open effect and selection; a version saved over MCP opens or is offered', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'Open effect check');
  await withoutPlayer(page);
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await expect(page.getByTestId('layer-row')).toHaveCount(6);
  await page.getByTestId('layer-row').nth(1).getByRole('button', { name: /sprite/ }).first().click();

  const mcp = await mcpClient();
  await expect
    .poll(async () => (await callJson(mcp, 'get_open_effect')).selectedLayers, { timeout: 10_000 })
    .toEqual([expect.objectContaining({ index: 1, type: 'sprite' })]);
  const open = await callJson(mcp, 'get_open_effect');
  expect(open).toMatchObject({ open: true, effect: { id: effectId, latestVersion: 1 }, project: { id: projectId }, version: 1, unsaved: false });

  // "make this layer bigger": nothing is unsaved, so the studio switches to version 2 by itself
  await callJson(mcp, 'update_effect_layers', { effectId, edits: [{ op: 'set', layer: 1, param: 'size_to', value: 3.5 }] });
  await expect(page.getByTestId('version-button')).toContainText('v2', { timeout: 15_000 });
  await expect(page.getByRole('status').filter({ hasText: 'Version 2 from the AI is open' })).toBeVisible();
  await expect(page.getByTestId('param-size_to')).toHaveValue('3.5'); // layer 1 is still selected

  // with unsaved changes it is offered instead; Show it opens it and Ctrl+Z brings the changes back
  const field = page.getByTestId('param-size_to');
  await field.fill('4.25');
  await field.press('Enter');
  await expect(page.getByLabel('unsaved changes')).toBeVisible();
  await expect.poll(async () => (await callJson(mcp, 'get_open_effect')).unsaved, { timeout: 10_000 }).toBe(true);
  await callJson(mcp, 'update_effect_layers', { effectId, edits: [{ op: 'set', layer: 1, param: 'size_to', value: 5 }] });
  const bar = page.getByTestId('new-version-bar');
  await expect(bar).toContainText('New version 3 from the AI', { timeout: 15_000 });
  await expect(page.getByTestId('version-button')).toContainText('v2');
  await bar.getByRole('button', { name: 'Show it' }).click();
  await expect(page.getByTestId('version-button')).toContainText('v3');
  await expect(page.getByTestId('param-size_to')).toHaveValue('5.0');
  await expect(bar).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('param-size_to')).toHaveValue('4.25');
  await expect(page.getByLabel('unsaved changes')).toBeVisible();

  // leaving the studio: nothing is open any more
  await page.keyboard.press('Control+Shift+z');
  await expect(page.getByLabel('unsaved changes')).toHaveCount(0);
  await page.goto('/');
  // (tabs of earlier tests in the same run may still count as open: only this effect's tab must be gone)
  const shown = async () => {
    const o = await callJson(mcp, 'get_open_effect');
    return o.open ? [o.effect.id, ...o.otherTabs.map((t: { effectId: string }) => t.effectId)] : [];
  };
  await expect.poll(shown, { timeout: 10_000 }).not.toContain(effectId);
  // leave cleanly (the session ends), so the studio's MCP pill of later tests does not still list this client
  await (mcp.transport as StreamableHTTPClientTransport).terminateSession();
  await mcp.close();
});
