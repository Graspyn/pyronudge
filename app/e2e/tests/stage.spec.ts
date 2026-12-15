import type { APIRequestContext, Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { createProject, effectsDir, expect, test } from './fixtures';

// The Stage section of the studio (docs/fxgraph-0.2.md, section 3): role, characters, moves and backdrop, the
// event markers on the timeline, and with the real player a different held frame when the move changes.

const PLAYER_BUILD = join(import.meta.dirname, '../../../engine/build/web/player.wasm');
const KNIGHT = join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json');

async function importKnight(request: APIRequestContext): Promise<{ projectId: string; effectId: string }> {
  const projectId = await createProject(request, 'Stage');
  const res = await request.post(`/api/projects/${projectId}/effects/import`, { data: JSON.parse(readFileSync(KNIGHT, 'utf8')) });
  expect(res.status()).toBe(201);
  return { projectId, effectId: ((await res.json()) as { effect: { id: string } }).effect.id };
}

const fx = <T>(page: Page, fn: string) =>
  page.evaluate((body) => {
    const w = (document.querySelector('[data-testid="player-frame"]') as HTMLIFrameElement | null)?.contentWindow as
      | (Window & { fxPlayer?: Record<string, unknown> })
      | null;
    return new Function('p', body)(w?.fxPlayer ?? null);
  }, fn) as Promise<T>;

async function openStage(page: Page) {
  const toggle = page.locator('section[data-section="stage"]').getByRole('button').first();
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
}

test('the stage section sets the role, shows the move read-only, with markers on the timeline and undo', async ({ page, request }) => {
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: 'not found' }));
  const { projectId, effectId } = await importKnight(request);
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await openStage(page);
  const why = page.getByTestId('stage-why');
  await expect(why).toContainText('strike: fighter strike light, target hit light');
  await expect(why).toContainText('role from the tag');
  // contact of the performer and of the target sit at impact; the rest around it
  const markers = page.getByTestId('event-marker');
  await expect(markers.first()).toBeAttached();
  await expect(page.locator('[data-testid="event-marker"][data-event="contact"]')).toHaveCount(1);
  await expect(page.locator('[data-testid="event-marker"][data-event="target:contact"]')).toHaveCount(1);

  // the character and move the effect is made for are read-only here; Change goes to the character page
  const placement = page.getByTestId('stage-placement');
  await expect(placement).toContainText('Humanoid');
  await expect(page.getByLabel('Performer move')).toHaveCount(0);
  await expect(placement.getByRole('link', { name: 'Change' })).toHaveAttribute('href', new RegExp(`/p/${projectId}/c/[0-9a-f-]{36}$`));
  await page.getByLabel('Role', { exact: true }).selectOption('hit');
  await expect(why).toContainText('hit: no performer, target hit light');
  await expect(page.locator('[data-testid="event-marker"][data-event="contact"]')).toHaveCount(0);
  await expect(page.getByLabel('unsaved changes')).toBeVisible();
  // the backdrop has no field here: the Stage switch under the viewport picks it
  await expect(page.getByLabel('Backdrop', { exact: true })).toHaveCount(0);

  await page.keyboard.press('Control+z');
  await expect(why).toContainText('strike: fighter strike light');
  await expect(page.getByLabel('Role', { exact: true })).toHaveValue('');
});

test.describe('with the real player build', () => {
  test.skip(!existsSync(PLAYER_BUILD), 'needs engine/build/web (engine/tools/export_web.sh)');
  test.setTimeout(180_000);

  test('Automatic shows the fighter swinging at the target; another role changes the held frame', async ({ page, request }) => {
    const { projectId, effectId } = await importKnight(request);
    await page.goto(`/p/${projectId}/e/${effectId}`);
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
    const stage = () => fx<{ role: string; performer: { animation: string }; target: { animation: string } }>(page, 'return JSON.parse(p.stageJson)');
    await expect.poll(async () => (await stage()).performer.animation).toBe('strike_light');
    expect((await stage()).target.animation).toBe('hit_light');

    const held = async () => {
      await fx(page, 'p.seek(0.0)');
      await page.waitForTimeout(1500);
      const png = await page.getByTestId('player-frame').screenshot();
      return sharp(png).removeAlpha().raw().toBuffer();
    };
    const before = await held();
    await openStage(page);
    const loads = await fx<number>(page, 'return p.loads');
    await page.getByLabel('Role', { exact: true }).selectOption('cast');
    await expect.poll(() => fx<number>(page, 'return p.loads'), { timeout: 20_000 }).toBeGreaterThan(loads);
    await expect.poll(async () => (await stage()).performer.animation).toBe('cast');
    const after = await held();
    let changed = 0;
    for (let i = 0; i < Math.min(before.length, after.length); i += 3) {
      if (Math.abs(before[i]! - after[i]!) + Math.abs(before[i + 1]! - after[i + 1]!) + Math.abs(before[i + 2]! - after[i + 2]!) > 60) changed++;
    }
    expect(changed).toBeGreaterThan(500);
  });

  test('the stage fills its panel on the character page and in the studio', async ({ page, request }) => {
    const projectId = await createProject(request, 'Fill');
    await page.goto(`/p/${projectId}`);
    await page.getByTestId('character-card').first().click();
    await page.getByTestId('move').filter({ hasText: 'strike heavy' }).click();
    const frame = page.getByTestId('player-frame');
    await expect(frame).toBeVisible({ timeout: 90_000 });
    const panel = (await page.getByTestId('character-viewport').boundingBox())!;
    await expect.poll(async () => (await frame.boundingBox())!.width, { timeout: 10_000 }).toBeCloseTo(Math.floor(panel.width), -1);
    const box = (await frame.boundingBox())!;
    expect(Math.abs(box.height - panel.height)).toBeLessThan(2);
    expect(box.width).toBeGreaterThan(box.height);

    await page.getByRole('button', { name: 'New effect for this move' }).click();
    await expect(page).toHaveURL(/\/e\//);
    // the studio fills its viewport too (no square with bars beside it); it loads its own player first: slow on CI
    await expect.poll(async () => {
      const b = await frame.boundingBox();
      const v = await page.getByTestId('viewport').boundingBox();
      return b && v ? Math.abs(b.width - Math.floor(v.width)) + Math.abs(b.height - Math.floor(v.height)) : 99;
    }, { timeout: 60_000 }).toBeLessThan(3);
  });
});
