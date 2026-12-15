// The bar in practice (spec 92e): measuring an effect for its look's rubric, the north-star set (the best three
// effects of each look) and the side-by-side sheet that puts a new effect next to them at the same moments, from the
// look's main camera.
//
// effects/exemplars/north-star.json names the north stars per look and why; effects/exemplars/clips/bar.json holds the
// rubric's measurements of every exemplar of the three looks (npm run exemplar-bar), stamped with the hash of the graph
// they were measured on, like timing.json. The owner's picks on the rating page can replace the north stars and refit
// the weights (DATA_DIR/judge/bar.json, written by the judge's calibration); readBarOverride reads it.

import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import type { FxGraph } from '@fx/shared';
import { graphHash } from '../exemplar-clips';
import { DEFAULT_EXEMPLARS_DIR, loadExemplars } from '../tools/exemplars';
import {
  CRITERIA,
  LOOKS,
  MAIN_VIEW,
  SECOND_VIEW,
  graphFeatures,
  scoreBar,
  screenStats,
  type BarReport,
  type BodySize,
  type Criterion,
  type Look,
  type ScreenStats,
  lookOf,
} from './bar';
import type { PerfReport } from './perf';
import { liftExposure, type Renderer, type ViewName } from './render';
import { measureMotion, probeGraph, type TimingFacts } from './timing';

/** The main camera's probe: small, 15 shots a second, the effect and the bare stage. */
export const BAR_PROBE = { width: 320, height: 240, fps: 15 } as const;

/** The probe's moments: 0 to the length plus a short tail, every 1/15 s. */
export function barProbeTimes(length: number): number[] {
  const end = Math.max(0.2, length) + 0.2;
  const n = Math.round(end * BAR_PROBE.fps) + 1;
  return Array.from({ length: n }, (_, i) => Math.round((i / BAR_PROBE.fps) * 1000) / 1000);
}

/** The main camera's numbers of a graph: one probe from the look's main view with the bare stage. */
export async function measureScreen(renderer: Renderer, graph: FxGraph, o: { texDir: string; signal?: AbortSignal | undefined; view?: ViewName }): Promise<ScreenStats> {
  return (await measureScreens(renderer, graph, { ...o, second: false })).screen;
}

/**
 * The look's main camera and (unless `second` is false) its second view in one probe, each against the bare stage
 * from the same camera (spec 95b: a column that reads solid from above can be pale puffs from the side, a card that
 * lies flat from above can stand up as a wall from the side).
 */
export async function measureScreens(
  renderer: Renderer,
  graph: FxGraph,
  o: { texDir: string; signal?: AbortSignal | undefined; view?: ViewName; second?: boolean },
): Promise<{ screen: ScreenStats; side: ScreenStats | null }> {
  if (!renderer.clip) throw new Error('This renderer makes no clips.');
  const look = lookOf(graph.style_pack);
  const view = o.view ?? MAIN_VIEW[look];
  const second = o.second === false || SECOND_VIEW[look] === view ? null : SECOND_VIEW[look];
  const length = typeof graph.length === 'number' && graph.length > 0 ? graph.length : 1;
  const clip = await renderer.clip(probeGraph(graph), {
    texDir: o.texDir,
    signal: o.signal,
    times: barProbeTimes(length),
    view: { camera: 'wide', width: BAR_PROBE.width, height: BAR_PROBE.height, settle: 1 },
    views: second ? [view, second] : [view],
    baseline: true,
  });
  if (!clip.baseline) throw new Error('The renderer did not shoot the bare stage.');
  const screen = await screenStats(view, clip.frames, clip.baseline, clip.times);
  const other = second ? clip.views?.find((v) => v.view === second) : undefined;
  const side = other?.baseline ? await screenStats(second!, other.frames, other.baseline, clip.times).catch(() => null) : null;
  return { screen, side };
}

export type BarMeasure = {
  timing: TimingFacts | null;
  screen: ScreenStats | null;
  side: ScreenStats | null;
  perf: PerfReport | null;
  /** Each named body's own peak coverage from the main camera (spec 96a), when the brief names one. */
  bodies?: BodySize[];
};

/**
 * The size of each body the brief names (arrows, a bomb, a glove, a rocket, a chest) at the look's main camera (spec
 * 96a): the body's own layers rendered alone, against the bare stage, their peak coverage. The way readability measures
 * the effect as a whole, for the one thing the brief is about.
 */
