// Spec 94d: the first run, the tour, the shortcuts sheet, error states, export and the update note.

import { createProject, expect, test } from './fixtures';

test('a new user gets the welcome, makes the sample project and takes the tour', async ({ page, request }) => {
  test.setTimeout(120_000); // the whole first run and the tour twice; the studio loads its player on a slow CI runner
  // the e2e server counts everyone as welcomed (ONBOARDING=done); a reset starts the first run for this user
  expect((await request.patch('/api/me/onboarding', { data: { reset: true } })).ok()).toBe(true);
  await page.route('**/api/onboarding/test-key', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, detail: 'No key is set.' }) }),
  );
  await page.goto('/');
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(page.getByRole('heading', { name: 'Welcome to PyroNudge' })).toBeVisible();
  await page.getByTestId('welcome-next').click();

  // how it works: the loop in five steps; setup stays skippable on every step
  await expect(page.getByTestId('welcome-how').getByRole('listitem')).toHaveCount(5);
  await expect(page.getByTestId('welcome-skip')).toBeVisible();
  await page.getByTestId('welcome-next').click();

  // the AI: MCP shows the command to add, an API key can be tested
  await page.getByTestId('choice-mcp').click();
  await expect(page.getByTestId('mcp-command')).toContainText('claude mcp add pyronudge -- npm run mcp --silent --prefix');
  await expect(page.getByTestId('mcp-live')).toBeVisible();
  await page.getByTestId('choice-key').click();
  await page.getByTestId('test-key').click();
  await expect(page.getByTestId('key-result')).toContainText('No key is set.');
  await page.getByTestId('welcome-next').click();

  // the sample project: three effects
  await page.getByTestId('make-sample').click();
  await expect(page.getByTestId('sample-effects').getByRole('listitem')).toHaveCount(3);
  await page.getByTestId('welcome-next').click();

  // ready: open the fireball with the tour
  await page.getByTestId('welcome-tour').click();
  await expect(page.getByTestId('studio')).toBeVisible();
  const card = page.getByTestId('tour-card');
  await expect(card).toContainText('1 of 19');
  await expect(page.getByTestId('tour-part')).toContainText('Part 1 of 4: Look around');
  await page.getByTestId('tour-next').click();
  await expect(card).toContainText('2 of 19');
  await page.keyboard.press('ArrowLeft');
  await expect(card).toContainText('1 of 19');
  // Skip this part jumps to the first step of the next part
  await page.getByTestId('tour-skip-part').click();
  await expect(page.getByTestId('tour-part')).toContainText('Part 2 of 4: Make it');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tour')).toHaveCount(0);
  await expect(page).not.toHaveURL(/tour=1/);

  const state = await (await request.get('/api/me/onboarding')).json();
  expect(state.done).toBe(true);
  expect(state.aiMode).toBe('api_key');
  expect(state.tourDoneAt).not.toBeNull();

  // Help > Take the tour brings it back; Done on the last step ends it
  await page.getByTestId('help-menu').click();
  await page.getByRole('menuitem', { name: 'Take the tour' }).click();
  // part by part to the last part (each click waits for a steady frame, slow while the player runs on CI), then Next
  for (let i = 0; i < 3; i++) await page.getByTestId('tour-skip-part').click();
  await expect(page.getByTestId('tour-part')).toContainText('Part 4 of 4: Keep and export');
  for (let i = 0; i < 3; i++) await page.getByTestId('tour-next').click();
  await expect(card).toContainText('19 of 19');
  await expect(page.getByTestId('tour-skip-part')).toHaveCount(0); // the last part has no next part
  await page.getByTestId('tour-next').click();
  await expect(page.getByTestId('tour')).toHaveCount(0);

  // a welcomed user stays on the projects page
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  await expect(page.getByRole('row', { name: /Sample project/ })).toBeVisible();
});

