// node --test scripts/test/
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync, readdirSync, cpSync, existsSync, readFileSync, statSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import zlib from 'node:zlib';
import { after, test } from 'node:test';
import { engineHash } from '../lib/engine-hash.mjs';
import { extractEntry, extractEntryUrl, listZip, listZipUrl } from '../lib/zip.mjs';
import { buildKey, downloadVerified, installWebTemplates, localGodotProgram, TEMPLATES } from '../lib/godot-release.mjs';
import { godotCommand, markKeep } from '../lib/export-web.mjs';
import {
  buildState, collect, godotCandidates, keyStatus, nodeMajor, parseEnv, parseGodotVersion, setEnvKey, templateDir,
  templateStatus, templateUrl, warnings, findGodot,
} from '../lib/setup-check.mjs';

const REPO = path.resolve(import.meta.dirname, '..', '..');
// every test folder is removed after the run (a copied engine is about 90 MB, so leftovers fill the disk)
const made = [];
const tmp = () => {
  const d = mkdtempSync(path.join(tmpdir(), 'fx-setup-'));
  made.push(d);
  return d;
};
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

test('parseGodotVersion keeps the version up to the release kind', () => {
  assert.deepEqual(parseGodotVersion('4.7.2.stable.official.ed1daf0bf\n'), { full: '4.7.2.stable.official.ed1daf0bf', version: '4.7.2.stable', minor: '4.7' });
  assert.equal(parseGodotVersion('4.7.beta3.official.abc').version, '4.7.beta3');
  assert.equal(parseGodotVersion('Godot Engine v4.7.1.stable.official\nwarning\n4.7.1.stable.official.aaa').version, '4.7.1.stable');
  assert.equal(parseGodotVersion('nonsense'), null);
  assert.equal(parseGodotVersion('3.5.stable').minor, '3.5');
});

test('.env parsing and editing', () => {
  assert.deepEqual(parseEnv('A=1\n# B=2\nexport C="x y"\r\nD=\n'), { A: '1', C: 'x y', D: '' });
  assert.equal(setEnvKey('X=1\nGODOT_PATH=\nY=2\n', 'GODOT_PATH', 'C:\\Program Files\\Godot\\godot.exe'), 'X=1\nGODOT_PATH=C:\\Program Files\\Godot\\godot.exe\nY=2\n');
  assert.equal(setEnvKey('X=1', 'K', 'v'), 'X=1\nK=v\n');
  // a Windows checkout has \r\n line ends: the line before stays, the key is readable
  const crlf = setEnvKey('X=1\r\nGODOT_PATH=\r\nY=2\r\n', 'GODOT_PATH', 'D:\\godot.exe');
  assert.equal(crlf, 'X=1\r\nGODOT_PATH=D:\\godot.exe\r\nY=2\r\n');
  assert.deepEqual(parseEnv(crlf), { X: '1', GODOT_PATH: 'D:\\godot.exe', Y: '2' });
  assert.equal(setEnvKey('X=1\r\n', 'K', 'v'), 'X=1\r\nK=v\r\n');
});

test('key status reports set or missing and never the value', () => {
  const s = keyStatus({ FAL_AI_KEY: 'secret-fal' }, { ELEVENLABS_API_KEY: '  ' });
  assert.deepEqual(s.map((k) => [k.id, k.set]), [['ANTHROPIC_API_KEY', false], ['FAL_KEY', true], ['GEMINI_API_KEY', false], ['OPENAI_API_KEY', false], ['ELEVENLABS_API_KEY', false]]);
  assert.ok(!JSON.stringify(s).includes('secret-fal'));
});

const fakeFs = (files) => (dir) => {
  const norm = (s) => s.replace(/\\/g, '/').replace(/\/$/, '');
  const d = norm(dir);
  const out = new Set();
  for (const f of files) {
    const n = norm(f);
    if (n.startsWith(`${d}/`)) out.add(n.slice(d.length + 1).split('/')[0]);
  }
  return [...out];
};

test('godot candidates on Linux include PATH, GODOT_PATH, Flatpak and Steam', () => {
  const c = godotCandidates({ platform: 'linux', env: { GODOT_PATH: '/opt/g/godot' }, home: '/home/me', listDir: fakeFs(['/home/me/Downloads/Godot_v4.7.2-stable_linux.x86_64']) });
  assert.deepEqual(c[0], { path: '/opt/g/godot', kind: 'env' });
  assert.ok(c.some((x) => x.kind === 'path' && x.path === 'godot'));
  assert.ok(c.some((x) => x.kind === 'flatpak'));
  assert.ok(c.some((x) => x.path.includes('/steamapps/common/Godot Engine')));
  assert.ok(c.some((x) => x.path === '/home/me/Downloads/Godot_v4.7.2-stable_linux.x86_64'));
});

