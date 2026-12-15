import type { APIRequestContext, Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { createProject, effectsDir, expect, test } from './fixtures';

const PLAYER_BUILD = join(import.meta.dirname, '../../../engine/build/web/player.wasm');
const KNIGHT = join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json');
const LIGHTNING = join(effectsDir, 'stylized-mobile/storm_wizard__lightning_strike__lightning.fx.json');

async function importEffect(request: APIRequestContext, file: string, name: string) {
  const projectId = await createProject(request, name);
  const res = await request.post(`/api/projects/${projectId}/effects/import`, { data: JSON.parse(readFileSync(file, 'utf8')) });
  expect(res.status()).toBe(201);
  return { projectId, effectId: ((await res.json()) as { effect: { id: string } }).effect.id };
}

const withoutPlayer = (page: Page) => page.route('**/player/**', (route) => route.fulfill({ status: 404, body: 'not found' }));

test('Delete removes the selected bar and its layer; undo brings both back; the group keys act as one step', async ({
  page,
  request,
}) => {
  const { projectId, effectId } = await importEffect(request, KNIGHT, 'Timeline delete');
  await withoutPlayer(page);
  await page.goto(`/p/${projectId}/e/${effectId}`);
  const bars = page.getByTestId('bar');
  const rows = page.getByTestId('layer-row');
  await expect(rows).toHaveCount(6);
  await expect(page.getByTestId('timeline-count')).toHaveText(/^6 layers\s*1 selected$/);

  // one bar: Delete
  await bars.nth(1).click();
  await page.keyboard.press('Delete');
  await expect(bars).toHaveCount(5);
  await expect(rows).toHaveCount(5);
  await page.keyboard.press('Control+z');
  await expect(bars).toHaveCount(6);
  await expect(rows).toHaveCount(6);
  await page.keyboard.press('Control+Shift+z');
  await expect(bars).toHaveCount(5);
  await page.keyboard.press('Control+z');

  // several bars: Ctrl-click adds, Shift-click extends; Backspace deletes them in one step
  await bars.nth(0).click();
  await bars.nth(2).click({ modifiers: ['Control'] });
  await expect(page.getByTestId('timeline-count')).toHaveText(/^6 layers\s*2 selected$/);
  await page.keyboard.press('Backspace');
  await expect(rows).toHaveCount(4);
  await page.keyboard.press('Control+z');
  await expect(rows).toHaveCount(6);
  await bars.nth(1).click();
  await bars.nth(3).click({ modifiers: ['Shift'] });
  await expect(page.getByTestId('timeline-count')).toHaveText(/^6 layers\s*3 selected$/);

  // duplicate several: one step
  await bars.nth(3).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Duplicate/ }).click();
  await expect(rows).toHaveCount(9);
  await page.keyboard.press('Control+z');
  await expect(rows).toHaveCount(6);

  // hide several: hollow bars
  await bars.nth(1).click();
  await bars.nth(2).click({ modifiers: ['Control'] });
  await bars.nth(2).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Hide' }).click();
  await expect(page.locator('[data-testid="bar"][data-hidden="true"]')).toHaveCount(2);

  // the x button on a label row
  await page.getByTestId('track').nth(4).hover();
  await page.getByTestId('track').nth(4).getByTestId('track-remove').click();
  await expect(rows).toHaveCount(5);

  // keys do nothing while the cursor is in a text field
  await page.getByPlaceholder(/Filter \d+ parameters/).fill('x');
  await page.keyboard.press('Backspace');
  await expect(rows).toHaveCount(5);
});