export async function measureBodies(
  renderer: Renderer,
  graph: FxGraph,
  o: { texDir: string; signal?: AbortSignal | undefined; text?: string | undefined },
): Promise<BodySize[]> {
  const named = graphFeatures(graph, o.text).named;
  const out: BodySize[] = [];
  const look = lookOf(graph.style_pack);
  for (const nb of named) {
    const layers = graph.layers.filter((_, i) => nb.layers.includes(i));
    const s = await measureScreen(renderer, { ...graph, layers } as FxGraph, { texDir: o.texDir, signal: o.signal });
    out.push({ body: nb.body, coverage: s.peakCoverage, view: MAIN_VIEW[look] });
  }
  return out;
}

/**
 * Everything the rubric reads, measured at once: the timing probe (unless given), the main camera's probe and the
 * perf report (when a meter is given). A failed part is left out (null), never thrown.
 */
export async function measureBar(
  renderer: Renderer,
  graph: FxGraph,
  o: {
    texDir: string;
    signal?: AbortSignal | undefined;
    timing?: TimingFacts | null | undefined;
    perf?: PerfReport | null | undefined;
    measurePerf?: (() => Promise<PerfReport>) | undefined;
    /** The request in words, for the bodies it names. */
    text?: string | undefined;
  },
): Promise<BarMeasure> {
  const [timing, screens, perf] = await Promise.all([
    o.timing ? Promise.resolve(o.timing) : measureMotion(renderer, graph, { texDir: o.texDir, signal: o.signal }).then((m) => m.facts).catch(() => null),
    measureScreens(renderer, graph, { texDir: o.texDir, signal: o.signal }).catch(() => null),
    o.perf ? Promise.resolve(o.perf) : o.measurePerf ? o.measurePerf().catch(() => null) : Promise.resolve(null),
  ]);
  const bodies = await measureBodies(renderer, graph, { texDir: o.texDir, signal: o.signal, text: o.text }).catch(() => []);
  return { timing, screen: screens?.screen ?? null, side: screens?.side ?? null, perf, ...(bodies.length ? { bodies } : {}) };
}

// ------------------------------------------------------------------------------------------------ north stars

export type NorthStarFile = {
  format: 'fx-north-star';
  version: 1;
  /** Per look: the three best effects, each with why it is the bar. */
  looks: Record<Look, { name: string; why: string }[]>;
};

/** clips/bar.json: per exemplar the hash of the graph and what the rubric measured on it. */
export type ExemplarBars = Record<string, { hash: string; look: Look; timing: TimingFacts | null; screen: ScreenStats | null; perf: PerfReport | null }>;

/** DATA_DIR/judge/bar.json: what the owner's picks on the rating page changed. */
export type BarOverride = {
  /** When it was calibrated, and from how many picks per look. */
  at: string;
  picks: Partial<Record<Look, number>>;
  weights?: Partial<Record<Look, Record<Criterion, number>>>;
  northStars?: Partial<Record<Look, { name: string; why: string }[]>>;
  /** Per look, every exemplar's strength from the picks (Bradley-Terry, log scale) and how often it was compared. */
  strengths?: Partial<Record<Look, { name: string; strength: number; comparisons: number }[]>>;
};

export function readNorthStarFile(dir: string = DEFAULT_EXEMPLARS_DIR): NorthStarFile {
  return JSON.parse(readFileSync(join(dir, 'north-star.json'), 'utf8')) as NorthStarFile;
}

export function readExemplarBars(dir: string = join(DEFAULT_EXEMPLARS_DIR, 'clips')): ExemplarBars {
  const file = join(dir, 'bar.json');
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as ExemplarBars;
  } catch {
    return {};
  }
}

function readOverrideFile(file: string): BarOverride | null {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as BarOverride;
  } catch {
    return null;
  }
}

/**
 * The bar's calibration: the owner's own picks (DATA_DIR/judge/bar.json) per look, else everyone's from the applied
 * knowledge pack (DATA_DIR/knowledge/current/bar.json, spec 94c), else none (the shipped rubric and north stars).
 */
