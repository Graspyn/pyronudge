import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { createProject, effectsDir, expect, fixturesDir, test } from './fixtures';

// Spec 21: scroll bars, the left panel without sideways scrolling, and the model popover.

const LONG = 'a-very-long-reference-picture-name-for-the-slash-effect-final-version-12.png';

async function upload(request: APIRequestContext, projectId: string, name: string, file: string, mimeType: string, kind?: string) {
  const res = await request.post(`/api/projects/${projectId}/assets${kind ? `?kind=${kind}` : ''}`, {
    multipart: { file: { name, mimeType, buffer: await readFile(join(fixturesDir, file)) } },
  });
  expect(res.status()).toBe(201);
}

/** Open a folded section (the panel remembers what was folded). */
async function unfold(left: Locator, name: RegExp) {
  const head = left.getByRole('button', { name });
  if ((await head.getAttribute('aria-expanded')) === 'false') await head.click();
}

/** A studio with long file names in every section of the References panel (the player is not built in every run). */
async function openFullStudio(page: Page, request: APIRequestContext) {
  const projectId = await createProject(request, 'Studio polish');
  await upload(request, projectId, LONG, 'flare.png', 'image/png');
  await upload(request, projectId, 'keyframe-with-a-long-name-that-does-not-fit-at-all.webp', 'flare.webp', 'image/webp', 'keyframe');
  await upload(request, projectId, 'video-clip-with-a-long-name-that-does-not-fit-at-all.webm', 'clip.webm', 'video/webm');
  const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
  const res = await request.post(`/api/projects/${projectId}/effects/import`, { data: graph });
  const effectId = ((await res.json()) as { effect: { id: string } }).effect.id;
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto(`/p/${projectId}/e/${effectId}`);
  const left = page.getByTestId('left-panel');
  await expect(left).toBeVisible();
  const pictures = left.locator('[data-section="pictures"]');
  await pictures.getByRole('button', { name: 'Add from library' }).click();
  await pictures.getByTestId('library-pick').filter({ hasText: 'long-reference' }).click();
  await unfold(left, /^Keyframes/);
  const keys = left.locator('[data-section="keyframes"]');
  await keys.getByRole('button', { name: 'Add the first keyframe' }).click();
  await keys.getByTestId('library-pick').first().click();
  await unfold(left, /^Video/);
  const video = left.locator('[data-section="video"]');
  await video.getByRole('button', { name: 'Add from library' }).click();
  await video.getByTestId('library-pick').first().click();
  await expect(video.getByTestId('video-ref')).toHaveCount(1);
  await unfold(left, /^Generate image/);
  return left;
}

/** Drag the left panel's edge to a width. */
async function setLeftWidth(page: Page, left: Locator, width: number) {
  const edge = (await page.getByTestId('edge-left').boundingBox())!;
  const now = (await left.boundingBox())!.width;
  await page.mouse.move(edge.x + 2, edge.y + 300);
  await page.mouse.down();
  await page.mouse.move(edge.x + 2 + (width - now) / 2, edge.y + 300);
  await page.mouse.move(edge.x + 2 + (width - now), edge.y + 300);
  await page.mouse.up();
  await expect.poll(async () => Math.round((await left.boundingBox())!.width)).toBe(width);
}

/** Children that stick out of the panel on the right, for a readable failure message. */
async function overflowing(left: Locator) {
  return left.evaluate((panel) => {
    const box = panel.getBoundingClientRect();
    const out: string[] = [];
    for (const el of panel.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.right > box.right + 0.5) out.push(`${el.tagName.toLowerCase()}.${String(el.className)} +${Math.round(r.right - box.right)}px`);
    }
    return out;
  });
}

