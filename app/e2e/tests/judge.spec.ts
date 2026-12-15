// The judge model (spec 60): rating an agent result in the studio, the admins' rating page, the studio's "which is
// better?" question and the settings switches. The agent is the scripted stand-in, the embedder the measured features.

import type { APIRequestContext } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createProject, effectsDir, expect, test } from './fixtures';

const KNIGHT = join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json');

async function importKnight(request: APIRequestContext, projectId: string): Promise<string> {
  const res = await request.post(`/api/projects/${projectId}/effects/import`, { data: JSON.parse(readFileSync(KNIGHT, 'utf8')) });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { effect: { id: string } }).effect.id;
}

test('a finished agent run can be rated, and the rating is stored for the judge', async ({ page, request }) => {
  const projectId = await createProject(request, 'Judge rating');
  const effectId = await importKnight(request, projectId);
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto(`/p/${projectId}/e/${effectId}`);
  const left = page.getByRole('complementary', { name: 'References' });
  await left.getByLabel('Describe the effect').fill('A realistic blue slash');
  await left.getByRole('button', { name: 'Generate effect' }).click();

  const run = page.getByTestId('agent-run');
  await expect(run).toHaveAttribute('data-state', 'done', { timeout: 30_000 });
  const rate = run.getByTestId('rate-result');
  await rate.getByLabel('Not what I asked for').check();
  await rate.getByRole('button', { name: 'Not good' }).click();
  await expect(run.getByTestId('rate-result-thanks')).toContainText('Thanks');

  const status = (await (await request.get('/api/judge/status')).json()) as { signals: { style: string; strong: number }[] };
  expect(status.signals.find((s) => s.style === 'stylized')?.strong).toBeGreaterThanOrEqual(1);
});

test('the rating page shows two renders of one style; key 1 picks and the next pair follows', async ({ page, request }) => {
  const projectId = await createProject(request, 'Judge page');
  for (let i = 0; i < 3; i++) {
    const effectId = await importKnight(request, projectId);
    expect((await request.post(`/api/effects/${effectId}/rating`, { data: { rating: 'up' } })).status()).toBe(201);
  }
  // the embeddings job renders (stand-in renderer) and embeds them in the background
  await expect
    .poll(async () => ((await (await request.get('/api/judge/status')).json()) as { renders: { pending: number } }).renders.pending, { timeout: 30_000 })
    .toBe(0);

  await page.goto('/judge');
  await expect(page.getByTestId('judge-side-1').locator('img')).toBeVisible();
  await expect(page.getByTestId('judge-side-2').locator('img')).toBeVisible();
  const first = await page.getByTestId('judge-side-1').locator('strong').textContent();
  await page.keyboard.press('1');
  await expect(page.getByTestId('judge-session-picks')).toHaveText('1');
  await page.keyboard.press('0');
  await expect(page.getByTestId('judge-session-picks')).toHaveText('2');
  expect(first).toBeTruthy();
  await expect(page.getByTestId('judge-status')).toContainText('basic-v1');
  // the render queue: a bar and the counts, nothing paused
  await expect(page.getByRole('progressbar', { name: 'Renders made' })).toBeVisible();
  await expect(page.getByTestId('judge-queue-counts')).toContainText('done · 0 waiting');
  await expect(page.getByTestId('judge-queue-paused')).toHaveCount(0);
  await expect(page.getByTestId('judge-embedder-why')).toHaveCount(0);
});

test('after an agent run the studio asks once which of two versions is better', async ({ page, request }) => {
  // the question is off by default (Settings, Effect judge): turn it on for this test
  expect((await request.patch('/api/me/judge', { data: { pairs: true } })).status()).toBe(200);
  const projectId = await createProject(request, 'Judge question');
  const effectId = await importKnight(request, projectId);
  const knight = JSON.parse(readFileSync(KNIGHT, 'utf8')) as { layers: unknown[] };
  // a second version that looks different (the stand-in renderer draws by layer count)
  const v2 = await request.post(`/api/effects/${effectId}/versions`, { data: { graph: { ...knight, layers: knight.layers.slice(0, -1) } } });
  expect(v2.status()).toBe(201);
  // asking queues both versions' renders; the background job makes them
  expect((await request.get(`/api/effects/${effectId}/judge-pair`)).status()).toBe(200);
  await expect
    .poll(async () => ((await (await request.get('/api/judge/status')).json()) as { renders: { pending: number } }).renders.pending, { timeout: 30_000 })
    .toBe(0);

  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto(`/p/${projectId}/e/${effectId}`);
  const left = page.getByRole('complementary', { name: 'References' });
  await left.getByLabel('Describe the effect').fill('A blue slash');
  await left.getByRole('button', { name: 'Generate effect' }).click();
  const run = page.getByTestId('agent-run');
  await expect(run).toHaveAttribute('data-state', 'done', { timeout: 30_000 });

  const ask = run.getByTestId('which-better');
  await expect(ask).toContainText('Which of these looks better?');
  await expect(ask.locator('img')).toHaveCount(2);
  await ask.getByRole('button', { name: /is better$/ }).first().click();
  await expect(run.getByTestId('which-better-thanks')).toBeVisible();
  expect(await page.evaluate((id) => sessionStorage.getItem(`fx-judge-asked:${id}`), effectId)).toBe('1');
});

