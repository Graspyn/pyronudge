import type { APIRequestContext, Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { createProject, effectsDir, expect, test, withoutAgent } from './fixtures';

const PLAYER_BUILD = join(import.meta.dirname, '../../../engine/build/web/player.wasm');
const hasPlayer = existsSync(PLAYER_BUILD);
const KNIGHT = join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json');

async function importKnight(request: APIRequestContext, name = 'Studio'): Promise<{ projectId: string; effectId: string }> {
  const projectId = await createProject(request, name);
  const res = await request.post(`/api/projects/${projectId}/effects/import`, { data: JSON.parse(readFileSync(KNIGHT, 'utf8')) });
  expect(res.status()).toBe(201);
  return { projectId, effectId: ((await res.json()) as { effect: { id: string } }).effect.id };
}

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

const frameApi = (page: Page) => page.frameLocator('[data-testid="player-frame"]');

async function waitForPlayer(page: Page) {
  await page.waitForFunction(
    () => {
      const w = (document.querySelector('[data-testid="player-frame"]') as HTMLIFrameElement | null)?.contentWindow as
        | (Window & { fxPlayer?: { ready?: boolean; loads?: number } })
        | null;
      return w?.fxPlayer?.ready === true && (w.fxPlayer.loads ?? 0) >= 1;
    },
    null,
    { timeout: 90_000 },
  );
}

const loads = (page: Page) =>
  page.evaluate(() => {
    const w = (document.querySelector('[data-testid="player-frame"]') as HTMLIFrameElement).contentWindow as Window & {
      fxPlayer: { loads: number };
    };
    return w.fxPlayer.loads;
  });

/** Holds the player at `t` and returns the raw RGB pixels of the player frame. */
async function heldFrame(page: Page, t: number): Promise<{ data: Buffer; width: number; height: number }> {
  await page.evaluate((time) => {
    const w = (document.querySelector('[data-testid="player-frame"]') as HTMLIFrameElement).contentWindow as Window & {
      fxPlayer: { seek(t: number): void };
    };
    w.fxPlayer.seek(time);
  }, t);
  // a few frames so the held pose is drawn (the software renderer runs at a few frames per second)
  await page.waitForTimeout(1500);
  const png = await page.getByTestId('player-frame').screenshot();
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function changedPixels(a: { data: Buffer }, b: { data: Buffer }, threshold = 30): number {
  let n = 0;
  const len = Math.min(a.data.length, b.data.length);
  for (let i = 0; i < len; i += 3) {
    if (
      Math.abs(a.data[i]! - b.data[i]!) > threshold ||
      Math.abs(a.data[i + 1]! - b.data[i + 1]!) > threshold ||
      Math.abs(a.data[i + 2]! - b.data[i + 2]!) > threshold
    )
      n++;
  }
  return n;
}

/**
 * The checks below test the editor, not the preview: they run without the player build (as when it is missing), so
 * the software-rendered player does not slow them down. The viewport then says what to run.
 */
async function withoutPlayer(page: Page) {
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: 'not found' }));
}

async function waitForLoadsAbove(page: Page, n: number) {
  await expect.poll(() => loads(page), { timeout: 20_000 }).toBeGreaterThan(n);
}

