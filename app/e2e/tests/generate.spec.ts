import type { ModelInfo } from '@fx/shared';
import { createProject, expect, test } from './fixtures';

// The API runs with GENERATION_STANDIN=true (see playwright.config.ts): a local provider with fixed models and prices
// that makes plain coloured pictures. The daily limit is $1.

test('pick a model from the dropdown, see the cost, generate, and find the model on the asset', async ({ page, request }) => {
  const id = await createProject(request, 'Generate check');
  // other specs of this run spend too (the effect agent's stand-in runs count their tokens): start from what is spent
  const spent = ((await (await request.get('/api/generation/budget')).json()) as { spentUsd: number }).spentUsd;
  const today = (more: number) => `Today $${(spent + more).toFixed(2)} of $1.00`;
  await page.goto(`/p/${id}?tab=library`);
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Generate' });

  // the first model is preselected and the cost line follows it
  const picker = panel.getByTestId('model-picker');
  await expect(picker).toContainText('Nano Banana');
  await expect(picker).toContainText('fal.ai · $0.0398 per image');
  await expect(panel.getByTestId('cost-line')).toHaveText('This will cost about $0.04.');
  await expect(panel.getByTestId('budget')).toHaveText(today(0));

  // the dropdown lists every model with its price
  await picker.click();
  const list = page.getByRole('listbox', { name: 'Model' });
  await expect(list.getByRole('option')).toHaveCount(4);
  await expect(list.getByRole('option', { name: /FLUX\.1 \[dev\]/ })).toContainText('$0.025 per megapixel, about $0.03');
  await expect(list.getByRole('option', { name: /schnell/ })).toContainText('under $0.01');
  await list.getByRole('option', { name: /FLUX\.1 \[dev\]/ }).click();
  await expect(list).toBeHidden();
  await expect(panel.getByTestId('cost-line')).toHaveText('This will cost about $0.03.');

  // a model above what is left of today's limit cannot be started
  await picker.click();
  await list.getByRole('option', { name: /Expensive/ }).click();
  await expect(panel.getByTestId('cost-line')).toContainText(`Only $${(1 - spent).toFixed(2)} of today's limit is left.`);
  await panel.getByLabel('Prompt').fill('A bright orange slash arc');
  await expect(panel.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled();

  // keyboard: open, move up to FLUX dev, pick it
  await picker.focus();
  await page.keyboard.press('Enter');
  await expect(list).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(picker).toContainText('FLUX.1 [dev]');

  await panel.getByRole('button', { name: 'Generate', exact: true }).click();
  const tiles = page.getByTestId('asset-tile');
  await expect(tiles).toHaveCount(1);
  await expect(tiles.first()).toHaveAttribute('data-kind', 'generated');
  const details = page.getByRole('complementary', { name: 'Asset details' });
  await expect(details.getByTestId('detail-model')).toHaveText('fal-ai/flux/dev (fal.ai)');
  await expect(details.getByTestId('detail-cost')).toHaveText('about $0.0262 (estimate)');
  await expect(panel.getByTestId('budget')).toHaveText(today(0.0262));

  // the API stored the chosen model on the asset
  const assets = (await (await request.get(`/api/projects/${id}/assets`)).json()).items as { model: string }[];
  expect(assets[0]).toMatchObject({ model: 'fal-ai/flux/dev' });

  // the last model is remembered for the next visit
  await page.reload();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.getByTestId('model-picker')).toContainText('FLUX.1 [dev]');
});

test('a video runs as a job and lands in the library', async ({ page, request }) => {
  const id = await createProject(request, 'Video check');
  await page.goto(`/p/${id}?tab=library`);
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Generate' });
  await panel.getByRole('button', { name: 'Video' }).click();
  await expect(panel.getByTestId('model-picker')).toContainText('MiniMax H3 Max Turbo');
  await expect(panel.getByTestId('cost-line')).toHaveText('This will cost about $0.09 for 5 seconds.');
  await panel.getByLabel('Seconds').fill('10');
  await expect(panel.getByTestId('cost-line')).toHaveText('This will cost about $0.18 for 10 seconds.');
  await panel.getByLabel('Prompt').fill('A fire burst on black');
  await panel.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(panel.getByTestId('job-row')).toHaveAttribute('data-state', 'done');
  await expect(page.getByTestId('asset-tile')).toHaveCount(1);
});

test('a long catalogue gets a search field and groups', async ({ page, request }) => {
  const models: ModelInfo[] = Array.from({ length: 15 }, (_, i) => ({
    id: `vendor/model-${i}`,
    provider: 'fal',
    kind: 'image',
    name: i === 7 ? 'Ember Painter' : `Model ${i}`,
    description: '',
    price: { amount: 0.01 * (i + 1), unit: 'images', currency: 'USD' },
    priceText: `$${(0.01 * (i + 1)).toFixed(2)} per image`,
    estimate: { amount: 0.01 * (i + 1), currency: 'USD' },
    licence: 'commercial',
    tags: [],
    recommended: i < 2,
  }));
  await page.route('**/api/models?kind=image', (route) => route.fulfill({ json: { kind: 'image', items: models, warnings: [] } }));
  const id = await createProject(request, 'Search check');
  await page.goto(`/p/${id}?tab=library`);
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await page.getByTestId('model-picker').click();
  const list = page.getByRole('listbox', { name: 'Model' });
  await expect(list.getByRole('group', { name: 'Recommended' }).getByRole('option')).toHaveCount(2);
  await expect(list.getByRole('group', { name: 'All models' }).getByRole('option')).toHaveCount(13);
  await page.getByRole('searchbox', { name: 'Search models' }).fill('ember');
  await expect(list.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('model-picker')).toContainText('Ember Painter');
  await expect(page.getByTestId('cost-line')).toHaveText('This will cost about $0.08.');
});