test('the settings page turns the studio questions off and on', async ({ page, request }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Effect judge' })).toBeVisible();
  const contribute = page.getByTestId('judge-contribute');
  const pairs = page.getByTestId('judge-pairs');
  await expect(contribute).toBeChecked();
  await request.patch('/api/me/judge', { data: { pairs: false } });
  await page.reload();
  await expect(pairs).not.toBeChecked();
  await pairs.click();
  await expect(pairs).toBeChecked();
  await page.reload();
  await expect(page.getByTestId('judge-pairs')).toBeChecked();
  await page.getByTestId('judge-pairs').click();
  await expect(page.getByTestId('judge-pairs')).not.toBeChecked();
});

test.describe('judge in motion', () => {
  test.use({ deviceScaleFactor: 2 });

  test('the rating page plays both clips in step, R starts them again, the sheets stay below as strips', async ({ page, request }) => {
    const projectId = await createProject(request, 'Judge clips');
    for (let i = 0; i < 2; i++) {
      const effectId = await importKnight(request, projectId);
      expect((await request.post(`/api/effects/${effectId}/rating`, { data: { rating: 'up' } })).status()).toBe(201);
    }
    type Status = { renders: { pending: number; clips: { waiting: number; done: number } } };
    // the renders first, then their clips, in the background
    await expect
      .poll(async () => {
        const s = (await (await request.get('/api/judge/status')).json()) as Status;
        return s.renders.pending + s.renders.clips.waiting;
      }, { timeout: 60_000 })
      .toBe(0);

    await page.goto('/judge');
    const videos = page.locator('video');
    await expect(videos).toHaveCount(2);
    await expect(page.getByTestId('judge-side-1').locator('img')).toBeVisible();
    // both play, from the same start
    await expect.poll(() => videos.evaluateAll((vs) => (vs as HTMLVideoElement[]).every((v) => !v.paused && v.currentTime > 0.2))).toBe(true);
    const gap = await videos.evaluateAll((vs) => Math.abs((vs[0] as HTMLVideoElement).currentTime - (vs[1] as HTMLVideoElement).currentTime));
    expect(gap).toBeLessThan(0.15);
    await page.waitForTimeout(400);
    await page.keyboard.press('r');
    const after = await videos.evaluateAll((vs) => (vs as HTMLVideoElement[]).map((v) => v.currentTime));
    expect(Math.max(...after)).toBeLessThan(0.2);
    await expect(page.getByTestId('judge-session-picks')).toHaveText('0');
    if (process.env.JUDGE_SCREENSHOT) {
      await page.waitForTimeout(300);
      await page.screenshot({ path: process.env.JUDGE_SCREENSHOT });
    }
  });
});

test('the rating page compares exemplars of one look and calibrates the bar from the picks (spec 92e)', async ({ page, request }) => {
  await page.goto('/judge');
  const mode = page.getByTestId('judge-bar-mode');
  await expect(mode.locator('option')).toHaveText(['all renders', 'the bar: anime exemplars', 'the bar: semi-real exemplars', 'the bar: stylized exemplars']);
  await mode.selectOption('semi_real');
  await expect(mode).toHaveValue('semi_real');
  // the bar's status: picks and north stars per look, curated until there are enough picks
  const bar = page.getByTestId('judge-bar');
  await expect(bar.locator('li')).toHaveCount(3);
  await expect(bar).toContainText('semi-real: 0 picks; north stars (curated) heavy_slam');
  await page.getByRole('button', { name: 'Calibrate the bar' }).click();
  await expect(page.getByTestId('judge-bar-result')).toContainText('anime: no picks yet; curated north stars and shipped weights.');
  const res = await request.get('/api/judge/pair?bar=stylized');
  expect(res.status()).toBe(200);
  // a bar pair is two exemplars of the look, or none while they are not rendered
  const { pair } = (await res.json()) as { pair: { bar?: string } | null };
  if (pair) expect(pair.bar).toBe('stylized');
});
