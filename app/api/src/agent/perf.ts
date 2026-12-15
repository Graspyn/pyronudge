import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FxGraph } from '@fx/shared';
import { ApiError } from '../errors';

/**
 * The perf meter (spec 92d): what an effect costs and whether that fits the budget of its style. The engine measures
 * (engine/tools/measure_perf.gd) at 1280 x 720 from the game camera, frame by frame: particles alive (CPU and GPU),
 * draw calls, overdraw and shader cost (fill, in screens) and the script time of the update; the web player's frame
 * time comes from headless Chromium (engine/tools/measure_web.cjs) when the build is there.
 */

/** Budget families: the strict mobile one for the stylized packs, a medium one for anime, a low per-effect one for the
 * semi-real look, where many effects play at once. */
export const PERF_STYLES = ['stylized', 'anime', 'semi_real'] as const;
export type PerfStyle = (typeof PERF_STYLES)[number];
export const PERF_CLASSES = ['tick', 'light', 'medium', 'hero'] as const;
export type PerfClass = (typeof PERF_CLASSES)[number];

export type PerfBudget = {
  /** particles alive at once, CPU and GPU together */
  particles: number;
  /** of those, pieces the script poses every frame (sparks without gpu, debris, crystals, ...) */
  cpuParticles: number;
  /** draw calls the effect adds to the frame */
  drawCalls: number;
  /** screens of pixels the effect draws in its worst frame */
  overdraw: number;
  /** overdraw weighted by shader cost (1 = the plain sprite shader) in its worst frame */
  fill: number;
  /** mean script ms per frame of the effect's update (machine-dependent: a warning, never a hold) */
  cpuMs: number;
  /** light layers drawing at once */
  lights: number;
  /** full-screen passes (grade, stylize): a style pack's look, counted apart from overdraw and fill */
  post: number;
};

/** The budget of a medium effect per family; PERF_CLASS_SCALE scales it by the effect's class. */
export const PERF_BUDGETS: Record<PerfStyle, PerfBudget> = {
  // a mid phone: few CPU pieces, few draw calls, little overdraw (GPU particles are cheap there too)
  stylized: { particles: 2500, cpuParticles: 120, drawCalls: 14, overdraw: 2.5, fill: 3.5, cpuMs: 1.5, lights: 1, post: 2 },
  // dense ribbons and sparkles, more fill, still one effect at a time
  anime: { particles: 4000, cpuParticles: 250, drawCalls: 24, overdraw: 3.5, fill: 6.0, cpuMs: 2.5, lights: 2, post: 2 },
  // dense but cheap per effect, many on screen at once: GPU particles welcome, CPU pieces and fill kept low
  semi_real: { particles: 6000, cpuParticles: 160, drawCalls: 36, overdraw: 3.0, fill: 5.0, cpuMs: 1.8, lights: 2, post: 2 },
};

export const PERF_CLASS_SCALE: Record<PerfClass, number> = { tick: 0.5, light: 0.75, medium: 1, hero: 1.6 };

/** One line per family, for tool descriptions and the playbook. */
export const PERF_STYLE_LABELS: Record<PerfStyle, string> = {
  stylized: 'stylized-mobile, painterly, pixel and scifi_hologram: a mid phone, strict',
  anime: 'anime: medium',
  semi_real: 'realistic and dark_fantasy: low per effect, because many play at once (dense GPU particles are fine, CPU pieces and fill are not)',
};

/** The budget family of a style pack. */
export function perfStyleOf(stylePack: unknown): PerfStyle {
  const s = typeof stylePack === 'string' ? stylePack : '';
  if (s === 'anime' || s.startsWith('anime')) return 'anime';
  if (s === 'realistic' || s === 'dark_fantasy' || s.startsWith('semi')) return 'semi_real';
  return 'stylized';
}

