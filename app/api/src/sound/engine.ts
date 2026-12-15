import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CueSheet } from '@fx/shared';
import { ApiError } from '../errors';

/** One placed sound for the mixer: its file and its start in effect seconds. */
export type MixSound = { path: string; t: number; gain?: number | undefined; pitch?: number | undefined; bus?: string | undefined };

/**
 * The engine side of sound (spec 31): the cue sheet of a graph (engine/tools/cues_one.gd), the preparation of a
 * generated sound and the mix of placed sounds (engine/tools/mix_one.py). Tests use a stand-in for the cues.
 */
export type SoundEngine = {
  cues(graph: unknown): Promise<CueSheet>;
  /** A generated sound as it is stored: trimmed to its first transient, peak at -3 dBFS, 16-bit WAV. */
  prepare(bytes: Buffer, mime: string): Promise<{ bytes: Buffer; mime: 'audio/wav' }>;
  /** One mixed WAV of the placed sounds. */
  mix(sheet: { length: number; impact: number; sounds: MixSound[] }): Promise<Buffer>;
};

export type SoundEngineOptions = { godotPath: string; engineDir: string; pythonPath: string; timeoutMs?: number };

function run(cmd: string, args: string[], timeoutMs: number, what: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout);
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return reject(new ApiError(503, 'engine_missing', `${cmd} was not found: ${what} needs it.`));
      }
      const said = String(stderr || err.message).trim().split('\n').slice(-1)[0] ?? '';
      reject(new ApiError(502, 'engine_failed', `${what} failed${said ? `: ${said}` : ''}.`));
    });
  });
}

async function inTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'fx-sound-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const EXT: Record<string, string> = { 'audio/mpeg': 'mp3', 'audio/wav': 'wav' };

export function createSoundEngine(opts: SoundEngineOptions): SoundEngine {
  const timeout = opts.timeoutMs ?? 60_000;
  const mixer = join(opts.engineDir, 'tools/mix_one.py');
  return {
    cues: (graph) =>
      inTmp(async (dir) => {
        const src = join(dir, 'fx.fx.json');
        const out = join(dir, 'cues.json');
        await writeFile(src, JSON.stringify(graph));
        await run(opts.godotPath, ['--headless', '--path', opts.engineDir, '-s', 'tools/cues_one.gd', '--', src, out], timeout, 'The cue sheet');
        try {
          return JSON.parse(await readFile(out, 'utf8')) as CueSheet;
        } catch {
          throw new ApiError(502, 'engine_failed', 'The engine did not write a cue sheet.');
        }
      }),
    prepare: (bytes, mime) =>
      inTmp(async (dir) => {
        const src = join(dir, `in.${EXT[mime] ?? 'bin'}`);
        const out = join(dir, 'out.wav');
        await writeFile(src, bytes);
        await run(opts.pythonPath, [mixer, 'prepare', src, out], timeout, 'Preparing the sound');
        return { bytes: await readFile(out), mime: 'audio/wav' as const };
      }),
    mix: (sheet) =>
      inTmp(async (dir) => {
        const src = join(dir, 'fx.json');
        const out = join(dir, 'fx.wav');
        await writeFile(src, JSON.stringify({ name: 'fx', ...sheet }));
        await run(opts.pythonPath, [mixer, 'mix', src, '-o', out], timeout, 'The sound mix');
        return readFile(out);
      }),
  };
}
