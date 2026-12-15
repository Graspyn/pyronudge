// The hero exemplar gallery (spec 80a): browse the 48 exemplars as looping clips from "New effect" and from the studio,
// then start an effect from one in another colour and on another move.

import type { Page } from '@playwright/test';
import { createProject, expect, test } from './fixtures';

function watchConsole(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`${r.status()} ${new URL(r.url()).pathname}`);
  });
  return errors;
}

/**
 * What a machine without the player build and without Godot answers in the studio (the player's files, the sound cue
 * sheet): not this feature's.
 */
function own(errors: string[]): string[] {
  const env = (e: string) => /\/player\/|\/sound-cues$/.test(e);
  const statuses = errors.filter((e) => /^\d{3} /.test(e));
  const foreign = statuses.filter(env).length;
  // each failed request also logs one "Failed to load resource" line
  let skip = foreign;
  return errors.filter((e) => {
    if (env(e)) return false;
    if (skip > 0 && e.startsWith('Failed to load resource')) {
      skip -= 1;
      return false;
    }
    return true;
  });
}

/** Screenshots for the pull request when SHOTS names a folder. */
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

/** True once the video has a frame to show. */
const playing = (page: Page, testId: string) =>
  expect
    .poll(() => page.getByTestId(testId).locator('video').first().evaluate((v: HTMLVideoElement) => v.readyState >= 2 && v.videoWidth > 0), {
      timeout: 15_000,
    })
    .toBe(true);

test('New effect opens the gallery; an exemplar becomes a new effect in another colour on another move', async ({ page, request }) => {
  const errors = watchConsole(page);
  const id = await createProject(request, 'Exemplar gallery');
  await page.goto(`/p/${id}?tab=effects`);
  await page.getByRole('button', { name: 'New effect' }).first().click();
  await shot(page, 'new-effect-dialog');
  await page.getByRole('dialog', { name: 'New effect' }).getByTestId('new-from-exemplar').click();

  const gallery = page.getByRole('dialog', { name: 'New effect from a hero exemplar' });
  await expect(gallery.getByTestId('exemplar-grid').getByRole('listitem')).toHaveCount(90);
  await gallery.getByRole('button', { name: /^Realistic/ }).click();
  await expect(gallery.getByTestId('exemplar-grid').getByRole('listitem')).toHaveCount(24);
  // an effect of a place plays with no character, so it skips the character and the move
  await gallery.getByTestId('exemplar-kind').selectOption('campfire');
  await expect(gallery.getByTestId('exemplar-grid').getByRole('listitem')).toHaveCount(1);
  await gallery.getByTestId('exemplar-realistic__campfire').click();
  await expect(gallery).toContainText('Plays on its own, with no character');
  await expect(gallery.getByLabel('Move')).toHaveCount(0);
  await gallery.getByTestId('exemplar-kind').selectOption('');
  await gallery.getByTestId('exemplar-realistic__spin_strike').click();
  await expect(gallery.getByTestId('exemplar-detail')).toContainText('Spin lightning strike');
  await playing(page, 'exemplar-detail');
  await playing(page, 'exemplar-realistic__spin_strike');
  await page.waitForTimeout(1200); // into the hit, for the screenshot
  await shot(page, 'gallery-new-effect');

  await gallery.getByRole('radio', { name: /^fire/ }).click();
  await expect(gallery.getByRole('radio', { name: /^fire/ })).toHaveAttribute('aria-checked', 'true');
  await expect(gallery.getByLabel('Move')).toHaveValue(/.+/);
  await expect(gallery.getByLabel('Move').locator('option:checked')).toHaveText(/strike spin \(as made\)/);
  await gallery.getByLabel('Move').selectOption({ label: (await gallery.getByLabel('Move').locator('option', { hasText: /^strike heavy/ }).textContent())! });
  await expect(gallery).toContainText('Set up on this move');
  await gallery.getByLabel('Name').fill('Fire spin');
  await shot(page, 'gallery-colour-and-move');
  await gallery.getByRole('button', { name: 'Create effect' }).click();

  await expect(page).toHaveURL(/\/e\/[0-9a-f-]{36}$/);
  const effectId = page.url().split('/').pop()!;
  const latest = (await (await request.get(`/api/effects/${effectId}/versions/latest`)).json()) as {
    note: string;
    graph: { palette: string; stage: { performer: { animation: string } }; layers: unknown[] };
  };
  expect(latest.graph.palette).toBe('fire');
  expect(latest.graph.stage.performer.animation).toBe('strike_heavy');
  expect(latest.note).toBe('From exemplar realistic__spin_strike, palette fire, fire kit, on Humanoid strike heavy');
  await expect(page.getByTestId('empty-viewport')).toHaveCount(0);
  expect(own(errors)).toEqual([]);
});

