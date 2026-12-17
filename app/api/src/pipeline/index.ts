import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Flipbook3dKind, FlipbookKind, FlipbookMode, TextureEdit, TextureKind } from '@fx/shared';
import { ApiError } from '../errors';

/** pipeline/ at the repository root: the Python package fxpipe. */
export const DEFAULT_PIPELINE_DIR = fileURLToPath(new URL('../../../../pipeline', import.meta.url));

export type TextureOptions = { kind: TextureKind; vlo?: number | undefined; vhi?: number | undefined; size?: string | undefined };
export type TextureInfo = {
  kind: TextureKind;
  bg: string;
  vlo: number;
  vhi: number;
  width: number;
  height: number;
  arc?: Record<string, unknown>;
  /** The texture check of the raw picture (fxpipe check_texture): what is not right for a texture. */
  check?: { issues: string[]; measured?: Record<string, unknown> };
};
export type FlipbookOptions = { name: string; kind: FlipbookKind; mode: FlipbookMode; grid?: string | undefined; seed?: number };
/** What the flipbook tool reports. The files are `<outDir>/<name>.png` (sheet) and `<name>_preview.webp`. */
export type FlipbookInfo = { grid: [number, number]; cells: number; cell_px: number; [k: string]: unknown };

export type Bake3dOptions = {
  kind: Flipbook3dKind;
  seed: number;
  params?: Record<string, number> | undefined;
  frames?: number | undefined;
  cell?: number | undefined;
  /** Seconds before the bake is stopped. */
  timeoutS: number;
};
/** What `fxpipe bake3d` reports. The files are `<outDir>/flipbook.png` (sheet) and `flipbook_preview.webp`. */
export type Bake3dInfo = {
  kind: Flipbook3dKind;
  seed: number;
  frames: number;
  grid: number;
  cell: number;
  anchor: 'center' | 'bottom';
  ground: boolean;
  params: Record<string, number>;
  seconds: number;
};
export type Sim3dOptions = {
  kind: string;
  style: string;
  seed: number;
  params?: Record<string, number> | undefined;
  grid: number;
  frames: number;
  cell: number;
};
/** What `fxpipe sim3d` reports. The files are `<outDir>/sim.png` (sheet), `sim_n.png`, `sim_mv.png`, `sim_preview.png`. */
export type Sim3dInfo = { kind: string; style: string; seed: number; frames: number; params?: Record<string, number>; [k: string]: unknown };
/** `fxpipe sim3d --describe`: the kinds (what, anchor, defaults), styles and every parameter with its range. */
export type Sim3dDescription = {
  kinds: Record<string, { what: string; anchor: string; tags: string[]; defaults: Record<string, number> }>;
  styles: string[];
  params: Record<string, { min: number; max: number; what: string }>;
  [k: string]: unknown;
};
/** `fxpipe bake3d --describe`: the kinds, every look parameter with range and meaning, and whether Blender is there. */
export type Bake3dDescription = {
  available: boolean;
  hint?: string;
  kinds: { kind: Flipbook3dKind; what: string; anchor: 'center' | 'bottom'; ground: boolean; defaults: Record<string, number> }[];
  params: { name: string; min: number; max: number; type: 'int' | 'float'; what: string }[];
  [k: string]: unknown;
};
/** `fxpipe brief`: the form an outside image model must paint for a texture or paint flipbook kind (get_texture_brief). */
export type TextureBrief = {
  for: 'texture' | 'flipbook';
  kind: string;
  label: string;
  canvas: { width: number; height: number; aspect: string; preset: string };
  background: { colour: string; name: string; why: string };
  prompt_template: string;
  prompt?: string;
  [k: string]: unknown;
};
export type BriefOptions = { mode?: FlipbookMode | undefined; layout?: string | undefined; subject?: string | undefined };

export const BAKE3D_INSTALL_HINT =
  '3D flipbooks need Blender as a Python module (large, optional). Install it with npm run setup -- --with-3d, then restart the studio. Everything else works without it.';

