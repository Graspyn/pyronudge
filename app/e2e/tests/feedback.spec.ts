import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { APIRequestContext, Page } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { AI_TOKEN } from '../playwright.config';
import { createProject, effectsDir, expect, test } from './fixtures';

// Spec 97a: the user clicks a layer, leaves feedback with chips and a sentence (undone and redone like any edit), and
// sends it to the AI as a studio request aimed at that layer. The MCP client here is a stand-in: the SDK's own client.

const KNIGHT = join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json');

async function importKnight(request: APIRequestContext, name: string) {
  const projectId = await createProject(request, name);
  const res = await request.post(`/api/projects/${projectId}/effects/import`, { data: JSON.parse(readFileSync(KNIGHT, 'utf8')) });
  expect(res.status()).toBe(201);
  return { projectId, effectId: ((await res.json()) as { effect: { id: string } }).effect.id };
}

async function openStudio(page: Page, projectId: string, effectId: string) {
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: 'not found' }));
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await expect(page.getByTestId('studio')).toBeVisible();
  await expect(page.getByTestId('version-button')).toContainText('v1');
}

test('feedback on a layer: chips and a sentence, undo and redo, sent to the MCP client aimed at that layer', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'Layer feedback');
  await openStudio(page, projectId, effectId);
  const client = new Client({ name: 'Stand-in Client', version: '0.9' });
  const transport = new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3101/mcp'), {
    requestInit: { headers: { authorization: `Bearer ${AI_TOKEN}` } },
  });
  await client.connect(transport);
  try {
    await expect(page.getByTestId('ai-mode')).toHaveAttribute('data-mode', 'mcp', { timeout: 10_000 });
    const send = page.getByTestId('feedback-send');
    await expect(send).toBeDisabled();

    // the sparks layer (the fifth): its feedback chips in the inspector
    const sparks = page.getByTestId('layer-row').nth(4);
    await sparks.getByRole('button', { name: /^sparks/ }).click();
    await page.getByTestId('layer-feedback-toggle').click();
    const chips = page.getByTestId('layer-feedback');
    await chips.getByRole('button', { name: 'Too small' }).click();
    await chips.getByRole('button', { name: 'Too slow' }).click();
    await chips.getByLabel(/What else about layer 5/).fill('they get lost behind the flash');
    await chips.getByLabel(/What else about layer 5/).blur();
    await expect(chips.getByRole('button', { name: 'Too small' })).toHaveAttribute('aria-pressed', 'true');
    await expect(sparks.getByTestId('layer-feedback-mark')).toBeVisible();
    await expect(page.getByTestId('feedback-summary')).toHaveText('layer 5 (sparks · spark_ck): too small, too slow + a note');
    // drafts are not unsaved changes of the effect
    await expect(page.getByLabel('unsaved changes')).toHaveCount(0);

    // Ctrl+Z takes back the sentence, then a chip; Ctrl+Y brings them back
    await page.getByTestId('studio').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+z');
    await expect(chips.getByLabel(/What else about layer 5/)).toHaveValue('');
    await page.keyboard.press('Control+z');
    await expect(chips.getByRole('button', { name: 'Too slow' })).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('Control+y');
    await page.keyboard.press('Control+y');
    await expect(chips.getByLabel(/What else about layer 5/)).toHaveValue('they get lost behind the flash');
    await expect(chips.getByRole('button', { name: 'Too slow' })).toHaveAttribute('aria-pressed', 'true');

    // and one on the whole effect
    await page.getByTestId('effect-feedback-toggle').click();
    await page.getByTestId('effect-feedback').getByRole('button', { name: 'Too busy' }).click();
    await expect(page.getByTestId('feedback-summary')).toHaveText('the whole effect: too busy · layer 5 (sparks · spark_ck): too small, too slow + a note');

    // sent: one request with the notes, the drafts are cleared
    await expect(send).toHaveText('Send feedback');
    await send.click();
    const row = page.getByTestId('studio-request');
    await expect(row).toHaveAttribute('data-state', 'queued');
    await expect(row).toContainText('Feedback on layer 5 (sparks · spark_ck): too small, too slow.');
    await expect(sparks.getByTestId('layer-feedback-mark')).toHaveCount(0);
    await expect(send).toBeDisabled();

    // the MCP client gets the notes aimed at the layer (index from 0) with the request
    const r = (await client.callTool({ name: 'get_studio_requests', arguments: { effectId } })) as CallToolResult;
    const text = (r.content as { type: string; text?: string }[]).find((c) => c.type === 'text')!.text!;
    const taken = JSON.parse(text.split('\n')[0]!) as { requests: { text: string; feedback?: { notes: unknown[]; hints: string[] } }[] };
    expect(taken.requests).toHaveLength(1);
    expect(taken.requests[0]!.text).toContain('The user says: "they get lost behind the flash"');
    expect(taken.requests[0]!.feedback?.notes).toEqual([
      { target: { scope: 'effect' }, chips: ['too_busy'], text: '' },
      { target: { scope: 'layer', index: 4, type: 'sparks', name: 'sparks · spark_ck' }, chips: ['too_small', 'too_slow'], text: 'they get lost behind the flash' },
    ]);
  } finally {
    await transport.terminateSession();
    await client.close();
  }
});

test('praise ("great", nothing to fix) is noted without asking the AI', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'Layer praise');
  await openStudio(page, projectId, effectId);
  await page.getByTestId('layer-row').nth(5).getByRole('button', { name: /^hitflash/ }).click();
  await page.getByTestId('layer-feedback-toggle').click();
  await page.getByTestId('layer-feedback').getByRole('button', { name: 'Great' }).click();
  const send = page.getByTestId('feedback-send');
  await expect(send).toHaveText('Save praise');
  await send.click();
  await expect(page.getByRole('status').filter({ hasText: 'noted as great' })).toBeVisible();
  await expect(page.getByTestId('studio-request')).toHaveCount(0);
  await expect(send).toBeDisabled();
});
