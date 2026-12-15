// Starts the API and the web app together: `npm run dev`. Ctrl+C stops both.
// The API creates its database (PGlite in app/.data/db) on first start.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';

if (existsSync('.env')) process.loadEnvFile('.env');

// at most three lines of warnings (no .env, no or outdated player build); never blocks the start
spawnSync(process.execPath, [resolve(import.meta.dirname, 'setup.mjs'), '--quick'], { stdio: 'inherit' });

const apiPort = process.env.API_PORT || process.env.PORT || '3001';
const webPort = process.env.WEB_PORT || '5173';
const env = { ...process.env, PORT: apiPort, API_PORT: apiPort, WEB_PORT: webPort };
// npm runs each workspace in its own folder: make a relative DATA_DIR relative to where this was started
if (env.DATA_DIR) env.DATA_DIR = resolve(env.DATA_DIR);
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const watch = process.env.NO_WATCH ? 'start' : 'dev';

// a port that is taken is almost always an earlier `npm run dev` that still runs: say so instead of a stack trace
const free = (port) =>
  new Promise((ok) => {
    const s = createServer();
    s.once('error', () => ok(false));
    s.listen(Number(port), '127.0.0.1', () => s.close(() => ok(true)));
  });
for (const [port, what] of [
  [apiPort, 'API'],
  [webPort, 'web app'],
]) {
  if (!(await free(port))) {
    console.error(
      `Port ${port} (the ${what}) is already in use, most likely by PyroNudge started earlier (perhaps from another folder).\n` +
        'Stop it with Ctrl+C in its terminal, or close the program that uses the port, then run npm run dev again.' +
        (process.platform === 'win32' ? '' : '\nTo stop every running PyroNudge: pkill -f scripts/dev.mjs; pkill -f vite; pkill -f "tsx watch"'),
    );
    process.exit(1);
  }
}

// too many watched files (Linux): the live reload cannot start; the hint is printed once when a part stops
let watchLimit = false;
const WATCH_LIMIT = /EMFILE: too many open files, watch|ENOSPC: System limit for number of file watchers/;

const procs = [
  ['api', [npm, 'run', watch, '-w', '@fx/api']],
  ['web', [npm, 'run', 'dev', '-w', '@fx/web']],
].map(([name, [cmd, ...args]]) => {
  const child = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
  const prefix = (stream, out) => {
    let rest = '';
    stream.on('data', (chunk) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        if (WATCH_LIMIT.test(line)) watchLimit = true;
        out.write(`[${name}] ${line}\n`);
      }
    });
  };
  prefix(child.stdout, process.stdout);
  prefix(child.stderr, process.stderr);
  child.on('exit', (code) => {
    console.log(`[${name}] stopped${code ? ` with code ${code}` : ''}`);
    if (watchLimit && !stopping) {
      watchLimit = false;
      console.error(
        '\nThe system allows too few watched files for the live reload. Either start without it:\n' +
          '  NO_WATCH=1 npm run dev\n' +
          'or raise the limit once (Linux):\n' +
          '  echo -e "fs.inotify.max_user_watches=524288\\nfs.inotify.max_user_instances=512" | sudo tee /etc/sysctl.d/60-inotify.conf && sudo sysctl --system\n',
      );
    }
    stopAll(code ?? 0);
  });
  return child;
});

let stopping = false;
function stopAll(code) {
  if (stopping) return;
  stopping = true;
  for (const p of procs) if (p.exitCode === null) p.kill('SIGTERM');
  setTimeout(() => process.exit(code), 500).unref();
}
process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));

console.log(`Open http://127.0.0.1:${webPort} (API on port ${apiPort})`);