export function readBarOverride(file: string | null | undefined): BarOverride | null {
  if (!file) return null;
  const own = readOverrideFile(file);
  const pack = readOverrideFile(join(dirname(dirname(file)), 'knowledge', 'current', 'bar.json'));
  if (!pack) return own;
  if (!own) return pack;
  const merge = <T>(a: Partial<Record<Look, T>> | undefined, b: Partial<Record<Look, T>> | undefined): Partial<Record<Look, T>> => ({ ...(b ?? {}), ...(a ?? {}) });
  return {
    at: own.at,
    picks: merge(own.picks, pack.picks),
    weights: merge(own.weights, pack.weights),
    northStars: merge(own.northStars, pack.northStars),
    strengths: merge(own.strengths, pack.strengths),
  };
}

/** The north stars of a look: the owner's calibrated ones when there are, else the shipped file's. */
export function northStars(look: Look, o: { override?: BarOverride | null; dir?: string } = {}): { name: string; why: string; from: 'picks' | 'curated' }[] {
  const picked = o.override?.northStars?.[look];
  if (picked?.length) return picked.map((p) => ({ ...p, from: 'picks' as const }));
  return (readNorthStarFile(o.dir).looks[look] ?? []).map((p) => ({ ...p, from: 'curated' as const }));
}

/** The rubric of an exemplar from its shipped measurements (null when it was not measured or its graph changed). */
export function exemplarBar(name: string, o: { override?: BarOverride | null; bars?: ExemplarBars; dir?: string } = {}): BarReport | null {
  const bars = o.bars ?? readExemplarBars(o.dir ? join(o.dir, 'clips') : undefined);
  const e = loadExemplars(o.dir).find((x) => x.name === name);
  const m = bars[name];
  if (!e || !m) return null;
  return scoreBar({ graph: e.graph, timing: m.timing, screen: m.screen, perf: m.perf }, o.override?.weights);
}

/** Whether a shipped measurement still belongs to its exemplar's graph. */
export function exemplarBarFresh(name: string, graph: FxGraph, bars: ExemplarBars): boolean {
  return bars[name]?.hash === graphHash(graph);
}

// ------------------------------------------------------------------------------------------------ side by side

/**
 * The moments every row of the side-by-side sheet shows, each relative to its own effect: just before the hit, the hit,
 * the body, the turn into the fade, the late fade and the end. Effects of different lengths line up beat by beat.
 */
export const COMPARE_BEATS = ['before', 'hit', 'body', 'turn', 'fade', 'end'] as const;

export function compareTimes(graph: Pick<FxGraph, 'length' | 'impact'>): number[] {
  const length = typeof graph.length === 'number' && graph.length > 0 ? graph.length : 1;
  const impact = typeof graph.impact === 'number' ? Math.min(Math.max(graph.impact, 0), length) : Math.min(0.3, length / 3);
  const after = Math.max(0.1, length - impact);
  const r = (t: number) => Math.round(Math.max(0, Math.min(length + 0.1, t)) * 30) / 30;
  return [r(impact - 0.12), r(impact + 1 / 30), r(impact + Math.min(0.15, after * 0.15)), r(impact + after * 0.35), r(impact + after * 0.65), r(length - 0.03)];
}

const LABEL_W = 170;
const TILE_W = 240;
const TILE_H = 180;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function rowLabel(lines: string[], hot: boolean): Buffer {
  const text = lines
    .map((l, i) => `<text x="8" y="${24 + i * 18}" font-family="sans-serif" font-size="${i === 0 ? 14 : 12}" fill="${i === 0 ? (hot ? '#ffd27a' : '#eee') : '#aaa'}">${esc(l)}</text>`)
    .join('');
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${LABEL_W}" height="${TILE_H}"><rect width="100%" height="100%" fill="${hot ? '#2a2216' : '#151515'}"/>${text}</svg>`);
}
function headLabel(text: string): Buffer {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${TILE_W}" height="22"><rect width="100%" height="100%" fill="#111"/><text x="6" y="16" font-family="sans-serif" font-size="13" fill="#ccc">${esc(text)}</text></svg>`);
}

/** Splits a long label into lines of at most `n` characters. */
function wrap(text: string, n = 22): string[] {
  const out: string[] = [];
  let line = '';
  for (const w of text.split(/\s+/)) {
    if ((line + ' ' + w).trim().length > n) {
      if (line) out.push(line);
      line = w;
    } else line = `${line} ${w}`.trim();
  }
  if (line) out.push(line);
  return out;
}

