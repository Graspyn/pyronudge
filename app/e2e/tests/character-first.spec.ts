import { join } from 'node:path';
import { expect, fixturesDir, test } from './fixtures';

// Characters as the way in (docs/archive/specs/50-character-first.md, section 4): the Characters tab comes first, the humanoid's
// page plays a move with its measured events as markers, "New effect for this move" opens the studio with impact at
// the contact marker, a dragged marker is kept, and an uploaded .glb shows its moves.

test('characters first: pick a move, make an effect for it, correct a marker, add a character', async ({ page, request }) => {
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: 'not found' }));
  const res = await request.post('/api/projects', { data: { name: 'Character first' } });
  const projectId = ((await res.json()) as { id: string }).id;

  // the cards come from /api/projects/:id/characters: count them once that answer is in, not on the first paint
  const listed = page.waitForResponse((r) => r.url().endsWith(`/api/projects/${projectId}/characters`) && r.ok());
  await page.goto(`/p/${projectId}`);
  await listed;
  const tabs = page.getByRole('tab');
  await expect(tabs.first()).toHaveText(/Characters/);
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  const cards = page.getByTestId('character-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('10 moves');

  // the humanoid: pick strike_heavy, the markers show its measured events
  await cards.first().click();
  await expect(page).toHaveURL(new RegExp(`/p/${projectId}/c/[0-9a-f-]{36}`));
  await page.getByTestId('move').filter({ hasText: 'strike heavy' }).click();
  await expect(page.getByTestId('move').filter({ hasText: 'strike heavy' })).toHaveAttribute('aria-selected', 'true');
  const contact = page.getByTestId('marker-contact');
  await expect(contact).toBeVisible();
  await expect(contact).toHaveAttribute('aria-label', /contact at 0\.49 s/);
  await expect(page.getByTestId('marker-windup')).toBeVisible();
  await expect(page.getByTestId('move-time')).toContainText('/ 1.10 s');

  // a new effect for the move: the studio opens with impact at the contact
  await page.getByRole('button', { name: 'New effect for this move' }).click();
  await expect(page).toHaveURL(new RegExp(`/p/${projectId}/e/[0-9a-f-]{36}$`));
  const effectId = page.url().split('/e/')[1]!;
  await expect(page.getByRole('navigation', { name: 'Location' })).toContainText('Humanoid');
  await expect(page.getByRole('navigation', { name: 'Location' })).toContainText('strike heavy');
  const latest = (await (await request.get(`/api/effects/${effectId}/versions/latest`)).json()) as { graph: { impact: number } };
  expect(latest.graph.impact).toBeCloseTo(0.4917, 3);
  await expect(page.locator('[data-testid="event-marker"][data-event="contact"]')).toHaveAttribute('title', /contact at 0\.49 s/);

  // back on the character page the effect is listed under the move; drag the contact marker later and reload
  await page.getByRole('navigation', { name: 'Location' }).getByRole('link', { name: 'strike heavy' }).click();
  await expect(page.getByRole('link', { name: 'Humanoid strike heavy' })).toBeVisible();
  const track = page.getByTestId('event-track');
  const box = (await track.boundingBox())!;
  const marker = (await page.getByTestId('marker-contact').boundingBox())!;
  await page.mouse.move(marker.x + marker.width / 2, marker.y + marker.height - 6);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, marker.y + marker.height - 6, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId('marker-contact')).toHaveAttribute('aria-label', /0\.66 s, set by hand/);
  await page.reload();
  await expect(page.getByTestId('marker-contact')).toHaveAttribute('aria-label', /0\.66 s, set by hand/);

  // add a character: its moves appear
  await page.getByRole('navigation', { name: 'Location' }).getByRole('link', { name: 'Character first' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add character' }).click();
  // the upload, then the refetched list with the new character: under load either can take a while
  const relisted = page.waitForResponse(
    async (r) =>
      r.url().endsWith(`/api/projects/${projectId}/characters`) &&
      r.ok() &&
      ((await r.json()) as { items: unknown[] }).items.length === 3,
    { timeout: 30_000 },
  );
  await (await chooser).setFiles([join(fixturesDir, 'characters/test_slow.glb')]);
  await relisted;
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(2)).toContainText('test_slow');
  await expect(cards.nth(2)).toContainText('2 moves');
  await cards.nth(2).click();
  await expect(page.getByTestId('move')).toHaveText([/attack overhead/, /idle/]);
});