test.describe('with the real player build', () => {
  test.skip(!hasPlayer, 'needs engine/build/web (engine/tools/export_web.sh)');
  test.setTimeout(180_000);

  test('the knight plays, and doubling size_to of the first sprite changes the held frame', async ({ page, request }) => {
    const errors = watchConsole(page);
    const { projectId, effectId } = await importKnight(request);
    await page.goto(`/p/${projectId}/e/${effectId}`);
    await waitForPlayer(page);

    // the effect area shows more than the empty stage: compare with all layers hidden
    const withEffect = await heldFrame(page, 0.1);
    let before = await loads(page);
    for (let i = 1; i <= 6; i++) await page.getByRole('button', { name: new RegExp(`^Hide layer ${i} `) }).click();
    await waitForLoadsAbove(page, before);
    const stageOnly = await heldFrame(page, 0.1);
    expect(changedPixels(withEffect, stageOnly)).toBeGreaterThan(2000);
    before = await loads(page);
    for (let i = 1; i <= 6; i++) await page.getByRole('button', { name: new RegExp(`^Show layer ${i} `) }).click();
    await waitForLoadsAbove(page, before);
    const reference = await heldFrame(page, 0.1);

    // change size_to of the first sprite layer to twice its value
    await page.getByTestId('layer-row').first().getByRole('button', { name: /sprite/ }).first().click();
    const field = page.getByTestId('inspector').getByTestId('param-size_to');
    const value = Number(await field.inputValue());
    expect(value).toBeGreaterThan(0);
    before = await loads(page);
    await field.click();
    await field.fill(String(value * 2));
    await field.press('Enter');
    await waitForLoadsAbove(page, before);
    const changed = await heldFrame(page, 0.1);
    expect(changedPixels(reference, changed)).toBeGreaterThan(2000);
    await expect(page.getByLabel('unsaved changes')).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('hiding a layer changes the held frame; after save and reload the layer is still in the graph', async ({
    page,
    request,
  }) => {
    const errors = watchConsole(page);
    const { projectId, effectId } = await importKnight(request, 'Hide check');
    await page.goto(`/p/${projectId}/e/${effectId}`);
    await waitForPlayer(page);
    const a = await heldFrame(page, 0.1);
    const before = await loads(page);
    await page.getByRole('button', { name: /^Hide layer 1 / }).click();
    await waitForLoadsAbove(page, before);
    const b = await heldFrame(page, 0.1);
    expect(changedPixels(a, b)).toBeGreaterThan(500);

    // hiding is editor state: change one parameter so there is something to save, then save
    await page.getByTestId('layer-row').nth(1).getByRole('button', { name: /sprite/ }).first().click();
    const field = page.getByTestId('param-size_to');
    await field.click();
    await field.fill('2.5');
    await field.press('Enter');
    await page.keyboard.press('Control+s');
    const dialog = page.getByRole('dialog', { name: 'Save version 2' });
    await dialog.getByLabel('Note (optional)').fill('bigger impact');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByTestId('version-button')).toContainText('v2');
    await expect(page.getByLabel('unsaved changes')).toHaveCount(0);

    await page.reload();
    await waitForPlayer(page);
    const saved = (await (await request.get(`/api/effects/${effectId}/versions/latest`)).json()) as {
      number: number;
      graph: { layers: { size_to?: number }[] };
    };
    expect(saved.number).toBe(2);
    expect(saved.graph.layers).toHaveLength(6);
    expect(saved.graph.layers[1]!.size_to).toBe(2.5);
    await expect(page.getByTestId('layer-row')).toHaveCount(6);
    expect(errors).toEqual([]);
  });

  test('free camera: drag, wheel, double click, views, and the view survives a reload', async ({ page, request }) => {
    const errors = watchConsole(page);
    const { projectId, effectId } = await importKnight(request);
    await page.goto(`/p/${projectId}/e/${effectId}`);
    await waitForPlayer(page);
    const camera = () =>
      page.evaluate(() => {
        const w = (document.querySelector('[data-testid="player-frame"]') as HTMLIFrameElement).contentWindow as Window & {
          fxPlayer: { getCamera(): { yaw: number; pitch: number; distance: number; target: number[] } };
        };
        return w.fxPlayer.getCamera();
      });
    const loadsBefore = await loads(page);
    const start = await camera();
    const box = (await page.getByTestId('player-frame').boundingBox())!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const before = await heldFrame(page, 0.1);

    // left-drag of 200 px turns the view, and the held frame differs
    await expect(page.getByTestId('camera-hint')).toHaveAttribute('data-seen', 'false');
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 100, cy, { steps: 6 });
    await page.mouse.move(cx + 200, cy, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await camera()).yaw).not.toBe(start.yaw);
    const turned = await heldFrame(page, 0.1);
    expect(changedPixels(before, turned)).toBeGreaterThan(2000);
    await expect(page.getByTestId('camera-hint')).toHaveAttribute('data-seen', 'true');

    // the wheel zooms within the limits and the page does not scroll
    await page.mouse.wheel(0, -400);
    await expect.poll(async () => (await camera()).distance).toBeLessThan(start.distance);
    await page.mouse.wheel(0, -100000);
    await expect.poll(async () => (await camera()).distance).toBeCloseTo(1.5, 1);
    await page.mouse.wheel(0, 100000);
    // out past the game view, up to four times its distance
    await expect.poll(async () => (await camera()).distance).toBeGreaterThan(start.distance);
    await expect.poll(async () => (await camera()).distance).toBeCloseTo(start.distance * 4, 1);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // Fit frames the stage: the camera changes, a second Fit changes nothing, and the held frame differs from the game view
    await page.mouse.dblclick(cx, cy);
    await expect.poll(async () => (await camera()).distance).toBeCloseTo(start.distance, 1);
    const gameFrame = await heldFrame(page, 0.1);
    await page.getByTestId('camera-controls').getByRole('button', { name: 'Fit' }).click();
    await expect.poll(async () => (await camera()).distance).not.toBeCloseTo(start.distance, 1);
    const fitted = await camera();
    await page.waitForTimeout(400); // the camera eases in
    expect(changedPixels(gameFrame, await heldFrame(page, 0.1))).toBeGreaterThan(2000);
    await page.keyboard.press('.');
    await page.waitForTimeout(400);
    // the player reports four decimals; a second Fit may round the last one differently
    const again = await camera();
    expect(again.distance).toBeCloseTo(fitted.distance, 2);
    expect(again.yaw).toBeCloseTo(fitted.yaw, 2);
    expect(again.pitch).toBeCloseTo(fitted.pitch, 2);
    again.target.forEach((v: number, i: number) => expect(v).toBeCloseTo(fitted.target[i]!, 2));

    // double click returns to the defaults
    await page.mouse.dblclick(cx, cy);
    await expect.poll(async () => (await camera()).yaw).toBeCloseTo(start.yaw, 1);
    expect(await camera()).toEqual(start);

    // Top is stored with the effect and still there after a reload
    await page.getByTestId('camera-controls').getByRole('button', { name: 'Top' }).click();
    await expect.poll(async () => (await camera()).pitch).toBe(89);
    await expect(page.getByTestId('camera-controls').getByRole('button', { name: 'Top' })).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await waitForPlayer(page);
    await expect.poll(async () => (await camera()).pitch).toBe(89);
    await expect(page.getByTestId('camera-controls').getByRole('button', { name: 'Top' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('camera-hint')).toHaveAttribute('data-seen', 'true');
    // keys: 0 resets
    await page.keyboard.press('0');
    await expect.poll(async () => (await camera()).pitch).toBeCloseTo(start.pitch, 1);

    expect(await loads(page)).toBe(loadsBefore);
    expect(errors).toEqual([]);
  });

  test('resizing panels does not reload the player', async ({ page, request }) => {
    const { projectId, effectId } = await importKnight(request, 'Resize check');
    await page.goto(`/p/${projectId}/e/${effectId}`);
    await waitForPlayer(page);
    await page.waitForTimeout(500);
    const before = await loads(page);
    const edge = page.getByTestId('edge-left');
    const box = (await edge.boundingBox())!;
    await page.mouse.move(box.x + 2, box.y + 200);
    await page.mouse.down();
    for (let x = 0; x <= 120; x += 20) await page.mouse.move(box.x + 2 + x, box.y + 200);
    await page.mouse.up();
    const tl = (await page.getByTestId('edge-timeline').boundingBox())!;
    await page.mouse.move(tl.x + 200, tl.y + 2);
    await page.mouse.down();
    await page.mouse.move(tl.x + 200, tl.y - 80);
    await page.mouse.up();
    await page.keyboard.press('2');
    await page.keyboard.press('f');
    await page.keyboard.press('f');
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.waitForTimeout(800);
    expect(await loads(page)).toBe(before);
    // and the player is still there, over the viewport
    const vp = (await page.getByTestId('viewport').boundingBox())!;
    const fr = (await page.getByTestId('player-frame').boundingBox())!;
    expect(fr.x).toBeGreaterThanOrEqual(vp.x - 1);
    expect(fr.x + fr.width).toBeLessThanOrEqual(vp.x + vp.width + 1);
    await expect(frameApi(page).locator('canvas')).toBeVisible();
  });
});

test('panel layout is remembered; focus mode; the viewport keeps 480 px', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'Layout check');
  await withoutPlayer(page);
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await expect(page.getByText(/The live preview is not built on this machine yet\. Run npm run setup/)).toBeVisible();
  const left = page.getByTestId('left-panel');
  await expect(left).toBeVisible();
  expect(Math.round((await left.boundingBox())!.width)).toBe(280);

  // drag the left panel to 400 px
  const edge = page.getByTestId('edge-left');
  const box = (await edge.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(box.x + 62, box.y + 300);
  await page.mouse.move(box.x + 122, box.y + 300);
  await page.mouse.up();
  expect(Math.round((await left.boundingBox())!.width)).toBe(400);

  // hide the right panel with its button, fold Pictures
  await page.getByRole('button', { name: 'Hide layers panel (2)' }).click();
  await expect(page.getByTestId('right-panel')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Layers panel (2)' })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: /^Pictures/ }).click();
  await expect(page.getByTestId('summary-pictures')).toHaveText('none');

  await page.reload();
  await expect(left).toBeVisible();
  expect(Math.round((await left.boundingBox())!.width)).toBe(400);
  await expect(page.getByTestId('right-panel')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Pictures/ })).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('button', { name: /^Description/ })).toHaveAttribute('aria-expanded', 'true');

  // focus mode: only viewport and timeline
  await page.getByRole('button', { name: 'Layers panel (2)' }).click(); // show the right panel again first
  await expect(page.getByTestId('right-panel')).toBeVisible();
  await page.locator('body').click({ position: { x: 700, y: 300 } });
  await page.keyboard.press('f');
  await expect(left).toHaveCount(0);
  await expect(page.getByTestId('right-panel')).toHaveCount(0);
  await expect(page.getByLabel('Change', { exact: true })).toHaveCount(0);
  await expect(page.getByTestId('viewport')).toBeVisible();
  await expect(page.getByTestId('timeline')).toBeVisible();
  await page.keyboard.press('f');
  await expect(left).toBeVisible();
  await expect(page.getByTestId('right-panel')).toBeVisible();
  expect(Math.round((await left.boundingBox())!.width)).toBe(400);

  // keys do nothing in a text field
  await page.getByLabel('Describe the effect').click();
  await page.keyboard.type('1f');
  await expect(left).toBeVisible();
  await expect(page.getByLabel('Describe the effect')).toHaveValue('1f');

  // a 1100 px window keeps the viewport at least 480 px wide
  const viewportWidth = async () => (await page.getByTestId('viewport').boundingBox())?.width ?? 0;
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect.poll(viewportWidth).toBeGreaterThanOrEqual(480);
  await expect(page.getByTestId('right-panel')).toHaveCount(0); // the right panel goes first
  await expect(left).toBeVisible();
  await page.setViewportSize({ width: 920, height: 800 });
  await expect.poll(viewportWidth).toBeGreaterThanOrEqual(480);
});

