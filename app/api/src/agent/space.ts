// The space meter: where an effect is in 3D and how big that reads from every named camera, measured in the engine
// without rendering a picture (engine/tools/measure_space.gd). The effect agent iterates on these numbers: one
// camera's pictures show one side of an effect, the numbers cover all of them at once. Pictures are for the end.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FxGraph } from '@fx/shared';
import { ApiError } from '../errors';
import { lookOf, MAIN_VIEW, type Look } from './bar';
import type { ViewName } from './render';

export const SPACE_VIEWS = ['game', 'three_quarter', 'side', 'front', 'top', 'iso'] as const satisfies readonly ViewName[];
export type SpaceView = (typeof SPACE_VIEWS)[number];

/** A box on screen from one view: [share of the screen covered, width and height as shares of the screen height, share of the box inside the frame]. */
export type ScreenBox = [number, number, number, number];
type Vec3 = [number, number, number];

/** What measure_space.gd answers. */
export type EngineSpace = {
  format: 'fxspace';
  name: string;
  style_pack: string;
  length: number;
  impact: number;
  fps: number;
  size: [number, number];
  stage: { role: string; performer: { position: Vec3; shown: string }; target: { position: Vec3; shown: string } };
  views: Record<SpaceView, { yaw: number; pitch: number; distance: number }>;
  /** Layer kinds by index, as the engine played them. */
  kinds: Record<string, string>;
  /** Layers that turn to every camera (billboards), by index. */
  facing?: Record<string, boolean>;
  frames: {
    t: number;
    layers: Record<string, { min: Vec3; max: Vec3; loose?: boolean; screen: Record<SpaceView, ScreenBox> }>;
    screen: Record<SpaceView, ScreenBox>;
  }[];
};

export type SpaceMeter = {
  label: string;
  measure(graph: FxGraph, opts: { texDir: string; signal?: AbortSignal | undefined }): Promise<EngineSpace>;
};

export type SpaceLayer = {
  /** index in the graph, from 0 */
  layer: number;
  type: string;
  /** first and last time it has a shape on stage, seconds */
  on: [number, number];
  /** when it is biggest */
  peakAt: number;
  /** its size then, metres: x (along the attack line), y (up), z (across) */
  size: Vec3;
  /** its centre then */
  centre: Vec3;
  /** lowest and highest point over its life (the floor is 0) */
  y: [number, number];
  /** how far its centre moves from first to last frame, metres */
  travel: number;
  /** distance on the floor from its centre (at the peak) to the target */
  fromTarget: number;
  /** turns to every camera (a billboard) */
  facesCamera?: true;
  /** a card or ribbon: its thinnest side is under a tenth of its widest */
  flat?: true;
  /** share of the screen it covers at its peak, per view, in per cent */
  screen: Record<SpaceView, number>;
  /** views where it thins to a line at its peak (edge-on) */
  thinIn?: SpaceView[];
  /** GPU particles: the emitter's visibility box, an upper bound */
  loose?: true;
};

export type SpaceCheck = { check: string; verdict: 'ok' | 'warn' | 'info'; say: string };