for (const size of [
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
]) {
  test.describe(`at ${size.width} x ${size.height}`, () => {
    test.use({ viewport: size });

    test('the left panel never scrolls sideways, at minimum, default and maximum width', async ({ page, request }) => {
      const left = await openFullStudio(page, request);
      for (const width of [280, 220, 480]) {
        await setLeftWidth(page, left, width);
        // every scrolling box inside the panel, and the panel itself
        const sideways = await left.evaluate((panel) =>
          [panel, ...panel.querySelectorAll('*')]
            .filter((el) => {
              const ox = getComputedStyle(el).overflowX;
              // boxes that can scroll sideways (a cut-off line with an ellipsis is "hidden", not scrollable)
              return (el === panel || ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 1;
            })
            .map((el) => `${el.tagName.toLowerCase()}.${String(el.className)}`),
        );
        expect(sideways, `${width} px wide: boxes that scroll sideways`).toEqual([]);
        expect(await overflowing(left), `${width} px wide: children outside the panel`).toEqual([]);
      }
    });
  });
}

test.describe('model picker popover', () => {
  test('floats above the panel, stays in the window, and works by keyboard', async ({ page, request }) => {
    for (const size of [
      { width: 1280, height: 800 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(size);
      const left = await openFullStudio(page, request);
      await setLeftWidth(page, left, 220);
      const picker = left.getByTestId('model-picker');
      await picker.scrollIntoViewIfNeeded();
      const boxes = async () =>
        page.evaluate(() =>
          [...document.querySelectorAll('[data-testid="left-panel"], [data-testid="left-panel"] *, [data-testid="right-panel"] *, [data-testid="viewport"]')].map((el) => {
            const r = el.getBoundingClientRect();
            return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)].join(',');
          }),
        );
      const before = await boxes();
      await picker.click();
      const pop = page.getByTestId('model-popover');
      await expect(pop).toBeVisible();
      await expect(page.getByRole('searchbox', { name: 'Search models' })).toBeFocused();
      // nothing else moved
      expect(await boxes()).toEqual(before);
      // the popover is inside the window and 360 px wide
      const box = (await pop.boundingBox())!;
      expect(Math.round(box.width)).toBe(360);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width);
      expect(box.y + box.height).toBeLessThanOrEqual(size.height);
      expect(box.height).toBeLessThanOrEqual(420);
      await page.keyboard.press('Escape');
      await expect(pop).toBeHidden();
      await expect(picker).toBeFocused();
    }
  });

  test('opens above when the field is at the bottom of the window', async ({ page, request }) => {
    const left = await openFullStudio(page, request);
    // a short window: the field ends up low, with less room below than above
    await page.setViewportSize({ width: 1280, height: 520 });
    const picker = left.getByTestId('model-picker');
    await picker.scrollIntoViewIfNeeded();
    await picker.click();
    const pop = page.getByTestId('model-popover');
    await expect(pop).toBeVisible();
    const box = (await pop.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(520);
    const field = (await picker.boundingBox())!;
    // it never covers the field it belongs to
    expect(box.y + box.height <= field.y + 1 || box.y >= field.y + field.height - 1).toBe(true);
  });

  test('pick by keyboard only; search narrows the list; a click outside closes it', async ({ page, request }) => {
    const left = await openFullStudio(page, request);
    const picker = left.getByTestId('model-picker');
    await picker.focus();
    await page.keyboard.press('Enter');
    const list = page.getByRole('listbox', { name: 'Model' });
    await expect(list.getByRole('option')).toHaveCount(4);
    await page.keyboard.type('flux');
    await expect(list.getByRole('option').first()).toContainText('FLUX');
    const count = await list.getByRole('option').count();
    expect(count).toBeLessThan(4);
    await page.keyboard.press('ArrowDown');
    const active = await list.getAttribute('aria-activedescendant');
    expect(active).toBeTruthy();
    await page.keyboard.press('Enter');
    await expect(list).toBeHidden();
    await expect(picker).toBeFocused();
    await expect(picker).toContainText('FLUX');

    // Escape with a search typed: closes and returns focus
    await page.keyboard.press('Enter');
    await page.keyboard.type('zzz');
    await expect(list.getByRole('option')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    await expect(picker).toBeFocused();

    // a click outside closes it
    await picker.click();
    await expect(list).toBeVisible();
    await page.getByTestId('viewport').click({ position: { x: 5, y: 5 }, force: true });
    await expect(list).toBeHidden();

    // the popover follows the field when the panel scrolls
    await page.setViewportSize({ width: 1280, height: 520 });
    await picker.scrollIntoViewIfNeeded();
    await picker.click();
    const pop = page.getByTestId('model-popover');
    await expect(pop).toBeVisible();
    await left.locator('[class*="panelScroll"]').first().evaluate((el) => el.scrollBy(0, 40));
    const field = (await picker.boundingBox())!;
    const moved = (await pop.boundingBox())!;
    expect(Math.abs(moved.y - (field.y + field.height + 4)) < 2 || Math.abs(moved.y + moved.height - (field.y - 4)) < 2).toBe(true);
  });
});

test('one scrolling panel shows the thin scroll bar', async ({ page, request }) => {
  const left = await openFullStudio(page, request);
  await page.setViewportSize({ width: 1280, height: 520 });
  const panel = left.locator('[class*="panelScroll"]').first();
  expect(await panel.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await panel.evaluate((el) => (el.scrollTop = 80));
  // the bar is 8 px wide: the panel's content box is 8 px narrower than its border box
  expect(await panel.evaluate((el) => (el as HTMLElement).offsetWidth - el.clientWidth)).toBeLessThanOrEqual(8);
  await expect(panel).toHaveScreenshot('scroll-panel.png', { maxDiffPixelRatio: 0.02 });
});
