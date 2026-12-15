import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { APIRequestContext, Page } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CreateMessageRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { AI_TOKEN } from '../playwright.config';
import { createProject, effectsDir, expect, test } from './fixtures';

// Spec 95a and 95b: keys entered in Settings stay on the server (the page sees only "set" and the last four
// characters), and pictures made over MCP show in the studio live: the brief card while the AI paints, the picture
// when it arrives, marked with the client's name and where it came from, failures inline.

const KNIGHT = join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json');
const FLARE = readFileSync(join(import.meta.dirname, '../../fixtures/flare.png')).toString('base64');
/** Another picture, so the import is not the same file as the one the painter sent. */
const FLARE_WEBP = readFileSync(join(import.meta.dirname, '../../fixtures/flare.webp')).toString('base64');
const KEY = 'e2e-fal-key-0123456789abcdefWXYZ';
const INFO = { description: 'a soft round glow, neutral colour', tags: ['glow', 'soft'] };

async function importKnight(request: APIRequestContext, name: string) {
  const projectId = await createProject(request, name);
  const res = await request.post(`/api/projects/${projectId}/effects/import`, { data: JSON.parse(readFileSync(KNIGHT, 'utf8')) });
  expect(res.status()).toBe(201);
  return { projectId, effectId: ((await res.json()) as { effect: { id: string } }).effect.id };
}

/** A stand-in MCP client over HTTP; `paints`: its sampling answers with a picture. */
async function standIn(name: string, paints: boolean) {
  const client = new Client({ name, version: '0.9' }, { capabilities: paints ? { sampling: {} } : {} });
  if (paints) {
    client.setRequestHandler(CreateMessageRequestSchema, async () => ({
      role: 'assistant' as const,
      model: `${name}-image`,
      content: { type: 'image' as const, data: FLARE, mimeType: 'image/png' },
    }));
  }
  const transport = new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3101/mcp'), {
    requestInit: { headers: { authorization: `Bearer ${AI_TOKEN}` } },
  });
  await client.connect(transport);
  return {
    client,
    call: async (tool: string, args: Record<string, unknown>) => (await client.callTool({ name: tool, arguments: args })) as CallToolResult,
    leave: async () => {
      await transport.terminateSession();
      await client.close();
    },
  };
}

async function openStudio(page: Page, projectId: string, effectId: string) {
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: 'not found' }));
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await expect(page.getByTestId('studio')).toBeVisible();
}

test('a key saved in Settings stays on the server: the page shows only that it is set and its last four characters', async ({ page }) => {
  await page.goto('/settings');
  const fal = page.getByTestId('key-fal');
  await expect(fal).toHaveAttribute('data-set', 'false');
  await expect(page.getByTestId('key-fal-state')).toHaveText('Not set');
  // the e2e run sets MCP_HTTP_TOKEN: it comes from the environment and cannot be removed here
  await expect(page.getByTestId('key-mcpToken')).toHaveAttribute('data-source', 'environment');
  await expect(page.getByTestId('key-mcpToken-state')).toContainText('MCP_HTTP_TOKEN');
  await expect(page.getByTestId('key-mcpToken-remove')).toHaveCount(0);

  const answers: string[] = [];
  page.on('response', async (r) => {
    if (r.url().includes('/api/settings/keys')) answers.push(await r.text().catch(() => ''));
  });
  await page.getByTestId('key-fal-input').fill(KEY);
  await expect(page.getByTestId('key-fal-input')).toHaveAttribute('type', 'password');
  await page.getByTestId('key-fal-save').click();
  await expect(fal).toHaveAttribute('data-set', 'true');
  await expect(page.getByTestId('key-fal-state')).toHaveText('Set, saved here · ends in WXYZ');
  await page.reload();
  await expect(page.getByTestId('key-fal-state')).toHaveText('Set, saved here · ends in WXYZ');
  await expect(page.locator('body')).not.toContainText(KEY.slice(0, 12));
  expect(answers.length).toBeGreaterThan(0);
  expect(answers.join('\n')).not.toContain(KEY);

  // a request from another site is refused, even with the header
  const refused = await page.request.put('http://127.0.0.1:3101/api/settings/keys/fal', {
    data: { value: 'another-key-000000000000' },
    headers: { 'x-fx-keys': '1', origin: 'https://elsewhere.example' },
  });
  expect(refused.status()).toBe(403);

  await page.getByTestId('key-fal-remove').click();
  await expect(fal).toHaveAttribute('data-set', 'false');
  await expect(page.getByTestId('key-fal-state')).toHaveText('Not set');
});

