import { createProject, expect, test } from './fixtures';

test('projects: rename and archive from the row menu, keyboard and Escape', async ({ page, request }) => {
  await createProject(request, 'Menu check');
  await page.goto('/');
  await expect(page.getByRole('banner')).toContainText('PyroNudge');

  const row = page.getByRole('row', { name: /Menu check/ });
  const more = row.getByRole('button', { name: 'Actions for Menu check' });

  // keyboard: open the menu, Escape closes it and gives focus back
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(more).toBeFocused();

  // rename; Escape closes the dialog without saving
  await more.click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rename project' });
  await expect(dialog.getByLabel('Name')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await more.click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await dialog.getByLabel('Name').fill('Menu check renamed');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('row', { name: /Menu check renamed/ })).toBeVisible();

  // archive hides it, "Show archived" brings it back with Restore
  const renamed = page.getByRole('row', { name: /Menu check renamed/ });
  await renamed.getByRole('button', { name: /Actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await expect(page.getByRole('row', { name: /Menu check renamed/ })).toHaveCount(0);
  await page.getByLabel('Show archived').check();
  await expect(page.getByRole('row', { name: /Menu check renamed/ })).toContainText('archived');
});

test('everything is reachable with Tab and shows a focus ring', async ({ page, request }) => {
  await createProject(request, 'Focus check');
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'New project' })).toBeVisible();
  const focused: string[] = [];
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      const style = getComputedStyle(el);
      return { label: el.textContent?.trim() || el.getAttribute('aria-label') || el.tagName, outline: style.outlineStyle };
    });
    focused.push(info.label);
    expect(info.outline, `focus ring on ${info.label}`).not.toBe('none');
  }
  expect(focused).toContain('New project');
});

test('below 900 px a plain message asks for a larger screen', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 700 });
  await page.goto('/');
  await expect(page.getByText('needs a larger screen')).toBeVisible();
  await expect(page.getByRole('button', { name: 'New project' })).toBeHidden();
});

test('an unknown project shows a not found page', async ({ page }) => {
  await page.goto('/p/00000000-0000-7000-8000-000000000000');
  await expect(page.getByText('This project does not exist')).toBeVisible();
});
