// The checks behind `npm run setup`, `npm run doctor`, the quick check of `npm run dev` and GET /api/setup.
// Everything that touches the machine takes its inputs as arguments (platform, env, home, fs functions) so tests can
// use fake folders. Nothing here prints or changes a file except the functions named write*/install*/build*.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { engineHash } from './engine-hash.mjs';
import { localGodotProgram } from './godot-release.mjs';

export const GODOT_MINOR = '4.7';
export const MIN_NODE = 22;

// ---- .env ---------------------------------------------------------------------------------------------------------

/** KEY -> value of the lines `KEY=value` (quotes removed). Never log the result. */
export function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith('#')) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** Sets KEY=value in .env text: replaces an existing (maybe empty) line, else appends. */
export function setEnvKey(text, key, value) {
  const line = `${key}=${value}`;
  // [ \t], not \s: with Windows line ends a \s would reach back over the \r\n and join the line with the one before
  const re = new RegExp(`^[ \\t]*${key}[ \\t]*=[^\\r\\n]*`, 'm');
  if (re.test(text)) return text.replace(re, () => line);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return `${text}${text === '' || text.endsWith('\n') ? '' : eol}${line}${eol}`;
}

export const KEYS = [
  { id: 'ANTHROPIC_API_KEY', names: ['ANTHROPIC_API_KEY'], without: 'effect descriptions are matched by keywords only, no effect agent' },
  { id: 'FAL_KEY', names: ['FAL_KEY', 'FAL_AI_KEY'], without: 'no generated pictures or videos from fal.ai' },
  { id: 'GEMINI_API_KEY', names: ['GEMINI_API_KEY'], without: 'no pictures from Google Gemini (optional, any one picture key is enough)' },
  { id: 'OPENAI_API_KEY', names: ['OPENAI_API_KEY'], without: 'no pictures from OpenAI (optional, any one picture key is enough)' },
  { id: 'ELEVENLABS_API_KEY', names: ['ELEVENLABS_API_KEY'], without: 'no generated sound effects' },
];

/** Per key: set or missing. Values are never returned. */
export function keyStatus(fileEnv, processEnv) {
  return KEYS.map((k) => ({
    id: k.id,
    set: k.names.some((n) => Boolean((processEnv[n] ?? fileEnv[n] ?? '').trim())),
    without: k.without,
  }));
}

// ---- Godot --------------------------------------------------------------------------------------------------------

/** "4.7.2.stable.official.ed1daf0bf" -> { full, version: "4.7.2.stable", minor: "4.7" }, null when it is no version. */
export function parseGodotVersion(output) {
  const last = String(output).trim().split(/\r?\n/).filter(Boolean).pop() ?? '';
  const parts = last.trim().split('.');
  const kept = [];
  for (const p of parts) {
    kept.push(p);
    if (!/^\d+$/.test(p)) break;
  }
  if (kept.length < 3 || !/^\d+$/.test(kept[0]) || !/^\d+$/.test(kept[1])) return null;
  const version = kept.join('.');
  return { full: last.trim(), version, minor: `${kept[0]}.${kept[1]}` };
}

const pathFor = (platform) => (platform === 'win32' ? path.win32 : path.posix);

/**
 * Places a Godot program may be, best first. `listDir(dir)` returns the names in a folder ([] when missing).
 * An entry is { path, kind } where kind is 'env', 'path', 'flatpak' or 'file'. `extra`: more places to try right after
 * GODOT_PATH (the Godot npm run setup downloads into .tools/).
 */