test('the studio starts the open effect from an exemplar as its next version', async ({ page, request }) => {
  // the studio's player and the gallery's clip both play here: on a 2-core CI runner with software WebGL this took 33 s
  test.slow();
  const errors = watchConsole(page);
  const id = await createProject(request, 'Exemplar studio');
  const made = await request.post(`/api/projects/${id}/effects`, { data: { name: 'Healing' } });
  const effectId = ((await made.json()) as { effect: { id: string } }).effect.id;
  await page.goto(`/p/${id}/e/${effectId}`);
  await expect(page.getByTestId('exemplars-button')).toBeEnabled();
  await shot(page, 'studio-exemplars-button');
  await page.getByTestId('exemplars-button').click();
  const gallery = page.getByRole('dialog', { name: 'Start from a hero exemplar' });
  await gallery.getByRole('button', { name: /^Stylized/ }).click();
  await gallery.getByTestId('exemplar-stylized__heal_aura').click();
  await playing(page, 'exemplar-detail');
  await page.waitForTimeout(900);
  await shot(page, 'gallery-studio');
  await gallery.getByRole('button', { name: 'Use this exemplar' }).click();
  await expect(gallery).toHaveCount(0);
  await expect(page.getByTestId('version-button')).toContainText('v2');
  await expect(page.getByText('Saved as version 2, from the exemplar.')).toBeVisible();
  await expect(page.getByTestId('empty-viewport')).toHaveCount(0);
  expect(own(errors)).toEqual([]);
});

test('an exemplar can be made in a style pack, and the packs have their own exemplars', async ({ page, request }) => {
  const errors = watchConsole(page);
  const id = await createProject(request, 'Exemplar packs');
  await page.goto(`/p/${id}?tab=effects`);
  await page.getByRole('button', { name: 'New effect' }).first().click();
  await page.getByRole('dialog', { name: 'New effect' }).getByTestId('new-from-exemplar').click();
  const gallery = page.getByRole('dialog', { name: 'New effect from a hero exemplar' });
  await gallery.getByRole('button', { name: /^Style packs/ }).click();
  await expect(gallery.getByTestId('exemplar-grid').getByRole('listitem')).toHaveCount(42);
  await gallery.getByTestId('exemplar-anime__light_hit').click();
  await expect(gallery.getByTestId('exemplar-detail')).toContainText('Anime');
  await playing(page, 'exemplar-detail');
  await shot(page, 'gallery-style-packs');

  await gallery.getByRole('button', { name: /^Stylized/ }).click();
  await gallery.getByTestId('exemplar-stylized__projectile').click();
  await gallery.getByTestId('exemplar-look').selectOption('pixel');
  await expect(gallery).toContainText('Pixel art: the picture in blocks');
  await expect(gallery.getByRole('radio', { name: /^retro/ })).toHaveAttribute('aria-checked', 'true');
  await gallery.getByRole('button', { name: 'Create effect' }).click();
  await expect(page).toHaveURL(/\/e\/[0-9a-f-]{36}$/);
  const effectId = page.url().split('/').pop()!;
  const latest = (await (await request.get(`/api/effects/${effectId}/versions/latest`)).json()) as {
    note: string;
    graph: { style_pack: string; palette: string; layers: { type: string }[] };
  };
  expect(latest.graph).toMatchObject({ style_pack: 'pixel', palette: 'retro' });
  expect(latest.graph.layers.at(-1)?.type).toBe('stylize');
  expect(latest.note).toMatch(/^From exemplar stylized__projectile, pixel art pack/);
  expect(own(errors)).toEqual([]);
});
