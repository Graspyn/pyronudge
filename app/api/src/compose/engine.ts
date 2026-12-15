import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError } from '../errors';
import type { Plan } from './catalogue';

export const DEFAULT_ENGINE_DIR = fileURLToPath(new URL('../../../../engine', import.meta.url));

export type EngineOptions = { godotPath: string; engineDir: string; timeoutMs?: number };

/** Runs the engine's composer headless (engine/tools/compose_one.gd) and returns the effect graph it writes. */
export function createEngineComposer(opts: EngineOptions) {
  return async function build(plan: Plan): Promise<unknown> {
    const dir = await mkdtemp(join(tmpdir(), 'fx-compose-'));
    const req = join(dir, 'request.json');
    const out = join(dir, 'graph.json');
    try {
      await writeFile(
        req,
        JSON.stringify({
          name: plan.name,
          archetype: plan.archetype,
          element: plan.element,
          profile: { weight: plan.weight, power: plan.power, weapon: plan.weapon, size: plan.size },
          seed: plan.seed,
        }),
      );
      await new Promise<void>((resolve, reject) => {
        execFile(
          opts.godotPath,
          ['--headless', '--path', opts.engineDir, '-s', 'tools/compose_one.gd', '--', req, out],
          { timeout: opts.timeoutMs ?? 60_000 },
          (err) => {
            if (!err) return resolve();
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
              return reject(
                new ApiError(503, 'engine_missing', 'Godot was not found. Install Godot 4.7 and set GODOT_PATH to the program.'),
              );
            }
            // exit code 1 with an output file means the composer refused the request; read its message below
            resolve();
          },
        );
      });
      let graph: unknown;
      try {
        graph = JSON.parse(await readFile(out, 'utf8'));
      } catch {
        throw new ApiError(502, 'engine_failed', 'The engine did not produce an effect.');
      }
      if (graph && typeof graph === 'object' && 'error' in graph) {
        throw new ApiError(502, 'engine_failed', `The engine could not build this effect: ${String(graph.error)}`);
      }
      return graph;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
