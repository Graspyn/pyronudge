import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { withPreviewStage, type FxGraph } from '@fx/shared';
import { ApiError } from '../errors';

/** The scorer's verdict (engine/tools/fx_score.py), without the per-frame energy curve. */
export type RenderScore = {
  total: number;
  grade: string;
  metrics: Record<string, number>;
  notes: string[];
  stats: Record<string, unknown>;
};

export type RenderResult = {
  /**
   * PNG: 8 frames spread over the effect, on the dark plate (top row) and on the bright plate (second row); with
   * `stage` a third row shows the same times in the preview player, with the stage's characters.
   */
  sheet: Buffer;
  /** The times of the 8 frames, in seconds. */
  times: number[];
  score: RenderScore | null;
};

/** Renders an effect graph headless. Tests and the e2e run use a stand-in with the same shape. */
/** Every frame of a short clip of the effect on the stage, as PNG pictures (the judge's looping clips, spec 60). */
export type ClipFrames = {
  frames: Buffer[];
  fps: number;
  times: number[];
  /** With `baseline`: the same moments of the bare stage (the graph without layers), from the same camera (with `views`, the first view's). */
  baseline?: Buffer[] | undefined;
  /** With `views`: the same moments from each view, in the order asked (`frames` is then the first view's); with
   * `baseline` each view also carries the bare stage from that view (spec 95b: the rubric reads the second view too). */
  views?: { view: ViewName; frames: Buffer[]; baseline?: Buffer[] | undefined }[] | undefined;
};

/**
 * The named cameras an effect can be looked at from (engine/tools/stage_shots.gd, FX_SHOT_VIEWS). One camera hides
 * what a card or a flat ring looks like edge-on, what stands only in the picture plane and what sits under a
 * character; two views that differ in direction show it.
 */
export const VIEWS = ['game', 'three_quarter', 'side', 'front', 'top', 'iso'] as const;
export type ViewName = (typeof VIEWS)[number];

/** One sentence per view, for tool descriptions and the playbook. */
export const VIEW_LABELS: Record<ViewName, string> = {
  game: 'the game camera as the game shows it: high, from across the attack line, the characters small',
  three_quarter: "closer, from the performer's side at 35 degrees, a little from above (render_clip's default)",
  side: 'level, across the attack line, performer on the left and target on the right: height, arcs and anything flat on the ground',
  front: 'low, along the attack line from behind the target: depth, what flies at the camera, cards seen edge-on',
  top: 'straight down: rings, spreads, spirals and how wide it reaches on the ground',
  iso: 'the high isometric camera of the semi-real look: 55 degrees down from the front left, framing the target',
};

/** The views a multi-view look uses when the caller names none: two directions that differ most from the game camera. */
export const DEFAULT_CHECK_VIEWS: ViewName[] = ['three_quarter', 'side', 'top'];

/** Views without repeats, in the order given. */
export const uniqueViews = (views: readonly ViewName[]) => [...new Set(views)];

/**
 * How a clip is shot. Default (the judge's clips): the wide view of both characters at 640 x 480. `effect` plays the
 * graph's own camera track (a graph without one keeps the game view), as the exemplar gallery shows them.
 * `three_quarter` is closer, from the performer's side, so both figures read (render_clip and its timing probe).
 * `settle`: frames waited after each shot's seek (default 2).
 */
export type ClipView = { camera: 'wide' | 'effect' | 'three_quarter'; width: number; height: number; settle?: number | undefined };

/** render_clip's strip: the three-quarter camera at 960 x 720, so the figures and the effect read in every tile. */
export const STRIP_VIEW: ClipView = { camera: 'three_quarter', width: 960, height: 720 };

/** The clip runs the effect's length plus this much, so the fade-out is seen to the end. */
export const CLIP_TAIL_S = 0.3;
export const CLIP_FPS = 30;