/** The class of an effect: its graph's `class`, else its `class_*` tag, else by length. */
export function perfClassOf(graph: Pick<FxGraph, 'length'> & { class?: unknown; tags?: unknown }): PerfClass {
  const c = typeof graph.class === 'string' ? graph.class : '';
  if ((PERF_CLASSES as readonly string[]).includes(c)) return c as PerfClass;
  const tags = Array.isArray(graph.tags) ? graph.tags.map(String) : [];
  for (const t of tags) {
    const k = t.replace(/^class_/, '');
    if (t.startsWith('class_') && (PERF_CLASSES as readonly string[]).includes(k)) return k as PerfClass;
  }
  const len = typeof graph.length === 'number' ? graph.length : 1;
  return len <= 0.6 ? 'tick' : len <= 1.2 ? 'light' : len <= 2.5 ? 'medium' : 'hero';
}

/** The budget of one effect: its family's, scaled by its class (lights and draw calls rounded up). */
export function perfBudget(style: PerfStyle, cls: PerfClass): PerfBudget {
  const b = PERF_BUDGETS[style];
  const k = PERF_CLASS_SCALE[cls];
  const r1 = (x: number) => Math.round(x * 10) / 10;
  return {
    particles: Math.round(b.particles * k),
    cpuParticles: Math.round(b.cpuParticles * k),
    drawCalls: Math.ceil(b.drawCalls * k),
    overdraw: r1(b.overdraw * k),
    fill: r1(b.fill * k),
    cpuMs: r1(b.cpuMs * k),
    lights: Math.max(1, Math.ceil(b.lights * k)),
    post: b.post,
  };
}

/** One layer of a measurement (engine/tools/measure_perf.gd). */
export type PerfLayer = {
  index: number;
  type: string;
  /** cpu: posed by the script; gpu: GPU particles; post: a full-screen pass */
  path: 'cpu' | 'gpu' | 'post';
  peak_particles: number;
  peak_draws: number;
  peak_overdraw: number;
  peak_fill: number;
  shader_cost: number;
  peak_cpu_ms: number;
  mean_cpu_ms: number;
  frames: number;
};

type PerfNumbers = {
  particles: number;
  cpu_particles: number;
  gpu_particles: number;
  draw_calls: number;
  draw_nodes: number;
  objects: number;
  primitives: number;
  overdraw: number;
  fill: number;
  cpu_ms: number;
  lights: number;
};

/** What the engine measured (the JSON of measure_perf.gd). */
export type EngineMeasure = {
  format: 'fxperf';
  name: string;
  style_pack: string;
  class: string;
  length: number;
  size: [number, number];
  frames: number;
  fps: number;
  build_ms: number;
  renderer: string;
  stage: { draw_calls: number; objects: number };
  peak: PerfNumbers;
  mean: PerfNumbers;
  worst_frame: Record<string, number>;
  layers: PerfLayer[];
  /** per frame: [t, particles, draw calls, fill, cpu ms] */
  curve: [number, number, number, number, number][];
};

/** The web player's frame time (measure_web.cjs), for one effect against the bare stage. */
export type WebMeasure = {
  webgl: string | null;
  size: [number, number];
  /** median and p95 frame time with the effect playing, ms */
  frameMs: { median: number | null; p95: number | null; worst: number | null };
  bareFrameMs: { median: number | null; p95: number | null };
  /** the engine's own per-frame numbers in the browser, when the build reports them */
  processMs?: { median: number | null; p95: number | null } | undefined;
  renderCpuMs?: { median: number | null; p95: number | null } | undefined;
  /** the effect's share: with the effect minus the bare stage */
  effect: { frameMs: number | null; frameMsP95: number | null; processMs: number | null; renderCpuMs: number | null; drawCalls: number | null };
  gpuParticles: boolean | null;
  note: string;
};

export type PerfMetric = keyof PerfBudget;
export type PerfCheck = {
  metric: PerfMetric;
  /** what was measured: the peak (or the mean for cpuMs) */
  value: number;
  budget: number;
  verdict: 'ok' | 'warn' | 'over';
  say: string;
};

