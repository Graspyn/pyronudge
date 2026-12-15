import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** What `python -m fxjudge train` answers (pipeline/fxjudge/train.py). */
export type TrainResult = {
  model: Record<string, unknown>;
  promote: boolean;
  reason: string;
  openToAll: boolean;
  heldOut: { accuracy: number | null; pairs: number; perStyle: Record<string, number>; perStyleCount: Record<string, number> };
  current: { accuracy: number | null; pairs: number; perStyle: Record<string, number> } | null;
  signalsUsed: number;
  counts: Record<string, number>;
  matchCount: number;
  report: Record<string, unknown>;
  seconds: number;
};

/** What `python -m fxjudge score` answers per render. */
export type ScoreResult = {
  gotStyle: string;
  detected: string | null;
  confidence: number | null;
  quality: { score: number; uncertainty: number; style: string } | null;
  match: { score: number; uncertainty: number; askedStyle: string | null } | null;
};

/** One render as fxjudge reads it. */
export type RenderInput = {
  id: string;
  frames: number[];
  prompt: number[] | null;
  refs: number[] | null;
  gotStyle: string;
  askedStyle: string | null;
  askedFrom: string | null;
  /** The clip: 16 frame vectors one after another, and its 18 temporal numbers (judge in motion). */
  motion?: number[] | null;
  temporal?: number[] | null;
};

/** Training and scoring of the judge (spec 60), in Python. Tests may replace it. */
export type JudgePython = {
  train(dataset: Record<string, unknown>): Promise<TrainResult>;
  score(model: Record<string, unknown>, renders: RenderInput[]): Promise<ScoreResult[]>;
};

export function createJudgePython(o: { pythonPath: string; pipelineDir: string; tmpDir: string; timeoutMs?: number }): JudgePython {
  const run = (args: string[]) =>
    new Promise<string>((resolve, reject) => {
      execFile(o.pythonPath, ['-m', 'fxjudge', ...args], { cwd: o.pipelineDir, timeout: o.timeoutMs ?? 15 * 60_000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) {
          let said = '';
          try {
            said = (JSON.parse(stderr) as { error?: string }).error ?? '';
          } catch {
            said = stderr.split('\n').filter(Boolean).slice(-1)[0] ?? '';
          }
          return reject(new Error(said || err.message));
        }
        resolve(stdout);
      });
    });
  const inTmp = async <T>(work: (dir: string) => Promise<T>): Promise<T> => {
    await mkdir(o.tmpDir, { recursive: true });
    const dir = await mkdtemp(join(o.tmpDir, 'fxjudge-'));
    try {
      return await work(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  return {
    train: (dataset) =>
      inTmp(async (dir) => {
        await writeFile(join(dir, 'in.json'), JSON.stringify(dataset));
        await run(['train', '--in', join(dir, 'in.json'), '--out', join(dir, 'out.json')]);
        return JSON.parse(await readFile(join(dir, 'out.json'), 'utf8')) as TrainResult;
      }),
    score: (model, renders) =>
      inTmp(async (dir) => {
        await writeFile(join(dir, 'in.json'), JSON.stringify({ model, renders }));
        return (JSON.parse(await run(['score', '--in', join(dir, 'in.json')])) as { scores: ScoreResult[] }).scores;
      }),
  };
}
