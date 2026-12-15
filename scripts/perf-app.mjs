// Spec 94d.5: how fast the app starts, and whether a long studio session grows in memory. Drives a running app in
// headless Chromium (start it first, best as a production build: `npm run build -w @fx/web` then
// `npx vite preview` in app/web, with the API on 3001).
//
//   node scripts/perf-app.mjs start [--url http://127.0.0.1:4173] [--runs 5] [--out file.json]
//   node scripts/perf-app.mjs soak  [--url http://127.0.0.1:4173] [--minutes 30] [--every 30] [--out file.json]
//
// start: a cold load (new browser profile) and a warm reload of the projects page and of the studio, timed to the
// first paint, to the page being usable (projects listed, studio laid out) and, for the studio, to the live preview
// being ready.
// soak: one tab works through the sample project for the given minutes the way a user does (open an effect, play it,
// select layers, scrub, go back, open the next one; all in-app navigation, no reloads). Every --every seconds it forces
// a garbage collection and records the page's JS heap, DOM nodes and event listeners, and the resident memory of the
// whole browser (the player's WebAssembly memory is in it). The summary fits a line through the samples after a 3-minute warm-up.

import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { chromium } from 'playwright';

const mode = process.argv[2];
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const base = arg('--url', 'http://127.0.0.1:4173').replace(/\/$/, '');
const out = arg('--out', null);
const MARK = '--fx-perf-app'; // an unknown switch Chromium ignores; finds this run's processes in /proc
const args = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', MARK];

if (mode !== 'start' && mode !== 'soak') {
  console.error('Usage: node scripts/perf-app.mjs start|soak [--url ...] [--out file.json]');
  process.exit(1);
}

const ms = (t) => Math.round(t);
const median = (xs) => {
  const s = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b);
  if (!s.length) return null;
  return s[Math.floor((s.length - 1) / 2)];
};

async function sampleProject() {
  // the welcome would send the projects page to /welcome: count the user as welcomed (use a data folder for measuring)
  await fetch(`${base}/api/me/onboarding`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{"welcomed":true}' });
  const r = await fetch(`${base}/api/onboarding/sample-project`, { method: 'POST' });
  if (!r.ok) throw new Error(`Could not make the sample project: ${r.status} ${await r.text()}`);
  return r.json();
}

/** Resident memory of this run's Chromium (the browser process and every process under it), in MB; null off Linux. */
function browserRssMb() {
  try {
    const parent = new Map();
    const roots = [];
    for (const pid of readdirSync('/proc')) {
      if (!/^\d+$/.test(pid)) continue;
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
        parent.set(pid, stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
        if (readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(MARK)) roots.push(pid);
      } catch {
        // the process ended meanwhile
      }
    }
    const ours = new Set(roots);
    for (let grew = true; grew; ) {
      grew = false;
      for (const [pid, ppid] of parent) {
        if (!ours.has(pid) && ours.has(ppid)) {
          ours.add(pid);
          grew = true;
        }
      }
    }
    let kb = 0;
    for (const pid of ours) {
      try {
        const m = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'));
        if (m) kb += Number(m[1]);
      } catch {
        // ended
      }
    }
    return kb ? Math.round(kb / 1024) : null;
  } catch {
    return null;
  }
}

const paint = (page) =>
  page.evaluate(() => {
    const fcp = performance.getEntriesByName('first-contentful-paint')[0];
    return fcp ? fcp.startTime : null;
  });

async function timeLoad(page, url, ready, playerReady) {
  const t0 = Date.now();
  await page.goto(url);
  await ready();
  const usable = Date.now() - t0;
  let player = null;
  if (playerReady) {
    await page.locator('[data-testid="viewport"][data-player="ready"], [data-testid="viewport"][data-player="missing"]').waitFor({ timeout: 120_000 });
    player = Date.now() - t0;
  }
  const fp = await paint(page);
  return { firstPaintMs: fp === null ? null : ms(fp), usableMs: usable, playerReadyMs: player };
}

async function start() {
  const runs = Number(arg('--runs', '5'));
  const sample = await sampleProject();
  const fireball = sample.effects[0];
  const studioUrl = `${base}/p/${sample.project.id}/e/${fireball.id}`;
  const browser = await chromium.launch({ args });
  const rows = { projectsCold: [], projectsWarm: [], studioCold: [], studioWarm: [] };
  for (let i = 0; i < runs; i++) {
    for (const [cold, warm, url, studio] of [
      ['projectsCold', 'projectsWarm', `${base}/`, false],
      ['studioCold', 'studioWarm', studioUrl, true],
    ]) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await ctx.newPage();
      const ready = studio
        ? () => page.getByTestId('studio').waitFor()
        : () => page.getByRole('row', { name: /Sample project/ }).first().waitFor();
      rows[cold].push(await timeLoad(page, url, ready, studio));
      rows[warm].push(await timeLoad(page, url, ready, studio));
      await ctx.close();
    }
  }
  await browser.close();
  const sum = (list) => ({
    firstPaintMs: median(list.map((r) => r.firstPaintMs)),
    usableMs: median(list.map((r) => r.usableMs)),
    playerReadyMs: list[0].playerReadyMs === null ? null : median(list.map((r) => r.playerReadyMs)),
  });
  return { at: new Date().toISOString(), url: base, runs, median: Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, sum(v)])), rows };
}