/** The times of a clip of an effect: 0 to its length plus the tail, at CLIP_FPS. */
export function clipTimes(length: number): number[] {
  const n = Math.max(2, Math.round((Math.max(length, 0.1) + CLIP_TAIL_S) * CLIP_FPS) + 1);
  return Array.from({ length: n }, (_, i) => i / CLIP_FPS);
}

export type Renderer = {
  render(
    graph: FxGraph,
    opts: {
      texDir: string;
      signal?: AbortSignal | undefined;
      stage?: boolean | undefined;
      /** With `stage`: one stage row per view instead of the one wide stage row. */
      views?: readonly ViewName[] | undefined;
    },
  ): Promise<RenderResult>;
  /** Every frame of the effect on the stage view, for a looping clip. Absent: this renderer makes no clips. */
  clip?(
    graph: FxGraph,
    opts: {
      texDir: string;
      signal?: AbortSignal | undefined;
      times?: number[] | undefined;
      view?: ClipView | undefined;
      /** Also shoot the bare stage (the graph without layers) at the same moments, in the same run. */
      baseline?: boolean | undefined;
      /** Shoot the moments from each of these views instead of `view.camera` (a baseline is then the first view's). */
      views?: readonly ViewName[] | undefined;
    },
  ): Promise<ClipFrames>;
  /** 'godot' or 'stand-in', for the steps and the logs. */
  label: string;
};

export const CONTACT_FRAMES = 8;
const TILE = 240;
const LABEL = 22;
/** The forge renders at 30 fps on 8 columns of 320 px tiles (engine/forge_capture.gd). */
const FORGE_FPS = 30;
const FORGE_COLS = 8;

const grade = (x: number) => (x >= 90 ? 'S' : x >= 80 ? 'A' : x >= 70 ? 'B' : x >= 60 ? 'C' : 'D');

/** `count` frame numbers spread evenly over `frames` frames, first and last included. */
export function spreadFrames(frames: number, count = CONTACT_FRAMES): number[] {
  if (frames <= 1) return Array.from({ length: count }, () => 0);
  return Array.from({ length: count }, (_, i) => Math.round((i * (frames - 1)) / (count - 1)));
}

const label = (text: string, width: number) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${LABEL}"><rect width="100%" height="100%" fill="#111"/>` +
      `<text x="6" y="16" font-family="sans-serif" font-size="14" fill="#ddd">${text}</text></svg>`,
  );

/**
 * One image from two rows of tiles: the frames on the dark plate above the same frames on the bright plate, each
 * column headed by its time.
 */
export async function contactSheet(rows: { name: string; tiles: Buffer[] }[], times: number[]): Promise<Buffer> {
  const width = TILE * times.length;
  const rowH = LABEL + TILE;
  const parts: OverlayOptions[] = [];
  for (const [r, row] of rows.entries()) {
    const top = r * rowH;
    for (const [c, tile] of row.tiles.entries()) {
      const head = c === 0 ? `${times[c]!.toFixed(2)} s · ${row.name}` : `${times[c]!.toFixed(2)} s`;
      parts.push({ input: label(head, TILE), left: c * TILE, top });
      parts.push({ input: await sharp(tile).resize(TILE, TILE, { fit: 'fill' }).png().toBuffer(), left: c * TILE, top: top + LABEL });
    }
  }
  return sharp({ create: { width, height: rowH * rows.length, channels: 3, background: '#111' } })
    .composite(parts)
    .png()
    .toBuffer();
}

/** The moments of a clip strip: `count` times from `from` to `to` (seconds), both included, rounded to 1/30 s. */
export function stripTimes(count: number, from: number, to: number): number[] {
  const n = Math.max(2, count);
  return [...new Set(Array.from({ length: n }, (_, i) => Math.round((from + ((to - from) * i) / (n - 1)) * CLIP_FPS) / CLIP_FPS))];
}