test('godot candidates on macOS find app bundles', () => {
  const c = godotCandidates({ platform: 'darwin', env: {}, home: '/Users/me', listDir: fakeFs(['/Applications/Godot_4.7.app/Contents/MacOS/Godot']) });
  assert.ok(c.some((x) => x.path === '/Applications/Godot.app/Contents/MacOS/Godot'));
  assert.ok(c.some((x) => x.path === '/Applications/Godot_4.7.app/Contents/MacOS/Godot'));
  assert.ok(!c.some((x) => /mono/i.test(x.path)));
});

test('godot candidates on Windows handle spaces and backslashes', () => {
  const env = { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\Me Too\\AppData\\Local' };
  const files = ['C:\\Program Files\\Godot 4.7\\Godot_v4.7.2-stable_win64.exe', 'C:\\Users\\Me Too\\Downloads\\Godot_v4.7.2-stable_win64.exe', 'C:\\Users\\Me Too\\Downloads\\Godot_v4.7.2-stable_win64_console.exe'];
  const c = godotCandidates({ platform: 'win32', env, home: 'C:\\Users\\Me Too', listDir: fakeFs(files) });
  assert.ok(c.some((x) => x.path === 'C:\\Program Files\\Godot 4.7\\Godot_v4.7.2-stable_win64.exe'), JSON.stringify(c));
  assert.ok(c.some((x) => x.path === 'C:\\Users\\Me Too\\Downloads\\Godot_v4.7.2-stable_win64.exe'));
  assert.ok(c.every((x) => !x.path.includes('/')));
});

test('findGodot prefers 4.7 and reports another version as wrong', () => {
  const run = (cmd) => ({ '/a/godot': '4.6.1.stable.official.x', '/opt/godot-b': '4.7.2.stable.official.y' }[cmd] ?? null);
  const listDir = () => [];
  const env = { GODOT_PATH: '/a/godot' };
  assert.equal(findGodot({ platform: 'linux', env, home: '/h', listDir, run }).wrongMinor, true);
  const both = findGodot({ platform: 'linux', env: { GODOT_PATH: '/a/godot' }, home: '/h', listDir: (d) => (d === '/opt' ? ['godot-b'] : []), run });
  assert.equal(both.version, '4.7.2.stable');
  assert.equal(findGodot({ platform: 'linux', env: {}, home: '/h', listDir, run: () => null }), null);
});

test('template folders per platform and Flatpak', () => {
  const v = '4.7.2.stable';
  assert.equal(templateDir({ platform: 'linux', env: {}, home: '/home/me', version: v }), '/home/me/.local/share/godot/export_templates/4.7.2.stable');
  assert.equal(templateDir({ platform: 'linux', env: { XDG_DATA_HOME: '/x/data' }, home: '/home/me', version: v }), '/x/data/godot/export_templates/4.7.2.stable');
  assert.equal(templateDir({ platform: 'linux', env: {}, home: '/home/me', version: v, flatpak: true }), '/home/me/.var/app/org.godotengine.Godot/data/godot/export_templates/4.7.2.stable');
  assert.equal(templateDir({ platform: 'darwin', env: {}, home: '/Users/me', version: v }), '/Users/me/Library/Application Support/Godot/export_templates/4.7.2.stable');
  assert.equal(templateDir({ platform: 'win32', env: { APPDATA: 'C:\\Users\\Me Too\\AppData\\Roaming' }, home: 'C:\\Users\\Me Too', version: v }), 'C:\\Users\\Me Too\\AppData\\Roaming\\Godot\\export_templates\\4.7.2.stable');
});

test('template status with a fake folder', () => {
  const home = tmp();
  const dir = templateDir({ platform: process.platform, env: {}, home, version: '4.7.2.stable' });
  mkdirSync(dir, { recursive: true });
  assert.equal(templateStatus({ env: {}, home, version: '4.7.2.stable' }).present, false);
  writeFileSync(path.join(dir, 'web_nothreads_release.zip'), 'x');
  const s = templateStatus({ env: {}, home, version: '4.7.2.stable' });
  assert.equal(s.present, true);
  assert.deepEqual(s.missing, ['web_nothreads_debug.zip']);
});

test('template download URL of the official release', () => {
  assert.equal(templateUrl('4.7.2.stable').url, 'https://github.com/godotengine/godot-builds/releases/download/4.7.2-stable/Godot_v4.7.2-stable_export_templates.tpz');
});

test('build state from the hash', () => {
  assert.equal(buildState('none', 'h'), 'missing');
  assert.equal(buildState({}, 'h'), 'outdated');
  assert.equal(buildState({ engineHash: 'a' }, 'h'), 'outdated');
  assert.equal(buildState({ engineHash: 'h' }, 'h'), 'current');
});

test('node version', () => {
  assert.equal(nodeMajor('v22.3.0'), 22);
  assert.equal(nodeMajor('v20.1.0'), 20);
});

test('engine hash ignores build/, import leftovers and line endings, and sees changes', () => {
  const dir = tmp();
  mkdirSync(path.join(dir, 'fx'));
  writeFileSync(path.join(dir, 'fx', 'a.gd'), 'line1\nline2\n');
  writeFileSync(path.join(dir, 'b.png'), Buffer.from([1, 2, 3]));
  const base = engineHash(dir);
  mkdirSync(path.join(dir, 'build', 'web'), { recursive: true });
  writeFileSync(path.join(dir, 'build', 'web', 'player.wasm'), 'x');
  writeFileSync(path.join(dir, 'b.png.import'), 'x');
  mkdirSync(path.join(dir, '.godot'));
  writeFileSync(path.join(dir, '.godot', 'cache'), 'x');
  mkdirSync(path.join(dir, 'cap_1'));
  writeFileSync(path.join(dir, 'cap_1', 'f.png'), 'x');
  assert.equal(engineHash(dir), base);
  writeFileSync(path.join(dir, 'fx', 'a.gd'), 'line1\r\nline2\r\n');
  assert.equal(engineHash(dir), base);
  writeFileSync(path.join(dir, 'fx', 'a.gd'), 'line1\nline3\n');
  assert.notEqual(engineHash(dir), base);
});

/** A copy of the repository files the checks look at, in a temp folder. */
function checkout({ build } = {}) {
  const root = tmp();
  cpSync(path.join(REPO, 'engine'), path.join(root, 'engine'), { recursive: true, filter: (s) => !s.includes(`${path.sep}build`) && !s.includes('.godot') });
  cpSync(path.join(REPO, '.env.example'), path.join(root, '.env.example'));
  cpSync(path.join(REPO, 'scripts'), path.join(root, 'scripts'), { recursive: true });
  cpSync(path.join(REPO, 'package.json'), path.join(root, 'package.json'));
  mkdirSync(path.join(root, 'node_modules', 'vitest'), { recursive: true });
  if (build) {
    const out = path.join(root, 'engine', 'build', 'web');
    mkdirSync(out, { recursive: true });
    writeFileSync(path.join(out, 'player.wasm'), 'w');
    writeFileSync(path.join(out, 'player.pck'), 'p');
    if (build === 'current') writeFileSync(path.join(out, 'build-info.json'), JSON.stringify({ engineHash: engineHash(path.join(root, 'engine')) }));
  }
  return root;
}

test('collect: no build, outdated build, current build', () => {
  const none = checkout();
  assert.equal(collect({ root: none, quick: true, env: {} }).build.state, 'missing');
  assert.equal(collect({ root: checkout({ build: 'old' }), quick: true, env: {} }).build.state, 'outdated');
  assert.equal(collect({ root: checkout({ build: 'current' }), quick: true, env: {} }).build.state, 'current');
});

test('quick warnings: at most three lines', () => {
  const r = collect({ root: checkout(), quick: true, env: {}, nodeVersion: 'v18.0.0' });
  const w = warnings(r);
  assert.ok(w.length <= 3 && w.length >= 1);
  assert.match(warnings(collect({ root: checkout({ build: 'old' }), quick: true, env: {} })).join('\n'), /Player build is older than the engine\. Run npm run setup\./);
});

test('collect with fake Godot and templates is ready', () => {
  const root = checkout({ build: 'current' });
  const home = tmp();
  const env = { HOME: home, GODOT_PATH: '/fake/godot' };
  const dir = templateDir({ platform: process.platform, env, home, version: '4.7.2.stable' });
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'web_nothreads_release.zip'), 'x');
  const run = (cmd) => (cmd === '/fake/godot' ? '4.7.2.stable.official.abc\n' : null);
  const r = collect({ root, env, home, run, listDir: () => [] });
  assert.equal(r.ready, true);
  assert.equal(r.godot.version, '4.7.2.stable');
  const notReady = collect({ root: checkout({ build: 'current' }), env: { HOME: home }, home, run: () => null, listDir: () => [] });
  assert.equal(notReady.ready, false);
});

