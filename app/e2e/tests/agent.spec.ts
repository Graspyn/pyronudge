// The effect agent in the studio (spec 14). This run uses the scripted stand-in model and renderer
// (AGENT_STANDIN in playwright.config.ts): no key, no network, no cost. The real model is not exercised here.

import type { APIRequestContext, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createProject, effectsDir, expect, test } from './fixtures';

const KNIGHT = join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json');

async function importKnight(request: APIRequestContext, name: string): Promise<{ projectId: string; effectId: string }> {
  const projectId = await createProject(request, name);
  const res = await request.post(`/api/projects/${projectId}/effects/import`, { data: JSON.parse(readFileSync(KNIGHT, 'utf8')) });
  expect(res.status()).toBe(201);
  return { projectId, effectId: ((await res.json()) as { effect: { id: string } }).effect.id };
}

async function openStudio(page: Page, projectId: string, effectId: string) {
  // the editor is under test, not the preview: no player build
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await expect(page.getByTestId('studio')).toBeVisible();
  await expect(page.getByTestId('version-button')).toContainText('v1');
}

async function generate(page: Page) {
  const left = page.getByRole('complementary', { name: 'References' });
  await left.getByLabel('Describe the effect').fill('A blue slash that leaves ice shards');
  await left.getByRole('button', { name: 'Generate effect' }).click();
}

test('Generate effect starts a run; its steps arrive; Cancel stops it and leaves the versions as they were', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'Agent cancel');
  await openStudio(page, projectId, effectId);
  await generate(page);

  const run = page.getByTestId('agent-run');
  await expect(run).toHaveAttribute('data-state', 'running');
  await expect(run).toContainText('Agent working');
  await expect(page.getByRole('complementary', { name: 'References' }).getByRole('button', { name: 'Working…' })).toBeDisabled();
  await expect(run.getByTestId('agent-steps').locator('li').first()).toBeVisible();
  await expect(run.getByTestId('agent-cost')).toContainText('of $');

  await run.getByRole('button', { name: 'Cancel' }).click();
  await expect(run).toHaveAttribute('data-state', 'cancelled');
  await expect(run).toContainText('The saved versions are as they were.');
  await expect(page.getByTestId('version-button')).toContainText('v1');
  const versions = (await (await request.get(`/api/effects/${effectId}/versions`)).json()) as { items: unknown[] };
  expect(versions.items).toHaveLength(1);
  const runs = (await (await request.get(`/api/effects/${effectId}/runs`)).json()) as { items: { state: string }[] };
  expect(runs.items[0]?.state).toBe('cancelled');

  await run.getByRole('button', { name: "Close the agent's report" }).click();
  await expect(run).toHaveCount(0);
});

test('a run that finishes saves a new version and shows its note', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'Agent finish');
  await openStudio(page, projectId, effectId);
  await generate(page);

  const run = page.getByTestId('agent-run');
  await expect(run).toHaveAttribute('data-state', 'done', { timeout: 30_000 });
  await expect(run.getByTestId('agent-steps')).toContainText('Rendering');
  await expect(run.getByTestId('agent-steps')).toContainText('Saving the effect');
  await expect(run.getByTestId('agent-note')).toContainText('Version 2.');
  await expect(run.getByTestId('agent-note')).toContainText('stand-in model');
  await expect(page.getByTestId('version-button')).toContainText('v2');

  const latest = (await (await request.get(`/api/effects/${effectId}/versions/latest`)).json()) as { number: number; note: string };
  expect(latest.number).toBe(2);
  expect(latest.note).toMatch(/^Effect agent: /);
  // what is open is the saved version: nothing unsaved
  await expect(page.getByLabel('unsaved changes')).toHaveCount(0);
});

test('the change prompt starts the agent with the sentence and saves the next version', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'Agent change');
  await openStudio(page, projectId, effectId);

  const apply = page.getByRole('button', { name: 'Apply' });
  await expect(apply).toBeDisabled();
  await page.getByLabel('Change').fill('Let the first layer start at once');
  await expect(apply).toBeEnabled();
  await apply.click();

  const run = page.getByTestId('agent-run');
  await expect(run).toContainText('Let the first layer start at once');
  await expect(page.getByLabel('Change')).toHaveValue('');
  await expect(run).toHaveAttribute('data-state', 'done', { timeout: 30_000 });
  await expect(page.getByTestId('version-button')).toContainText('v2');
  const runs = (await (await request.get(`/api/effects/${effectId}/runs`)).json()) as { items: { task: string | null; version: number | null }[] };
  expect(runs.items[0]).toMatchObject({ task: 'Let the first layer start at once', version: 2 });
});