export type PerfReport = {
  style: PerfStyle;
  class: PerfClass;
  budget: PerfBudget;
  /** over: a deterministic number is more than 10 % over its budget; warn: over by up to 10 %, or the CPU time */
  verdict: 'ok' | 'warn' | 'over';
  summary: string;
  checks: PerfCheck[];
  /** the layers that cost most, with what to do about each */
  advice: string[];
  measured: {
    peak: { particles: number; cpuParticles: number; gpuParticles: number; drawCalls: number; overdraw: number; fill: number; cpuMs: number; lights: number };
    mean: { particles: number; drawCalls: number; overdraw: number; fill: number; cpuMs: number };
    buildMs: number;
    frames: number;
    size: [number, number];
    renderer: string;
  };
  layers: PerfLayer[];
  web?: WebMeasure | undefined;
};

const METRIC_WORDS: Record<PerfMetric, string> = {
  particles: 'particles alive',
  cpuParticles: 'CPU-posed pieces',
  drawCalls: 'draw calls',
  overdraw: 'overdraw (screens)',
  fill: 'shader fill (screens x cost)',
  cpuMs: 'script ms per frame (mean)',
  lights: 'lights at once',
  post: 'full-screen passes',
};

const r2 = (x: number) => Math.round(x * 100) / 100;

/** The budget checks and advice for a measurement. `style`/`cls` override what the graph says. */
export function perfReport(m: EngineMeasure, opts: { graph?: Partial<FxGraph> & { class?: unknown }; style?: PerfStyle; cls?: PerfClass; web?: WebMeasure } = {}): PerfReport {
  const style = opts.style ?? perfStyleOf(opts.graph?.style_pack ?? m.style_pack);
  const cls = opts.cls ?? perfClassOf({ length: m.length, class: opts.graph?.class ?? m.class, tags: opts.graph?.tags });
  const budget = perfBudget(style, cls);
  const posts = m.layers.filter((l) => l.path === 'post');
  const post = {
    count: posts.length,
    overdraw: posts.reduce((a, l) => a + l.peak_overdraw, 0),
    fill: posts.reduce((a, l) => a + l.peak_fill, 0),
  };
  const values: Record<PerfMetric, number> = {
    particles: m.peak.particles,
    cpuParticles: m.peak.cpu_particles,
    drawCalls: Math.max(m.peak.draw_calls, 0) || m.peak.draw_nodes,
    // full-screen passes are the style pack's own look: counted as `post`, not in overdraw and fill
    overdraw: r2(Math.max(0, m.peak.overdraw - post.overdraw)),
    fill: r2(Math.max(0, m.peak.fill - post.fill)),
    cpuMs: r2(m.mean.cpu_ms),
    lights: m.peak.lights,
    post: post.count,
  };
  const checks: PerfCheck[] = (Object.keys(budget) as PerfMetric[]).map((metric) => {
    const value = values[metric];
    const b = budget[metric];
    const ratio = b > 0 ? value / b : value > 0 ? Infinity : 0;
    let verdict: PerfCheck['verdict'] = ratio <= 1 ? 'ok' : ratio <= 1.1 ? 'warn' : 'over';
    if (metric === 'cpuMs' && verdict === 'over') verdict = 'warn'; // depends on the machine: never holds a save
    const say =
      verdict === 'ok'
        ? `${METRIC_WORDS[metric]} ${value} of ${b}`
        : `${METRIC_WORDS[metric]} ${value}, budget ${b} (${Math.round((ratio - 1) * 100)} % over)`;
    return { metric, value, budget: b, verdict, say };
  });
  const verdict: PerfReport['verdict'] = checks.some((c) => c.verdict === 'over') ? 'over' : checks.some((c) => c.verdict === 'warn') ? 'warn' : 'ok';
  const advice = perfAdvice(m, checks, style);
  const over = checks.filter((c) => c.verdict !== 'ok');
  const summary =
    verdict === 'ok'
      ? `In budget for a ${cls} ${style.replace('_', '-')} effect: ${checks.filter((c) => c.metric !== 'lights' && c.metric !== 'post').map((c) => c.say).join(', ')}.`
      : `${verdict === 'over' ? 'Over' : 'At the edge of'} the budget of a ${cls} ${style.replace('_', '-')} effect: ${over.map((c) => c.say).join('; ')}.`;
  return {
    style,
    class: cls,
    budget,
    verdict,
    summary,
    checks,
    advice,
    measured: {
      peak: {
        particles: m.peak.particles,
        cpuParticles: m.peak.cpu_particles,
        gpuParticles: m.peak.gpu_particles,
        drawCalls: values.drawCalls,
        overdraw: values.overdraw,
        fill: values.fill,
        cpuMs: r2(m.peak.cpu_ms),
        lights: m.peak.lights,
      },
      mean: { particles: r2(m.mean.particles), drawCalls: r2(m.mean.draw_calls), overdraw: r2(m.mean.overdraw), fill: r2(m.mean.fill), cpuMs: r2(m.mean.cpu_ms) },
      buildMs: m.build_ms,
      frames: m.frames,
      size: m.size,
      renderer: m.renderer,
    },
    layers: m.layers,
    ...(opts.web ? { web: opts.web } : {}),
  };
}