/** Least-squares slope of y over x. */
function slope(points) {
  const n = points.length;
  if (n < 2) return null;
  const mx = points.reduce((a, p) => a + p[0], 0) / n;
  const my = points.reduce((a, p) => a + p[1], 0) / n;
  const num = points.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0);
  const den = points.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
  return den ? num / den : null;
}

async function soak() {
  const minutes = Number(arg('--minutes', '30'));
  const every = Number(arg('--every', '30')) * 1000;
  const sample = await sampleProject();
  const pid = sample.project.id;
  const browser = await chromium.launch({ args });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('HeapProfiler.enable');
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));

  const go = async (path) => {
    // in-app navigation, as a click on a link does: no reload, so anything the app leaks stays
    await page.evaluate((p) => {
      globalThis.history.pushState({}, '', p);
      globalThis.dispatchEvent(new globalThis.PopStateEvent('popstate'));
    }, path);
  };
  const samples = [];
  const t0 = Date.now();
  const measure = async (cycle) => {
    await cdp.send('HeapProfiler.collectGarbage');
    await page.waitForTimeout(500);
    const { metrics } = await cdp.send('Performance.getMetrics');
    const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
    const s = {
      minute: Math.round(((Date.now() - t0) / 60_000) * 100) / 100,
      cycle,
      jsHeapMb: Math.round((m.JSHeapUsedSize / 1048576) * 10) / 10,
      domNodes: m.Nodes,
      listeners: m.JSEventListeners,
      documents: m.Documents,
      frames: m.Frames,
      browserRssMb: browserRssMb(),
    };
    samples.push(s);
    process.stderr.write(`${JSON.stringify(s)}\n`);
  };

  await page.goto(`${base}/p/${pid}`);
  await page.getByRole('tablist', { name: 'Project' }).waitFor();
  let next = Date.now();
  let cycle = 0;
  while (Date.now() - t0 < minutes * 60_000) {
    const effect = sample.effects[cycle % sample.effects.length];
    await go(`/p/${pid}/e/${effect.id}`);
    await page.getByTestId('studio').waitFor({ timeout: 60_000 });
    await page.locator('[data-testid="viewport"][data-player="ready"], [data-testid="viewport"][data-player="missing"]').waitFor({ timeout: 120_000 });
    await page.keyboard.press('Home'); // play from the start
    await page.waitForTimeout(4000);
    const rows = page.getByTestId('layer-row');
    const n = await rows.count();
    for (let i = 0; i < Math.min(n, 4); i++) {
      await rows.nth(i).click();
      await page.waitForTimeout(400);
    }
    await page.keyboard.press('Space'); // hold
    await page.waitForTimeout(800);
    await page.keyboard.press('Space'); // play on
    await page.waitForTimeout(3000);
    await go(`/p/${pid}`);
    await page.getByRole('tablist', { name: 'Project' }).waitFor();
    await page.waitForTimeout(1500);
    cycle += 1;
    if (Date.now() >= next) {
      await measure(cycle);
      next = Date.now() + every;
    }
  }
  await measure(cycle);
  await browser.close();

  const warm = samples.filter((s) => s.minute >= 3);
  const fit = (key) => {
    const pts = warm.filter((s) => s[key] !== null && s[key] !== undefined).map((s) => [s.minute, s[key]]);
    const k = slope(pts);
    return k === null ? null : Math.round(k * 1000) / 1000;
  };
  const first = warm[0] ?? samples[0];
  const last = samples.at(-1);
  return {
    at: new Date().toISOString(),
    url: base,
    minutes,
    cycles: cycle,
    pageErrors: errors.length,
    firstErrors: errors.slice(0, 5),
    afterWarmup: { minute: first.minute, jsHeapMb: first.jsHeapMb, domNodes: first.domNodes, browserRssMb: first.browserRssMb },
    end: { minute: last.minute, jsHeapMb: last.jsHeapMb, domNodes: last.domNodes, browserRssMb: last.browserRssMb },
    perMinute: { jsHeapMb: fit('jsHeapMb'), domNodes: fit('domNodes'), listeners: fit('listeners'), browserRssMb: fit('browserRssMb') },
    samples,
  };
}

const result = mode === 'start' ? await start() : await soak();
const { samples: _samples, rows: _rows, ...summary } = result;
console.log(JSON.stringify(summary, null, 2));
if (out) {
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(resolve(out), `${JSON.stringify(result, null, 2)}\n`);
}
