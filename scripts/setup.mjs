// npm run setup           one command from a fresh clone to a working studio, on Windows, macOS and Linux:
//                         .env, npm packages, Godot 4.7 (downloaded and checksum-checked when none is installed), the Web
//                         export templates, a Python environment for the texture tools (.venv), the database, the player
//                         build, then the checks. Exit 0: the studio can generate and preview effects.
// npm run doctor          the same checks, changes nothing (setup.mjs --check)
// options: --no-download   never download Godot or templates (use what is installed)
//          --no-python     skip the Python environment
//          --with-judge    also install the judge's CLIP runtime (pipeline/requirements-judge.txt)
//          --with-3d       also install Blender as a module for 3D flipbooks (pipeline/requirements-3d.txt, large; Python 3.13)
//          --full-templates  download the whole 1.3 GB template archive (for proxies that refuse range requests)
//          --yes           answer yes to every question
//          --json          print the report as JSON (with --check)
//          --quick         only the checks that need no program started (used by npm run dev)

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { exportWeb } from './lib/export-web.mjs';
import { GODOT_TAG, installGodot, installWebTemplates } from './lib/godot-release.mjs';
import { collect, formatTable, MIN_NODE, nodeMajor, parseEnv, setEnvKey, venvPython, warnings } from './lib/setup-check.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const flag = (f) => args.has(f);
const say = (s = '') => console.log(s);
const win = process.platform === 'win32';

if (flag('--quick')) {
  for (const l of warnings(collect({ root, quick: true }))) console.log(`! ${l}`);
  process.exit(0);
}

if (flag('--check')) {
  const report = collect({ root });
  if (flag('--json')) say(JSON.stringify(report, null, 2));
  else say(formatTable(report));
  process.exit(report.ready ? 0 : 1);
}

// ---- setup: fix what can be fixed, one step at a time ----------------------------------------------------------------

const problems = [];
const step = (n, title) => say(`\n[${n}/7] ${title}`);

async function ask(question) {
  if (flag('--yes') || !process.stdin.isTTY) return true;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} [Y/n] `);
  rl.close();
  return !/^n/i.test(answer.trim());
}

const envFile = join(root, '.env');
const readEnv = () => (existsSync(envFile) ? readFileSync(envFile, 'utf8') : '');
/** Sets KEY in .env unless the environment already sets it. */
function writeEnv(key, value) {
  if (process.env[key] || parseEnv(readEnv())[key] === value) return;
  writeFileSync(envFile, setEnvKey(readEnv(), key, value));
  say(`  wrote ${key} to .env`);
}

// 1. Node and the packages
step(1, 'Node and npm packages');
if (nodeMajor() < MIN_NODE) {
  say(`  Node ${MIN_NODE} or newer is needed, this is ${process.version}. Install it from https://nodejs.org and run npm run setup again.`);
  process.exit(1);
}
if (!existsSync(envFile)) {
  copyFileSync(join(root, '.env.example'), envFile);
  say('  created .env from .env.example (your keys go there; they are never printed)');
}
let report = collect({ root, quick: true });
if (report.checks.find((c) => c.id === 'deps' && !c.ok)) {
  say('  running npm install ...');
  const r = spawnSync(win ? 'npm.cmd' : 'npm', ['install'], { cwd: root, stdio: 'inherit', shell: win });
  if (r.status !== 0) {
    say('  npm install failed; fix the error above and run npm run setup again.');
    process.exit(1);
  }
} else say('  ok');

// 2. Godot
step(2, `Godot ${GODOT_TAG}`);
report = collect({ root });
let godot = report.godot && !report.checks.find((c) => c.id === 'godot' && !c.ok) ? report.godot : null;
if (godot) say(`  found ${godot.version} at ${godot.path}`);
else if (flag('--no-download')) problems.push(`Godot ${GODOT_TAG} is not installed (and --no-download was given). Install it and set GODOT_PATH in .env.`);
else {
  if (report.godot) say(`  found ${report.godot.version} at ${report.godot.path}, but this project needs 4.7; downloading ${GODOT_TAG} next to the project (your Godot stays as it is)`);
  try {
    const program = await installGodot({ root, say: (s) => say(`  ${s}`) });
    writeEnv('GODOT_PATH', program);
    report = collect({ root });
    godot = report.godot && !report.godot.wrongMinor ? report.godot : null;
    if (!godot) problems.push(`The downloaded Godot did not start (${program}). Run it once by hand to see why.`);
  } catch (e) {
    problems.push(`Godot download failed: ${e.message}`);
  }
}
if (godot && godot.kind !== 'flatpak') writeEnv('GODOT_PATH', godot.path);

// 3. the Web export templates (the player build needs them)
step(3, 'Web export templates');
if (!godot) say('  skipped: needs Godot');
else if (report.templates?.present) say(`  ok (${report.templates.dir})`);
else if (flag('--no-download')) problems.push(`The Web export templates are missing in ${report.templates.dir} (and --no-download was given).`);
else {
  try {
    await installWebTemplates({
      dir: report.templates.dir,
      full: flag('--full-templates'),
      say: (s) => say(`  ${s}`),
      confirmBig: (gb) => ask(`  The template archive is ${gb} GB. Download it?`),
    });
  } catch (e) {
    problems.push(`Template download failed: ${e.message}${flag('--full-templates') ? '' : ' (behind a proxy without range requests, try npm run setup -- --full-templates)'}`);
  }
  report = collect({ root });
}