export function godotCandidates({ platform, env, home, listDir, extra = [] }) {
  const p = pathFor(platform);
  const out = [];
  const add = (file, kind = 'file') => out.push({ path: file, kind });
  if (env.GODOT_PATH) add(env.GODOT_PATH, 'env');
  for (const file of extra) add(file);
  add('godot', 'path');
  const godotLike = (name) => /^godot/i.test(name) && !/\.(zip|txt|md|pck)$/i.test(name) && !/mono/i.test(name);
  const scan = (dir, pick = godotLike) => {
    for (const name of listDir(dir)) if (pick(name)) add(p.join(dir, name));
  };
  if (platform === 'darwin') {
    add('/Applications/Godot.app/Contents/MacOS/Godot');
    add(p.join(home, 'Applications', 'Godot.app', 'Contents', 'MacOS', 'Godot'));
    add('/opt/homebrew/bin/godot');
    add('/usr/local/bin/godot');
    for (const dir of ['/Applications', p.join(home, 'Applications')]) {
      for (const name of listDir(dir)) {
        if (/^godot.*\.app$/i.test(name) && !/mono/i.test(name)) add(p.join(dir, name, 'Contents', 'MacOS', 'Godot'));
      }
    }
    add(p.join(home, 'Library', 'Application Support', 'Steam', 'steamapps', 'common', 'Godot Engine', 'Godot.app', 'Contents', 'MacOS', 'Godot'));
  } else if (platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && p.join(env.LOCALAPPDATA, 'Programs'), p.join(home, 'Godot'), p.join(home, 'Downloads'), p.join(home, 'Desktop'), 'C:\\Godot', 'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Godot Engine'].filter(Boolean);
    for (const root of roots) {
      scan(root, (n) => godotLike(n) && /\.exe$/i.test(n));
      for (const name of listDir(root)) {
        if (/^godot/i.test(name) && !/\.(exe|zip|txt|md|pck)$/i.test(name)) scan(p.join(root, name), (n) => godotLike(n) && /\.exe$/i.test(n));
      }
    }
    if (env.USERPROFILE && env.USERPROFILE !== home) scan(env.USERPROFILE, (n) => godotLike(n) && /\.exe$/i.test(n));
    add('godot.exe', 'path');
    add(p.join(env.LOCALAPPDATA ?? p.join(home, 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Links', 'godot.exe'));
  } else {
    add('/usr/bin/godot');
    add('/usr/local/bin/godot');
    add('/usr/games/godot');
    add('/snap/bin/godot');
    add(p.join(home, '.local', 'bin', 'godot'));
    add(p.join(home, 'bin', 'godot'));
    scan(p.join(home, '.local', 'bin'));
    scan(p.join(home, 'bin'));
    scan(p.join(home, 'Applications'));
    scan(p.join(home, 'Downloads'));
    scan('/opt/godot');
    scan('/opt');
    add('flatpak run org.godotengine.Godot', 'flatpak');
    add(p.join(home, '.steam', 'steam', 'steamapps', 'common', 'Godot Engine', 'godot.x11.opt.tools.64'));
    add(p.join(home, '.local', 'share', 'Steam', 'steamapps', 'common', 'Godot Engine', 'godot.x11.opt.tools.64'));
    add(p.join(home, '.local', 'share', 'Steam', 'steamapps', 'common', 'Godot Engine', 'godot'));
  }
  const seen = new Set();
  return out.filter((c) => (seen.has(c.path) ? false : seen.add(c.path)));
}

/** Runs `<godot> --version` ; returns the parsed version or null. A flatpak entry is run as `flatpak run <id>`. */
export function godotVersionOf(candidate, run = defaultRun) {
  const [cmd, ...pre] = candidate.kind === 'flatpak' ? candidate.path.split(' ') : [candidate.path];
  const out = run(cmd, [...pre, '--version']);
  return out == null ? null : parseGodotVersion(out);
}

export function defaultRun(cmd, args, timeoutMs = 8000) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  } catch {
    return null;
  }
}