/** Stage frames as one strip: `perRow` tiles a row, whole shots (4:3 from the player), each headed by its time. */
export async function clipStrip(frames: Buffer[], times: number[], perRow = 6, tileW = 400): Promise<Buffer> {
  const meta = frames[0] ? await sharp(frames[0]).metadata() : { width: 4, height: 3 };
  const tileH = Math.round((tileW * (meta.height ?? 3)) / (meta.width ?? 4));
  const rows = Math.ceil(frames.length / perRow);
  const rowH = LABEL + tileH;
  const parts: OverlayOptions[] = [];
  for (const [i, f] of frames.entries()) {
    const left = (i % perRow) * tileW;
    const top = Math.floor(i / perRow) * rowH;
    parts.push({ input: label(`${times[i]!.toFixed(2)} s`, tileW), left, top });
    parts.push({ input: await sharp(f).resize(tileW, tileH, { fit: 'fill' }).png().toBuffer(), left, top: top + LABEL });
  }
  return sharp({ create: { width: tileW * Math.min(perRow, frames.length), height: rowH * rows, channels: 3, background: '#111' } })
    .composite(parts)
    .png()
    .toBuffer();
}

/**
 * The same moments from several views as one image: one row per view, each tile headed by its time and the row's
 * view, so a reader can tell the angles apart without counting rows.
 */
export async function viewGrid(rows: { view: string; frames: Buffer[] }[], times: number[], tileW = 360): Promise<Buffer> {
  const first = rows[0]?.frames[0];
  const meta = first ? await sharp(first).metadata() : { width: 4, height: 3 };
  const tileH = Math.round((tileW * (meta.height ?? 3)) / (meta.width ?? 4));
  const rowH = LABEL + tileH;
  const parts: OverlayOptions[] = [];
  for (const [r, row] of rows.entries()) {
    for (const [c, f] of row.frames.entries()) {
      const left = c * tileW;
      const top = r * rowH;
      parts.push({ input: label(`${row.view.toUpperCase()} · ${times[c]!.toFixed(2)} s`, tileW), left, top });
      parts.push({ input: await sharp(f).resize(tileW, tileH, { fit: 'fill' }).png().toBuffer(), left, top: top + LABEL });
    }
  }
  return sharp({ create: { width: tileW * Math.max(1, times.length), height: rowH * Math.max(1, rows.length), channels: 3, background: '#111' } })
    .composite(parts)
    .png()
    .toBuffer();
}

/** Each view's frames with its own auto exposure (a top view of a dark set is darker than the side view). */
export async function liftViews(rows: { view: ViewName; frames: Buffer[] }[]) {
  return Promise.all(rows.map(async (r) => {
    const lifted = await liftExposure(r.frames);
    return { view: r.view, frames: lifted.frames, gamma: lifted.gamma };
  }));
}

/** A strip whose stage is this dark (the 97th percentile of brightness in its darkest frame, 0 to 1) gets lifted. */
export const DARK_STAGE = 0.25;
/** The strongest lift: lower would turn lit metal and mid greys white, so they read as part of the effect. */
export const MIN_GAMMA = 0.55;

/**
 * Auto exposure for strips of a dark set: when even the brightest few percent of the darkest frame (the figures, the
 * floor) sit below DARK_STAGE, every frame gets the same gamma lift, so the figures read while black stays black and
 * the effect's highlights keep their order. One gamma for the whole strip, so brightness over time still compares.
 * Only for looking: timing facts are measured on the raw frames. gamma null: the frames come back as they were.
 */
export async function liftExposure(frames: Buffer[]): Promise<{ frames: Buffer[]; gamma: number | null }> {
  if (!frames.length) return { frames, gamma: null };
  const p97 = await Promise.all(
    frames.map(async (f) => {
      const { data } = await sharp(f).resize(80, 60, { fit: 'fill' }).greyscale().raw().toBuffer({ resolveWithObject: true });
      const sorted = Array.from(data).sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length * 0.97)]! / 255;
    }),
  );
  const stage = Math.min(...p97);
  if (stage >= DARK_STAGE) return { frames, gamma: null };
  const gamma = Math.round(Math.min(1, Math.max(MIN_GAMMA, Math.log(0.4) / Math.log(Math.max(stage, 0.005)))) * 100) / 100;
  const lut = Uint8Array.from({ length: 256 }, (_, v) => Math.round(255 * (v / 255) ** gamma));
  const out = await Promise.all(
    frames.map(async (f) => {
      const { data, info } = await sharp(f).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      for (let i = 0; i < data.length; i++) data[i] = lut[data[i]!]!;
      return sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } }).png().toBuffer();
    }),
  );
  return { frames: out, gamma };
}