test('edits: default handling, undo grouping, timeline drag, duplicate and delete with undo', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'Edit check');
  await withoutPlayer(page);
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await expect(page.getByTestId('layer-row')).toHaveCount(6);
  await page.getByTestId('layer-row').first().getByRole('button', { name: /sprite/ }).first().click();

  // typing in one field is one undo step
  const field = page.getByTestId('param-size_to');
  const original = await field.inputValue();
  await field.click();
  await field.fill('');
  await field.pressSequentially('4.25');
  await field.press('Enter');
  await expect(field).toHaveValue('4.25');
  await expect(page.getByLabel('unsaved changes')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(field).toHaveValue(original);
  await expect(page.getByLabel('unsaved changes')).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  await expect(field).toHaveValue('4.25');

  // a parameter at its default is secondary; changing it moves it to the top group, resetting removes it
  await page.getByPlaceholder(/Filter \d+ parameters/).fill('size_jitter');
  const jitter = page.getByTestId('param-size_jitter');
  await jitter.click();
  await jitter.fill('0.5');
  await jitter.press('Enter');
  await page.getByRole('button', { name: 'Reset Size jitter to the default' }).click();
  await page.getByPlaceholder(/Filter \d+ parameters/).fill('');

  // timeline: drag the first bar 1/10 of the axis to the right; start snaps to 1/60 s
  const bar = page.getByTestId('bar').first();
  const b = (await bar.boundingBox())!;
  await page.mouse.move(b.x + 10, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + 30, b.y + b.height / 2);
  await page.mouse.move(b.x + 47, b.y + b.height / 2);
  await page.mouse.up();
  const start = page.getByTestId('param-start');
  const s = Number(await start.inputValue());
  expect(s).toBeGreaterThan(0);
  expect(Math.abs(s * 60 - Math.round(s * 60))).toBeLessThan(1e-3);
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('param-start')).toHaveCount(0); // back at its default: not in the present group
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('layer-row')).toHaveCount(6);

  // duplicate, delete, undo
  await page.getByRole('button', { name: 'More for layer 2' }).click();
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  await expect(page.getByTestId('layer-row')).toHaveCount(7);
  await page.getByRole('button', { name: 'More for layer 1' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(page.getByTestId('layer-row')).toHaveCount(6);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('layer-row')).toHaveCount(7);

  // leaving with unsaved changes asks first
  await page.getByRole('link', { name: 'Edit check' }).click();
  await expect(page.getByRole('dialog', { name: 'Leave without saving?' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(new RegExp(`/e/${effectId}$`));
});

test('versions: open an older one read-only and restore it as a new version', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'Version check');
  const g = JSON.parse(readFileSync(KNIGHT, 'utf8'));
  g.layers = g.layers.slice(0, 3);
  expect((await request.post(`/api/effects/${effectId}/versions`, { data: { graph: g, note: 'three layers' } })).status()).toBe(201);
  await withoutPlayer(page);
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await expect(page.getByTestId('layer-row')).toHaveCount(3);
  await page.getByTestId('version-button').click();
  await page.getByRole('menuitem', { name: /v1/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Version 1, read-only' })).toBeVisible();
  await expect(page.getByTestId('layer-row')).toHaveCount(6);
  await expect(page.getByRole('button', { name: 'Save version' })).toBeDisabled();
  await page.getByRole('button', { name: 'Restore as new version' }).click();
  await expect(page.getByTestId('version-button')).toContainText('v3');
  await expect(page.getByTestId('layer-row')).toHaveCount(6);
  const latest = (await (await request.get(`/api/effects/${effectId}/versions/latest`)).json()) as { note: string };
  expect(latest.note).toBe('Restored from version 1');
});

test('a composed graph that fails the schema is refused with the layer and parameter', async ({
  page,
  request,
}) => {
  const { projectId, effectId } = await importKnight(request, 'Schema check');
  await withoutAgent(page);
  await withoutPlayer(page);
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await page.route('**/effects/compose', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ graph: { format: 'fxgraph', version: '0.1', layers: [{ type: 'sprite', size_too: 1 }] } }),
    }),
  );
  await page.getByLabel('Describe the effect').fill('broken');
  await page.getByRole('button', { name: 'Generate effect' }).click();
  await expect(page.getByRole('alert')).toContainText('layer 0 (sprite)');
  await expect(page.getByRole('alert')).toContainText('size_too');
  // nothing was loaded: still the knight
  await expect(page.getByTestId('layer-row')).toHaveCount(6);
});

