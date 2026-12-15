// The engine's make tools (spec 92d): compile check and preview of shader code (engine/tools/check_code.gd) and
// procedural meshes (engine/tools/make_mesh.gd). Godot runs headless under xvfb, one job per call, in a folder of its
// own. Tests and the e2e run use the stand-in, which builds nothing and answers like the engine.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { checkShaderCode, type MeshRecipe } from '@fx/shared';
import { ApiError } from './errors';

export type CodeCheck = { ok: boolean; errors: string[]; cost: number; preview: Buffer | null };
export type MeshInfo = { triangles: number; pieces: number; bytes: number; size: [number, number, number]; center: [number, number, number] };
export type MeshMade = { ok: true; info: MeshInfo; glb: Buffer; preview: Buffer | null } | { ok: false; why: string };

export type Forge = {
  label: string;
  /** Compiles the snippet in the material stack and draws it at three moments of its life (mix above, add below). */
  checkCode(text: string, opts?: { palette?: string | undefined; signal?: AbortSignal | undefined }): Promise<CodeCheck>;
  /** Builds the recipe and writes it as .glb, with a preview from four sides. */
  makeMesh(recipe: MeshRecipe, opts?: { signal?: AbortSignal | undefined }): Promise<MeshMade>;
};

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { env: { ...process.env, ...env }, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, signal }, (err, stdout, stderr) => {
      if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new ApiError(503, 'forge_unavailable', `${cmd} was not found.`));
      if (err && (err as { killed?: boolean }).killed) return reject(new ApiError(504, 'forge_timeout', 'The engine took too long.'));
      // the tools answer on stdout and exit 1 on a refusal; compile errors come on stderr
      resolve(`${stdout}\n${stderr}`);
    });
  });
}

/**
 * The compile errors Godot printed for a snippet: each "SHADER ERROR" with the line it points at (the `E 126->` line
 * of its listing), once each.
 */
export function shaderErrors(out: string): string[] {
  const lines = out.split('\n');
  const found: string[] = [];
  let at = '';
  for (const line of lines) {
    const mark = /^E\s+\d+->\s?(.*)$/.exec(line);
    if (mark) at = mark[1]!.trim();
    const err = /^SHADER ERROR:\s*(.*)$/.exec(line);
    if (err) {
      const msg = at ? `${err[1]!.trim()} (at: ${at})` : err[1]!.trim();
      if (!found.includes(msg)) found.push(msg);
      at = '';
    }
  }
  return found;
}

export function createGodotForge(opts: { godotPath: string; engineDir: string; workDir?: string; timeoutMs?: number }): Forge {
  const job = async <T>(fn: (dir: string) => Promise<T>): Promise<T> => {
    const root = opts.workDir ?? join(tmpdir(), 'fx-forge');
    await mkdir(root, { recursive: true });
    const dir = await mkdtemp(join(root, 'job-'));
    try {
      return await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  const godot = (dir: string, screen: string, script: string, args: string[], signal?: AbortSignal) =>
    run(
      'xvfb-run',
      ['-a', '-s', `-screen 0 ${screen}x24`, opts.godotPath, '--rendering-driver', 'opengl3', '--path', opts.engineDir, '-s', script, '--', ...args],
      { XDG_DATA_HOME: join(dir, 'xdg') },
      opts.timeoutMs ?? 120_000,
      signal,
    );
  return {
    label: 'godot',
    async checkCode(text, o = {}) {
      const pre = checkShaderCode(text);
      if (!pre.ok) return { ok: false, errors: pre.errors, cost: pre.cost, preview: null };
      return job(async (dir) => {
        const src = join(dir, 'snippet.fxcode');
        const png = join(dir, 'preview.png');
        await writeFile(src, text);
        const out = await godot(dir, '768x512', 'tools/check_code.gd', [src, png, o.palette ?? 'fire'], o.signal);
        const refused = /^CODE REFUSED (.*)$/m.exec(out);
        if (refused) return { ok: false, errors: [`The engine refused it: ${refused[1]!.trim()}`], cost: pre.cost, preview: null };
        const errors = shaderErrors(out);
        if (!/^CODE DRAWN/m.test(out)) errors.push('The engine did not draw it.');
        const cost = Number(/^CODE OK cost ([\d.]+)/m.exec(out)?.[1] ?? pre.cost);
        const preview = existsSync(png) && errors.length === 0 ? await readFile(png) : null;
        return { ok: errors.length === 0, errors, cost, preview };
      });
    },
    async makeMesh(recipe, o = {}) {
      return job(async (dir) => {
        const spec = join(dir, 'recipe.json');
        const glb = join(dir, 'mesh.glb');
        const png = join(dir, 'preview.png');
        await writeFile(spec, JSON.stringify(recipe));
        const out = await godot(dir, '512x512', 'tools/make_mesh.gd', [spec, glb, png], o.signal);
        const refused = /^MESH REFUSED (.*)$/m.exec(out);
        if (refused) return { ok: false, why: refused[1]!.trim() };
        const ok = /^MESH OK (\{.*\})\s*$/m.exec(out);
        if (!ok || !existsSync(glb)) return { ok: false, why: 'The engine did not build the mesh.' };
        return {
          ok: true,
          info: JSON.parse(ok[1]!) as MeshInfo,
          glb: await readFile(glb),
          preview: existsSync(png) ? await readFile(png) : null,
        };
      });
    },
  };
}

/** A small grey square: the stand-in's preview. */
async function plate(): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 18, g: 19, b: 23 } } }).png().toBuffer();
}

/**
 * For tests and the e2e run: the snippet gets the shared checks only; a mesh recipe answers a fixed small .glb-shaped
 * buffer (it is never drawn: the stand-in renderer draws no meshes).
 */
export function createStandInForge(): Forge {
  return {
    label: 'stand-in',
    async checkCode(text) {
      const pre = checkShaderCode(text);
      return { ok: pre.ok, errors: pre.errors, cost: pre.cost, preview: pre.ok ? await plate() : null };
    },
    async makeMesh(recipe) {
      const pieces = recipe.fracture?.pieces ?? 1;
      const body = Buffer.from(JSON.stringify({ standIn: true, recipe }));
      // a glTF binary header (magic, version 2, length) so the bytes read as a .glb
      const head = Buffer.alloc(12);
      head.write('glTF', 0, 'ascii');
      head.writeUInt32LE(2, 4);
      head.writeUInt32LE(12 + body.length, 8);
      const glb = Buffer.concat([head, body]);
      return {
        ok: true,
        info: { triangles: 12 * pieces, pieces, bytes: glb.length, size: [recipe.size ?? 1, recipe.size ?? 1, recipe.size ?? 1], center: [0, 0, 0] },
        glb,
        preview: await plate(),
      };
    },
  };
}