export type SpaceReport = {
  look: Look;
  mainView: SpaceView;
  stage: EngineSpace['stage'];
  /** first and last time anything has a shape on stage */
  on: [number, number] | null;
  /** everything over the whole effect, metres */
  extent: { min: Vec3; max: Vec3; size: Vec3 } | null;
  /** the whole effect's box at the impact */
  atImpact: { t: number; size: Vec3; centre: Vec3 } | null;
  /**
   * per view: the most of the screen the effect's box covers (per cent) and when; the same at the impact, and the share
   * of the impact's box inside the frame (under 0.7: it reaches past the screen)
   */
  views: Record<SpaceView, { peak: number; at: number; atImpact: number; inFrame: number }>;
  layers: SpaceLayer[];
  checks: SpaceCheck[];
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const vsub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vmid = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const rv = (v: Vec3): Vec3 => [r2(v[0]), r2(v[1]), r2(v[2])];
const diag = (s: Vec3) => Math.hypot(s[0], s[1], s[2]);

/** A layer that lies on the floor (a decal, a ground ring): thin in height, at the floor. From a level camera it is a line, and that is right. */
const onGround = (lo: number, hi: number) => hi - lo < 0.2 && lo < 0.25;

/** The 3D facts of one measure, and what reads from one side only. */
export function spaceReport(e: EngineSpace, graph?: Pick<FxGraph, 'style_pack'>): SpaceReport {
  const look = lookOf(graph?.style_pack ?? e.style_pack);
  const mainView = MAIN_VIEW[look] as SpaceView;
  const target = e.stage.target.position;
  const frames = e.frames.filter((f) => Object.keys(f.layers).length > 0);
  const on: [number, number] | null = frames.length ? [r2(frames[0]!.t), r2(frames[frames.length - 1]!.t)] : null;

  let lo: Vec3 | null = null;
  let hi: Vec3 | null = null;
  for (const f of frames)
    for (const b of Object.values(f.layers)) {
      lo = lo ? [Math.min(lo[0], b.min[0]), Math.min(lo[1], b.min[1]), Math.min(lo[2], b.min[2])] : [...b.min];
      hi = hi ? [Math.max(hi[0], b.max[0]), Math.max(hi[1], b.max[1]), Math.max(hi[2], b.max[2])] : [...b.max];
    }
  const extent = lo && hi ? { min: rv(lo), max: rv(hi), size: rv(vsub(hi, lo)) } : null;

  const impactFrame = frames.length ? frames.reduce((a, f) => (Math.abs(f.t - e.impact) < Math.abs(a.t - e.impact) ? f : a)) : null;
  let atImpact: SpaceReport['atImpact'] = null;
  if (impactFrame) {
    const bs = Object.values(impactFrame.layers);
    const mn: Vec3 = [Math.min(...bs.map((b) => b.min[0])), Math.min(...bs.map((b) => b.min[1])), Math.min(...bs.map((b) => b.min[2]))];
    const mx: Vec3 = [Math.max(...bs.map((b) => b.max[0])), Math.max(...bs.map((b) => b.max[1])), Math.max(...bs.map((b) => b.max[2]))];
    atImpact = { t: r2(impactFrame.t), size: rv(vsub(mx, mn)), centre: rv(vmid(mn, mx)) };
  }

  const views = Object.fromEntries(
    SPACE_VIEWS.map((v) => {
      let best = { peak: 0, at: 0 };
      for (const f of frames) {
        const s = f.screen[v];
        if (s && s[0] > best.peak) best = { peak: s[0], at: f.t };
      }
      const hit = impactFrame?.screen[v];
      return [v, { peak: r2(best.peak * 100), at: r2(best.at), atImpact: r2((hit?.[0] ?? 0) * 100), inFrame: r2(hit?.[3] ?? 1) }];
    }),
  ) as SpaceReport['views'];

  // per layer
  const byLayer = new Map<number, { t: number; min: Vec3; max: Vec3; loose?: boolean; screen: Record<SpaceView, ScreenBox> }[]>();
  for (const f of frames)
    for (const [k, b] of Object.entries(f.layers)) {
      const i = Number(k);
      if (!byLayer.has(i)) byLayer.set(i, []);
      byLayer.get(i)!.push({ t: f.t, ...b });
    }
  const layers: SpaceLayer[] = [...byLayer.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([i, fs]) => {
      const peak = fs.reduce((a, f) => (diag(vsub(f.max, f.min)) > diag(vsub(a.max, a.min)) ? f : a));
      const size = vsub(peak.max, peak.min);
      const centre = vmid(peak.min, peak.max);
      const first = vmid(fs[0]!.min, fs[0]!.max);
      const last = vmid(fs[fs.length - 1]!.min, fs[fs.length - 1]!.max);
      const ylo = Math.min(...fs.map((f) => f.min[1]));
      const yhi = Math.max(...fs.map((f) => f.max[1]));
      const facing = Boolean(e.facing?.[String(i)]);
      const sorted = [...size].sort((a, b) => a - b);
      const flat = !facing && sorted[2]! > 0.3 && sorted[0]! < sorted[2]! * 0.1;
      const ground = onGround(ylo, yhi);
      const thinIn = facing
        ? []
        : SPACE_VIEWS.filter((v) => {
            const s = peak.screen[v];
            if (!s) return false;
            const small = Math.min(s[1], s[2]);
            const big = Math.max(s[1], s[2]);
            // a ground layer seen level is a line by design; everything else that is long on screen and a line across
            return big > 0.05 && small < big * 0.08 && !(ground && (v === 'side' || v === 'front'));
          });
      const out: SpaceLayer = {
        layer: i,
        type: e.kinds[String(i)] ?? '?',
        on: [r2(fs[0]!.t), r2(fs[fs.length - 1]!.t)],
        peakAt: r2(peak.t),
        size: rv(size),
        centre: rv(centre),
        y: [r2(ylo), r2(yhi)],
        travel: r2(Math.hypot(...vsub(last, first))),
        fromTarget: r2(Math.hypot(centre[0] - target[0], centre[2] - target[2])),
        screen: Object.fromEntries(SPACE_VIEWS.map((v) => [v, r2((peak.screen[v]?.[0] ?? 0) * 100)])) as Record<SpaceView, number>,
      };
      if (facing) out.facesCamera = true;
      if (flat) out.flat = true;
      if (thinIn.length) out.thinIn = thinIn;
      if (fs.some((f) => f.loose)) out.loose = true;
      return out;
    });

  const checks: SpaceCheck[] = [];
  const main = views[mainView].peak;
  if (!frames.length) {
    checks.push({ check: 'nothing', verdict: 'warn', say: 'Nothing has a shape on stage at any time: every layer is a light, a shake or a screen pass, or nothing plays.' });
  } else {
    // one side only: a view where the whole effect is far smaller than from the main camera (ground effects are
    // flatter from a level camera by nature, so only the views from above and the three-quarter view count)
    const weak = (['three_quarter', 'top', 'iso', 'game'] as SpaceView[]).filter((v) => v !== mainView && main > 0 && views[v].peak < main * 0.3);
    checks.push(
      weak.length
        ? {
            check: 'one_side',
            verdict: 'warn',
            say: `From ${weak.join(' and ')} it covers ${weak.map((v) => `${views[v].peak} %`).join(' and ')} of the screen at most, against ${main} % from the ${mainView} camera: it is built for one camera. Give the main shapes depth (rings of copies, meshes, layers turned to the camera) instead of shapes in one plane.`,
          }
        : { check: 'one_side', verdict: 'ok', say: `It covers a similar share from every camera from above (main ${mainView}: ${main} %).` },
    );
    const edge = layers.filter((l) => l.thinIn?.length);
    if (edge.length)
      checks.push({
        check: 'edge_on',
        verdict: 'warn',
        say: `${edge.map((l) => `Layer ${l.layer} (${l.type})`).join(', ')} thin${edge.length === 1 ? 's' : ''} to a line from ${[...new Set(edge.flatMap((l) => l.thinIn!))].join(', ')}: a card or ribbon in one plane. Turn it toward those views, make it face the camera, or give it depth.`,
      });
    if (views[mainView].atImpact > 0 && views[mainView].inFrame < 0.7)
      checks.push({ check: 'leaves_frame', verdict: 'warn', say: `At the impact only ${Math.round(views[mainView].inFrame * 100)} % of it is inside the ${mainView} frame: it reaches past the screen. Make it smaller or bring it in.` });
    const under = layers.filter((l) => l.y[1] < 0);
    if (under.length) checks.push({ check: 'below_floor', verdict: 'warn', say: `${under.map((l) => `Layer ${l.layer}`).join(', ')} stay${under.length === 1 ? 's' : ''} below the floor the whole time: nobody sees ${under.length === 1 ? 'it' : 'them'}.` });
  }
  return { look, mainView, stage: e.stage, on, extent, atImpact, views, layers, checks };
}

/** How a measure changed against another (the start of a run): per view and in size, so a change is judged in numbers. */
export function spaceDelta(before: SpaceReport, now: SpaceReport) {
  const pct = (a: number, b: number) => (a > 0 ? Math.round(((b - a) / a) * 100) : null);
  return {
    views: Object.fromEntries(SPACE_VIEWS.map((v) => [v, { before: before.views[v].peak, now: now.views[v].peak, change: pct(before.views[v].peak, now.views[v].peak) }])),
    size: before.extent && now.extent ? { before: before.extent.size, now: now.extent.size } : null,
    on: { before: before.on, now: now.on },
    layers: { before: before.layers.length, now: now.layers.length },
  };
}

/** The answer of measure_space for the model: compact, numbers first. */
export function spaceAnswer(r: SpaceReport, start?: SpaceReport | null) {
  return {
    look: r.look,
    mainView: r.mainView,
    units: 'metres; y is up and the floor is 0; x runs along the attack line, the target stands at stage.target; screen shares in per cent of the 1280 x 720 frame from each named camera',
    stage: r.stage,
    on: r.on,
    extent: r.extent,
    atImpact: r.atImpact,
    views: r.views,
    checks: r.checks.filter((c) => c.verdict !== 'ok').length ? r.checks.filter((c) => c.verdict !== 'ok') : r.checks,
    layers: r.layers,
    ...(start ? { vsStart: spaceDelta(start, r) } : {}),
  };
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { env: { ...process.env, ...env }, timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, signal }, (err, stdout) => {
      if (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new ApiError(503, 'render_unavailable', `${cmd} was not found.`));
        return reject(err);
      }
      resolve(stdout);
    });
  });
}