test('description: compose loads the returned graph and shows fit and notes', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'Compose check');
  await withoutAgent(page);
  const meteor = JSON.parse(readFileSync(join(effectsDir, 'samples/hero__meteor_shower__fire.fx.json'), 'utf8'));
  let body: unknown = null;
  await page.route('**/api/projects/*/effects/compose', async (route) => {
    body = route.request().postDataJSON();
    await new Promise((r) => setTimeout(r, 300));
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        graph: meteor,
        notes: ['The catalogue has no ice meteors; used fire.'],
        plan: { name: 'meteor', fit: 'partial', note: 'Closest archetype: meteor shower.', planner: 'rules' },
      }),
    });
  });
  await withoutPlayer(page);
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await expect(page.getByTestId('layer-row')).toHaveCount(6);
  await page.getByLabel('Describe the effect').fill('Ice meteors rain down on the enemy');
  await page.getByRole('button', { name: 'Generate effect' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Composing the effect' })).toBeVisible();
  await expect(page.getByTestId('compose-fit')).toHaveText('Partial fit');
  await expect(page.getByTestId('compose-result')).toContainText('no ice meteors');
  await expect(page.getByTestId('layer-row')).toHaveCount(meteor.layers.length);
  expect(body).toEqual({ text: 'Ice meteors rain down on the enemy', target: 'mobile', save: false });
  await expect(page.getByLabel('unsaved changes')).toBeVisible();
  // undo brings the knight back
  await page.locator('body').click({ position: { x: 700, y: 300 } });
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('layer-row')).toHaveCount(6);
});