// ---- zip ------------------------------------------------------------------------------------------------------------

function makeZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, data, deflate] of entries) {
    const body = deflate ? zlib.deflateRawSync(data) : data;
    const nm = Buffer.from(name);
    const crc = zlib.crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(deflate ? 8 : 0, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nm.length, 26);
    locals.push(lh, nm, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(deflate ? 8 : 0, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nm.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nm);
    offset += 30 + nm.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test('zip reader lists entries and unpacks only the wanted ones', async () => {
  const dir = tmp();
  const file = path.join(dir, 't.tpz');
  const web = Buffer.from('web template '.repeat(100));
  writeFileSync(file, makeZip([['templates/version.txt', Buffer.from('4.7.2.stable'), false], ['templates/web_nothreads_release.zip', web, true], ['templates/windows_release.exe', Buffer.from('exe'), false]]));
  const entries = await listZip(file);
  assert.equal(entries.length, 3);
  const wanted = entries.filter((e) => /(^|\/)web_[^/]+$/.test(e.name));
  assert.equal(wanted.length, 1);
  await extractEntry(file, wanted[0], path.join(dir, 'out.zip'));
  assert.deepEqual(readFileSync(path.join(dir, 'out.zip')), web);
});

/** A fetch that serves `buf` at any URL with byte ranges (absolute ranges only, like the store behind GitHub). */
function rangeFetch(buf, { ranges = true } = {}) {
  const calls = [];
  const fn = async (_url, opts = {}) => {
    const h = opts.headers?.Range;
    calls.push(h ?? 'all');
    const m = /^bytes=(\d+)-(\d+)$/.exec(h ?? '');
    if (ranges && m) {
      const [a, z] = [Number(m[1]), Math.min(Number(m[2]), buf.length - 1)];
      return new Response(buf.subarray(a, z + 1), { status: 206, headers: { 'content-range': `bytes ${a}-${z}/${buf.length}` } });
    }
    if (h && ranges) return new Response('', { status: 501 });
    return new Response(buf, { status: 200, headers: { 'content-length': String(buf.length) } });
  };
  fn.calls = calls;
  return fn;
}

test('zip reader reads a remote archive with range requests, fetching only the wanted entry', async () => {
  const dir = tmp();
  const web = Buffer.from('web template '.repeat(100));
  const big = Buffer.alloc(200000, 7);
  const zip = makeZip([['templates/big.bin', big, false], ['templates/web_nothreads_release.zip', web, true]]);
  const f = rangeFetch(zip);
  const { size, entries } = await listZipUrl('https://example.invalid/t.tpz', f);
  assert.equal(size, zip.length);
  await extractEntryUrl('https://example.invalid/t.tpz', entries[1], path.join(dir, 'w.zip'), f);
  assert.deepEqual(readFileSync(path.join(dir, 'w.zip')), web);
  assert.ok(!f.calls.includes('all'));
  await assert.rejects(listZipUrl('https://example.invalid/t.tpz', rangeFetch(zip, { ranges: false })), /range requests/);
});

test('web templates are only installed when their pinned checksums match', async () => {
  const dir = tmp();
  const zip = makeZip([['templates/web_nothreads_release.zip', Buffer.from('not the real one'), true], ['templates/web_nothreads_debug.zip', Buffer.from('x'), false]]);
  const target = path.join(dir, 'export_templates', '4.7.2.stable');
  await assert.rejects(installWebTemplates({ dir: target, fetchFn: rangeFetch(zip) }), /checksum mismatch for web_nothreads_release\.zip/);
  assert.ok(!existsSync(target) || readdirSync(target).length === 0);
  assert.deepEqual(Object.keys(TEMPLATES.web).sort(), ['web_nothreads_debug.zip', 'web_nothreads_release.zip']);
});

test('a download with the wrong checksum is removed', async () => {
  const dir = tmp();
  const dest = path.join(dir, 'godot.zip');
  const data = Buffer.from('godot');
  const good = createHash('sha512').update(data).digest('hex');
  await downloadVerified('https://example.invalid/g.zip', dest, { hash: good, fetchFn: rangeFetch(data, { ranges: false }) });
  assert.deepEqual(readFileSync(dest), data);
  await assert.rejects(downloadVerified('https://example.invalid/g.zip', dest, { hash: '0'.repeat(128), fetchFn: rangeFetch(data, { ranges: false }) }), /checksum mismatch/);
  assert.ok(!existsSync(dest));
});

test('the Godot build per platform and where setup keeps it', () => {
  assert.equal(buildKey('linux', 'x64'), 'linux-x64');
  assert.equal(buildKey('darwin', 'arm64'), 'darwin');
  assert.equal(buildKey('win32', 'x64'), 'win32-x64');
  assert.equal(buildKey('linux', 'ia32'), null);
  assert.match(localGodotProgram('/r', 'darwin', 'arm64'), /\.tools[\\/]godot[\\/]4\.7\.2-stable[\\/]Godot\.app[\\/]Contents[\\/]MacOS[\\/]Godot$/);
  assert.match(localGodotProgram('/r', 'win32', 'x64'), /_win64_console\.exe$/);
  assert.deepEqual(godotCommand('flatpak'), ['flatpak', 'run', 'org.godotengine.Godot']);
  assert.deepEqual(godotCommand('/opt/godot'), ['/opt/godot']);
});

test('the player export marks textures and meshes "keep" once', () => {
  const dir = tmp();
  mkdirSync(path.join(dir, 'tex'));
  mkdirSync(path.join(dir, 'meshes'));
  writeFileSync(path.join(dir, 'tex', 'a.png'), 'x');
  writeFileSync(path.join(dir, 'meshes', 'm.glb'), 'x');
  writeFileSync(path.join(dir, 'tex', 'a.png.import'), '[remap]\n\nimporter="keep"\n');
  markKeep(dir);
  assert.equal(readFileSync(path.join(dir, 'meshes', 'm.glb.import'), 'utf8'), '[remap]\n\nimporter="keep"\n');
  assert.equal(readFileSync(path.join(dir, 'tex', 'a.png.import'), 'utf8'), '[remap]\n\nimporter="keep"\n');
});

// ---- the commands in a temp copy ---------------------------------------------------------------------------------

function run(root, args, env = {}) {
  return spawnSync(process.execPath, [path.join(root, 'scripts', 'setup.mjs'), ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: '/nonexistent', HOME: root, USERPROFILE: root, ...env },
  });
}

test('setup in a temp copy without .env and without a build: creates .env, reports, exits 1, prints no secret', () => {
  const root = checkout();
  const secret = 'sk-test-SECRET-123';
  const r = run(root, ['--no-download', '--no-python'], { ANTHROPIC_API_KEY: secret });
  assert.equal(r.status, 1);
  assert.ok(existsSync(path.join(root, '.env')));
  assert.equal(readFileSync(path.join(root, '.env'), 'utf8'), readFileSync(path.join(root, '.env.example'), 'utf8'));
  assert.match(r.stdout, /FAL_KEY\s+missing/);
  assert.match(r.stdout, /ANTHROPIC_API_KEY\s+set/);
  assert.match(r.stdout, /Godot 4\.7\.2-stable is not installed \(and --no-download was given\)/);
  assert.match(r.stdout, /Player build \(the live preview\)\n {2}skipped: needs Godot/);
  assert.ok(!r.stdout.includes(secret) && !r.stderr.includes(secret));
});

test('doctor changes no file and prints JSON on request', () => {
  const root = checkout({ build: 'current' });
  const before = snapshot(root);
  const t0 = Date.now();
  const r = run(root, ['--check']);
  assert.ok(Date.now() - t0 < 3000);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /Player build\s+current/);
  assert.deepEqual(snapshot(root), before);
  const j = JSON.parse(run(root, ['--check', '--json']).stdout);
  assert.equal(j.build.state, 'current');
  assert.match(j.engineHash, /^[0-9a-f]{64}$/);
});

function snapshot(dir, rel = '', out = {}) {
  for (const e of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = path.join(rel, e.name);
    if (e.isDirectory()) snapshot(dir, r, out);
    else out[r] = createHash('sha1').update(readFileSync(path.join(dir, r))).digest('hex') + statSync(path.join(dir, r)).size;
  }
  return out;
}