/** The engine's space meter (measure_space.gd under xvfb). */
export function createGodotSpaceMeter(opts: { godotPath: string; engineDir: string; workDir?: string; timeoutMs?: number }): SpaceMeter {
  return {
    label: 'godot',
    async measure(graph, { texDir, signal }) {
      const root = opts.workDir ?? join(tmpdir(), 'fx-agent');
      await mkdir(root, { recursive: true });
      const dir = await mkdtemp(join(root, 'space-'));
      try {
        const graphPath = join(dir, 'fx.fx.json');
        const outPath = join(dir, 'space.json');
        await writeFile(graphPath, JSON.stringify(graph));
        const env = { FX_TEX_DIR: texDir, FX_MESH_DIR: texDir, FX_CODE_DIR: texDir, XDG_DATA_HOME: join(dir, 'xdg'), FX_SPACE_SIZE: '1280x720' };
        await run(
          'xvfb-run',
          ['-a', '-s', '-screen 0 1280x720x24', opts.godotPath, '--rendering-driver', 'opengl3', '--path', opts.engineDir, '-s', 'tools/measure_space.gd', '--', graphPath, outPath],
          env,
          opts.timeoutMs ?? 120_000,
          signal,
        );
        if (!existsSync(outPath)) throw new ApiError(502, 'space_failed', 'The engine did not measure the effect.');
        return JSON.parse(await readFile(outPath, 'utf8')) as EngineSpace;
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}

/**
 * A meter for tests and the e2e run: no engine. Each layer is a box of its size parameters around its offset, over
 * its start and life; the views project it with fixed shares, so the checks and the answer run end to end.
 */
export function createStandInSpaceMeter(): SpaceMeter {
  return {
    label: 'stand-in',
    async measure(graph) {
      const length = typeof graph.length === 'number' ? graph.length : 1;
      const fps = 10;
      const n = Math.floor(length * fps) + 1;
      const shareOf: Record<SpaceView, (s: Vec3) => ScreenBox> = {
        game: (s) => [s[0] * s[2] * 0.004, s[0] * 0.06, s[2] * 0.06, 1],
        three_quarter: (s) => [s[0] * s[1] * 0.004, s[0] * 0.06, s[1] * 0.06, 1],
        side: (s) => [s[0] * s[1] * 0.004, s[0] * 0.06, s[1] * 0.06, 1],
        front: (s) => [s[2] * s[1] * 0.004, s[2] * 0.06, s[1] * 0.06, 1],
        top: (s) => [s[0] * s[2] * 0.004, s[0] * 0.06, s[2] * 0.06, 1],
        iso: (s) => [(s[0] + s[1]) * s[2] * 0.003, s[0] * 0.06, s[2] * 0.06, 1],
      };
      const kinds: Record<string, string> = {};
      const frames: EngineSpace['frames'] = [];
      for (let f = 0; f < n; f++) {
        const t = f / fps;
        const layers: EngineSpace['frames'][number]['layers'] = {};
        graph.layers.forEach((l0, i) => {
          const l = l0 as Record<string, unknown>;
          const type = String(l.type);
          kinds[String(i)] = type;
          if (['light', 'shake', 'hitflash', 'stylize', 'grade'].includes(type)) return;
          const start = typeof l.start === 'number' ? l.start : 0;
          const life = typeof l.life === 'number' ? l.life : length - start;
          if (t < start || t > start + life) return;
          const r = typeof l.radius === 'number' ? l.radius : typeof l.size === 'number' ? l.size : 0.5;
          const o = Array.isArray(l.offset) ? (l.offset as number[]) : [0, 0.5, 0];
          const flatY = l.mode === 1 || l.mode === 'ground';
          const half: Vec3 = [r, flatY ? 0.02 : r, r];
          const min: Vec3 = [o[0]! - half[0], (o[1] ?? 0) - half[1], (o[2] ?? 0) - half[2]];
          const max: Vec3 = [o[0]! + half[0], (o[1] ?? 0) + half[1], (o[2] ?? 0) + half[2]];
          const size = vsub(max, min);
          layers[String(i)] = { min, max, screen: Object.fromEntries(SPACE_VIEWS.map((v) => [v, shareOf[v](size)])) as Record<SpaceView, ScreenBox> };
        });
        const all = Object.values(layers);
        const screen = Object.fromEntries(
          SPACE_VIEWS.map((v) => [v, all.reduce<ScreenBox>((a, b) => [Math.min(1, a[0] + b.screen[v][0]), Math.max(a[1], b.screen[v][1]), Math.max(a[2], b.screen[v][2]), 1], [0, 0, 0, 1])]),
        ) as Record<SpaceView, ScreenBox>;
        frames.push({ t: r3(t), layers, screen });
      }
      return {
        format: 'fxspace',
        name: String(graph.name ?? ''),
        style_pack: String(graph.style_pack ?? 'stylized-mobile'),
        length,
        impact: typeof graph.impact === 'number' ? graph.impact : 0,
        fps,
        size: [1280, 720],
        stage: { role: '', performer: { position: [-1.1, 0, 0], shown: 'default:fighter' }, target: { position: [0, 0, 0], shown: 'default:target' } },
        views: Object.fromEntries(SPACE_VIEWS.map((v) => [v, { yaw: 0, pitch: 0, distance: 0 }])) as EngineSpace['views'],
        kinds,
        frames,
      };
    },
  };
}