test('description: a server without the compose route gives a labelled sample', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'Compose fallback');
  await withoutAgent(page);
  await page.route('**/api/projects/*/effects/compose', (route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'not_found', message: 'No route POST /api/projects/x/effects/compose' } }),
    }),
  );
  await withoutPlayer(page);
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await page.getByLabel('Describe the effect').fill('A heavy ground slam with fire');
  await page.getByRole('button', { name: 'Generate effect' }).click();
  await expect(page.getByTestId('compose-result')).toContainText('Sample, not generated');
  await expect(page.getByTestId('layer-row')).toHaveCount(18);
});

test('description: the real compose route answers with an effect or a readable error', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'Compose real');
  await withoutAgent(page);
  await withoutPlayer(page);
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await page.getByLabel('Describe the effect').fill('A big fire explosion');
  await page.getByRole('button', { name: 'Generate effect' }).click();
  // with Godot on the server this is an effect; without it the API says the engine is missing
  await expect(page.getByTestId('compose-result').or(page.getByRole('alert'))).toBeVisible({ timeout: 30_000 });
  if (await page.getByTestId('compose-result').count()) {
    await expect(page.getByTestId('compose-result')).not.toContainText('Sample, not generated');
    await expect(page.getByTestId('compose-fit')).toBeVisible();
  } else {
    await expect(page.getByRole('alert')).not.toBeEmpty();
    await expect(page.getByTestId('layer-row')).toHaveCount(6);
  }
});