/** What to change, layer by layer, for the checks that are not ok (at most 6 lines, costliest first). */
export function perfAdvice(m: EngineMeasure, checks: PerfCheck[], style: PerfStyle): string[] {
  const bad = new Set(checks.filter((c) => c.verdict !== 'ok').map((c) => c.metric));
  const out: { w: number; s: string }[] = [];
  const L = (l: PerfLayer) => `layer ${l.index} (${l.type})`;
  for (const l of m.layers) {
    if ((bad.has('cpuParticles') || bad.has('cpuMs') || bad.has('particles')) && l.path === 'cpu' && l.peak_particles >= 24) {
      if (l.type === 'sparks') {
        out.push({ w: l.peak_particles, s: `${L(l)}: ${l.peak_particles} pieces posed by the script; set gpu "on" (same look, no script cost)${bad.has('particles') ? ' or lower count' : ''}` });
      } else {
        out.push({ w: l.peak_particles, s: `${L(l)}: ${l.peak_particles} pieces posed by the script; lower count, or use fewer, larger pieces` });
      }
    }
    if (bad.has('particles') && l.path === 'gpu' && l.peak_particles > 0) {
      out.push({ w: l.peak_particles * 0.5, s: `${L(l)}: ${l.peak_particles} GPU particles; lower count${style === 'stylized' ? ' (a phone wants few, large pieces)' : ''}` });
    }
    if ((bad.has('fill') || bad.has('overdraw')) && l.peak_fill >= 0.3) {
      const big = l.shader_cost >= 2 ? `its shader costs ${l.shader_cost} x a sprite's; ` : '';
      out.push({ w: l.peak_fill * 100, s: `${L(l)}: ${l.peak_fill} screens of fill at its peak; ${big}shrink it, shorten its life, or lower opacity-only layers that add little` });
    }
    if (bad.has('cpuMs') && l.mean_cpu_ms >= 0.3) {
      out.push({ w: l.mean_cpu_ms * 50, s: `${L(l)}: ${r2(l.mean_cpu_ms)} ms of script per frame${l.type === 'trail' ? ' (it samples the character at many times each frame; fewer segments or a shorter trail)' : ''}` });
    }
    if (bad.has('drawCalls') && l.peak_draws >= 2) {
      out.push({ w: l.peak_draws * 10, s: `${L(l)}: ${l.peak_draws} draw calls; fewer copies (spawn_max) or one layer instead of several` });
    }
  }
  if (bad.has('drawCalls') && !out.some((o) => o.s.includes('draw calls'))) {
    out.push({ w: 1, s: `${m.layers.filter((l) => l.peak_draws > 0).length} layers draw; merge layers that do the same job, remove ones the read does not need` });
  }
  if (bad.has('lights')) out.push({ w: 1, s: 'too many light layers at once; keep one key light per beat' });
  if (bad.has('post')) out.push({ w: 1, s: 'more than one grade and one stylize pass; keep the style pack\'s own and fold the rest into them' });
  return out
    .sort((a, b) => b.w - a.w)
    .slice(0, 6)
    .map((o) => o.s);
}