/** 5 of the 8 frames of the engine's contact sheet (both plates), as one picture. */
export async function fiveFrames(sheet: Buffer): Promise<Buffer> {
  const meta = await sharp(sheet).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  const tile = Math.floor(w / 8);
  const pick = [0, 2, 3, 5, 7];
  const parts = await Promise.all(
    pick.map(async (c, i) => ({ input: await sharp(sheet).extract({ left: c * tile, top: 0, width: tile, height: h }).png().toBuffer(), left: i * tile, top: 0 })),
  );
  return sharp({ create: { width: tile * pick.length, height: h, channels: 3, background: '#111' } }).composite(parts).png().toBuffer();
}

/** The middle square of a stage shot (the player renders 640 x 480), where the characters stand. */
async function squareTile(png: Buffer): Promise<Buffer> {
  const meta = await sharp(png).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  const side = Math.min(w, h);
  return sharp(png)
    .extract({ left: Math.floor((w - side) / 2), top: Math.floor((h - side) / 2), width: side, height: side })
    .png()
    .toBuffer();
}

/** Cuts frame `k` out of a forge sheet (8 columns of `tile` px). */
async function tileOf(sheet: Buffer, k: number, tile: number): Promise<Buffer> {
  return sharp(sheet)
    .extract({ left: (k % FORGE_COLS) * tile, top: Math.floor(k / FORGE_COLS) * tile, width: tile, height: tile })
    .png()
    .toBuffer();
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { env: { ...process.env, ...env }, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, signal }, (err, stdout) => {
      if (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          return reject(new ApiError(503, 'render_unavailable', `${cmd} was not found.`));
        }
        return reject(err);
      }
      resolve(stdout);
    });
  });
}

export type GodotRendererOptions = {
  godotPath: string;
  engineDir: string;
  pythonPath: string;
  timeoutMs?: number;
  /** Where each render gets its own folder for the job list and the captures (DATA_DIR/tmp/agent). Default: the system temp folder. */
  workDir?: string;
};

/**
 * Renders with the engine's forge (engine/tools/run_forge.sh, Godot from GODOT_PATH, xvfb-run) in one run: the job asks
 * for two plates, the game view (whose light stone ground is the bright plate, and which the scorer reads) and the dark
 * showcase floor without bloom. The job list and the captures live in a folder of their own under `workDir`, removed
 * afterwards (also when the render is cancelled or fails); nothing is written into engine/.
 */