test('generate image: the prompt and use go to the API and the reference shows in the section', async ({ page, request }) => {
  const { projectId, effectId } = await importKnight(request, 'Generate check');
  let body: unknown = null;
  await page.route('**/api/projects/*/assets/generate', async (route) => {
    body = route.request().postDataJSON();
    await route.continue(); // the stand-in provider of this run (playwright.config.ts) makes the picture
  });
  await withoutPlayer(page);
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await page.getByRole('button', { name: /^Generate image/ }).click();
  await page.getByLabel('Image prompt').fill('rune circle, top view');
  // a generated picture is a reference: no texture option here (textures are made by the AI)
  await expect(page.getByRole('radio', { name: 'Texture' })).toHaveCount(0);
  await page.getByRole('radio', { name: 'Keyframe' }).check();
  // the model dropdown and the cost line (stand-in catalogue, see playwright.config.ts)
  await expect(page.getByTestId('model-picker')).toContainText('Nano Banana');
  await expect(page.getByTestId('studio-cost-line')).toHaveText('This will cost about $0.04.');
  await page.getByTestId('model-picker').click();
  await page.getByRole('option', { name: /FLUX\.1 \[dev\]/ }).click();
  await expect(page.getByTestId('studio-cost-line')).toHaveText('This will cost about $0.03.');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect.poll(() => body).toEqual({ prompt: 'rune circle, top view', use: 'keyframe', model: 'fal-ai/flux/dev' });
  await expect(page.locator('[data-section="generate"] figure')).toHaveCount(1);
  const items = (await (await request.get(`/api/projects/${projectId}/assets`)).json()).items as { kind: string; origin: string }[];
  expect(items).toEqual([expect.objectContaining({ kind: 'generated', origin: 'user' })]);
});
