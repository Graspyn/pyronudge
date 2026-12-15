import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MoveAnalysis } from '@fx/shared';
import { ApiError } from '../errors';

export type MotionRequest = {
  /** asset:<id> */
  character: string;
  /** the .glb file's bytes */
  glb: Buffer;
  mapping: Record<string, string>;
  loop: Record<string, boolean>;
  /** events from the file or set by the user: they win over the measurement */
  events: Record<string, Record<string, number>>;
  moves?: string[];
};

/** Measures the moves of an uploaded character (engine/tools/analyse_move.gd). */
export type MotionAnalyser = (req: MotionRequest) => Promise<Record<string, MoveAnalysis>>;

/** Runs the engine headless; about 20 to 60 ms per move plus the Godot start. */
export function createMotionAnalyser(opts: { godotPath: string; engineDir: string; timeoutMs?: number }): MotionAnalyser {
  return async (req) => {
    const dir = await mkdtemp(join(tmpdir(), 'fx-motion-'));
    try {
      const glb = join(dir, 'character.glb');
      await writeFile(glb, req.glb);
      const { glb: _bytes, ...rest } = req;
      await writeFile(join(dir, 'request.json'), JSON.stringify({ ...rest, glb }));
      const out = join(dir, 'out.json');
      await new Promise<void>((resolve, reject) => {
        execFile(
          opts.godotPath,
          ['--headless', '--path', opts.engineDir, '-s', 'tools/analyse_move.gd', '--', join(dir, 'request.json'), out],
          { timeout: opts.timeoutMs ?? 120_000 },
          (err) => {
            if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
              const msg = 'Godot was not found. Install Godot 4.7 and set GODOT_PATH to the program.';
              return reject(new ApiError(503, 'engine_missing', msg));
            }
            resolve(); // exit code 1 writes the reason into the out file
          },
        );
      });
      let result: { moves?: Record<string, MoveAnalysis>; error?: string };
      try {
        result = JSON.parse(await readFile(out, 'utf8'));
      } catch {
        throw new ApiError(502, 'engine_failed', 'The engine did not measure the moves.');
      }
      if (result.error || !result.moves) {
        throw new ApiError(422, 'analysis_failed', `The moves could not be measured: ${result.error ?? 'no result'}`);
      }
      return result.moves;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
