import { execFile } from 'node:child_process';
import sharp from 'sharp';

/** What `python -m fxjudge describe` says about the embedder that would run. */
export type EmbedderInfo = { name: string; dim: number; text: boolean; available: boolean; note: string; fix?: string | null };

/** Vectors for pictures (files) and texts, all from one model. `texts` is null when the model has no text side. */
export type Embedding = { model: string; dim: number; images: number[][]; texts: number[][] | null };

/**
 * Turns pictures and texts into vectors (spec 60). The real one runs `python -m fxjudge embed` (CLIP on the CPU, or
 * measured features without it); tests use a stand-in with the same shape.
 */
export type Embedder = {
  label: string;
  describe(): Promise<EmbedderInfo>;
  embed(input: { images: string[]; texts: string[] }): Promise<Embedding>;
  /**
   * Gets CLIP when it is missing: its two Python packages and its model files (about 150 MB, once), so the library can
   * share without anyone running `python -m fxjudge fetch`. Absent when there is nothing to get (stand-ins, basic).
   */
  fetchModel?(): Promise<void>;
};

export type PythonEmbedderOptions = {
  pythonPath: string;
  pipelineDir: string;
  backend: 'auto' | 'clip' | 'basic';
  modelDir: string;
  timeoutMs?: number;
};

/** Runs `python -m fxjudge <cmd>` in the pipeline folder with `stdin` as JSON; answers the JSON it prints. */
function runPython(o: PythonEmbedderOptions, cmd: string, stdin: unknown, args?: string[], timeoutMs?: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      o.pythonPath,
      args ?? ['-m', 'fxjudge', cmd, '--backend', o.backend, '--model-dir', o.modelDir],
      { cwd: o.pipelineDir, timeout: timeoutMs ?? o.timeoutMs ?? 300_000, maxBuffer: 64 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new Error(`${o.pythonPath} was not found.`));
          let said = '';
          try {
            said = (JSON.parse(stderr) as { error?: string }).error ?? '';
          } catch {
            said = stderr.split('\n').filter(Boolean).slice(-1)[0] ?? '';
          }
          return reject(new Error(said || err.message));
        }
        if (args) return resolve(null);
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new Error('fxjudge printed no JSON'));
        }
      },
    );
    child.stdin?.end(JSON.stringify(stdin));
  });
}

const q = (s: string) => (/[\s"']/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);

/**
 * What to do about an embedder that does not run, or that runs on measured features because CLIP is missing: one line
 * with the exact commands for this server's Python and folders. Null when nothing needs doing.
 */
export function embedderAdvice(info: Pick<EmbedderInfo, 'name' | 'available' | 'note'>, o: PythonEmbedderOptions): string | null {
  const py = q(o.pythonPath);
  const dir = q(o.pipelineDir);
  const install = `cd ${dir} && ${py} -m pip install -r requirements.txt -r requirements-judge.txt`;
  const fetch = `cd ${dir} && ${py} -m pip install -r requirements-judge.txt && ${py} -m fxjudge fetch --model-dir ${q(o.modelDir)}`;
  const note = info.note;
  if (info.available) {
    // auto without the CLIP files: it works, on measured features; CLIP scores the request in words too
    return o.backend === 'auto' && /CLIP is off/.test(note) ? `For CLIP (better scores, reads the request in words): ${fetch}` : null;
  }
  if (/was not found|ENOENT/.test(note)) {
    return `Install Python 3.11 or newer, set JUDGE_PYTHON_PATH (or PYTHON_PATH) to it and restart, then: ${install}`;
  }
  if (/No module named '?fxjudge/.test(note)) return `The folder ${dir} has no fxjudge: set PIPELINE_DIR to the repository's pipeline folder and restart.`;
  if (/No module named/.test(note)) return `This Python lacks a package fxjudge needs: ${install}`;
  if (/model files are not in|onnxruntime|tokenizers/.test(note)) return fetch;
  return `See the full error with: cd ${dir} && ${py} -m fxjudge describe --backend ${o.backend} --model-dir ${q(o.modelDir)}`;
}

export function createPythonEmbedder(o: PythonEmbedderOptions): Embedder {
  let info: Promise<EmbedderInfo> | null = null;
  return {
    label: `fxjudge (${o.backend})`,
    describe() {
      // asked once per server; a failed answer is asked again after a few seconds (the page polls, the job ticks)
      const forget = () => setTimeout(() => (info = null), 15_000).unref();
      info ??= (runPython(o, 'describe', {}) as Promise<EmbedderInfo>).then(
        (i) => {
          if (!i.available) forget();
          return { ...i, fix: embedderAdvice(i, o) };
        },
        (err: unknown) => {
          forget();
          const note = err instanceof Error ? err.message : 'fxjudge did not run';
          return { name: 'none', dim: 0, text: false, available: false, note, fix: embedderAdvice({ name: 'none', available: false, note }, o) };
        },
      );
      return info;
    },
    async embed(input) {
      return (await runPython(o, 'embed', input)) as Embedding;
    },
    ...(o.backend === 'basic'
      ? {}
      : {
          async fetchModel() {
            const now = await this.describe();
            if (now.text && now.available) return;
            // the two packages first (fast when they are there), then the model files; half an hour for slow lines
            if (/onnxruntime|tokenizers|No module/.test(now.note)) {
              await runPython(o, 'pip', null, ['-m', 'pip', 'install', '--disable-pip-version-check', '-q', '-r', 'requirements-judge.txt'], 1_800_000);
            }
            await runPython(o, 'fetch', null, ['-m', 'fxjudge', 'fetch', '--model-dir', o.modelDir], 1_800_000);
            info = null;
          },
        }),
  };
}

/**
 * A stand-in for tests and the e2e run: the mean colour of each picture and its brightness spread (5 numbers), and a
 * vector from the words of a text. Not a model; it only has the right shape.
 */
export function createStandInEmbedder(opts: { text?: boolean } = {}): Embedder {
  const text = opts.text ?? true;
  const unit = (v: number[]) => {
    const n = Math.hypot(...v) || 1;
    return v.map((x) => Math.round((x / n) * 1e6) / 1e6);
  };
  return {
    label: 'stand-in',
    async describe() {
      return { name: 'stand-in', dim: 5, text, available: true, note: 'stand-in embedder: not a model' };
    },
    async embed({ images, texts }) {
      const vecs = await Promise.all(
        images.map(async (file) => {
          const s = await sharp(file).removeAlpha().stats();
          const [r, g, b] = s.channels;
          return unit([r!.mean / 255, g!.mean / 255, b!.mean / 255, r!.stdev / 128, 0.05]);
        }),
      );
      const textVec = (t: string) => {
        const v = [0, 0, 0, 0, 0.05];
        for (const w of t.toLowerCase().split(/\W+/).filter(Boolean)) v[[...w].reduce((a, c) => a + c.charCodeAt(0), 0) % 4]! += 1;
        return unit(v);
      };
      return { model: 'stand-in', dim: 5, images: vecs, texts: text ? texts.map(textVec) : null };
    },
  };
}
