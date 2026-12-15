import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { slugOf } from '../src/export';
import { makeZip } from '../src/export/zip';
import { call, makeApp, type TestApp } from './helpers';

/** The files of a zip (stored or deflated entries), by name. */
export function readZip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extra = buf.readUInt16LE(p + 30);
    const comment = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const lNameLen = buf.readUInt16LE(local + 26);
    const lExtra = buf.readUInt16LE(local + 28);
    const body = buf.subarray(local + 30 + lNameLen + lExtra, local + 30 + lNameLen + lExtra + size);
    out.set(name, method === 8 ? inflateRawSync(body) : Buffer.from(body));
    p += 46 + nameLen + extra + comment;
  }
  return out;
}

let t: TestApp | undefined;
const temp: string[] = [];
afterEach(async () => {
  await t?.close();
  t = undefined;
  for (const d of temp.splice(0)) rmSync(d, { recursive: true, force: true });
});

async function sampleEffect(app: TestApp) {
  const p = await call(app.app, { method: 'POST', url: '/api/projects', payload: { name: 'Game' } });
  const e = await call(app.app, {
    method: 'POST',
    url: `/api/projects/${p.json.id}/effects/from-exemplar`,
    payload: { exemplar: 'stylized__projectile', name: 'Fire Ball!' },
  });
  expect(e.status).toBe(201);
  return e.json.effect.id as string;
}

describe('zip', () => {
  it('writes stored and deflated entries that read back, and refuses a name twice', () => {
    const z = makeZip([
      { name: 'a.txt', data: 'hello '.repeat(100) },
      { name: 'dir/b.png', data: Buffer.from([1, 2, 3, 4]) },
    ]);
    const files = readZip(z);
    expect(files.get('a.txt')!.toString()).toBe('hello '.repeat(100));
    expect([...files.get('dir/b.png')!]).toEqual([1, 2, 3, 4]);
    expect(() => makeZip([{ name: 'x', data: '' }, { name: 'x', data: '' }])).toThrow(/Two files named x/);
  });

  it('makes file names from effect names', () => {
    expect(slugOf('Fire Ball!')).toBe('fire_ball');
    expect(slugOf('Éclair  — lightning')).toBe('eclair_lightning');
    expect(slugOf('???')).toBe('effect');
  });
});