/** The compact form for a tool answer: verdict, summary, the checks that are not ok, advice, the costliest layers. */
export function perfAnswer(r: PerfReport) {
  const top = [...r.layers]
    .sort((a, b) => b.peak_fill + b.peak_particles / 200 + b.mean_cpu_ms - (a.peak_fill + a.peak_particles / 200 + a.mean_cpu_ms))
    .slice(0, 6)
    .map((l) => ({ layer: l.index, type: l.type, path: l.path, particles: l.peak_particles, fill: l.peak_fill, shader: l.shader_cost, cpuMs: r2(l.mean_cpu_ms) }));
  return {
    verdict: r.verdict,
    summary: r.summary,
    style: r.style,
    class: r.class,
    budget: r.budget,
    measured: r.measured,
    ...(r.checks.some((c) => c.verdict !== 'ok') ? { checks: r.checks.filter((c) => c.verdict !== 'ok') } : {}),
    ...(r.advice.length ? { advice: r.advice } : {}),
    costliest: top,
    ...(r.web ? { web: r.web } : {}),
  };
}

/** Measures a graph: the engine's frame-by-frame numbers, and optionally the web player's frame time. */
export type PerfMeter = {
  measure(graph: FxGraph, opts: { texDir: string; signal?: AbortSignal | undefined; web?: boolean | undefined }): Promise<{ engine: EngineMeasure; web?: WebMeasure | undefined }>;
  label: string;
  /** Whether the web frame time can be measured here (a web build and Playwright). */
  canMeasureWeb(): boolean;
};

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number, signal?: AbortSignal, cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { env: { ...process.env, ...env }, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, signal, cwd }, (err, stdout) => {
      if (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new ApiError(503, 'render_unavailable', `${cmd} was not found.`));
        return reject(err);
      }
      resolve(stdout);
    });
  });
}

