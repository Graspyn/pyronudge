import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AI_TOKEN } from '../playwright.config';
import { createProject, effectsDir, expect, test } from './fixtures';

// Spec 31 in the studio: the Sound group, the preview's schedule (read from the audio module's log, not the
// speakers), Delete and undo on a sound bar, and the list surviving a save and a reload. ElevenLabs is the local
// stand-in; the player build is not needed (the preview's clock is the same without it).

const KNIGHT = join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json');
const ai = { authorization: `Bearer ${AI_TOKEN}` };

type LogEntry = { op: string; t?: number; key?: string };
const audioLog = (page: Page) => page.evaluate(() => (window as unknown as { __fxAudioLog?: LogEntry[] }).__fxAudioLog ?? []);

test('sounds play in step with the preview, can be deleted and undone, and survive save and reload', async ({ page, request }) => {
  const projectId = await createProject(request, 'Sound');
  const imported = await request.post(`/api/projects/${projectId}/effects/import`, { data: JSON.parse(readFileSync(KNIGHT, 'utf8')) });
  expect(imported.status()).toBe(201);
  const effectId = ((await imported.json()) as { effect: { id: string } }).effect.id;
  const made = await request.post(`/api/internal/projects/${projectId}/sounds`, {
    headers: ai,
    data: { prompt: 'a short whoosh', effectId, description: 'short airy whoosh, quick tail', tags: ['swing', 'whoosh'] },
  });
  expect(made.status(), await made.text()).toBe(201);
  const asset = `asset:${((await made.json()) as { id: string }).id}`;
  const placed = await request.put(`/api/internal/effects/${effectId}/sounds`, {
    headers: ai,
    data: { sounds: [{ asset, start: 0.05, bus: 'whoosh' }, { asset, start: 0, start_at: 'impact', bus: 'impact' }] },
  });
  expect(placed.status(), await placed.text()).toBe(201);

  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: 'not found' }));
  await page.goto(`/p/${projectId}/e/${effectId}`);
  const bars = page.getByTestId('sound-bar');
  await expect(bars).toHaveCount(2);
  await expect(page.getByTestId('sound-group')).toContainText('Sound');
  await expect(page.getByTestId('sound-hint')).toBeVisible();

  // restart: both sounds are scheduled at their start
  await page.getByTestId('timeline').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Home');
  await expect.poll(async () => (await audioLog(page)).filter((e) => e.op === 'schedule').map((e) => e.t)).toEqual(expect.arrayContaining([0.05]));
  const impact = Number(JSON.parse(readFileSync(KNIGHT, 'utf8')).impact ?? 0);
  expect((await audioLog(page)).some((e) => e.op === 'schedule' && Math.abs((e.t ?? -1) - impact) < 1e-6)).toBe(true);
  await expect(page.getByTestId('sound-hint')).toBeHidden(); // the click unlocked audio

  // seek: everything stops and nothing is scheduled while held
  await page.evaluate(() => ((window as unknown as { __fxAudioLog: LogEntry[] }).__fxAudioLog.length = 0));
  await page.getByTestId('ruler').click({ position: { x: 4, y: 4 } });
  await page.waitForTimeout(300);
  const held = await audioLog(page);
  expect(held.some((e) => e.op === 'hold')).toBe(true);
  expect(held.filter((e) => e.op === 'schedule')).toEqual([]);

  // Delete a sound bar, undo
  await bars.nth(0).click();
  await expect(page.getByTestId('sound-inspector')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(bars).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(bars).toHaveCount(2);

  // change the gain in the inspector, save, reload: the same list
  await bars.nth(1).click();
  await page.getByTestId('sound-gain').fill('-3');
  await page.keyboard.press('Control+s');
  await page.getByRole('dialog').getByRole('button', { name: /save/i }).click();
  await expect(page.getByRole('status').filter({ hasText: /Saved as version/ })).toBeVisible();
  const saved = await (await request.get(`/api/effects/${effectId}/versions/latest`)).json();
  expect(saved.graph.sounds).toEqual([
    { asset, start: 0.05, bus: 'whoosh' },
    { asset, start: 0, start_at: 'impact', gain: -3, bus: 'impact' },
  ]);
  await page.reload();
  await expect(bars).toHaveCount(2);
  await bars.nth(1).click();
  await expect(page.getByTestId('sound-gain')).toHaveValue('-3');
});

test('starter library sounds (no key, no sound model) play in the browser preview', async ({ page, request }) => {
  const projectId = await createProject(request, 'Starter sound');
  const imported = await request.post(`/api/projects/${projectId}/effects/import`, { data: JSON.parse(readFileSync(KNIGHT, 'utf8')) });
  const effectId = ((await imported.json()) as { effect: { id: string } }).effect.id;
  const library = (await (await request.get('/api/sound-library')).json()) as { items: { name: string }[] };
  expect(library.items.map((s) => s.name)).toEqual(expect.arrayContaining(['hit', 'swing', 'boom', 'charge', 'wind']));
  const placed = await request.put(`/api/internal/effects/${effectId}/sounds`, {
    headers: ai,
    data: { sounds: [{ asset: 'lib:swing', start: 0.05, bus: 'whoosh' }, { asset: 'lib:hit', start: 0, start_at: 'impact', bus: 'impact' }] },
  });
  expect(placed.status(), await placed.text()).toBe(201);

  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: 'not found' }));
  const fetched = page.waitForResponse((r) => r.url().endsWith('/api/sound-library/hit.wav'));
  await page.goto(`/p/${projectId}/e/${effectId}`);
  const res = await fetched;
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toMatch(/audio\/wav/);
  const bars = page.getByTestId('sound-bar');
  await expect(bars).toHaveCount(2);
  await expect(page.getByTestId('sound-group')).toContainText('hit (starter)');

  await page.getByTestId('timeline').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Home');
  await expect
    .poll(async () => (await audioLog(page)).filter((e) => e.op === 'schedule').map((e) => e.key))
    .toEqual(expect.arrayContaining(['0:lib:swing', '1:lib:hit']));
});
