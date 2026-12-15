import { join } from 'node:path';
import { expect, fixturesDir, test } from './fixtures';

// "Use on another character" (docs/archive/specs/50-character-first.md, section 3): from the character page, an effect made for
// the humanoid's strike_heavy is copied onto an uploaded character's move. The new effect opens in the studio, set up
// on that character and move; the original stays. test_slow.glb's sword bone is guessed as the grip, so the weapon
// tip is a stand-in and the dialog says so before the effect opens.

test('use an effect on another character from the character page', async ({ page, request }) => {
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: 'not found' }));
  const projectId = ((await (await request.post('/api/projects', { data: { name: 'Retarget' } })).json()) as { id: string }).id;
  type Listed = { id: string; source: string; name: string };
  const list = async () => ((await (await request.get(`/api/projects/${projectId}/characters`)).json()) as { items: Listed[] }).items;
  const [humanoid] = await list();
  const moves = ((await (await request.get(`/api/characters/${humanoid!.id}`)).json()) as { moves: { id: string; name: string }[] }).moves;
  const heavy = moves.find((m) => m.name === 'strike_heavy')!;
  const graph = { format: 'fxgraph', version: '0.2', length: 1, layers: [{ type: 'trail', width: 0.3 }] };
  const made = await request.post(`/api/projects/${projectId}/effects`, { data: { name: 'Heavy swing', graph, moveId: heavy.id } });
  expect(made.status()).toBe(201);
  const originalId = ((await made.json()) as { effect: { id: string } }).effect.id;

  // add the second character
  await page.goto(`/p/${projectId}`);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add character' }).click();
  await (await chooser).setFiles([join(fixturesDir, 'characters/test_slow.glb')]);
  await expect(page.getByTestId('character-card')).toHaveCount(3, { timeout: 30_000 });
  const slow = (await list()).find((c) => c.source.startsWith('asset:'))!;

  // the humanoid's strike_heavy lists the effect; its menu offers "Use on another character"
  await page.getByTestId('character-card').first().click();
  await page.getByTestId('move').filter({ hasText: 'strike heavy' }).click();
  await page.getByRole('button', { name: 'Actions for Heavy swing' }).click();
  await page.getByRole('menuitem', { name: 'Use on another character' }).click();
  const dialog = page.getByRole('dialog', { name: 'Use Heavy swing on another character' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Character')).toHaveValue(slow.id); // another character than this one comes first
  await expect(dialog.getByLabel('Move').locator('option:checked')).toHaveText(/^attack overhead/); // a strike, like strike_heavy
  await dialog.getByRole('button', { name: 'Make the effect' }).click();

  // the stand-in weapon tip is named, then the new effect opens in the studio on that character and move
  const warned = page.getByRole('dialog', { name: 'Made, with stand-ins' });
  await expect(warned.getByTestId('retarget-warnings')).toContainText('weapon_tip');
  await warned.getByRole('button', { name: 'Open the new effect' }).click();
  await expect(page).toHaveURL(new RegExp(`/p/${projectId}/e/[0-9a-f-]{36}$`));
  const newId = page.url().split('/e/')[1]!;
  expect(newId).not.toBe(originalId);
  const location = page.getByRole('navigation', { name: 'Location' });
  await expect(location).toContainText(slow.name);
  await expect(location).toContainText('attack overhead');
  type Version = { graph: { stage: { performer: { character: string; animation: string } }; impact: number }; number: number };
  const latest = (await (await request.get(`/api/effects/${newId}/versions/latest`)).json()) as Version;
  expect(latest.graph.stage.performer).toMatchObject({ character: slow.source, animation: 'attack_overhead' });
  const original = (await (await request.get(`/api/effects/${originalId}/versions/latest`)).json()) as Version;
  expect(original.graph.stage.performer.character).toBe('default:fighter');
  expect(original.number).toBe(1);
});
