// The README picture (docs/readme/studio.png before conversion), from a running app with a player build:
//
//   npm run dev   (in another terminal)
//   node scripts/readme-shot.mjs realistic__area_fire dark 2500 /tmp/studio.png 0.3 "<description>"
//
// Arguments: exemplar, preview stage, wait in ms, output file, playhead (0..1 of the effect), description text,
// camera nudge in px. It makes a project "My game" with the exemplar as an effect, opens it in the studio with the
// MCP tab chosen, holds the playhead and nudges the camera so the first-visit hint is gone. Convert the PNG to
// docs/readme/studio.webp (2880 x 1800, quality 88).
/* global document */

import { chromium } from 'playwright';
const base = 'http://127.0.0.1:5173';
const [exemplar, stage, waitMs, out] = [process.argv[2], process.argv[3] || 'dark', Number(process.argv[4] || 1500), process.argv[5] || 'studio.png'];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' });
const page = await ctx.newPage();
const api = async (path, method = 'GET', data) => { const r = await page.request.fetch(`${base}/api${path}`, { method, data }); if (!r.ok()) throw new Error(path + ' ' + r.status() + ' ' + await r.text()); return r.json(); };
await api('/me/onboarding', 'PATCH', { tourDone: true, welcomed: true, aiMode: 'mcp' });
const proj = await api('/projects', 'POST', { name: 'My game' });
const made = await api(`/projects/${proj.id}/effects/from-exemplar`, 'POST', { exemplar });
await page.addInitScript((s) => localStorage.setItem('pyronudge.previewStage', s), stage);
await page.goto(`${base}/p/${proj.id}/e/${made.effect.id}`);
await page.locator('[data-testid="viewport"][data-player="ready"]').waitFor({ timeout: 120_000 });
await page.keyboard.press('Escape');
await page.getByRole('button', { name: /^MCP$/ }).first().click().catch(() => console.log('no mcp toggle'));
await page.waitForTimeout(waitMs);
const t = Number(process.argv[6] || 0);
if (t) {
  await page.keyboard.press('Space');
  const ruler = page.locator('[data-testid="ruler"], [aria-label="Timeline"] [role="slider"]').first();
  const box = await ruler.boundingBox().catch(() => null);
  console.log('ruler', JSON.stringify(box));
  if (box) await page.mouse.click(box.x + box.width * t, box.y + box.height / 2);
  await page.waitForTimeout(4000);
}
const desc = process.argv[7];
if (desc) await page.getByRole('textbox').first().fill(desc);
const vp = await page.getByTestId('viewport').boundingBox();
const dx = Number(process.argv[8] || 4);
await page.mouse.move(vp.x + vp.width / 2, vp.y + vp.height * 0.15);
await page.mouse.down();
await page.mouse.move(vp.x + vp.width / 2 + dx, vp.y + vp.height * 0.15, { steps: 5 });
await page.mouse.up();
await page.mouse.move(5, 5);
// the software renderer here counts about 1 fps; that number says nothing about the app, so it is left out
await page.evaluate(() => { for (const s of document.querySelectorAll('span')) if (/^\d+ fps$|^– fps$/.test(s.textContent ?? '')) s.style.visibility = 'hidden'; });
await page.waitForTimeout(5000);
await page.screenshot({ path: out });
await browser.close();
console.log(out);
