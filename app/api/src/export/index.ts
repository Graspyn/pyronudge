// Export of an effect for a game (spec 94d.4): the graph, its textures, a Godot scene and a web player embed.
// docs/user/export.md describes the packages for users.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { ApiError } from '../errors';
import type { CurrentUser, Tools } from '../tools';
import { makeZip, type ZipEntry } from './zip';

export type ExportKind = 'graph' | 'godot' | 'web';
export const EXPORT_KINDS: ExportKind[] = ['graph', 'godot', 'web'];

export type ExportOptions = { engineDir: string; tmpDir: string };

/** A file name part from an effect's name: letters, digits, dashes and underscores. */
export function slugOf(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return s.slice(0, 48) || 'effect';
}

/** Every file under `dir` (relative paths, forward slashes), without the editor's .import and .uid files. */
function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else if (!/\.(import|uid)$/.test(n)) out.push(relative(dir, p).split('\\').join('/'));
    }
  };
  if (existsSync(dir)) walk(dir);
  return out.sort();
}

/** The runtime folders a game needs once: fx/ (scripts and shaders), tex/, meshes/, characters/. */
export function runtimeEntries(engineDir: string, prefix = ''): ZipEntry[] {
  const out: ZipEntry[] = [];
  for (const folder of ['fx', 'tex', 'meshes', 'characters']) {
    for (const f of listFiles(join(engineDir, folder))) {
      out.push({ name: `${prefix}${folder}/${f}`, data: readFileSync(join(engineDir, folder, f)) });
    }
  }
  return out;
}

/** The files of the web player build that a page needs (not the test page or its samples). */
export function playerEntries(buildDir: string, prefix: string): ZipEntry[] {
  if (!existsSync(join(buildDir, 'player.wasm')) || !existsSync(join(buildDir, 'player.pck'))) {
    throw new ApiError(
      409,
      'player_missing',
      'The web player is not built on this machine, so a web embed cannot be made. Run npm run setup in the app folder, then export again.',
    );
  }
  return readdirSync(buildDir)
    .filter((n) => n.startsWith('player.') || n === 'build-info.json')
    .map((n) => ({ name: `${prefix}${n}`, data: readFileSync(join(buildDir, n)) }));
}

