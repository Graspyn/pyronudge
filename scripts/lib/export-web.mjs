// Exports the browser player (export preset "Web": Compatibility renderer, no threads) to engine/build/web/ and puts the
// test page (engine/web/index.html) and the sample graphs (effects/samples/*.fx.json) next to it. Works on Windows,
// macOS and Linux; engine/tools/export_web.sh and npm run setup both run it.
// Downloads nothing: the Web export templates of exactly this Godot version must be installed (npm run setup does it).

import { spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { engineHash } from './engine-hash.mjs';
import { parseGodotVersion, templateDir } from './setup-check.mjs';

/** [command, ...arguments before Godot's own] for a GODOT value; "flatpak" runs the Flathub Godot. */
export function godotCommand(godot) {
  if (godot === 'flatpak' || godot.startsWith('flatpak run ')) return ['flatpak', 'run', 'org.godotengine.Godot'];
  return [godot];
}

/** Marks every texture and library mesh "keep" so the export ships the files themselves (fx_library.gd reads them as
 * files, not as imported resources). The *.import files are git-ignored. */
export function markKeep(engineDir) {
  for (const [sub, ext] of [['tex', '.png'], ['meshes', '.glb']]) {
    const dir = path.join(engineDir, sub);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith(ext)) continue;
      const imp = path.join(dir, `${name}.import`);
      const has = existsSync(imp) && /^importer="keep"/m.test(readFileSync(imp, 'utf8'));
      if (!has) writeFileSync(imp, '[remap]\n\nimporter="keep"\n');
    }
  }
}

/**
 * Builds engine/build/web. Returns { ok, out, log, version, error }.
 * `godot`: program path, or "flatpak". `mode`: "release" or "debug".
 */
export function exportWeb({ root, godot, mode = 'release', platform = process.platform, env = process.env, home, say = () => {} }) {
  const engineDir = path.join(root, 'engine');
  const out = path.join(engineDir, 'build', 'web');
  const log = path.join(engineDir, 'build', 'export_web.log');
  const [cmd, ...pre] = godotCommand(godot);
  const run = (args, opts = {}) => spawnSync(cmd, [...pre, ...args], { encoding: 'utf8', windowsHide: true, ...opts });

  const v = run(['--version']);
  const version = v.status === 0 ? parseGodotVersion(v.stdout) : null;
  if (!version) return { ok: false, out, log, error: `${godot} --version did not print a Godot version` };
  const tplDir = templateDir({ platform, env, home, version: version.version, flatpak: cmd === 'flatpak' });
  const tpl = path.join(tplDir, `web_nothreads_${mode}.zip`);
  if (!existsSync(tpl)) return { ok: false, out, log, version, error: `missing export template: ${tpl} (npm run setup installs it)` };

  markKeep(engineDir);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  writeFileSync(log, '');
  const logged = (r) => appendFileSync(log, `${r.stdout ?? ''}${r.stderr ?? ''}`);
  say('Importing the engine project ...');
  logged(run(['--headless', '--path', engineDir, '--import'], { maxBuffer: 256 << 20 }));
  say(`Exporting the Web player (${mode}) ...`);
  const r = run(['--headless', '--path', engineDir, `--export-${mode}`, 'Web', path.join(out, 'player.html')], { maxBuffer: 256 << 20 });
  logged(r);
  if (r.status !== 0) return { ok: false, out, log, version, error: `export failed, see ${log}` };
  if (!existsSync(path.join(out, 'player.wasm')) || !existsSync(path.join(out, 'player.pck'))) {
    return { ok: false, out, log, version, error: `export produced no build, see ${log}` };
  }

  copyFileSync(path.join(engineDir, 'web', 'index.html'), path.join(out, 'index.html'));
  const samplesDir = path.join(root, 'effects', 'samples');
  mkdirSync(path.join(out, 'samples'), { recursive: true });
  const samples = existsSync(samplesDir) ? readdirSync(samplesDir).filter((f) => f.endsWith('.fx.json')).sort() : [];
  for (const f of samples) copyFileSync(path.join(samplesDir, f), path.join(out, 'samples', f));
  writeFileSync(path.join(out, 'samples', 'index.json'), `${JSON.stringify(samples)}\n`);

  // what the studio compares with engine/ to tell that this build is outdated (player.gd shows it as fxPlayer.buildInfo)
  const info = { engineHash: engineHash(engineDir), godotVersion: version.version, date: new Date().toISOString() };
  writeFileSync(path.join(out, 'build-info.json'), `${JSON.stringify(info, null, 2)}\n`);
  return { ok: true, out, log, version };
}