export function createGodotRenderer(opts: GodotRendererOptions): Renderer {
  const timeoutS = Math.round((opts.timeoutMs ?? 180_000) / 1000);
  return {
    label: 'godot',
    async render(graph, { texDir, signal, stage, views }) {
      const root = opts.workDir ?? join(tmpdir(), 'fx-agent');
      await mkdir(root, { recursive: true });
      const dir = await mkdtemp(join(root, 'run-'));
      const capDir = join(dir, 'cap');
      try {
        const graphPath = join(dir, 'fx.fx.json');
        const jobs = join(dir, 'jobs.json');
        await writeFile(graphPath, JSON.stringify(graph));
        await writeFile(jobs, JSON.stringify([{ name: 'fx', graph: graphPath, plates: ['game', 'dark'] }]));
        const length = typeof graph.length === 'number' ? graph.length : 1;
        const frames = Math.ceil(length * FORGE_FPS) + 2;
        const ks = spreadFrames(frames);
        const times = ks.map((k) => k / FORGE_FPS);
        const stageDir = join(dir, 'stage');
        const stageViews = views?.length ? uniqueViews(views) : null;
        // the stage row comes from the preview player (tools/stage_shots.gd), in parallel with the forge
        const stageShots = stage
          ? mkdir(stageDir, { recursive: true })
              .then(() =>
                run(
                  'xvfb-run',
                  ['-a', '-s', '-screen 0 640x480x24', opts.godotPath, '--rendering-driver', 'opengl3', '--path', opts.engineDir, '-s', 'tools/stage_shots.gd', '--', stageDir, times.map((t) => t.toFixed(3)).join(','), graphPath],
                  {
                    FX_TEX_DIR: texDir,
                    XDG_DATA_HOME: join(dir, 'xdg'),
                    FX_SHOT_CAM: 'wide',
                    FX_SHOT_SIZE: '480x480',
                    ...(stageViews ? { FX_SHOT_VIEWS: stageViews.join(','), FX_SHOT_SETTLE: '4' } : {}),
                  },
                  (timeoutS + 30 + (stageViews ? 15 * stageViews.length : 0)) * 1000,
                  signal,
                ),
              )
              .then(
                () =>
                  Promise.all(
                    (stageViews ?? [null]).map(async (v) => ({
                      view: v,
                      tiles: await Promise.all(times.map((t) => readFile(join(stageDir, `fx${v ? `@${v}` : ''}_${t.toFixed(3)}.png`)))),
                    })),
                  ),
                () => null, // the forge rows are still worth looking at
              )
          : Promise.resolve(null);
        await run(
          'bash',
          [join(opts.engineDir, 'tools/run_forge.sh'), String(timeoutS), capDir, jobs],
          { GODOT: opts.godotPath, FX_TEX_DIR: texDir, FX_LOG: join(dir, 'forge.log') },
          (timeoutS + 30) * 1000,
          signal,
        );
        const stageTiles = await stageShots;
        const sheetPath = (suffix = '') => join(capDir, `fx${suffix}.png`);
        if (!existsSync(sheetPath()) || !existsSync(sheetPath('__dark'))) {
          const log = await readFile(join(dir, 'forge.log'), 'utf8').catch(() => '');
          const said = log.split('\n').filter((l) => /SCRIPT ERROR|Parse Error|ERROR/.test(l)).slice(0, 3).join(' ');
          throw new ApiError(502, 'render_failed', `The engine did not render the effect.${said ? ` ${said}` : ''}`);
        }
        let score: RenderScore | null = null;
        try {
          // --json: stdout is exactly one JSON object, everything else goes to stderr
          const out = await run(opts.pythonPath, [join(opts.engineDir, 'tools/fx_score.py'), '--json', '--style', String(graph.style_pack ?? 'stylized-mobile'), capDir, 'fx'], {}, 120_000, signal);
          const raw = JSON.parse(out) as {
            total: number;
            metrics: Record<string, number>;
            notes: string[];
            stats: Record<string, unknown>;
          };
          const { energy: _energy, ...stats } = raw.stats;
          score = { total: raw.total, grade: grade(raw.total), metrics: raw.metrics, notes: raw.notes, stats };
        } catch {
          score = null; // the render is still worth looking at
        }
        const dark = await readFile(sheetPath('__dark'));
        const bright = existsSync(sheetPath('__stone')) ? await readFile(sheetPath('__stone')) : null;
        const game = await readFile(sheetPath());
        const rows = [
          { name: 'dark plate', tiles: await Promise.all(ks.map((k) => tileOf(dark, k, 320))) },
          bright
            ? { name: 'bright plate (stone)', tiles: await Promise.all(ks.map((k) => tileOf(bright, k, 160))) }
            : { name: 'game view (meadow)', tiles: await Promise.all(ks.map((k) => tileOf(game, k, 320))) },
        ];
        for (const st of stageTiles ?? []) {
          // the stage on a dark set gets the strip's auto exposure, so the figures read
          const lifted = await liftExposure(await Promise.all(st.tiles.map((t) => squareTile(t))));
          const name = st.view ? `stage · ${st.view.toUpperCase()}` : 'stage (preview player)';
          rows.push({ name: lifted.gamma ? `${name}, exposure lifted` : name, tiles: lifted.frames });
        }
        return { sheet: await contactSheet(rows, times), times, score };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
    async clip(asGiven, { texDir, signal, times: only, view, baseline: wantBaseline, views: askedViews }) {
      // on the stage the studio shows it on (a graph without a backdrop gets the set of its look)
      const graph = withPreviewStage(asGiven);
      const views = askedViews?.length ? uniqueViews(askedViews) : null;
      // with views the bare stage is shot from the first view only (the rubric's main camera, spec 92e)
      const baseline = Boolean(wantBaseline);
      const root = opts.workDir ?? join(tmpdir(), 'fx-agent');
      await mkdir(root, { recursive: true });
      const dir = await mkdtemp(join(root, 'clip-'));
      try {
        const graphPath = join(dir, 'fx.fx.json');
        await writeFile(graphPath, JSON.stringify(graph));
        const barePath = join(dir, 'bare.fx.json');
        if (baseline) {
          const { sounds: _sounds, ...rest } = graph;
          await writeFile(barePath, JSON.stringify({ ...rest, layers: [] }));
        }
        // only some moments (render_clip's strip), or every frame of the clip
        const times = only?.length ? only : clipTimes(typeof graph.length === 'number' ? graph.length : 1);
        const shots = join(dir, 'shots');
        await mkdir(shots, { recursive: true });
        // the stage view of the preview player, every frame at 30 fps, 640 x 480 (the clip is scaled to 480 px tall)
        const cam = view?.camera ?? 'wide';
        const size = view ? `${view.width}x${view.height}` : '640x480';
        const screen = view && (view.width > 640 || view.height > 480) ? `-screen 0 ${Math.max(640, view.width)}x${Math.max(480, view.height)}x24` : '-screen 0 640x480x24';
        await run(
          'xvfb-run',
          ['-a', '-s', screen, opts.godotPath, '--rendering-driver', 'opengl3', '--path', opts.engineDir, '-s', 'tools/stage_shots.gd', '--', shots, times.map((t) => t.toFixed(3)).join(','), graphPath, ...(baseline ? [barePath] : [])],
          {
            FX_TEX_DIR: texDir,
            XDG_DATA_HOME: join(dir, 'xdg'),
            FX_SHOT_CAM: cam,
            FX_SHOT_SIZE: size,
            FX_SHOT_SETTLE: String(view?.settle ?? 2),
            ...(views ? { FX_SHOT_VIEWS: views.join(',') } : {}),
          },
          (timeoutS + 60 + (views ? 20 * views.length : 0)) * 1000,
          signal,
        );
        if (views) {
          const byView = await Promise.all(
            views.map(async (v) => ({
              view: v,
              frames: await Promise.all(times.map((t) => readFile(join(shots, `fx@${v}_${t.toFixed(3)}.png`)))),
              ...(baseline ? { baseline: await Promise.all(times.map((t) => readFile(join(shots, `bare@${v}_${t.toFixed(3)}.png`)))) } : {}),
            })),
          );
          const bareView = byView[0]!.baseline;
          return { frames: byView[0]!.frames, fps: CLIP_FPS, times, views: byView, ...(bareView ? { baseline: bareView } : {}) };
        }
        const frames = await Promise.all(times.map((t) => readFile(join(shots, `fx_${t.toFixed(3)}.png`))));
        const bare = baseline ? await Promise.all(times.map((t) => readFile(join(shots, `bare_${t.toFixed(3)}.png`)))) : undefined;
        return { frames, fps: CLIP_FPS, times, ...(bare ? { baseline: bare } : {}) };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}

/**
 * A renderer for tests and the e2e run: no engine. It draws one disc per layer that grows over the effect, on a dark
 * and a bright plate, and answers a fixed score that says it is a stand-in.
 */
export function createStandInRenderer(): Renderer {
  return {
    label: 'stand-in',
    async clip(graph, o) {
      const length = typeof graph.length === 'number' && graph.length > 0 ? graph.length : 1;
      const times = o?.times?.length ? o.times : clipTimes(length);
      const bare = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="100%" height="100%" fill="#16181f"/></svg>');
      // a disc that gathers dimly for 0.3 s before impact, flashes full on the impact frame and eases out by the end of
      // the effect, on the dark stage (so its timing facts read like a well-timed hit)
      const impact = typeof graph.impact === 'number' ? graph.impact : 0;
      const frames = await Promise.all(
        times.map((t) => {
          const x = (t - impact) / Math.max(length - impact, 0.01);
          const k = t < impact - 1e-6 ? (t >= impact - 0.3 ? 0.15 : 0) : x >= 1 ? 0 : (1 - x) ** 2;
          const r = 8 + 4 * graph.layers.length + 30 * Math.min(1, t / length);
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect width="100%" height="100%" fill="#16181f"/><circle cx="80" cy="64" r="${r.toFixed(1)}" fill="#ff8a1f" fill-opacity="${k.toFixed(3)}"/></svg>`;
          return sharp(Buffer.from(svg)).png().toBuffer();
        }),
      );
      if (o?.views?.length) {
        // each view sees the disc from its own place, so the rows differ
        const bareRows = o?.baseline ? await Promise.all(times.map(() => sharp(bare).png().toBuffer())) : undefined;
        const byView = await Promise.all(
          uniqueViews(o.views).map(async (v, n) => ({
            view: v,
            frames: await Promise.all(
              frames.map((f) => sharp(f).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="120"><rect x="${4 + 30 * n}" y="4" width="24" height="6" fill="#7fd1ff"/></svg>`) }]).png().toBuffer()),
            ),
            ...(bareRows ? { baseline: bareRows } : {}),
          })),
        );
        return { frames: byView[0]!.frames, fps: CLIP_FPS, times, views: byView, ...(bareRows ? { baseline: bareRows } : {}) };
      }
      const baseline = o?.baseline ? await Promise.all(times.map(() => sharp(bare).png().toBuffer())) : undefined;
      return { frames, fps: CLIP_FPS, times, ...(baseline ? { baseline } : {}) };
    },
    async render(graph, o) {
      const length = typeof graph.length === 'number' && graph.length > 0 ? graph.length : 1;
      const times = Array.from({ length: CONTACT_FRAMES }, (_, i) => (i * length) / (CONTACT_FRAMES - 1));
      const tile = async (bg: string, i: number) => {
        const r = 10 + (i + 1) * 4 + graph.layers.length * 2;
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="100%" height="100%" fill="${bg}"/><circle cx="60" cy="60" r="${Math.min(55, r)}" fill="#ff8a1f" fill-opacity="${1 - i / 10}"/></svg>`;
        return sharp(Buffer.from(svg)).png().toBuffer();
      };
      const row = async (name: string, bg: string) => ({ name, tiles: await Promise.all(times.map((_, i) => tile(bg, i))) });
      return {
        sheet: await contactSheet(
          [
            await row('dark plate', '#16181f'),
            await row('bright plate', '#a39e93'),
            ...(o?.stage
              ? o.views?.length
                ? await Promise.all(uniqueViews(o.views).map((v) => row(`stage · ${v.toUpperCase()}`, '#5d9c3a')))
                : [await row('stage (preview player)', '#5d9c3a')]
              : []),
          ],
          times,
        ),
        times,
        score: {
          total: 72,
          grade: 'B',
          metrics: { readability: 70, coverage: 75 },
          notes: ['stand-in renderer: this is not a real render'],
          stats: { layers: graph.layers.length, length },
        },
      };
    },
  };
}