/**
 * One picture: the effect's row on top, the north stars below, each row at its own beats (COMPARE_BEATS) from the
 * same camera, labelled with its name and bar score. The frames of north stars are cached per graph hash and view.
 */
export async function compareSheet(
  renderer: Renderer,
  graph: FxGraph,
  o: {
    texDir: string;
    signal?: AbortSignal | undefined;
    view?: ViewName;
    stars: { name: string; graph: FxGraph; score: number | null }[];
    score: number | null;
    label?: string;
    cacheDir: string;
  },
): Promise<{ sheet: Buffer; view: ViewName; rows: string[] }> {
  if (!renderer.clip) throw new Error('This renderer makes no clips.');
  const view = o.view ?? MAIN_VIEW[lookOf(graph.style_pack)];
  const shoot = async (g: FxGraph) => {
    const times = compareTimes(g);
    const clip = await renderer.clip!(probeGraph(g), { texDir: o.texDir, signal: o.signal, times, view: { camera: 'wide', width: 480, height: 360, settle: 2 }, views: [view] });
    return (await liftExposure(clip.frames)).frames;
  };
  await mkdir(o.cacheDir, { recursive: true });
  const cached = async (g: FxGraph): Promise<Buffer[]> => {
    const key = join(o.cacheDir, `${graphHash(g)}@${view}`);
    const files = COMPARE_BEATS.map((b) => `${key}_${b}.png`);
    if (files.every((f) => existsSync(f))) return Promise.all(files.map((f) => readFile(f)));
    const frames = await shoot(g);
    await Promise.all(frames.map((f, i) => writeFile(files[i]!, f)));
    return frames;
  };
  const rows = [
    { lines: [o.label ?? 'this effect', o.score === null ? '' : `bar ${o.score.toFixed(1)} / 10`], frames: await shoot(graph), hot: true },
    ...(await Promise.all(
      o.stars.map(async (s, i) => ({ lines: [`north star ${i + 1}`, ...wrap(s.name.replace(/__/g, ' '), 24), s.score === null ? '' : `bar ${s.score.toFixed(1)} / 10`], frames: await cached(s.graph), hot: false })),
    )),
  ];
  const head = 22;
  const parts: OverlayOptions[] = COMPARE_BEATS.map((b, c) => ({ input: headLabel(`${view} · ${b}`), left: LABEL_W + c * TILE_W, top: 0 }));
  for (const [r, row] of rows.entries()) {
    const top = head + r * TILE_H;
    parts.push({ input: rowLabel(row.lines.filter(Boolean), row.hot), left: 0, top });
    for (const [c, f] of row.frames.entries()) parts.push({ input: await sharp(f).resize(TILE_W, TILE_H, { fit: 'fill' }).png().toBuffer(), left: LABEL_W + c * TILE_W, top });
  }
  const sheet = await sharp({ create: { width: LABEL_W + TILE_W * COMPARE_BEATS.length, height: head + TILE_H * rows.length, channels: 3, background: '#111' } })
    .composite(parts)
    .jpeg({ quality: 82 })
    .toBuffer();
  return { sheet, view, rows: rows.map((r) => r.lines[0]!) };
}

/** The rubric next to the north stars': per criterion this effect's score and the stars' mean, and the gap. */
export function compareWithStars(mine: BarReport, stars: (BarReport | null)[]) {
  const known = stars.filter((s): s is BarReport => s !== null);
  const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);
  const per = Object.fromEntries(
    CRITERIA.map((c) => {
      const me = mine.criteria.find((k) => k.criterion === c)?.score ?? null;
      const them = mean(known.map((s) => s.criteria.find((k) => k.criterion === c)?.score).filter((x): x is number => typeof x === 'number'));
      return [c, { this: me, northStars: them, gap: me !== null && them !== null ? Math.round((me - them) * 10) / 10 : null }];
    }),
  ) as Record<Criterion, { this: number | null; northStars: number | null; gap: number | null }>;
  const starScore = mean(known.map((s) => s.score));
  return { score: { this: mine.score, northStars: starScore, gap: starScore === null ? null : Math.round((mine.score - starScore) * 10) / 10 }, criteria: per };
}

export const ALL_LOOKS = LOOKS;
