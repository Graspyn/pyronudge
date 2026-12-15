import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError } from '../errors';

export type TurntableRequest = {
  /** asset:<id> */
  character: string;
  /** the .glb file's bytes */
  glb: Buffer;
  mapping: Record<string, string>;
};

/** Renders a character's turntable picture (engine/tools/turntable.gd): 8 views side by side, PNG. */
export type TurntableRenderer = (req: TurntableRequest) => Promise<Buffer>;

function run(cmd: string, args: string[], timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs }, (err) => (err ? reject(err) : resolve()));
  });
}

/**
 * Renders with Godot's OpenGL renderer, under xvfb-run when it is installed (a server without a display), else
 * straight (a desktop). About two seconds with the Godot start.
 */
export function createTurntableRenderer(opts: { godotPath: string; engineDir: string; timeoutMs?: number }): TurntableRenderer {
  return async (req) => {
    const dir = await mkdtemp(join(tmpdir(), 'fx-turntable-'));
    try {
      const glb = join(dir, 'character.glb');
      await writeFile(glb, req.glb);
      await writeFile(join(dir, 'request.json'), JSON.stringify({ character: req.character, mapping: req.mapping, glb }));
      const out = join(dir, 'turntable.png');
      const godot = ['--rendering-driver', 'opengl3', '--path', opts.engineDir, '-s', 'tools/turntable.gd', '--', join(dir, 'request.json'), out];
      const timeout = opts.timeoutMs ?? 60_000;
      try {
        await run('xvfb-run', ['-a', opts.godotPath, ...godot], timeout);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        await run(opts.godotPath, godot, timeout).catch((e: NodeJS.ErrnoException) => {
          if (e.code === 'ENOENT') throw new ApiError(503, 'engine_missing', 'Godot was not found. Install Godot 4.7 and set GODOT_PATH.');
          throw e;
        });
      }
      return await readFile(out).catch(() => {
        throw new ApiError(502, 'engine_failed', 'The engine did not render the character.');
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
