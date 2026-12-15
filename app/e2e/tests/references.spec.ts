import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { APIRequestContext, Page } from '@playwright/test';
import { AI_TOKEN } from '../playwright.config';
import { createProject, effectsDir, expect, fixturesDir, test } from './fixtures';

// Spec 13: the user only collects references; textures, flipbooks and sounds are made by the AI. The texture tools are
// a stand-in in this run (playwright.config.ts); "the AI" is a request with the MCP token, as the MCP server would be.

const asAi = { authorization: `Bearer ${AI_TOKEN}` };

async function upload(request: APIRequestContext, projectId: string, name: string, mimeType: string, kind?: string) {
  const res = await request.post(`/api/projects/${projectId}/assets${kind ? `?kind=${kind}` : ''}`, {
    multipart: { file: { name, mimeType, buffer: await readFile(join(fixturesDir, name)) } },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function knight(request: APIRequestContext, projectId: string) {
  const graph = JSON.parse(await readFile(join(effectsDir, 'stylized-mobile/knight__melee_hit__team_blue.fx.json'), 'utf8'));
  const res = await request.post(`/api/projects/${projectId}/effects/import`, { data: graph });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { effect: { id: string } }).effect.id;
}

/** The studio without the Godot player (not built in every run). */
async function openStudio(page: Page, projectId: string, effectId: string) {
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto(`/p/${projectId}/e/${effectId}`);
  await expect(page.getByTestId('studio')).toBeVisible();
}

test('the Library holds references only: no convert or flipbook actions, no textures', async ({ page, request }) => {
  const projectId = await createProject(request, 'Library references');
  const pictureId = await upload(request, projectId, 'flare.png', 'image/png');
  // the AI makes a texture from the picture (as over MCP): it does not show in the Library
  const tex = await request.post(`/api/internal/projects/${projectId}/assets/${pictureId}/convert`, {
    data: { as: 'texture', kind: 'glow' },
    headers: asAi,
  });
  expect(tex.status()).toBe(201);
  // a normal request is refused, and uploads cannot be textures
  expect((await request.post(`/api/internal/projects/${projectId}/assets/${pictureId}/convert`, { data: { as: 'texture' } })).status()).toBe(403);
  const asTexture = await request.post(`/api/projects/${projectId}/assets?kind=texture`, {
    multipart: { file: { name: 'flare.webp', mimeType: 'image/webp', buffer: await readFile(join(fixturesDir, 'flare.webp')) } },
  });
  expect(asTexture.status()).toBe(400);

  await page.goto(`/p/${projectId}?tab=library`);
  const filters = page.getByRole('group', { name: 'Filter by kind' }).getByRole('button');
  await expect(filters).toHaveText([/^All/, /^Pictures/, /^Videos/, /^Keyframes/, /^Generated/, /^Characters/]);
  const tiles = page.getByTestId('asset-tile');
  await expect(tiles).toHaveCount(1);
  await tiles.first().click();
  const details = page.getByRole('complementary', { name: 'Asset details' });
  await expect(details).toContainText('flare.png');
  await expect(details.getByRole('button', { name: 'Convert to texture' })).toHaveCount(0);
  await expect(details.getByRole('button', { name: 'Make flipbook' })).toHaveCount(0);
  await expect(page.getByTestId('library-purpose')).toContainText('made by the AI');

  // the generate panel makes references: pictures and videos, no sounds, no texture use
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Generate' });
  await expect(panel.getByTestId('generate-purpose')).toHaveText('Generate a picture to use as a reference');
  await expect(panel.getByRole('group', { name: 'What to generate' }).getByRole('button')).toHaveText(['Picture', 'Video']);
  await expect(panel.getByLabel('Use').locator('option')).toHaveText(['Reference (as written)', 'Keyframe (one effect frame on black)']);
});

test('attach pictures, keyframes and a trimmed video to an effect; they are still there in order after a reload', async ({ page, request }) => {
  const projectId = await createProject(request, 'Effect references');
  await upload(request, projectId, 'flare.png', 'image/png');
  await upload(request, projectId, 'flare.jpg', 'image/jpeg', 'keyframe');
  await upload(request, projectId, 'flare.webp', 'image/webp', 'keyframe');
  await upload(request, projectId, 'clip.webm', 'video/webm');
  const effectId = await knight(request, projectId);
  await openStudio(page, projectId, effectId);
  const left = page.getByRole('complementary', { name: 'References' });

  await left.getByLabel('Describe the effect').fill('A blue slash that leaves ice shards');

  // two pictures from the library, one with a note
  const pictures = left.locator('[data-section="pictures"]');
  await pictures.getByRole('button', { name: 'Add from library' }).click();
  await pictures.getByTestId('library-pick').filter({ hasText: 'flare.png' }).click();
  await pictures.getByTestId('library-pick').filter({ hasText: 'flare.jpg' }).click();
  await expect(pictures.getByTestId('picture-ref')).toHaveCount(2);
  await pictures.getByLabel('Note for flare.png').fill('the colours');
  await pictures.getByLabel('Note for flare.png').press('Enter');

  // three keyframes: first, centre, end
  await left.getByRole('button', { name: /^Keyframes/ }).click();
  const keys = left.locator('[data-section="keyframes"]');
  await expect(keys.getByTestId('keyframe-slot')).toHaveCount(3);
  await keys.getByRole('button', { name: 'Add the first keyframe' }).click();
  for (const name of ['flare.webp', 'flare.png', 'flare.jpg']) await keys.getByTestId('library-pick').filter({ hasText: name }).click();
  await expect(keys.getByTestId('keyframe-slot')).toHaveText([/^First/, /^Centre/, /^End/]);
  await keys.getByLabel('Time of flare.webp in percent').fill('0');
  await keys.getByLabel('Time of flare.jpg in percent').fill('100');
  // swap the centre and the end
  await keys.getByRole('button', { name: 'Move flare.jpg earlier' }).click();

  // a video, trimmed to the part that matters
  await left.getByRole('button', { name: /^Video/ }).click();
  const video = left.locator('[data-section="video"]');
  await video.getByRole('button', { name: 'Add from library' }).click();
  await video.getByTestId('library-pick').filter({ hasText: 'clip.webm' }).click();
  await expect(video.getByTestId('video-ref')).toHaveCount(1);
  await video.getByLabel('Trim start').fill('0.2');
  await video.getByLabel('Trim end').fill('0.6');
  await expect(video.getByTestId('trim-text')).toHaveText('0.2 s to 0.6 s');

  // the effect agent is on in this run: it reads the references, so there is no note saying they are not read
  await expect(left.getByTestId('references-not-read')).toHaveCount(0);
  await expect(left.getByTestId('references-saved')).toHaveText('');
  await expect.poll(async () => (await (await request.get(`/api/effects/${effectId}/references`)).json()).references.length).toBe(6);

  await page.reload();
  await expect(left.getByLabel('Describe the effect')).toHaveValue('A blue slash that leaves ice shards');
  await expect(pictures.getByTestId('picture-ref')).toHaveText([/flare\.png/, /flare\.jpg/]);
  await expect(pictures.getByLabel('Note for flare.png')).toHaveValue('the colours');
  if ((await keys.getByTestId('keyframe-slot').count()) === 0) await left.getByRole('button', { name: /^Keyframes/ }).click();
  await expect(keys.getByTestId('keyframe-slot')).toHaveText([/^First/, /^Centre/, /^End/]);
  expect(await keys.locator('figure img').evaluateAll((imgs) => imgs.map((i) => i.getAttribute('alt')))).toEqual([
    'flare.webp',
    'flare.jpg',
    'flare.png',
  ]);
  await expect(keys.getByLabel('Time of flare.webp in percent')).toHaveValue('0');
  await expect(keys.getByLabel('Time of flare.jpg in percent')).toHaveValue('100');
  if ((await video.getByTestId('video-ref').count()) === 0) await left.getByRole('button', { name: /^Video/ }).click();
  await expect(video.getByTestId('trim-text')).toHaveText('0.2 s to 0.6 s');

  // the stored order, as the effect agent will read it
  const stored = (await (await request.get(`/api/effects/${effectId}/references`)).json()) as {
    references: { role: string; asset: { fileName: string }; time: number | null; startS: number | null; endS: number | null }[];
  };
  expect(stored.references.filter((r) => r.role === 'keyframe').map((r) => [r.asset.fileName, r.time])).toEqual([
    ['flare.webp', 0],
    ['flare.jpg', 1],
    ['flare.png', null],
  ]);
  expect(stored.references.find((r) => r.role === 'motion')).toMatchObject({ startS: 0.2, endS: 0.6 });
});

test('"Made for this effect" lists an AI texture and the layer that uses it', async ({ page, request }) => {
  const projectId = await createProject(request, 'Made for effect');
  const pictureId = await upload(request, projectId, 'flare.png', 'image/png');
  const effectId = await knight(request, projectId);
  // the AI makes a texture for the effect and puts it on layer 0, a flipbook it does not use yet
  const tex = await request.post(`/api/internal/projects/${projectId}/assets/${pictureId}/convert`, {
    data: { as: 'texture', kind: 'smoke', effectId },
    headers: asAi,
  });
  expect(tex.status()).toBe(201);
  const textureId = ((await tex.json()) as { id: string }).id;
  const fb = await request.post(`/api/internal/projects/${projectId}/flipbooks`, {
    data: { imageAssetId: pictureId, kind: 'puff', mode: 'animate', effectId, description: 'a soft puff of grey smoke', tags: ['puff', 'smoke'] },
    headers: asAi,
  });
  expect(fb.status()).toBe(201);
  const set = await request.post(`/api/internal/effects/${effectId}/layer-texture`, { data: { layer: 0, assetId: textureId }, headers: asAi });
  expect(set.status()).toBe(201);

  await openStudio(page, projectId, effectId);
  const made = page.getByTestId('made-for-effect');
  await expect(made.getByTestId('made-asset')).toHaveCount(2);
  const texture = made.getByTestId('made-asset').filter({ hasText: 'flare-smoke.png' });
  await expect(texture).toHaveAttribute('data-kind', 'texture');
  await expect(texture.getByTestId('made-used-by')).toHaveText(/layer 1 /);
  const flipbook = made.getByTestId('made-asset').filter({ hasText: 'flare-flipbook.png' });
  await expect(flipbook.getByTestId('made-used-by')).toHaveText(' · not used');
  await expect.poll(() => flipbook.getByTestId('made-flipbook-playing').evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);

  // the Inspector names the texture, it is not an id to type
  await page.getByTestId('layer-row').first().click();
  const chip = page.getByTestId('inspector').getByTestId('texture-asset');
  await expect(chip).toHaveText(/flare-smoke\.png/);
  await expect(page.getByTestId('inspector').getByRole('textbox', { name: /Textures 1/ })).toHaveCount(0);

  // it can be deleted from the list
  await flipbook.getByRole('button', { name: 'Delete flare-flipbook.png' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(made.getByTestId('made-asset')).toHaveCount(1);
});

test('New texture makes a texture for the effect with its settings, and Use puts it on the selected layer', async ({ page, request }) => {
  const projectId = await createProject(request, 'New texture');
  const effectId = await knight(request, projectId);
  await openStudio(page, projectId, effectId);
  const made = page.getByTestId('made-for-effect');
  await made.getByTestId('new-texture').click();
  const form = page.getByTestId('texture-maker');
  await form.getByLabel('What it shows').fill('a round soft glow');
  await form.getByLabel('Kind').selectOption('smoke');
  await form.getByLabel('Look').selectOption('realistic');
  await form.getByLabel('Who paints it').selectOption('local');
  await form.getByText('Size and brightness').click();
  await form.getByLabel('Size').selectOption('256x256');
  await form.getByLabel('Darkest grey').fill('0.8');
  await form.getByLabel('Brightest grey').fill('0.3');
  await expect(form.getByRole('button', { name: 'Make texture' })).toBeDisabled();
  await form.getByLabel('Brightest grey').fill('0.9');
  await expect(form).toContainText('Costs nothing.');
  await form.getByRole('button', { name: 'Make texture' }).click();
  const tile = made.locator('[data-testid="made-asset"][data-kind="texture"]');
  await expect(tile).toHaveCount(1);
  await expect(tile.getByTestId('made-used-by')).toHaveText(' · not used');

  // Use puts it on the selected layer
  await page.getByTestId('layer-row').first().click();
  await tile.getByRole('button', { name: /^Use on layer 1 / }).click();
  await expect(tile.getByTestId('made-used-by')).toHaveText(/layer 1 /);
  await expect(page.getByTestId('inspector').getByTestId('texture-asset')).toBeVisible();
  await expect(page.getByLabel('unsaved changes')).toBeVisible();
});