export function defaultListDir(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * First candidate that runs and prints a version. Prefers one of the wanted minor version: when only another version
 * exists it is returned with `wrongMinor`.
 */
export function findGodot({ platform = process.platform, env = process.env, home, listDir = defaultListDir, run = defaultRun, extra = [] } = {}) {
  const home_ = home ?? env.HOME ?? env.USERPROFILE ?? '';
  let other = null;
  for (const c of godotCandidates({ platform, env, home: home_, listDir, extra })) {
    if (c.kind === 'file' && !existsSync(c.path) && listDir === defaultListDir) continue;
    const v = godotVersionOf(c, run);
    if (!v) continue;
    if (v.minor === GODOT_MINOR) return { ...c, ...v, wrongMinor: false };
    other ??= { ...c, ...v, wrongMinor: true };
  }
  return other;
}

// ---- export templates -----------------------------------------------------------------------------------------------

/** Folder of the export templates of one Godot version ("4.7.2.stable"). `flatpak` uses the Flatpak data folder. */
export function templateDir({ platform = process.platform, env = process.env, home, version, flatpak = false }) {
  const p = pathFor(platform);
  const h = home ?? env.HOME ?? env.USERPROFILE ?? '';
  if (platform === 'win32') return p.join(env.APPDATA ?? p.join(h, 'AppData', 'Roaming'), 'Godot', 'export_templates', version);
  if (platform === 'darwin') return p.join(h, 'Library', 'Application Support', 'Godot', 'export_templates', version);
  if (flatpak) return p.join(h, '.var', 'app', 'org.godotengine.Godot', 'data', 'godot', 'export_templates', version);
  return p.join(env.XDG_DATA_HOME || p.join(h, '.local', 'share'), 'godot', 'export_templates', version);
}

export const WEB_TEMPLATES = ['web_nothreads_release.zip', 'web_nothreads_debug.zip'];

/** { dir, present: bool, missing: [files] } for the Web templates export_web.sh needs. */
export function templateStatus(opts, exists = existsSync) {
  const dir = templateDir(opts);
  const p = pathFor(opts.platform ?? process.platform);
  const missing = WEB_TEMPLATES.filter((f) => !exists(p.join(dir, f)));
  return { dir, present: !missing.includes(WEB_TEMPLATES[0]), missing };
}

/** URL of the official export templates of a version: "4.7.2.stable" -> .../4.7.2-stable/Godot_v4.7.2-stable_export_templates.tpz */
export function templateUrl(version) {
  const tag = version.replace(/\.(stable|beta\d*|rc\d*|dev\d*)$/, '-$1');
  return {
    url: `https://github.com/godotengine/godot-builds/releases/download/${tag}/Godot_v${tag}_export_templates.tpz`,
    file: `Godot_v${tag}_export_templates.tpz`,
  };
}

// ---- player build -----------------------------------------------------------------------------------------------------

/** 'missing' | 'outdated' | 'current' | 'unknown' (an old build without build-info.json counts as outdated). */
export function buildState(info, hash) {
  if (info === 'none') return 'missing';
  if (!info || typeof info !== 'object' || !info.engineHash) return 'outdated';
  return info.engineHash === hash ? 'current' : 'outdated';
}

export function readBuildInfo(root) {
  const dir = path.join(root, 'engine', 'build', 'web');
  if (!existsSync(path.join(dir, 'player.wasm')) || !existsSync(path.join(dir, 'player.pck'))) return 'none';
  try {
    return JSON.parse(readFileSync(path.join(dir, 'build-info.json'), 'utf8'));
  } catch {
    return {};
  }
}

// ---- the report -------------------------------------------------------------------------------------------------------

export function nodeMajor(version = process.version) {
  return Number(/^v?(\d+)/.exec(version)?.[1] ?? 0);
}

/** First found program of a list of names, with the output of its version flag. */
function tool(names, args, run) {
  for (const name of names) {
    const out = run(name, args, 3000);
    if (out != null) return { name, version: out.split(/\r?\n/)[0].trim() };
  }
  return null;
}

/**
 * All checks, no side effects. `quick` skips everything that starts a program (Godot, Python, ffmpeg) except what is
 * cheap to answer from files, so `npm run dev` stays under a second.
 */
export function collect({ root, platform = process.platform, env = process.env, home, quick = false, listDir = defaultListDir, run = defaultRun, nodeVersion = process.version } = {}) {
  const home_ = home ?? env.HOME ?? env.USERPROFILE ?? '';
  const envFile = path.join(root, '.env');
  const hasEnvFile = existsSync(envFile);
  const fileEnv = hasEnvFile ? parseEnv(readFileSync(envFile, 'utf8')) : {};
  const merged = { ...fileEnv, ...Object.fromEntries(Object.entries(env).filter(([, v]) => v)) };

  const checks = [];
  const major = nodeMajor(nodeVersion);
  checks.push({ id: 'node', title: 'Node', ok: major >= MIN_NODE, required: true, detail: `${nodeVersion}${major >= MIN_NODE ? '' : `, need ${MIN_NODE} or newer`}` });
  const installed = existsSync(path.join(root, 'node_modules', 'vitest')) || existsSync(path.join(root, 'node_modules', '.package-lock.json'));
  checks.push({ id: 'deps', title: 'npm install', ok: installed, required: true, detail: installed ? 'done' : 'not done. Run npm install.' });
  checks.push({ id: 'env', title: '.env', ok: hasEnvFile, required: false, detail: hasEnvFile ? 'present' : 'missing (setup creates it from .env.example)' });
  const keys = keyStatus(fileEnv, env);
  for (const k of keys) {
    checks.push({ id: k.id, title: k.id, ok: k.set, required: false, detail: k.set ? 'set' : `missing: ${k.without}` });
  }

  const hash = engineHashSafe(root);
  const info = readBuildInfo(root);
  const state = buildState(info, hash);

  let godot = null;
  let templates = null;
  if (!quick) {
    const local = localGodotProgram(root, platform);
    godot = findGodot({ platform, env: merged, home: home_, listDir, run, extra: local && listDir === defaultListDir ? [local] : [] });
    if (godot) {
      templates = templateStatus({ platform, env, home: home_, version: godot.version, flatpak: godot.kind === 'flatpak' });
    }
  }
  if (!quick) {
    const godotOk = Boolean(godot) && !godot.wrongMinor;
    checks.push({
      id: 'godot',
      title: 'Godot',
      ok: godotOk,
      required: true,
      detail: godot
        ? `${godot.version} at ${godot.path}${godot.wrongMinor ? `, need ${GODOT_MINOR}.x` : ''}`
        : `not found. Run npm run setup (it downloads Godot ${GODOT_MINOR}), or install it and set GODOT_PATH.`,
    });
    checks.push({
      id: 'templates',
      title: 'Web export templates',
      ok: Boolean(templates?.present),
      required: true,
      detail: templates ? (templates.present ? templates.dir : `missing in ${templates.dir}. Run npm run setup`) : 'needs Godot first',
    });
  }
  checks.push({
    id: 'build',
    title: 'Player build',
    ok: state === 'current',
    required: true,
    detail: { missing: 'missing. Run npm run setup.', outdated: 'older than the engine. Run npm run setup.', current: 'current' }[state],
  });

  if (!quick) {
    const ffmpeg = tool([env.FFMPEG_PATH || 'ffmpeg'], ['-version'], run);
    const ffprobe = tool([env.FFPROBE_PATH || 'ffprobe'], ['-version'], run);
    checks.push({ id: 'ffmpeg', title: 'ffmpeg', ok: Boolean(ffmpeg), required: false, detail: ffmpeg ? ffmpeg.version : 'not found: videos upload without poster frames' });
    checks.push({ id: 'ffprobe', title: 'ffprobe', ok: Boolean(ffprobe), required: false, detail: ffprobe ? ffprobe.version : 'not found: videos upload without size and duration' });
    const pythons = [merged.PYTHON_PATH, venvPython(root, platform), ...(platform === 'win32' ? ['python', 'py'] : ['python3', 'python'])].filter(Boolean);
    const py = tool(pythons, ['-c', 'import numpy, PIL, scipy, cv2; print("python " + __import__("sys").version.split()[0])'], run);
    checks.push({ id: 'python', title: 'Python pipeline', ok: Boolean(py), required: false, detail: py ? `${py.version} (${py.name})` : 'Python with pipeline/requirements.txt not found: no texture and flipbook tools. Run npm run setup.' });
    const bpy = py ? run(py.name, ['-c', 'import bpy; print("bpy " + bpy.app.version_string)']) : null;
    checks.push({ id: 'bpy', title: 'bpy (3D flipbooks)', ok: Boolean(bpy), required: false, detail: bpy ? bpy.trim() : 'not installed: no 3D flipbooks (npm run setup -- --with-3d, needs Python 3.13)' });
  }

  const ready = checks.filter((c) => c.required).every((c) => c.ok);
  return { checks, ready, engineHash: hash, build: { state, info: typeof info === 'object' ? info : null }, godot: godot && { path: godot.path, version: godot.version, kind: godot.kind }, templates, quick };
}

/** The Python of the virtual environment npm run setup makes (<root>/.venv). */
export function venvPython(root, platform = process.platform) {
  return platform === 'win32' ? path.win32.join(root, '.venv', 'Scripts', 'python.exe') : path.posix.join(root, '.venv', 'bin', 'python');
}

function engineHashSafe(root) {
  try {
    return engineHash(path.join(root, 'engine'));
  } catch {
    return '';
  }
}

/** Plain text table, one line per check. */
export function formatTable(report) {
  const width = Math.max(...report.checks.map((c) => c.title.length));
  const lines = report.checks.map((c) => `${c.ok ? 'ok     ' : c.required ? 'MISSING' : 'off    '}  ${c.title.padEnd(width)}  ${c.detail}`);
  lines.push('', report.ready ? 'Ready: the studio can generate and preview effects.' : 'Not ready: fix the MISSING lines above.');
  return lines.join('\n');
}

/** At most `max` short warning lines for npm run dev. */
export function warnings(report, max = 3) {
  const out = [];
  const bad = (id) => report.checks.find((c) => c.id === id && !c.ok);
  if (bad('node')) out.push(`Node ${MIN_NODE} or newer is needed. ${bad('node').detail}.`);
  if (bad('deps')) out.push('Packages are not installed. Run npm install.');
  if (report.build.state === 'missing') out.push('Player build not found, the preview stays empty. Run npm run setup.');
  if (report.build.state === 'outdated') out.push('Player build is older than the engine. Run npm run setup.');
  if (bad('env')) out.push('No .env file. Run npm run setup.');
  return out.slice(0, max);
}

