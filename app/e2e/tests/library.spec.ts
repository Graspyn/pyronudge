import { join } from 'node:path';
import { expect, fixturesDir, test } from './fixtures';

test('create a project, upload a PNG and an MP4, reload, delete one, refuse a renamed .exe', async ({ page }) => {
  await page.goto('/');

  // create the project through the dialog
  await page.getByRole('button', { name: 'New project' }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel('Name').fill('Library check');
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('navigation', { name: 'Location' })).toContainText('Library check');

  await page.getByRole('tab', { name: /Library/ }).click();
  await expect(page).toHaveURL(/tab=library/);

  // upload both through the file chooser
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Upload' }).click();
  await (await chooser).setFiles([join(fixturesDir, 'flare.png'), join(fixturesDir, 'clip.mp4')]);

  const tiles = page.getByTestId('asset-tile');
  await expect(tiles).toHaveCount(2);
  await expect(page.getByTestId('upload-row').filter({ hasText: 'Uploaded' })).toHaveCount(2);

  // both have a thumbnail (picture) or poster (video) that loaded
  const thumbsLoaded = async () =>
    tiles.locator('img').evaluateAll((imgs) => imgs.map((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0));
  await expect.poll(thumbsLoaded).toEqual([true, true]);
  await expect(tiles.filter({ hasText: 'clip.mp4' })).toHaveAttribute('data-kind', 'video');
  await expect(tiles.filter({ hasText: 'flare.png' })).toHaveAttribute('data-kind', 'picture');

  // still there after a reload
  await page.reload();
  await expect(tiles).toHaveCount(2);
  await expect.poll(thumbsLoaded).toEqual([true, true]);

  // the detail panel shows the video with its facts
  await tiles.filter({ hasText: 'clip.mp4' }).click();
  const details = page.getByRole('complementary', { name: 'Asset details' });
  await expect(details).toContainText('video/mp4');
  await expect(details).toContainText('320 × 180 px');
  await expect(details).toContainText('0:02.0');
  await expect(details.getByTestId('detail-video')).toHaveAttribute('src', /\/api\/assets\/.+\/file$/);

  // filter by kind
  await page.getByRole('group', { name: 'Filter by kind' }).getByRole('button', { name: /Videos/ }).click();
  await expect(tiles).toHaveCount(1);
  await page.getByRole('group', { name: 'Filter by kind' }).getByRole('button', { name: /All/ }).click();
  await expect(tiles).toHaveCount(2);

  // delete the picture with the Delete key and the confirmation
  await tiles.filter({ hasText: 'flare.png' }).click();
  await expect(details).toContainText('640 × 400 px');
  await page.keyboard.press('Delete');
  const confirm = page.getByRole('dialog', { name: 'Delete file' });
  await expect(confirm).toContainText('flare.png');
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await expect(confirm).toBeHidden();
  await expect(tiles).toHaveCount(1);
  await expect(tiles.filter({ hasText: 'flare.png' })).toHaveCount(0);
  await page.reload();
  await expect(tiles).toHaveCount(1);
  await expect(tiles.first()).toContainText('clip.mp4');

  // a Windows program renamed to .png is refused by its real type
  const exe = Buffer.concat([Buffer.from('MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00\xff\xff', 'latin1'), Buffer.alloc(8192, 0x90)]);
  const chooser2 = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Upload' }).click();
  await (await chooser2).setFiles({ name: 'tool.png', mimeType: 'image/png', buffer: exe });
  const refused = page.getByTestId('upload-row').filter({ hasText: 'tool.png' });
  await expect(refused).toHaveAttribute('data-state', 'error');
  await expect(refused).toContainText('tool.png is not a supported file');
  await expect(tiles).toHaveCount(1);
});

test('the same file twice gives one asset', async ({ page, request }) => {
  const { createProject } = await import('./fixtures');
  const id = await createProject(request, 'Twice');
  await page.goto(`/p/${id}?tab=library`);
  for (let i = 0; i < 2; i++) {
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Upload' }).click();
    await (await chooser).setFiles(join(fixturesDir, 'flare.webp'));
    await expect(page.getByTestId('upload-row').last()).toHaveAttribute('data-state', i === 0 ? 'done' : 'duplicate');
  }
  await expect(page.getByTestId('asset-tile')).toHaveCount(1);
  await expect(page.getByTestId('upload-row').last()).toContainText('Already in the library');
});

test('a WebM video plays in the detail panel', async ({ page, request }) => {
  const { createProject } = await import('./fixtures');
  const id = await createProject(request, 'Playback');
  await page.goto(`/p/${id}?tab=library`);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Upload' }).click();
  await (await chooser).setFiles(join(fixturesDir, 'clip.webm'));
  await expect(page.getByTestId('upload-row')).toHaveAttribute('data-state', 'done');
  await page.getByTestId('asset-tile').click();
  const video = page.getByTestId('detail-video');
  await video.evaluate((v: HTMLVideoElement) => v.play());
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.1);
});
