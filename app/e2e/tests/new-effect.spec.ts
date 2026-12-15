// "New effect" in the Effects tab (spec 20): make, rename, duplicate and delete effects without an import.

import type { Page } from '@playwright/test';
import { createProject, expect, test } from './fixtures';

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function newEffect(page: Page, projectId: string, name: string, description = '') {
  await page.goto(`/p/${projectId}?tab=effects`);
  await page.getByRole('button', { name: 'New effect' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New effect' });
  await dialog.getByLabel('Name').fill(name);
  if (description) await dialog.getByLabel('Description (optional)').fill(description);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page).toHaveURL(/\/e\/[0-9a-f-]{36}$/);
}

test('the empty state offers New effect first, then Import effect graph', async ({ page, request }) => {
  const id = await createProject(request, 'Empty effects');
  await page.goto(`/p/${id}?tab=effects`);
  const buttons = page.locator('main button, [role="tabpanel"] button').filter({ hasText: /New effect|Import effect graph/ });
  await expect(buttons.first()).toHaveText(/New effect/);
  await expect(buttons.nth(1)).toHaveText(/Import effect graph/);
});

test('the dialog: defaults, disabled target, focus stays inside, Enter creates, Escape and Cancel close', async ({ page, request }) => {
  const id = await createProject(request, 'Dialog keys');
  await page.goto(`/p/${id}?tab=effects`);
  await page.getByRole('button', { name: 'New effect' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New effect' });
  const name = dialog.getByLabel('Name');
  await expect(name).toBeFocused();
  await expect(name).toHaveValue('Untitled effect');
  await expect(dialog.getByTestId('new-effect-target')).toContainText('Mobile');
  await expect(dialog).toContainText('never replaces');

  // Tab goes around inside the dialog
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    // inside the dialog, or (for one press) on the browser's own chrome: never on the page behind it
    expect(await dialog.evaluate((d) => d.contains(document.activeElement) || document.activeElement === document.body)).toBe(true);
  }

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'New effect' }).first().click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);

  await page.getByRole('button', { name: 'New effect' }).first().click();
  await expect(name).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/e\/[0-9a-f-]{36}$/);
  const list = (await (await request.get(`/api/projects/${id}/effects`)).json()) as { items: { name: string }[] };
  expect(list.items.map((e) => e.name)).toEqual(['Untitled effect']);
});

test('two new effects are both listed; opening the first leaves it unchanged', async ({ page, request }) => {
  const id = await createProject(request, 'Two effects');
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: '' }));
  await newEffect(page, id, 'First', 'a slow ring');
  await newEffect(page, id, 'Second');
  await page.goto(`/p/${id}?tab=effects`);
  await expect(page.getByRole('row', { name: /First/ })).toContainText('v1');
  await expect(page.getByRole('row', { name: /Second/ })).toContainText('v1');

  await page.getByRole('link', { name: 'First' }).click();
  await expect(page.getByTestId('version-button')).toContainText('v1');
  await expect(page.getByRole('complementary', { name: 'References' }).getByLabel('Describe the effect')).toHaveValue('a slow ring');
  const list = (await (await request.get(`/api/projects/${id}/effects`)).json()) as { items: { name: string; latestVersion: number }[] };
  expect(list.items.map((e) => [e.name, e.latestVersion]).sort()).toEqual([['First', 1], ['Second', 1]]);
});

test('duplicate, rename the copy, delete the original, reload: copy and the other effect remain; the row menu works by keys', async ({ page, request }) => {
  const id = await createProject(request, 'Row menu');
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: '' }));
  await newEffect(page, id, 'Original');
  await newEffect(page, id, 'Other');
  await page.goto(`/p/${id}?tab=effects`);

  // by keys: focus the menu button, open, move down to Duplicate, Enter
  await page.getByRole('button', { name: 'Actions for Original' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Duplicate' })).toBeFocused();
  await page.keyboard.press('Enter');
  const copyRow = page.getByRole('row', { name: /Original copy/ });
  await expect(copyRow).toContainText('v1');

  await page.getByRole('button', { name: 'Actions for Original copy' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const rename = page.getByRole('dialog', { name: 'Rename effect' });
  await rename.getByLabel('Name').fill('Renamed copy');
  await rename.getByRole('button', { name: 'Rename' }).click();
  await expect(page.getByRole('row', { name: /Renamed copy/ })).toBeVisible();

  // spec 94d: a delete happens at once and is taken back with Undo, no confirmation
  await page.getByRole('button', { name: 'Actions for Original' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.getByRole('row', { name: /Original/ })).toHaveCount(0);
  const note = page.getByTestId('toast').filter({ hasText: 'Deleted Original.' });
  await note.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('row', { name: /^Original/ })).toBeVisible();
  await page.getByRole('button', { name: 'Actions for Original' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.getByRole('row', { name: /Original/ })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('row', { name: /Renamed copy/ })).toBeVisible();
  const names = await page.locator('tbody tr td:first-child').allInnerTexts();
  expect(names.map((n) => n.trim()).sort()).toEqual(['Other', 'Renamed copy']);
});

test('the empty studio shows the empty lines without errors, and a run ends with version 2 that has layers', async ({ page, request }) => {
  const errors = watchConsole(page);
  const id = await createProject(request, 'Empty studio');
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: '' }));
  await newEffect(page, id, 'Blank');
  await expect(page.getByTestId('empty-viewport')).toHaveText(
    'No layers yet. Describe the effect on the left and press Generate effect, start from an exemplar (Exemplars, above), or add references first.',
  );
  await expect(page.getByTestId('right-panel')).toContainText('no layers');
  await expect(page.getByRole('region', { name: 'Timeline' })).toContainText('No layers yet');
  await expect(page.getByTestId('version-button')).toContainText('v1');

  const left = page.getByRole('complementary', { name: 'References' });
  await left.getByLabel('Describe the effect').fill('A blue slash that leaves ice shards');
  await left.getByRole('button', { name: 'Generate effect' }).click();
  const run = page.getByTestId('agent-run');
  await expect(run).toHaveAttribute('data-state', 'done', { timeout: 30_000 });
  await expect(page.getByTestId('version-button')).toContainText('v2');
  await expect(page.getByTestId('layer-row').first()).toBeVisible();
  await expect(page.getByTestId('empty-viewport')).toHaveCount(0);
  // the player build is stubbed away: its 404 is the only noise allowed
  expect(errors.filter((e) => !/404|player/i.test(e))).toEqual([]);
});