/** The Python version that pipeline/requirements-3d.txt (bpy) is built for. */
const BPY_PYTHON = '3.13';

// 4. Python for the texture and flipbook tools (optional)
step(4, 'Python environment for the texture tools (optional)');
if (flag('--no-python')) say('  skipped (--no-python)');
else setupPython();

// 5. the database
step(5, 'Database');
{
  const env = { ...process.env };
  if (env.DATA_DIR) env.DATA_DIR = resolve(root, env.DATA_DIR);
  else if (parseEnv(readEnv()).DATA_DIR) env.DATA_DIR = resolve(root, parseEnv(readEnv()).DATA_DIR);
  const r = spawnSync(win ? 'npm.cmd' : 'npm', ['run', '--silent', 'db:init', '-w', '@fx/api'], { cwd: root, env, encoding: 'utf8', shell: win });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status === 0) say(`  ${out.split('\n').pop()}`);
  else problems.push(`The database could not be created:\n${out}`);
}

// 6. the player build
step(6, 'Player build (the live preview)');
report = collect({ root });
if (report.build.state === 'current') say('  ok, current');
else if (!godot || !report.templates?.present) say('  skipped: needs Godot and the Web export templates');
else {
  const r = exportWeb({ root, godot: godot.kind === 'flatpak' ? 'flatpak' : godot.path, say: (s) => say(`  ${s}`) });
  if (r.ok) say(`  built ${join('engine', 'build', 'web')}`);
  else problems.push(`The player build failed: ${r.error}`);
}

// 7. the checks
step(7, 'Checks');
report = collect({ root });
say();
say(formatTable(report));
if (problems.length) {
  say('\nWhat did not work:');
  for (const p of problems) say(`- ${p}`);
}
if (report.ready) {
  say('\nNext: npm run dev, then open http://127.0.0.1:5173');
  say('The AI: connect your own Claude over MCP (README, "Use your Claude"), or put your ANTHROPIC_API_KEY in .env.');
}
process.exit(report.ready ? 0 : 1);

function setupPython() {
  const venv = venvPython(root);
  if (!existsSync(venv)) {
    const base = findPython();
    if (!base) {
      say('  Python 3.11 or newer was not found: the texture and flipbook tools stay off. Install Python and run npm run setup again.');
      return;
    }
    say(`  creating .venv with ${base.cmd.join(' ')} (${base.version}) ...`);
    const r = spawnSync(base.cmd[0], [...base.cmd.slice(1), '-m', 'venv', join(root, '.venv')], { stdio: 'inherit' });
    if (r.status !== 0 || !existsSync(venv)) {
      problems.push('Could not create the Python environment (.venv). On Debian or Ubuntu: sudo apt install python3-venv');
      return;
    }
  }
  // The base tools first, on their own: an optional extra that fails must not take them down.
  if (!pipInstall(venv, 'pipeline/requirements.txt')) {
    problems.push('pip could not install pipeline/requirements.txt (see above). The studio works without it; the texture tools stay off.');
    return;
  }
  writeEnv('PYTHON_PATH', venv);
  if (flag('--with-judge') && !pipInstall(venv, 'pipeline/requirements-judge.txt')) {
    problems.push('pip could not install pipeline/requirements-judge.txt (see above). Everything else works without it.');
  }
  if (flag('--with-3d')) {
    // Blender as a module (bpy) is built for exactly one Python version.
    const v = pythonVersion([venv]);
    if (v && !v.startsWith(`${BPY_PYTHON}.`)) {
      problems.push(
        `3D flipbooks: Blender as a module needs Python ${BPY_PYTHON}, and .venv has Python ${v}. ` +
          `Install Python ${BPY_PYTHON}, delete the .venv folder and run npm run setup -- --with-3d again ` +
          `(setup then picks python${BPY_PYTHON}). Everything else works without it.`,
      );
    } else if (!pipInstall(venv, 'pipeline/requirements-3d.txt')) {
      problems.push('pip could not install pipeline/requirements-3d.txt (see above). Everything except 3D flipbooks works.');
    }
  }
}

/** pip install -r <file> into the environment; true when it worked. */
function pipInstall(venv, file) {
  say(`  installing ${file} ...`);
  const r = spawnSync(venv, ['-m', 'pip', 'install', '--disable-pip-version-check', '-q', '-r', join(root, file)], { stdio: 'inherit' });
  return r.status === 0;
}

/** "3.13.2" for a Python command, or null. */
function pythonVersion(cmd) {
  const r = spawnSync(cmd[0], [...cmd.slice(1), '-c', 'import sys; print("%d.%d.%d" % sys.version_info[:3])'], { encoding: 'utf8', windowsHide: true });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** The first Python 3.11+ on this machine: { cmd: [program, ...args], version }. */
function findPython() {
  // With --with-3d, the Python that Blender's module is built for comes first.
  const exact = flag('--with-3d') ? (win ? [['py', `-${BPY_PYTHON}`]] : [[`python${BPY_PYTHON}`]]) : [];
  const candidates = [...exact, ...(win ? [['py', '-3'], ['python'], ['python3']] : [['python3'], ['python']])];
  for (const cmd of candidates) {
    const version = pythonVersion(cmd);
    const m = version && /^(\d+)\.(\d+)\.\d+/.exec(version);
    if (m && (Number(m[1]) > 3 || (Number(m[1]) === 3 && Number(m[2]) >= 11))) return { cmd, version };
  }
  return null;
}