describe('export for a game', () => {
  it('the graph', async () => {
    t = await makeApp();
    const id = await sampleEffect(t);
    const r = await t.app.inject({ method: 'GET', url: `/api/effects/${id}/export/graph` });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-disposition']).toMatch(/^attachment; filename="fire_ball\.fx\.json"/);
    expect(JSON.parse(r.body).format).toBe('fxgraph');
  });

  it('a Godot package: the scene, the node script, the graph, a readme; the runtime only when asked', async () => {
    t = await makeApp();
    const id = await sampleEffect(t);
    const r = await t.app.inject({ method: 'GET', url: `/api/effects/${id}/export/godot` });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('application/zip');
    const files = readZip(r.rawPayload);
    expect([...files.keys()].sort()).toEqual(
      ['fx_effects/README.txt', 'fx_effects/fx_effect.gd', 'fx_effects/fire_ball/fire_ball.fx.json', 'fx_effects/fire_ball/fire_ball.tscn'].sort(),
    );
    expect(files.get('fx_effects/fire_ball/fire_ball.tscn')!.toString()).toContain('graph_path = "res://fx_effects/fire_ball/fire_ball.fx.json"');
    expect(files.get('fx_effects/README.txt')!.toString()).toMatch(/Filters to export non-resource files/);
    const withRuntime = readZip((await t.app.inject({ method: 'GET', url: `/api/effects/${id}/export/godot?runtime=1` })).rawPayload);
    const names = [...withRuntime.keys()];
    expect(names).toContain('fx/fx_graph.gd');
    expect(names.some((n) => n.startsWith('tex/') && n.endsWith('.png'))).toBe(true);
    expect(names.some((n) => /\.(import|uid)$/.test(n))).toBe(false);
  }, 60_000);

  it('a web embed needs the player build, and says how to get it', async () => {
    const engine = mkdtempSync(join(tmpdir(), 'fx-engine-'));
    temp.push(engine);
    mkdirSync(join(engine, 'export'), { recursive: true });
    t = await makeApp();
    const id = await sampleEffect(t);
    // the repository's engine folder may or may not have a build here: an empty one has none (the 409 says what to do)
    const { buildExportPackage } = await import('../src/export');
    await expect(
      buildExportPackage(
        // the tools are not needed before the player check fails, except for the assets (none in this graph)
        { writeEffectTextures: async () => [], readAssetBytes: async () => Buffer.alloc(0) } as never,
        t.user,
        { kind: 'web', name: 'X', version: 1, graph: { format: 'fxgraph', layers: [] }, runtime: false },
        { engineDir: engine, tmpDir: t.dir },
      ),
    ).rejects.toThrow(/Run npm run setup/);
    // a build: index.html, the graph, the asset list and the player files
    mkdirSync(join(engine, 'build', 'web'), { recursive: true });
    for (const n of ['player.html', 'player.js', 'player.wasm', 'player.pck', 'index.html']) writeFileSync(join(engine, 'build', 'web', n), n);
    const pkg = await buildExportPackage(
      { writeEffectTextures: async () => [], readAssetBytes: async () => Buffer.alloc(0) } as never,
      t.user,
      { kind: 'web', name: 'Fire <b>', version: 2, graph: { format: 'fxgraph', layers: [] }, runtime: false },
      { engineDir: engine, tmpDir: t.dir },
    );
    const files = readZip(pkg.body);
    expect([...files.keys()].sort()).toEqual(
      ['README.txt', 'assets/index.json', 'effect.fx.json', 'index.html', 'player/player.html', 'player/player.js', 'player/player.pck', 'player/player.wasm'].sort(),
    );
    expect(files.get('index.html')!.toString()).toContain('<title>Fire b</title>');
    expect(id).toBeTruthy();
  });

  it('an unknown kind is a 400', async () => {
    t = await makeApp();
    const id = await sampleEffect(t);
    const r = await call(t.app, { method: 'GET', url: `/api/effects/${id}/export/unity` });
    expect(r.status).toBe(400);
    expect(r.json.error.message).toMatch(/One of: graph, godot, web/);
  });
});

// Needs Godot: GODOT_PATH=/path/to/godot npm test
describe.skipIf(!process.env.GODOT_PATH)('the Godot package in a fresh Godot project', () => {
  it('loads and plays the effect without a script error', async () => {
    t = await makeApp();
    const id = await sampleEffect(t);
    const zip = readZip((await t.app.inject({ method: 'GET', url: `/api/effects/${id}/export/godot?runtime=1` })).rawPayload);
    const game = mkdtempSync(join(tmpdir(), 'fx-game-'));
    temp.push(game);
    for (const [name, data] of zip) {
      mkdirSync(dirname(join(game, name)), { recursive: true });
      writeFileSync(join(game, name), data);
    }
    writeFileSync(join(game, 'project.godot'), 'config_version=5\n\n[application]\nconfig/name="Game"\nrun/main_scene="res://main.tscn"\n');
    writeFileSync(
      join(game, 'main.gd'),
      `extends Node3D
var frames := 0
func _ready():
	var cam := Camera3D.new()
	add_child(cam)
	cam.position = Vector3(0, 3, 8)
	var fx = load("res://fx_effects/fire_ball/fire_ball.tscn").instantiate()
	add_child(fx)
	fx.finished.connect(func(): print("FX_FINISHED"))
	print("FX_PLAYING ", fx.is_playing())
func _process(_d):
	frames += 1
	if frames == 240:
		print("FX_DONE")
		get_tree().quit()
`,
    );
    writeFileSync(
      join(game, 'main.tscn'),
      '[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://main.gd" id="1"]\n\n[node name="Main" type="Node3D"]\nscript = ExtResource("1")\n',
    );
    const run = spawnSync(process.env.GODOT_PATH!, ['--headless', '--path', game, '--fixed-fps', '60'], { encoding: 'utf8', timeout: 120_000 });
    const out = `${run.stdout}\n${run.stderr}`;
    if (process.env.FX_EXPORT_LOG) writeFileSync(process.env.FX_EXPORT_LOG, out);
    expect(out).toContain('FX_PLAYING true');
    expect(out).toContain('FX_DONE');
    expect(out).not.toMatch(/SCRIPT ERROR|Parse Error|Failed to load script/);
  }, 180_000);
});
