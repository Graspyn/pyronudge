import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { APIRequestContext } from '@playwright/test';
import { AI_TOKEN } from '../playwright.config';
import { createProject, effectsDir, expect, test } from './fixtures';

// Spec 24: what the AI made for one effect shows under the other effects of the project, read-only, and can be found.
// The AI is a request with the MCP token; the texture tools are a stand-in in this run (playwright.config.ts).

const asAi = { authorization: `Bearer ${AI_TOKEN}` };

async function effect(request: APIRequestContext, projectId: string, name: string) {
  const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
  const res = await request.post(`/api/projects/${projectId}/effects`, { data: { name, graph } });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { effect: { id: string } }).effect.id;
}

async function texture(request: APIRequestContext, projectId: string, effectId: string, data: Record<string, unknown>) {
  const res = await request.post(`/api/internal/projects/${projectId}/textures`, { data: { kind: 'strip', effectId, ...data }, headers: asAi });
  expect(res.status(), await res.text()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

test('"AI assets in this project" shows what was made for another effect, used by 2 effects, and search narrows it', async ({ page, request }) => {
  const projectId = await createProject(request, 'Reuse');
  const sword = await effect(request, projectId, 'Sword slash');
  const axe = await effect(request, projectId, 'Axe swing');
  const slash = await texture(request, projectId, sword, {
    prompt: 'one crescent slash',
    description: 'thick crescent slash, hard edge, fades at the tail',
    tags: ['slash', 'arc', 'crescent', 'hard-edge'],
  });
  await texture(request, projectId, sword, {
    prompt: 'a fire swirl',
    kind: 'glow',
    description: 'soft orange swirl of fire, rotating',
    tags: ['fire', 'swirl'],
  });
  // the sword uses the slash, and so does the axe: used by 2 effects
  for (const effectId of [sword, axe]) {
    const set = await request.post(`/api/internal/effects/${effectId}/layer-texture`, { data: { layer: 0, assetId: slash }, headers: asAi });
    expect(set.status()).toBe(201);
  }

  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto(`/p/${projectId}/e/${axe}`);
  await expect(page.getByTestId('studio')).toBeVisible();

  // what was made for this effect stays its own list; the project list is folded until it is opened
  const section = page.getByTestId('project-assets');
  await expect(section.getByTestId('project-asset')).toHaveCount(0);
  await section.getByTestId('project-assets-toggle').click();
  const tiles = section.getByTestId('project-asset');
  await expect(tiles).toHaveCount(2);

  const slashTile = tiles.filter({ hasText: 'crescent slash' });
  await expect(slashTile.getByTestId('project-asset-used-by')).toContainText('used by 2 effects');
  await expect(slashTile.getByTestId('project-asset-tags')).toHaveText('slash arc crescent hard-edge');
  // read-only: no upload, no generate, no drag; delete only where no effect uses the asset
  await expect(slashTile.getByRole('button', { name: /Delete/ })).toHaveCount(0);
  const swirlTile = tiles.filter({ hasText: 'orange swirl' });
  await expect(swirlTile.getByTestId('project-asset-used-by')).toContainText('used by 0 effects');
  await expect(swirlTile.getByRole('button', { name: /Delete/ })).toHaveCount(1);
  await expect(section.getByRole('button', { name: /generate|upload/i })).toHaveCount(0);

  // search: by a word of the description, by a tag, and nothing
  const search = section.getByTestId('project-assets-search');
  await search.fill('crescent');
  await expect(tiles).toHaveCount(1);
  await expect(tiles.first()).toContainText('crescent slash');
  await search.fill('swirl');
  await expect(tiles).toHaveCount(1);
  await expect(tiles.first()).toContainText('orange swirl');
  await search.fill('volcano');
  await expect(tiles).toHaveCount(0);
  await expect(section).toContainText('Nothing matches.');
  await search.fill('');
  await expect(tiles).toHaveCount(2);

  // deleting the unused one goes through a confirmation and leaves the used one
  await swirlTile.getByRole('button', { name: /Delete/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(tiles).toHaveCount(1);
  await expect(tiles.first()).toContainText('crescent slash');

  // the API refuses to delete a used asset and names the effects
  const refused = await request.delete(`/api/assets/${slash}`);
  expect(refused.status()).toBe(409);
  expect(((await refused.json()) as { error: { message: string } }).error.message).toContain('Axe swing');
});