/**
 * The texture and flipbook tools (pipeline/fxpipe). Pictures go in and come out as files; the package never sees a key.
 * Tests use a stand-in with the same shape.
 */
export type Pipeline = {
  /** `look`: how it is painted; `fixes`: what a first try got wrong (texture check issues), said first in the prompt. */
  texturePrompt(text: string, kind: TextureKind, opts?: { look?: string | undefined; fixes?: string[] }): Promise<{ prompt: string; image_size: string }>;
  flipbookPrompt(
    kind: FlipbookKind,
    mode: FlipbookMode,
    opts: { story: string; layout: string; seed: number; variation: boolean },
  ): Promise<{ prompt: string }>;
  texture(input: string, output: string, opts: TextureOptions): Promise<TextureInfo>;
  flipbook(input: string, outDir: string, opts: FlipbookOptions): Promise<FlipbookInfo>;
  /** A rendered 3D flipbook (Blender, optional). Missing: the server has no 3D route. */
  bake3d?(outDir: string, opts: Bake3dOptions): Promise<Bake3dInfo>;
  describeBake3d?(): Promise<Bake3dDescription>;
  /** A simulated flipbook (spec 92b/92d: grid fluid or particle splash, free and local). Missing: no sim route. */
  sim3d?(outDir: string, opts: Sim3dOptions): Promise<Sim3dInfo>;
  describeSim3d?(): Promise<Sim3dDescription>;
  /** The form an outside image model must paint per kind. Missing: get_texture_brief answers 503. */
  brief?(kind: TextureKind | FlipbookKind, opts: BriefOptions): Promise<TextureBrief>;
  /**
   * `fxpipe procedural`: a free local raw picture of one element in the kind's form (spec 95b), for when neither the
   * connected AI nor an image key can make one. Missing: that fallback is not offered.
   */
  procedural?(kind: TextureKind | FlipbookKind, output: string, opts: { seed?: number | undefined; text?: string | undefined }): Promise<{ width: number; height: number }>;
  /** Free local edits of an engine texture, in order (edit_texture). Missing: edit_texture answers 503. */
  edit?(input: string, output: string, edits: TextureEdit[]): Promise<{ width: number; height: number }>;
};

export type PipelineConfig = { pythonPath: string; pipelineDir: string; timeoutMs?: number };