/** The effect's own files (textures, flipbook sheets, meshes, shader code, sounds) as asset_<id>.<ext>. */
async function assetEntries(tools: Tools, user: CurrentUser, graph: unknown, tmpDir: string, prefix: string): Promise<ZipEntry[]> {
  await mkdir(tmpDir, { recursive: true });
  const dir = await mkdtemp(join(tmpDir, 'export-'));
  try {
    await tools.writeEffectTextures(user, { graph, dir });
    const out: ZipEntry[] = [];
    for (const n of (await readdir(dir)).sort()) out.push({ name: `${prefix}assets/${n}`, data: await readFile(join(dir, n)) });
    const sounds = ((graph as { sounds?: { asset?: string }[] }).sounds ?? [])
      .map((s) => /^asset:([0-9a-f-]{36})$/i.exec(s.asset ?? '')?.[1])
      .filter((id): id is string => Boolean(id));
    for (const id of [...new Set(sounds)]) {
      const bytes = await tools.readAssetBytes(user, { id }).catch(() => null);
      if (bytes) out.push({ name: `${prefix}sounds/asset_${id}.mp3`, data: bytes });
    }
    // starter library sounds (lib:<name>) travel with the effect as lib_<name>.wav
    const libs = ((graph as { sounds?: { asset?: string }[] }).sounds ?? [])
      .map((s) => /^lib:([a-z][a-z0-9_-]{0,63})$/.exec(s.asset ?? '')?.[1])
      .filter((n): n is string => Boolean(n));
    for (const name of [...new Set(libs)]) {
      const bytes = tools.starterSoundFile(name);
      if (bytes) out.push({ name: `${prefix}sounds/lib_${name}.wav`, data: bytes });
    }
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/** The scene a game instances: one FxStudioEffect node that plays the graph next to it. */
export function godotScene(slug: string): string {
  return `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://fx_effects/fx_effect.gd" id="1"]

[node name="${slug}" type="Node3D"]
script = ExtResource("1")
graph_path = "res://fx_effects/${slug}/${slug}.fx.json"
`;
}

function godotReadme(name: string, slug: string, runtime: boolean, version: number): string {
  return `${name} (version ${version}), exported from PyroNudge for Godot 4.7

Unzip this into the root folder of your Godot project (where project.godot is).

What is in it
  fx_effects/fx_effect.gd            the node that plays an PyroNudge effect (shared by all exported effects)
  fx_effects/${slug}/${slug}.tscn     the effect as a scene: instance it where the effect should play
  fx_effects/${slug}/${slug}.fx.json  the effect graph (the same file as "Effect graph" in the studio)
  fx_effects/${slug}/assets/         the textures, meshes and shader code made for this effect
  fx_effects/${slug}/sounds/         the effect's sounds; the graph's "sounds" list says when each one plays
${runtime ? '  fx/ tex/ meshes/ characters/        the PyroNudge runtime: copy these once per game\n' : '  (no runtime: export once with "Include the runtime", or copy fx/, tex/, meshes/ and characters/ from the\n   engine folder of PyroNudge into your project root)\n'}
Use it
  1. Open the project in Godot 4.7. The first import of tex/ takes a minute.
  2. Drag fx_effects/${slug}/${slug}.tscn into your scene, or in code:
       var fx = preload("res://fx_effects/${slug}/${slug}.tscn").instantiate()
       add_child(fx)
       fx.global_position = hit_position
       fx.play()
  3. The effect plays at the node: put it on the ground under the target and turn it so +X points along the attack.
     Settings on the node: autoplay, loop, render layers. Signal: finished.

Exporting your game
  In Project > Export, on the Resources tab, add this to "Filters to export non-resource files":
    fx/*, tex/*.png, tex/*.json, meshes/*.glb, characters/*, fx_effects/*
  The effects load their pictures at run time, so those files must be in the exported game.

More: docs/user/export.md in the PyroNudge repository.
`;
}

/** A page that shows the effect in the web player, looping, with the player's own camera controls. */
export function webIndex(name: string): string {
  const title = name.replace(/[<>&"]/g, '');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  html, body { margin: 0; height: 100%; background: #0c0d0f; }
  iframe { display: block; width: 100%; height: 100%; border: 0; }
  #note { position: fixed; left: 12px; bottom: 10px; color: #a3a6ab; font: 12px system-ui, sans-serif; }
</style>
</head>
<body>
<iframe id="fx" src="player/player.html" title="${title}" allow="autoplay"></iframe>
<div id="note">Loading the effect…</div>
<script>
// Plays effect.fx.json with its textures, meshes and shader code (assets/). Needs a web server: browsers do not run
// the player from a file:// page. Try: npx serve .  or  python3 -m http.server
const frame = document.getElementById("fx");
const note = document.getElementById("note");
async function start() {
  const p = frame.contentWindow && frame.contentWindow.fxPlayer;
  if (!p || !p.ready) return setTimeout(start, 200);
  const list = await (await fetch("assets/index.json")).json();
  for (const f of list) {
    const bytes = new Uint8Array(await (await fetch("assets/" + f)).arrayBuffer());
    const name = "asset:" + f.replace(/^asset_/, "").replace(/\\.[a-z]+$/, "");
    if (f.endsWith(".png") && p.addTexture) p.addTexture(name, bytes);
    else if (f.endsWith(".glb") && p.addMesh) p.addMesh(name, bytes);
    else if (f.endsWith(".fxcode") && p.addCode) p.addCode(name, new TextDecoder().decode(bytes));
  }
  p.load(await (await fetch("effect.fx.json")).text());
  note.remove();
}
frame.addEventListener("load", start);
</script>
</body>
</html>
`;
}

function webReadme(name: string, version: number): string {
  return `${name} (version ${version}), exported from PyroNudge as a web player embed

Put this folder on any web server and open index.html. It loops the effect in the PyroNudge web player (Godot 4.7,
WebGL 2; no special server headers needed). The page cannot run from a file:// address; to try it on your computer:
  npx serve .        or        python3 -m http.server 8000

To embed it in another page, use an iframe:
  <iframe src="/path/to/this/folder/index.html" width="640" height="360" style="border:0"></iframe>

Files: index.html (the page), effect.fx.json (the effect graph), assets/ (its textures, meshes and shader code),
player/ (the web player, about 150 MB; the same for every effect, so host it once and point several pages at it).
`;
}

export type ExportPackage = { fileName: string; mime: string; body: Buffer };

/** Builds one export package of a version's graph. `graph` is the version's graph as saved. */
export async function buildExportPackage(
  tools: Tools,
  user: CurrentUser,
  input: { kind: ExportKind; name: string; version: number; graph: unknown; runtime: boolean },
  opts: ExportOptions,
): Promise<ExportPackage> {
  const slug = slugOf(input.name);
  if (input.kind === 'graph') {
    return { fileName: `${slug}.fx.json`, mime: 'application/json', body: Buffer.from(json(input.graph)) };
  }
  if (input.kind === 'godot') {
    const base = `fx_effects/${slug}/`;
    const entries: ZipEntry[] = [
      { name: 'fx_effects/fx_effect.gd', data: readFileSync(join(opts.engineDir, 'export', 'fx_effect.gd')) },
      { name: 'fx_effects/README.txt', data: godotReadme(input.name, slug, input.runtime, input.version) },
      { name: `${base}${slug}.tscn`, data: godotScene(slug) },
      { name: `${base}${slug}.fx.json`, data: json(input.graph) },
      ...(await assetEntries(tools, user, input.graph, opts.tmpDir, base)),
      ...(input.runtime ? runtimeEntries(opts.engineDir) : []),
    ];
    return { fileName: `${slug}-godot${input.runtime ? '-with-runtime' : ''}.zip`, mime: 'application/zip', body: makeZip(entries) };
  }
  const assets = await assetEntries(tools, user, input.graph, opts.tmpDir, '');
  const files = assets.filter((a) => a.name.startsWith('assets/')).map((a) => a.name.slice('assets/'.length));
  const entries: ZipEntry[] = [
    { name: 'index.html', data: webIndex(input.name) },
    { name: 'README.txt', data: webReadme(input.name, input.version) },
    { name: 'effect.fx.json', data: json(input.graph) },
    { name: 'assets/index.json', data: json(files) },
    ...assets,
    ...playerEntries(join(opts.engineDir, 'build', 'web'), 'player/'),
  ];
  return { fileName: `${slug}-web.zip`, mime: 'application/zip', body: makeZip(entries) };
}
