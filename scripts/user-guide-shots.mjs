// The screenshots of the user guide (docs/user/images), from a running app with a player build:
//
//   node scripts/user-guide-shots.mjs [--url http://127.0.0.1:5173] [--out docs/user/images]
//
// It resets the welcome for the local user (as Settings > Show the welcome again does) and makes the sample project.

import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const base = arg('--url', 'http://127.0.0.1:5173').replace(/\/$/, '');
const out = resolve(arg('--out', 'docs/user/images'));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' });
const page = await ctx.newPage();
const shot = (name, opts = {}) => page.screenshot({ path: join(out, `${name}.png`), ...opts });
const api = (path, method = 'GET', data) => page.request.fetch(`${base}/api${path}`, { method, data });

await api('/me/onboarding', 'PATCH', { reset: true });
await page.goto(`${base}/welcome`);
await page.getByRole('heading', { name: 'Welcome to PyroNudge' }).waitFor();
await page.waitForTimeout(1500);
await shot('welcome');
await page.getByTestId('welcome-next').click();
await page.getByTestId('choice-mcp').click();
await page.waitForTimeout(1200);
await shot('welcome-ai');
await page.getByTestId('welcome-next').click();
await page.getByTestId('make-sample').click();
await page.getByTestId('sample-effects').getByRole('listitem').nth(2).waitFor();
await page.getByTestId('welcome-next').click();
await page.getByTestId('welcome-tour').click();
await page.getByTestId('tour-card').waitFor();
await page.locator('[data-testid="viewport"][data-player="ready"]').waitFor({ timeout: 120_000 });
await page.waitForTimeout(2500);
await page.getByTestId('tour-next').click();
await page.waitForTimeout(600);
await shot('tour');
await page.keyboard.press('Escape');
await page.waitForTimeout(1800);
await shot('studio');

await page.keyboard.press('?');
await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor();
await page.waitForTimeout(300);
await shot('shortcuts');
await page.keyboard.press('Escape');

await page.getByTestId('export-button').click();
const dialog = page.getByRole('dialog', { name: /^Export / });
await dialog.waitFor();
await page.waitForTimeout(300);
await shot('export');
await page.keyboard.press('Escape');

await page.goto(`${base}/`);
await page.getByRole('row', { name: /Sample project/ }).first().waitFor();
await page.waitForTimeout(500);
await shot('projects');

await page.route('**/api/projects', (route) =>
  route.fulfill({
    status: 500,
    contentType: 'application/json',
    body: JSON.stringify({
      error: {
        code: 'internal',
        message:
          'The server ran into an unexpected problem and did not finish this. Your saved work is safe. Try again; if it happens again, the server log has the details under 3fa9c21b.',
        ref: '3fa9c21b',
      },
    }),
  }),
);
await page.reload();
await page.getByTestId('error-state').waitFor({ timeout: 20_000 });
await page.waitForTimeout(300);
await shot('error', { clip: { x: 0, y: 0, width: 960, height: 420 } });

await browser.close();
console.log(`Screenshots in ${out}`);