test('pictures made over MCP show in the studio live, marked with the client and where they came from', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'MCP pictures');
  await openStudio(page, projectId, effectId);
  const pill = page.getByTestId('mcp-pill');
  const made = page.getByTestId('made-for-effect');

  // a client whose sampling answers with pictures: found out once, said on the pill
  const painter = await standIn('Painter', true);
  try {
    await expect(pill).toHaveAttribute('data-images', 'yes', { timeout: 15_000 });
    await pill.click();
    await expect(page.getByTestId('mcp-images')).toContainText('Your AI can make images: yes');
    await page.keyboard.press('Escape');

    // the AI asks how to paint: the studio says it is painting, with the brief
    const brief = await painter.call('get_texture_brief', { kind: 'glow', subject: 'a white star', projectId, effectId });
    expect(brief.isError).toBeFalsy();
    const card = page.getByTestId('mcp-image-card').first();
    await expect(card).toContainText('Painter is making a glow texture: a white star');
    await expect(card).toContainText('Brief: Stand-in glow, 1024 x 1024, on flat black, greyscale');
    await expect(pill).toHaveText('MCP: painting a glow…');

    // make_texture: the client paints over sampling, the texture appears without a reload, marked MCP · Painter
    const r = await painter.call('make_texture', { projectId, effectId, prompt: 'a soft blue glow', kind: 'glow', fresh: true, ...INFO });
    expect(r.isError).toBeFalsy();
    await expect(page.getByTestId('mcp-image-card').filter({ hasText: 'New glow texture: a soft blue glow' })).toBeVisible();
    await expect(page.getByTestId('mcp-image-thumb').first()).toBeVisible();
    // the brief card gives way to the picture that answered it
    await expect(page.getByTestId('mcp-image-card').filter({ hasText: 'is making' })).toHaveCount(0);
    const tile = made.getByTestId('made-asset').filter({ has: page.getByTestId('made-source') });
    await expect(tile.getByTestId('made-source').first()).toHaveText('MCP · Painter');
    await expect(tile.getByTestId('made-source').first()).toHaveAttribute('title', 'made by Painter over MCP');
  } finally {
    await painter.leave();
  }

  // a client that paints with its own tool and brings the picture in: also live, also marked
  const own = await standIn('Own Tool', false);
  try {
    const r = await own.call('import_image', { projectId, effectId, base64: FLARE_WEBP, textureKind: 'smoke', ...INFO, description: 'a round smoke puff, neutral colour' });
    expect(r.isError).toBeFalsy();
    await expect(page.getByTestId('mcp-image-card').filter({ hasText: 'a round smoke puff' })).toBeVisible();
    await expect(made.getByTestId('made-source').filter({ hasText: 'MCP · Own Tool' })).toBeVisible();

    // only the AI was asked for, and it cannot paint: the failure shows inline
    const no = await own.call('make_texture', { projectId, effectId, prompt: 'a spark', imageSource: 'mcp', fresh: true, ...INFO });
    expect(no.isError).toBe(true);
    const failed = page.locator('[data-testid="mcp-image-card"][data-stage="failed"]');
    await expect(failed).toContainText('did not arrive');
    await expect(failed.getByRole('alert')).toBeVisible();
  } finally {
    await own.leave();
  }
});