/** The engine's perf meter (measure_perf.gd under xvfb) and the web meter (measure_web.cjs, node + Playwright). */
export function createGodotPerfMeter(opts: { godotPath: string; engineDir: string; workDir?: string; timeoutMs?: number; nodePath?: string }): PerfMeter {
  const webBuild = join(opts.engineDir, 'build', 'web', 'player.html');
  return {
    label: 'godot',
    canMeasureWeb: () => existsSync(webBuild),
    async measure(graph, { texDir, signal, web }) {
      const root = opts.workDir ?? join(tmpdir(), 'fx-agent');
      await mkdir(root, { recursive: true });
      const dir = await mkdtemp(join(root, 'perf-'));
      try {
        const graphPath = join(dir, 'fx.fx.json');
        const outPath = join(dir, 'perf.json');
        await writeFile(graphPath, JSON.stringify(graph));
        const env = { FX_TEX_DIR: texDir, FX_MESH_DIR: texDir, FX_CODE_DIR: texDir, XDG_DATA_HOME: join(dir, 'xdg'), FX_PERF_SIZE: '1280x720' };
        const timeout = opts.timeoutMs ?? 180_000;
        const engineRun = run(
          'xvfb-run',
          ['-a', '-s', '-screen 0 1280x720x24', opts.godotPath, '--rendering-driver', 'opengl3', '--path', opts.engineDir, '-s', 'tools/measure_perf.gd', '--', graphPath, outPath],
          env,
          timeout,
          signal,
        );
        const webRun =
          web && existsSync(webBuild)
            ? run(opts.nodePath ?? process.execPath, [join(opts.engineDir, 'tools', 'measure_web.cjs'), '--json', '--seconds', '3', graphPath], env, timeout, signal, opts.engineDir)
                .then((out) => parseWeb(out))
                .catch(() => undefined)
            : Promise.resolve(undefined);
        await engineRun;
        if (!existsSync(outPath)) throw new ApiError(502, 'perf_failed', 'The engine did not measure the effect.');
        const engine = JSON.parse(await readFile(outPath, 'utf8')) as EngineMeasure;
        return { engine, web: await webRun };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}

/** measure_web.cjs's answer for one graph, as a WebMeasure. */
export function parseWeb(out: string): WebMeasure | undefined {
  const d = JSON.parse(out.trim().split('\n').pop() ?? '{}') as {
    webgl?: string | null;
    size?: [number, number];
    gpuParticles?: boolean | null;
    bare?: { frameMs: { median: number | null; p95: number | null } };
    results?: { frameMs: WebMeasure['frameMs']; processMs?: WebMeasure['processMs']; renderCpuMs?: WebMeasure['renderCpuMs']; effect: WebMeasure['effect'] }[];
  };
  const r = d.results?.[0];
  if (!r || !d.bare) return undefined;
  return {
    webgl: d.webgl ?? null,
    size: d.size ?? [1280, 720],
    frameMs: r.frameMs,
    bareFrameMs: { median: d.bare.frameMs.median, p95: d.bare.frameMs.p95 },
    ...(r.processMs ? { processMs: r.processMs } : {}),
    ...(r.renderCpuMs ? { renderCpuMs: r.renderCpuMs } : {}),
    effect: r.effect,
    gpuParticles: d.gpuParticles ?? null,
    note: /swiftshader|llvmpipe|software/i.test(d.webgl ?? '')
      ? 'measured with software WebGL on the server: compare effects with each other, not with a phone'
      : 'measured in headless Chromium on the server',
  };
}

/**
 * A meter for tests and the e2e run: no engine. It estimates from the graph's layers (counts of pieces, one draw call
 * per layer, a fixed fill per layer kind) so the checks and the advice run end to end.
 */
export function createStandInPerfMeter(): PerfMeter {
  return {
    label: 'stand-in',
    canMeasureWeb: () => false,
    async measure(graph) {
      const layers: PerfLayer[] = graph.layers.map((l, index) => {
        const p = l as Record<string, unknown>;
        const type = String(p.type);
        const count = typeof p.count === 'number' ? p.count : type === 'sparks' ? 16 : type === 'spark_field' ? 3000 : type === 'embers' ? 600 : type === 'debris' ? 8 : 0;
        const gpu = type === 'spark_field' || type === 'embers' || (type === 'sparks' && (p.gpu === 'on' || (p.gpu === 'auto' && count >= 48)));
        const fill = type === 'smoke' ? 0.6 : type === 'sprite' || type === 'shape' || type === 'mesh' ? 0.3 : 0.05;
        const cost = type === 'smoke' ? 2.5 : type === 'mesh' || type === 'shader' ? 1.5 : 1;
        return {
          index,
          type,
          path: gpu ? 'gpu' : 'cpu',
          peak_particles: count,
          peak_draws: 1,
          peak_overdraw: fill,
          peak_fill: r2(fill * cost),
          shader_cost: cost,
          peak_cpu_ms: gpu ? 0.01 : 0.002 * count,
          mean_cpu_ms: gpu ? 0.01 : 0.001 * count,
          frames: 10,
        };
      });
      const sum = (f: (l: PerfLayer) => number) => layers.reduce((a, l) => a + f(l), 0);
      const peak: PerfNumbers = {
        particles: sum((l) => l.peak_particles),
        cpu_particles: sum((l) => (l.path === 'cpu' ? l.peak_particles : 0)),
        gpu_particles: sum((l) => (l.path === 'gpu' ? l.peak_particles : 0)),
        draw_calls: layers.length,
        draw_nodes: layers.length,
        objects: layers.length,
        primitives: layers.length * 2,
        overdraw: r2(sum((l) => l.peak_overdraw)),
        fill: r2(sum((l) => l.peak_fill)),
        cpu_ms: r2(sum((l) => l.peak_cpu_ms)),
        lights: graph.layers.filter((l) => (l as { type?: unknown }).type === 'light').length,
      };
      const half = Object.fromEntries(Object.entries(peak).map(([k, v]) => [k, r2(v / 2)])) as PerfNumbers;
      const length = typeof graph.length === 'number' ? graph.length : 1;
      return {
        engine: {
          format: 'fxperf',
          name: String(graph.name ?? ''),
          style_pack: String(graph.style_pack ?? 'stylized-mobile'),
          class: String((graph as { class?: unknown }).class ?? ''),
          length,
          size: [1280, 720],
          frames: Math.round(length * 30) + 1,
          fps: 30,
          build_ms: 1,
          renderer: 'stand-in',
          stage: { draw_calls: 0, objects: 0 },
          peak,
          mean: half,
          worst_frame: {},
          layers,
          curve: [],
        },
      };
    },
  };
}