/** Runs `python -m fxpipe ...` in the pipeline folder, the way compose/engine.ts runs Godot. */
export function createPythonPipeline(cfg: PipelineConfig): Pipeline {
  const run = (args: string[], o: { timeoutMs?: number; failCode?: string } = {}) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      execFile(
        cfg.pythonPath,
        ['-m', 'fxpipe', ...args],
        { cwd: cfg.pipelineDir, timeout: o.timeoutMs ?? cfg.timeoutMs ?? 120_000, maxBuffer: 4 * 1024 * 1024 },
        (err, stdout, stderr) => {
          if (err) {
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
              return reject(
                new ApiError(503, 'pipeline_missing', 'Python was not found. Install Python 3 and set PYTHON_PATH to the program.'),
              );
            }
            // exit code 3: Blender (bpy) is not installed, only the 3D route needs it
            if ((err as { code?: unknown }).code === 3) return reject(new ApiError(503, 'bake3d_unavailable', BAKE3D_INSTALL_HINT));
            // exit code 2 with a JSON error: the picture cannot be used; the message is for people
            const said = /^\{.*"error".*\}\s*$/m.exec(stderr)?.[0];
            if (said) {
              try {
                return reject(new ApiError(422, o.failCode ?? 'convert_failed', String((JSON.parse(said) as { error: unknown }).error)));
              } catch {
                // fall through
              }
            }
            if (/ModuleNotFoundError|No module named/.test(stderr)) {
              return reject(
                new ApiError(503, 'pipeline_missing', 'The texture tools are not installed. Run pip install -r pipeline/requirements.txt.'),
              );
            }
            if (err.killed) return reject(new ApiError(504, 'pipeline_timeout', 'The texture tools took too long.'));
            return reject(new ApiError(502, 'pipeline_failed', 'The texture tools failed on this picture.'));
          }
          try {
            resolve(JSON.parse(stdout) as Record<string, unknown>);
          } catch {
            reject(new ApiError(502, 'pipeline_failed', 'The texture tools gave no result.'));
          }
        },
      );
    });

  return {
    texturePrompt: async (text, kind, o) =>
      (await run([
        'prompt', 'texture', '--kind', kind,
        ...(o?.look ? ['--look', o.look] : []),
        ...(o?.fixes?.length ? ['--fix', o.fixes.join(',')] : []),
        '--', text,
      ])) as { prompt: string; image_size: string },
    flipbookPrompt: async (kind, mode, o) =>
      (await run([
        'prompt', 'flipbook', '--kind', kind, '--mode', mode, '--layout', o.layout, '--seed', String(o.seed),
        ...(o.variation ? ['--variation'] : []), '--', o.story,
      ])) as { prompt: string },
    texture: async (input, output, o) =>
      (await run([
        'texture', input, output, '--kind', o.kind,
        ...(o.vlo !== undefined ? ['--vlo', String(o.vlo)] : []),
        ...(o.vhi !== undefined ? ['--vhi', String(o.vhi)] : []),
        ...(o.size ? ['--size', o.size] : []),
      ])) as unknown as TextureInfo,
    flipbook: async (input, outDir, o) =>
      (await run([
        'flipbook', input, outDir, '--name', o.name, '--kind', o.kind, '--mode', o.mode, '--seed', String(o.seed ?? 1),
        ...(o.grid ? ['--grid', o.grid] : []),
      ])) as unknown as FlipbookInfo,
    bake3d: async (outDir, o) =>
      (await run(
        [
          'bake3d', '--kind', o.kind, '--seed', String(o.seed), '--out', join(outDir, 'flipbook.png'),
          '--webp', join(outDir, 'flipbook_preview.webp'), '--timeout', String(o.timeoutS),
          ...(o.frames !== undefined ? ['--frames', String(o.frames)] : []),
          ...(o.cell !== undefined ? ['--cell', String(o.cell)] : []),
          ...(o.params && Object.keys(o.params).length ? ['--params', JSON.stringify(o.params)] : []),
        ],
        // the pipeline stops Blender at timeoutS; this only catches a pipeline that hangs itself
        { timeoutMs: (o.timeoutS + 30) * 1000, failCode: 'bake3d_failed' },
      )) as unknown as Bake3dInfo,
    describeBake3d: async () => (await run(['bake3d', '--describe'])) as unknown as Bake3dDescription,
    sim3d: async (outDir, o) =>
      (await run(
        [
          'sim3d', '--kind', o.kind, '--style', o.style, '--seed', String(o.seed), '--out', join(outDir, 'sim.png'),
          '--grid', String(o.grid), '--frames', String(o.frames), '--cell', String(o.cell),
          '--preview', join(outDir, 'sim_preview.png'),
          ...(o.params && Object.keys(o.params).length ? ['--params', JSON.stringify(o.params)] : []),
        ],
        // the cube of the grid: 160 cells can take minutes
        { timeoutMs: 600_000, failCode: 'sim3d_failed' },
      )) as unknown as Sim3dInfo,
    describeSim3d: async () => (await run(['sim3d', '--describe'])) as unknown as Sim3dDescription,
    edit: async (input, output, edits) =>
      (await run(['edit', input, output, '--edits', JSON.stringify(edits)])) as unknown as { width: number; height: number },
    procedural: async (kind, output, o) =>
      (await run(['procedural', '--kind', kind, '--seed', String(o.seed ?? 1), '--out', output, '--', o.text ?? ''])) as unknown as {
        width: number;
        height: number;
      },
    brief: async (kind, o) =>
      (await run([
        'brief', '--kind', kind, ...(o.mode ? ['--mode', o.mode] : []), ...(o.layout ? ['--layout', o.layout] : []),
        '--', o.subject ?? '',
      ])) as unknown as TextureBrief,
  };
}
