import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AI_TOKEN } from '../playwright.config';
import { createProject, effectsDir, expect, test } from './fixtures';

// Spec 10c: a flipbook the AI rendered in 3D shows under "Made for this effect" like a painted one, labelled 3D render
// with its kind and seed. The pipeline is a stand-in in this run (playwright.config.ts).

const asAi = { authorization: `Bearer ${AI_TOKEN}` };

test('"Made for this effect" shows a 3D render with its kind and seed, playing, and no bake button', async ({ page, request }) => {
  const projectId = await createProject(request, 'Rendered flipbook');
  const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
  const effectId = ((await (await request.post(`/api/projects/${projectId}/effects/import`, { data: graph })).json()) as { effect: { id: string } })
    .effect.id;
  const kinds = await request.get('/api/internal/flipbook-kinds', { headers: asAi });
  expect(((await kinds.json()) as { available: boolean }).available).toBe(true);
  const fb = await request.post(`/api/internal/projects/${projectId}/flipbooks`, {
    data: { source: 'render3d', kind: 'dust', seed: 7, effectId, description: 'low wide dust cloud, neutral grey', tags: ['dust', 'cloud'] },
    headers: asAi,
  });
  expect(fb.status()).toBe(201);
  const asset = (await fb.json()) as { id: string; texture: string; costAmount: number };
  expect(asset).toMatchObject({ texture: `asset:${asset.id}`, costAmount: 0 });

  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await expect(page.getByTestId('studio')).toBeVisible();
  const made = page.getByTestId('made-for-effect');
  const tile = made.getByTestId('made-asset').filter({ hasText: 'dust-3d-seed7.png' });
  await expect(tile).toHaveAttribute('data-kind', 'flipbook');
  await expect(tile).toContainText('3D render');
  await expect(tile.getByTestId('made-render3d')).toHaveText('dust · seed 7');
  await expect(tile.getByTestId('made-render3d')).toHaveClass(/mono/);
  await expect.poll(() => tile.getByTestId('made-flipbook-playing').evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: /bake/i })).toHaveCount(0);
});
