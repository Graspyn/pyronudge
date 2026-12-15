import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError } from '../errors';

/** An uploaded .fbx file as the bytes of a .glb (engine/tools/fbx_to_glb.gd). Throws an ApiError with the reason. */
export type FbxConverter = (fbx: Buffer, name?: string) => Promise<Buffer>;

/** Runs the engine headless; about a second plus the Godot start. */
export function createFbxConverter(opts: { godotPath: string; engineDir: string; timeoutMs?: number }): FbxConverter {
  return async (fbx, name = '') => {
    const dir = await mkdtemp(join(tmpdir(), 'fx-fbx-'));
    try {
      const src = join(dir, 'character.fbx');
      const out = join(dir, 'character.glb');
      const result = join(dir, 'result.json');
      await writeFile(src, fbx);
      await new Promise<void>((resolve, reject) => {
        execFile(
          opts.godotPath,
          ['--headless', '--path', opts.engineDir, '-s', 'tools/fbx_to_glb.gd', '--', src, out, result, name],
          { timeout: opts.timeoutMs ?? 120_000 },
          (err) => {
            if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
              const msg = 'FBX files are converted by Godot, which was not found. Run npm run setup, or export the model as .glb.';
              return reject(new ApiError(503, 'engine_missing', msg));
            }
            resolve(); // exit code 1 writes the reason into the result file
          },
        );
      });
      let answer: { ok?: boolean; error?: string };
      try {
        answer = JSON.parse(await readFile(result, 'utf8'));
      } catch {
        throw new ApiError(502, 'engine_failed', 'The engine did not convert the FBX file.');
      }
      if (!answer.ok) throw new ApiError(422, 'character_refused', `${answer.error ?? 'the FBX file could not be converted'}.`);
      return await readFile(out);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
