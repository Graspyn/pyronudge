import { join } from 'node:path';
import { expect, fixturesDir, test } from './fixtures';

// A user character in the Library (docs/fxgraph-0.2.md, section 7): the upload reads the .glb, the mapping screen
// asks for the bones it could not find, and what the user picks is kept.
test('upload a character, map its bones, keep the mapping after a reload', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel('Name').fill('Character check');
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
  await page.getByRole('tab', { name: /Library/ }).click();

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Upload' }).click();
  await (await chooser).setFiles([join(fixturesDir, 'characters/RiggedFigure.glb')]);
  const tile = page.getByTestId('asset-tile');
  await expect(tile).toHaveCount(1);
  await expect(tile).toHaveAttribute('data-kind', 'character');

  await tile.click();
  const panel = page.getByTestId('character-panel');
  await expect(panel).toContainText('Bones');
  await expect(panel.getByTestId('mapped-by')).toContainText('Choose a bone for');
  const save = panel.getByRole('button', { name: 'Save mapping' });
  await expect(save).toBeDisabled();

  const bones: Record<string, string> = {
    hips: 'torso_joint_1',
    chest: 'torso_joint_3',
    head: 'neck_joint_2',
    hand_l: 'arm_joint_L_3',
    hand_r: 'arm_joint_R_3',
    foot_l: 'leg_joint_L_5',
    foot_r: 'leg_joint_R_5',
  };
  for (const [anchor, bone] of Object.entries(bones)) await panel.locator(`select[data-anchor="${anchor}"]`).selectOption(bone);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(panel.getByTestId('mapped-by')).toContainText('set by you');

  await page.reload();
  await page.getByTestId('asset-tile').click();
  await expect(page.getByTestId('mapped-by')).toContainText('set by you');
  await expect(page.locator('select[data-anchor="head"]')).toHaveValue('neck_joint_2');
});

// Drag and drop on the Characters tab, with a Draco-compressed .glb: the API unpacks it (the player cannot read Draco)
// and the character is added like any other.
test('drop a Draco-compressed .glb on the Characters tab', async ({ page }) => {
  const { NodeIO } = await import('@gltf-transform/core');
  const { ALL_EXTENSIONS, KHRDracoMeshCompression } = await import('@gltf-transform/extensions');
  const draco3d = (await import('draco3dgltf')).default;
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'draco3d.encoder': await draco3d.createEncoderModule(), 'draco3d.decoder': await draco3d.createDecoderModule() });
  const doc = await io.read(join(fixturesDir, 'characters/test_profile.glb'));
  doc.createExtension(KHRDracoMeshCompression).setRequired(true);
  const packed = Buffer.from(await io.writeBinary(doc)).toString('base64');

  await page.goto('/');
  await page.getByRole('button', { name: 'New project' }).click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel('Name').fill('Draco drop');
  await dialog.getByRole('button', { name: 'Create project' }).click();
  await expect(page).toHaveURL(/\/p\/[0-9a-f-]{36}$/);
  await page.getByRole('tab', { name: /Characters/ }).click();

  const area = page.getByTestId('characters-drop');
  const data = await page.evaluateHandle(
    ([b64, name]) => {
      const dt = new DataTransfer();
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      dt.items.add(new File([bytes], name, { type: 'model/gltf-binary' }));
      return dt;
    },
    [packed, 'maus.glb'] as const,
  );
  await area.dispatchEvent('dragenter', { dataTransfer: data });
  await expect(area).toContainText('Drop .glb files to add them as characters');
  await area.dispatchEvent('drop', { dataTransfer: data });
  await expect(page.getByTestId('character-card').filter({ hasText: 'maus' })).toHaveCount(1);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