test('dragging one of several selected bars moves all of them by the same time', async ({ page, request }) => {
  const { projectId, effectId } = await importEffect(request, LIGHTNING, 'Timeline group move');
  await withoutPlayer(page);
  await page.goto(`/p/${projectId}/e/${effectId}`);
  const bars = page.getByTestId('bar');
  const left = async (i: number) => (await bars.nth(i).boundingBox())!.x;
  // layers 2 and 5 are both lightning
  await bars.nth(2).click();
  await bars.nth(5).click({ modifiers: ['Control'] });
  const [a0, b0, c0] = [await left(2), await left(5), await left(3)];
  const box = (await bars.nth(2).boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 24, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  const [a1, b1, c1] = [await left(2), await left(5), await left(3)];
  expect(a1 - a0).toBeGreaterThan(5);
  expect(Math.abs(b1 - b0 - (a1 - a0))).toBeLessThan(1.5);
  expect(c1).toBe(c0);
  await page.keyboard.press('Control+z');
  expect(Math.abs((await left(2)) - a0)).toBeLessThan(0.5);
  expect(Math.abs((await left(5)) - b0)).toBeLessThan(0.5);
});

test('right-click menu by mouse and by keyboard', async ({ page, request }) => {
  const { projectId, effectId } = await importEffect(request, KNIGHT, 'Timeline menu');
  await withoutPlayer(page);
  await page.goto(`/p/${projectId}/e/${effectId}`);
  const bars = page.getByTestId('bar');
  const rows = page.getByTestId('layer-row');

  // mouse: right-click selects the bar and opens the menu; Escape closes
  await bars.nth(2).click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Layer actions' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveText(['Delete', 'Duplicate', 'Hide', 'Select in inspector']);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await bars.nth(2).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(rows).toHaveCount(5);
  await page.keyboard.press('Control+z');
  await expect(rows).toHaveCount(6);

  // keyboard: focus a bar, Shift+F10, arrows move, Enter picks
  await bars.nth(1).focus();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Duplicate' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(7);
  await page.keyboard.press('Control+z');

  // the menu key does the same, and Delete inside the menu does not delete a layer
  await bars.nth(1).focus();
  await page.keyboard.press('ContextMenu');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(rows).toHaveCount(6);
  await page.keyboard.press('Escape');
  await expect(bars.nth(1)).toBeFocused();

  // "Select in inspector"
  await bars.nth(4).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Select in inspector' }).click();
  await expect(page.getByTestId('timeline-count')).toHaveText(/^6 layers\s*1 selected$/);
});

test.describe('with the real player build', () => {
  test.skip(!existsSync(PLAYER_BUILD), 'needs engine/build/web (engine/tools/export_web.sh)');
  test.setTimeout(180_000);

  test('deleting a lightning bar changes the held frame; undo brings it back; save and reload keep the saved state', async ({
    page,
    request,
  }) => {
    const { projectId, effectId } = await importEffect(request, LIGHTNING, 'Timeline lightning');
    await page.goto(`/p/${projectId}/e/${effectId}`);
    const frame = async () => {
      await page.evaluate(() => {
        const w = (document.querySelector('[data-testid="player-frame"]') as HTMLIFrameElement).contentWindow as Window & {
          fxPlayer: { seek(t: number): void };
        };
        w.fxPlayer.seek(0.3);
      });
      await page.waitForTimeout(1500);
      return sharp(await page.getByTestId('player-frame').screenshot()).removeAlpha().raw().toBuffer();
    };
    const diff = (a: Buffer, b: Buffer) => {
      let n = 0;
      for (let i = 0; i < Math.min(a.length, b.length); i += 3)
        if (Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!) > 60) n++;
      return n;
    };
    await expect(page.getByTestId('bar')).toHaveCount(19);
    // the player takes a while to download and start; seek() exists only after that
    await page.waitForFunction(
      () => {
        const w = (document.querySelector('[data-testid="player-frame"]') as HTMLIFrameElement | null)?.contentWindow as
          | (Window & { fxPlayer?: { ready?: boolean; loads?: number } })
          | undefined;
        return w?.fxPlayer?.ready === true && (w.fxPlayer.loads ?? 0) >= 1;
      },
      undefined,
      { timeout: 120_000 },
    );
    const before = await frame();
    // the lightning layers: 2, 5 and 15 (0-based); delete all three
    await page.getByTestId('bar').nth(2).click();
    await page.getByTestId('bar').nth(5).click({ modifiers: ['Control'] });
    await page.getByTestId('bar').nth(15).click({ modifiers: ['Control'] });
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('bar')).toHaveCount(16);
    await expect(page.getByTestId('layer-row')).toHaveCount(16);
    const without = await frame();
    expect(diff(before, without)).toBeGreaterThan(300);
    await page.keyboard.press('Control+z');
    await expect(page.getByTestId('bar')).toHaveCount(19);
    await expect(page.getByTestId('layer-row')).toHaveCount(19);
    expect(diff(before, await frame())).toBeLessThan(diff(before, without));

    await page.getByTestId('bar').nth(2).click();
    await page.getByTestId('bar').nth(5).click({ modifiers: ['Control'] });
    await page.getByTestId('bar').nth(15).click({ modifiers: ['Control'] });
    await page.keyboard.press('Delete');
    await expect(page.getByTestId('layer-row')).toHaveCount(16);
    await page.keyboard.press('Control+s');
    await page.getByRole('dialog', { name: /Save version/ }).getByRole('button', { name: 'Save' }).click();
    await expect(page.getByLabel('unsaved changes')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('layer-row')).toHaveCount(16);
    await expect(page.getByTestId('bar')).toHaveCount(16);
  });
});
