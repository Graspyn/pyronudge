// Spec 94d.5: does every hero exemplar play smoothly at 60 fps? Runs the perf meter (engine/tools/measure_perf.gd) on
// each exemplar and checks the CPU side against a 60 fps frame (16.7 ms): the effect's own update must stay under a
// quarter of it at its worst frame (4.2 ms), leaving the rest to the game and the renderer. The GPU side is reported as
// the meter's estimates (draw calls, overdraw, fill); see docs/perf-budgets.md.
//
//   GODOT_PATH=/path/to/godot node scripts/perf-exemplars.mjs [--jobs 4] [--out docs/user/perf/exemplars.json]
//
// On Linux without a display it runs under xvfb-run. CPU numbers depend on the machine: the report names the CPU.

import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const godot = process.env.GODOT_PATH;
if (!godot) {
  console.error('Set GODOT_PATH to Godot 4.7.');
  process.exit(1);
}
const jobs = Number(arg('--jobs', '4'));
const out = arg('--out', null);
const FRAME_MS = 1000 / 60;
const CPU_LIMIT = FRAME_MS / 4;

const dir = join(root, 'effects', 'exemplars');
const files = readdirSync(dir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name !== 'clips')
  .flatMap((d) => readdirSync(join(dir, d.name)).filter((f) => f.endsWith('.fx.json')).map((f) => join(dir, d.name, f)))
  .sort();

const useXvfb = process.platform === 'linux' && !process.env.DISPLAY && existsSync('/usr/bin/xvfb-run');
const tmp = join(tmpdir(), `fx-perf-${process.pid}`);
mkdirSync(tmp, { recursive: true });

function measure(file) {
  const target = join(tmp, file.split('/').pop().replace('.fx.json', '.json'));
  const args = ['--rendering-driver', 'opengl3', '--path', join(root, 'engine'), '-s', 'tools/measure_perf.gd', '--', file, target];
  const [cmd, all] = useXvfb ? ['xvfb-run', ['-a', godot, ...args]] : [godot, args];
  return new Promise((done) => {
    const p = spawn(cmd, all, { stdio: ['ignore', 'ignore', 'ignore'] });
    const timer = setTimeout(() => p.kill('SIGKILL'), 180_000);
    p.on('close', () => {
      clearTimeout(timer);
      try {
        done({ file, perf: JSON.parse(readFileSync(target, 'utf8')) });
      } catch {
        done({ file, perf: null });
      }
    });
  });
}

const results = [];
let next = 0;
await Promise.all(
  Array.from({ length: jobs }, async () => {
    while (next < files.length) {
      const f = files[next++];
      const r = await measure(f);
      results.push(r);
      process.stderr.write(`${results.length}/${files.length} ${f.split('/').pop()}${r.perf ? '' : ' FAILED'}\n`);
    }
  }),
);
results.sort((a, b) => a.file.localeCompare(b.file));

const rows = results.map(({ file, perf }) => ({
  name: file.split('/').pop().replace('.fx.json', ''),
  ok: perf !== null,
  cpuPeakMs: perf?.peak?.cpu_ms ?? null,
  cpuMeanMs: perf?.mean?.cpu_ms ?? null,
  drawNodesPeak: perf?.peak?.draw_nodes ?? null,
  overdrawPeak: perf?.peak?.overdraw ?? null,
  fillPeak: perf?.peak?.fill ?? null,
  particlesPeak: perf?.peak?.particles ?? null,
  renderer: perf?.renderer ?? null,
}));
const measured = rows.filter((r) => r.ok);
const over = measured.filter((r) => r.cpuPeakMs > CPU_LIMIT);
const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))];
};
const summary = {
  at: new Date().toISOString(),
  cpu: cpus()[0]?.model ?? 'unknown',
  renderer: measured[0]?.renderer ?? null,
  exemplars: rows.length,
  measured: measured.length,
  cpuLimitMs: Math.round(CPU_LIMIT * 100) / 100,
  cpuPeakMs: { median: pct(measured.map((r) => r.cpuPeakMs), 0.5), p90: pct(measured.map((r) => r.cpuPeakMs), 0.9), max: Math.max(...measured.map((r) => r.cpuPeakMs)) },
  cpuMeanMs: { median: pct(measured.map((r) => r.cpuMeanMs), 0.5), max: Math.max(...measured.map((r) => r.cpuMeanMs)) },
  overCpuLimit: over.map((r) => `${r.name} (${r.cpuPeakMs} ms)`),
};
console.log(JSON.stringify(summary, null, 2));
if (out) {
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(resolve(out), `${JSON.stringify({ summary, rows }, null, 2)}\n`);
}
