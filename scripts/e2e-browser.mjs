#!/usr/bin/env node
// Before `npm run e2e`: Playwright's Chromium is downloaded once per Playwright version, outside the repository. When
// it is missing (a fresh machine, or Playwright was updated), fetch it, so the run does not fail in every test.
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright';

if (process.env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD) process.exit(0);
try {
  // the tests launch headless, which uses its own build: launching is the only sure check
  await (await chromium.launch()).close();
} catch (err) {
  if (!/Executable doesn't exist/i.test(String(err))) process.exit(0); // another problem: the run says what it is
  console.log('Playwright has no Chromium here yet: downloading it once (about 150 MB) ...');
  const r = spawnSync('npx', ['playwright', 'install', 'chromium'], { stdio: 'inherit', shell: process.platform === 'win32' });
  process.exit(r.status ?? 1);
}