test('with an upload endpoint the welcome asks once whether to help improve the tool (spec 94c)', async ({ page, request }) => {
  expect((await request.patch('/api/me/onboarding', { data: { reset: true } })).ok()).toBe(true);
  let consent: 'unasked' | 'yes' | 'no' = 'unasked';
  const status = () => ({
    consent,
    cc0: false,
    answeredAt: consent === 'unasked' ? null : new Date().toISOString(),
    endpoint: 'https://collect.test',
    operator: { contact: 'privacy@example.org', privacyUrl: null, retentionDays: 365, region: 'EU' },
    operatorError: null,
    installId: '00000000-0000-4000-8000-000000000000',
    queue: { items: 0, bytes: 0, byKind: {} },
  });
  let patched: unknown = null;
  await page.route('**/api/me/contribute', async (route) => {
    if (route.request().method() === 'PATCH') {
      patched = route.request().postDataJSON();
      consent = 'no';
    }
    // the real status has more fields; the welcome reads only these
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...(await (await route.fetch()).json()), ...status() }) });
  });
  await page.goto('/welcome');
  await expect(page.getByRole('listitem').filter({ hasText: 'Help improve' })).toBeVisible();
  await page.getByTestId('welcome-next').click(); // Get started
  await page.getByTestId('welcome-next').click(); // how it works
  await page.getByTestId('welcome-next').click(); // the AI: decide later
  await page.getByTestId('welcome-next').click(); // the sample: skip
  await expect(page.getByTestId('welcome-improve')).toBeVisible();
  await expect(page.getByTestId('welcome-next')).toBeDisabled(); // a clear yes or no first
  await page.getByTestId('consent-no').click();
  await expect(page.getByTestId('welcome-improve')).toContainText('Everything stays on this computer');
  expect(patched).toEqual({ consent: false });
  await page.getByTestId('welcome-next').click();
  await expect(page.getByRole('heading', { name: 'You are set' })).toBeVisible();
  await page.getByTestId('welcome-projects').click();
  // answered in the welcome: the standalone question does not come up afterwards
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  await expect(page.getByTestId('consent-step')).toHaveCount(0);
});

test('? shows the keyboard shortcuts, but not while typing', async ({ page, request }) => {
  await createProject(request, 'Keys');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  await page.keyboard.press('?');
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Save a version');
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  // in a text field ? is a character
  await page.getByRole('button', { name: 'New project' }).click();
  const name = page.getByRole('dialog', { name: 'New project' }).getByLabel('Name');
  await name.type('What?');
  await expect(name).toHaveValue('What?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // the Help menu opens it too
  await page.getByTestId('help-menu').click();
  await page.getByRole('menuitem', { name: /Keyboard shortcuts/ }).click();
  await expect(sheet).toBeVisible();
});

test('a server that is down or fails says what happened and what to do, with Try again', async ({ page }) => {
  let fail: 'down' | 'error' | null = 'down';
  await page.route('**/api/projects', (route) => {
    if (fail === 'down') return route.abort('connectionrefused');
    if (fail === 'error') {
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'internal', message: 'The server ran into an unexpected problem.', ref: 'abcd1234' } }),
      });
    }
    return route.continue();
  });
  await page.goto('/');
  const err = page.getByTestId('error-state');
  await expect(err).toContainText('The app server is not reachable', { timeout: 15_000 }); // after two retries
  await expect(err).toContainText('npm run dev');
  fail = 'error';
  await err.getByRole('button', { name: 'Try again' }).click();
  await expect(err).toContainText('Reference abcd1234', { timeout: 15_000 });
  fail = null;
  await err.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('error-state')).toHaveCount(0);
});

test('export: a Godot package and the graph download from the studio', async ({ page, request }) => {
  const id = await createProject(request, 'Export check');
  const made = await request.post(`/api/projects/${id}/effects/from-exemplar`, { data: { exemplar: 'stylized__projectile', name: 'Fireball' } });
  const effect = (await made.json()).effect;
  await page.route('**/player/**', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto(`/p/${id}/e/${effect.id}`);
  await page.getByTestId('export-button').click();
  const dialog = page.getByRole('dialog', { name: 'Export Fireball' });
  await expect(dialog).toContainText('Version 1.');
  let download = page.waitForEvent('download');
  await dialog.getByTestId('export-download').click();
  expect((await download).suggestedFilename()).toBe('fireball-godot.zip');
  await expect(dialog.getByTestId('export-done')).toContainText('fireball-godot.zip');
  await dialog.getByText('Effect graph (.fx.json)').click();
  download = page.waitForEvent('download');
  await dialog.getByTestId('export-download').click();
  expect((await download).suggestedFilename()).toBe('fireball.fx.json');
});

test('a newer release shows an update note in the bar', async ({ page }) => {
  await page.route('**/api/app/version', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: '0.1.0', latest: '0.2.0', updateAvailable: true, releaseUrl: 'http://127.0.0.1/r', checks: true, appDir: '/x' }),
    }),
  );
  await page.goto('/settings');
  await expect(page.getByTestId('update-note')).toHaveText('Update 0.2.0 available');
  await expect(page.getByTestId('version-line')).toContainText('version 0.2.0 is out');
});
