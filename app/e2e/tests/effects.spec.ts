import { join } from 'node:path';
import { createProject, effectsDir, expect, test } from './fixtures';

test('import an effect graph, see it with version 1 and open it in the studio', async ({ page, request }) => {
  const id = await createProject(request, 'Knight effects');
  await page.goto(`/p/${id}?tab=effects`);
  await expect(page.getByRole('tab', { name: /Effects/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('No effects yet')).toBeVisible();

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import effect graph' }).click();
  await (await chooser).setFiles(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'));

  const row = page.getByRole('row', { name: /knight__melee_hit__team_blue/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText('v1');
  await expect(row).toContainText('stylized-mobile');

  await row.getByRole('link', { name: /knight__melee_hit__team_blue/ }).click();
  await expect(page).toHaveURL(new RegExp(`/p/${id}/e/[0-9a-f-]{36}$`));
  await expect(page.getByRole('navigation', { name: 'Location' })).toContainText('knight__melee_hit__team_blue');
  await expect(page.getByTestId('version-button')).toContainText('v1');
  await expect(page.getByTestId('layer-row')).toHaveCount(6);
});

test('a graph with a misspelled parameter is refused with the layer and the parameter', async ({ page, request }) => {
  const id = await createProject(request, 'Broken graph');
  await page.goto(`/p/${id}?tab=effects`);
  const { readFile } = await import('node:fs/promises');
  const g = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
  g.layers[3].fade_outt = g.layers[3].fade_out;
  delete g.layers[3].fade_out;
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import effect graph' }).click();
  await (await chooser).setFiles({ name: 'broken.fx.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(g)) });
  await expect(page.getByRole('alert')).toContainText('layer 3');
  await expect(page.getByRole('alert')).toContainText('"fade_outt"');
});
