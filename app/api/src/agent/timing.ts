// Timing facts of an effect in motion (plan workstream F): what a clip shows over time, measured against the same
// stage without the effect, so the agent can judge anticipation, the impact frame, the hold and the fade, which a strip
// of stills hides. The facts are checked against the move's events and against the nearest hero exemplar, whose facts
// ship in effects/exemplars/clips/timing.json (npm run exemplar-timing).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import type { FxGraph } from '@fx/shared';
import { CLIP_FPS, clipStrip, clipTimes, liftExposure, liftViews, STRIP_VIEW, viewGrid, type ClipView, type Renderer, type ViewName } from './render';

/** The probe clip: every frame at 30 fps, small, from the same camera as the strip; the effect and the bare stage. */
export const PROBE_VIEW: ClipView = { camera: 'three_quarter', width: 320, height: 240, settle: 1 };
/** A pixel takes part in the effect when it differs from the bare stage by more than this (0 to 255, mean of RGB). */
export const PIXEL_DIFF = 20;
/** A frame where the effect changes more of the screen than this is a full-screen flash. */
export const FLASH_COVERAGE = 0.6;
/** At most this many frames in a row over FLASH_COVERAGE are a flash; more are a body that fills the frame. */
export const FLASH_FRAMES = 3;
/** A jump of this share of the peak between two frames is a beat. */
export const BEAT = 1 / 6;
/** Within this many seconds of an event, a measured moment counts as on it (two frames). */
export const ON_EVENT_S = 2 / CLIP_FPS + 0.005;

/** One frame's numbers, each 0 to 1. */
export type FrameStat = {
  /** How much the picture differs from the bare stage, over the whole screen. The effect's presence. */
  energy: number;
  /** Share of the screen the effect changes. */
  coverage: number;
  /** Light the effect adds to the screen (mean brightness above the bare stage). */
  light: number;
  /** Share of the screen burnt out to white. */
  white: number;
};

export type FadeShape = 'ease_out' | 'linear' | 'late_drop' | 'none';

export type TimingFacts = {
  /** Seconds between two measured frames. */
  step: number;
  /** The effect's length and impact as the graph says. */
  length: number;
  impact: number | null;
  /** Nothing measurable on screen. */
  empty: boolean;
  /** When the effect first shows (5 % of its peak), in seconds. */
  onset: number | null;
  /**
   * The hit: the biggest jump within two frames of impact, else the biggest jump of all when it is a quarter of the peak
   * or more. null when it only swells.
   */
  impactFrame: number | null;
  /** Up to five jumps of a sixth of the peak or more, in time order: the beats (rise in shares of the peak). */
  beats: { t: number; rise: number }[];
  /** Frames from the hit until the body stands at 60 % of its peak (1 to 3 is a hit, more is a swell). */
  riseFrames: number | null;
  anticipation: { present: boolean; from: number | null; seconds: number; level: number };
  /** The moment of most effect on screen. */
  peak: { t: number; coverage: number; light: number; white: number };
  /** Seconds from the hit (or the onset) until the effect falls under half its peak. */
  holdS: number;
  /** Seconds from there until it falls under a tenth of its peak. */
  fadeS: number;
  /**
   * From the end of the peak down to a tenth: ease_out is at half within the first 45 % of that time (a fast drop, then
   * a soft tail; an even fade is at half after 56 %), late_drop only after 65 % (it lingers, then vanishes).
   */
  fadeShape: FadeShape;
  /** The last moment with something on screen (3 % of the peak), at most the length (the stage holds the last frame after it). */
  endsAt: number | null;
  /** Share of the peak still on screen at the effect's last frame: above 0.15 it pops off instead of fading. */
  atEnd: number;
  /**
   * Frames where the effect covers more than 60 % of the screen: in runs of at most three (full-screen flashes; peak,
   * hold and fade leave them out) and in longer runs (a body that fills the frame). Frames with more than 12 % of the
   * screen burnt to white.
   */
  flashFrames: number;
  floodFrames: number;
  burnFrames: number;
};

/** The facts' curves, every second frame (15 per second), in percent: for the agent to read the shape over time. */
export type TimingCurve = { step: number; energy: number[]; coverage: number[]; light: number[] };

export type CheckVerdict = 'ok' | 'warn' | 'fail' | 'info';
export type TimingCheck = { check: string; verdict: CheckVerdict; say: string };

/** What the facts are checked against: the graph, the move's events (effect time) and the nearest exemplar's facts. */
export type TimingContext = {
  graph: FxGraph;
  events?: Record<string, number> | undefined;
  phases?: { name: string; start: number; end: number }[] | undefined;
  exemplar?: { name: string; facts: TimingFacts } | null | undefined;
};

export type TimingReport = {
  facts: TimingFacts;
  curve: TimingCurve;
  checks: TimingCheck[];
  exemplar: string | null;
  /** One line: how many checks failed or warn. */
  verdict: string;
};

const round = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
const pct = (v: number) => Math.round(v * 100);

/** Per-frame numbers of a clip against the bare stage, frame by frame (same times, same camera). */
export async function frameStats(frames: Buffer[], baseline: Buffer[]): Promise<FrameStat[]> {
  if (frames.length !== baseline.length) throw new Error('The clip and the bare stage need the same frames.');
  const meta = frames[0] ? await sharp(frames[0]).metadata() : { width: 0, height: 0 };
  const w = Math.min(meta.width ?? 0, 320);
  const h = Math.round((w * (meta.height ?? 0)) / Math.max(1, meta.width ?? 1));
  const raw = (b: Buffer) => sharp(b).resize(w, h, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  return Promise.all(
    frames.map(async (f, k) => {
      const [a, b] = await Promise.all([raw(f), raw(baseline[k]!)]);
      const px = w * h;
      let diff = 0;
      let covered = 0;
      let light = 0;
      let white = 0;
      for (let i = 0; i < px; i++) {
        const r = a[i * 3]!;
        const g = a[i * 3 + 1]!;
        const bl = a[i * 3 + 2]!;
        const d = (Math.abs(r - b[i * 3]!) + Math.abs(g - b[i * 3 + 1]!) + Math.abs(bl - b[i * 3 + 2]!)) / 3;
        diff += d;
        if (d > PIXEL_DIFF) covered += 1;
        const la = 0.2126 * r + 0.7152 * g + 0.0722 * bl;
        const lb = 0.2126 * b[i * 3]! + 0.7152 * b[i * 3 + 1]! + 0.0722 * b[i * 3 + 2]!;
        if (la > lb) light += la - lb;
        if (la >= 250) white += 1;
      }
      return { energy: diff / px / 255, coverage: covered / px, light: light / px / 255, white: white / px };
    }),
  );
}

/** The timing facts of a clip from its per-frame numbers (times in seconds, one per frame, evenly spaced). */
export function timingFacts(stats: FrameStat[], times: number[], graph: Pick<FxGraph, 'length' | 'impact'>): TimingFacts {
  const length = typeof graph.length === 'number' && graph.length > 0 ? graph.length : 1;
  const impact = typeof graph.impact === 'number' ? graph.impact : null;
  const step = times.length > 1 ? times[1]! - times[0]! : 1 / CLIP_FPS;
  const raw = stats.map((s) => s.energy);
  // full-screen flashes (a frame or two of colour pop over the whole screen) are the hit, not the body: the body's
  // curve takes the larger neighbour there, so peak, hold, fade and coverage describe what stays
  // (a run of at most FLASH_FRAMES; a longer run is a big body, and stays)
  const over = stats.map((s) => s.coverage > FLASH_COVERAGE);
  const flash = over.map(() => false);
  for (let k = 0; k < over.length; ) {
    let j = k;
    while (j < over.length && over[j]) j += 1;
    if (j > k && j - k <= FLASH_FRAMES) for (let i = k; i < j; i++) flash[i] = true;
    k = j > k ? j : k + 1;
  }
  const e = raw.map((v, k) => {
    if (!flash[k] || flash.every(Boolean)) return v;
    let a = k - 1;
    while (a >= 0 && flash[a]) a -= 1;
    let b = k + 1;
    while (b < raw.length && flash[b]) b += 1;
    return Math.min(v, Math.max(a >= 0 ? raw[a]! : 0, b < raw.length ? raw[b]! : 0));
  });
  const peakE = Math.max(0, ...e);
  // the peak's frame: a frame of the body where one ties with a flash
  const pkBody = e.findIndex((v, k) => v === peakE && !flash[k]);
  const pk = pkBody >= 0 ? pkBody : e.indexOf(peakE);
  const none: TimingFacts = {
    step: round(step),
    length,
    impact,
    empty: true,
    onset: null,
    impactFrame: null,
    beats: [],
    riseFrames: null,
    anticipation: { present: false, from: null, seconds: 0, level: 0 },
    peak: { t: 0, coverage: 0, light: 0, white: 0 },
    holdS: 0,
    fadeS: 0,
    fadeShape: 'none',
    endsAt: null,
    atEnd: 0,
    flashFrames: 0,
    floodFrames: 0,
    burnFrames: 0,
  };
  if (peakE < 0.002 || pk < 0) return none;
  const at = (k: number) => e[k]! / peakE;
  const onsetK = e.findIndex((_, k) => at(k) >= 0.05);
  // the beats: frames where the picture jumps (flashes included) by a sixth of the body's peak or more
  const jumps = raw.map((v, k) => (k === 0 ? 0 : v - raw[k - 1]!));
  const beatKs = jumps.map((d, k) => [d, k] as const).filter(([d]) => d >= BEAT * peakE);
  const beats = [...beatKs]
    .sort((x, y) => y[0] - x[0])
    .slice(0, 5)
    .sort((x, y) => x[1] - y[1])
    .map(([d, k]) => ({ t: round(times[k]!), rise: round(Math.min(d / peakE, 9), 2) }));
  // the hit: the beat on the impact (within two frames) when there is one, else the biggest jump if it is a real one
  const near = impact !== null ? beatKs.filter(([, k]) => Math.abs(times[k]! - impact) <= ON_EVENT_S + step / 2) : [];
  const biggest = beatKs.reduce<readonly [number, number] | null>((m, x) => (!m || x[0] > m[0] ? x : m), null);
  const hitK = near.length ? near.reduce((m, x) => (x[0] > m[0] ? x : m))[1] : biggest && biggest[0] >= 0.25 * peakE ? biggest[1] : null;
  // frames from the hit until the body stands at 60 % of its peak (a hit is there at once; a swell takes its time)
  let riseFrames: number | null = null;
  if (hitK !== null) {
    const up = e.findIndex((_, k) => k >= hitK && at(k) >= 0.6);
    riseFrames = up >= 0 ? up - hitK + 1 : null;
  }
  // anticipation: something on screen for at least 0.1 s before the hit (a frame before it, so the hit's own build
  // does not count)
  const preEnd = (hitK ?? pk) - 1;
  let antFrom: number | null = null;
  let antLevel = 0;
  for (let k = 0; k < preEnd; k++) {
    if (at(k) >= 0.05 && antFrom === null) antFrom = k;
    antLevel = Math.max(antLevel, at(k));
  }
  const antSeconds = antFrom !== null ? (preEnd - antFrom) * step : 0;
  const anticipation = {
    present: antFrom !== null && antSeconds >= 0.1 && antLevel >= 0.06,
    from: antFrom !== null ? round(times[antFrom]!) : null,
    seconds: round(antSeconds),
    level: round(Math.min(antLevel, 1), 2),
  };
  // hold and fade, after the peak
  let holdEnd = e.findIndex((_, k) => k > pk && at(k) < 0.5);
  if (holdEnd < 0) holdEnd = e.length - 1;
  let fadeEnd = e.findIndex((_, k) => k > holdEnd && at(k) < 0.1);
  if (fadeEnd < 0) fadeEnd = e.length - 1;
  const from = hitK !== null && hitK <= pk ? hitK : onsetK >= 0 ? onsetK : pk;
  const holdS = Math.max(0, times[holdEnd]! - times[from]!);
  const fadeS = Math.max(0, times[fadeEnd]! - times[holdEnd]!);
  // the shape of the decay, from the end of the plateau at the peak down to a tenth: how soon it is down to half
  let top = pk;
  while (top + 1 < e.length && at(top + 1) >= 0.9) top += 1;
  let fadeShape: FadeShape = 'none';
  if (fadeEnd > top && holdEnd >= top) {
    // gone within two frames of leaving its peak: it vanishes at once
    const share = fadeEnd - top <= 2 ? 1 : (holdEnd - top) / (fadeEnd - top);
    fadeShape = share < 0.45 ? 'ease_out' : share <= 0.65 ? 'linear' : 'late_drop';
  }
  let lastK = -1;
  for (let k = e.length - 1; k >= 0; k--) {
    if (at(k) >= 0.03) {
      lastK = k;
      break;
    }
  }
  // the effect's own last frame (the clip runs a tail past it)
  let endK = 0;
  for (let k = 0; k < times.length; k++) if (times[k]! <= length + 1e-6) endK = k;
  return {
    step: round(step),
    length,
    impact,
    empty: false,
    onset: onsetK >= 0 ? round(times[onsetK]!) : null,
    impactFrame: hitK !== null ? round(times[hitK]!) : null,
    beats,
    riseFrames,
    anticipation,
    peak: { t: round(times[pk]!), coverage: round(stats[pk]!.coverage), light: round(stats[pk]!.light), white: round(stats[pk]!.white) },
    holdS: round(holdS),
    fadeS: round(fadeS),
    fadeShape,
    endsAt: lastK >= 0 ? round(Math.min(times[lastK]! + step, length)) : null,
    atEnd: round(at(endK), 2),
    flashFrames: flash.filter(Boolean).length,
    floodFrames: over.filter((o, k) => o && !flash[k]).length,
    burnFrames: stats.filter((s) => s.white > 0.12).length,
  };
}

/** Every second frame of the curves, in percent of the screen (energy: percent of its peak). */
export function timingCurve(stats: FrameStat[], step: number): TimingCurve {
  const peak = Math.max(1e-9, ...stats.map((s) => s.energy));
  const every = stats.filter((_, k) => k % 2 === 0);
  return {
    step: round(step * 2),
    energy: every.map((s) => pct(s.energy / peak)),
    coverage: every.map((s) => pct(s.coverage)),
    light: every.map((s) => pct(s.light)),
  };
}

const s2 = (v: number) => `${v.toFixed(2)} s`;
const ratioOk = (v: number, ref: number, lo = 0.5, hi = 2) => ref <= 0.02 || (v >= ref * lo && v <= ref * hi);

/** A hit this close to impact (seconds) that still misses it is mistimed (fail); farther away it is another beat (warn). */
const NEAR_MISS_S = 0.25;

/** Roles whose effect lands a hit at impact (others swell or hang: auras, clouds, buffs). */
export const HIT_ROLES = new Set(['strike', 'shot', 'hit', 'area', 'block']);

const numOf = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * A shower: many pieces that land one after another (rain, a volley of arrows, meteors), so it has no single hit
 * frame (spec 93d). A falling layer that other layers spawn from, with several pieces spread in time or space, or
 * three or more projectiles whose starts are spread over 0.2 s or more.
 */
export function isShower(graph: FxGraph): boolean {
  const layers = graph.layers as Record<string, unknown>[];
  const sources = new Set(layers.map((l) => l.spawn_from).filter((x): x is string => typeof x === 'string' && x !== ''));
  const spreadSource = layers.some(
    (l) => typeof l.id === 'string' && sources.has(l.id) && numOf(l.count) >= 4 && (numOf(l.delay_jitter) >= 0.1 || numOf(l.emit_time) >= 0.2 || numOf(l.origin_radius) >= 1),
  );
  const shots = layers.filter((l) => l.type === 'projectile').map((l) => numOf(l.start));
  return spreadSource || (shots.length >= 3 && Math.max(...shots) - Math.min(...shots) >= 0.2);
}

/**
 * The critic's checks of the facts: against the graph's impact and the move's events (fail when the hit misses them),
 * against the playbook's timing rules, and against the nearest exemplar's facts (warn when far from it).
 */
export function checkTiming(f: TimingFacts, ctx: TimingContext): TimingCheck[] {
  const out: TimingCheck[] = [];
  const add = (check: string, verdict: CheckVerdict, say: string) => out.push({ check, verdict, say });
  if (f.empty) {
    add('visible', 'fail', 'Nothing of the effect shows on the stage camera: check anchors, sizes, alpha and start times.');
    return out;
  }
  const role = ctx.graph.role ?? '';
  const ev = ctx.events ?? {};
  const eventName = ev.contact !== undefined ? 'contact' : ev.release !== undefined ? 'release' : null;
  const eventT = eventName ? ev[eventName]! : null;
  const want = f.impact ?? eventT;
  const hits = HIT_ROLES.has(role) || (role === '' && f.impactFrame !== null);
  const shower = isShower(ctx.graph);

  const ex = ctx.exemplar ?? null;
  const x = ex?.facts ?? null;
  // the hit on the beat: on impact, or as far from it as in the exemplar (a dash bursts at its start, a shield forms
  // before the blow)
  if (f.impactFrame !== null && want !== null) {
    const off = f.impactFrame - want;
    const exOff = x && x.impactFrame !== null && x.impact !== null ? x.impactFrame - x.impact : null;
    const what = eventName && f.impact !== null && Math.abs(f.impact - eventT!) > ON_EVENT_S ? ` (and the move's ${eventName} is at ${s2(eventT!)}, ${s2(Math.abs(f.impact - eventT!))} from impact)` : eventName ? ` (the move's ${eventName})` : '';
    const frames = Math.round(Math.abs(off) * CLIP_FPS);
    if (Math.abs(off) <= ON_EVENT_S) {
      add('impact_frame', 'ok', `The hit lands at ${s2(f.impactFrame)}, on impact ${s2(want)}${what}.`);
    } else if (exOff !== null && Math.abs(off - exOff) <= ON_EVENT_S) {
      add('impact_frame', 'ok', `The biggest beat is at ${s2(f.impactFrame)}, ${frames} frames ${off > 0 ? 'after' : 'before'} impact, as in the exemplar ${ex!.name}.`);
    } else {
      add(
        'impact_frame',
        hits && !shower && Math.abs(off) <= NEAR_MISS_S ? 'fail' : shower ? 'info' : 'warn',
        shower
          ? `A shower lands piece by piece: its biggest beat is at ${s2(f.impactFrame)}, ${frames} frames ${off > 0 ? 'after' : 'before'} impact ${s2(want)}. Put impact on the first landing and let the rest follow.`
          : `The hit lands at ${s2(f.impactFrame)}, ${frames} frames ${off > 0 ? 'late' : 'early'} for impact ${s2(want)}${what}. Start the impact layers at the event (start_at) or move impact.`,
      );
    }
  } else if (f.impactFrame === null && hits) {
    const swells = x !== null && x.impactFrame === null;
    add('impact_frame', swells ? 'info' : 'warn', swells ? `Swells to its peak at ${s2(f.peak.t)} without a hit, as the exemplar ${ex!.name} does.` : `No clear hit: the effect swells to its peak at ${s2(f.peak.t)} without a jump. A ${role || 'hit'} needs its flash and burst on the impact frame.`);
  }
  if (f.riseFrames !== null && hits) {
    const slowOk = x?.riseFrames != null && f.riseFrames <= x.riseFrames + 1;
    add(
      'rise',
      f.riseFrames <= 3 || slowOk ? 'ok' : 'warn',
      f.riseFrames <= 3 || slowOk ? `Stands at full strength ${f.riseFrames} frame${f.riseFrames === 1 ? '' : 's'} after the hit.` : `Takes ${f.riseFrames} frames from the hit to full strength; a hit is there in 1 to 3 (flash full size on the first frame).`,
    );
  }

  // the end
  // an effect of a place (a torch, a campfire: no performer and no target) is a loop: it is meant to hold to the end
  const st = (ctx.graph.stage ?? {}) as { performer?: { character?: string }; target?: { character?: string } };
  const place = (st.performer?.character ?? 'none') === 'none' && (st.target?.character ?? 'none') === 'none' && !!ctx.graph.stage;
  if (f.atEnd > 0.15 && place) {
    add('pops_off', 'info', `An effect of a place: ${pct(f.atEnd)} % of the peak holds to the last frame, so it loops.`);
  } else if (f.atEnd > 0.15) {
    add('pops_off', 'fail', `${pct(f.atEnd)} % of the peak is still on screen at the last frame (${s2(f.length)}): it pops off. Let the layers end before the length (start plus life), or lengthen the effect.`);
  }
  if (f.fadeShape === 'late_drop') {
    const same = x?.fadeShape === 'late_drop';
    add('fade_shape', same ? 'ok' : 'warn', same ? `Holds, then drops at once, as the exemplar ${ex!.name} does.` : `It lingers near full strength, then drops at once (under half only ${s2(f.holdS)} after the hit, gone ${s2(f.fadeS)} later). Fade fast first and leave a soft tail (alpha and size curves that ease out).`);
  } else if (f.fadeShape !== 'none') {
    add('fade_shape', 'ok', `Fades ${f.fadeShape === 'ease_out' ? 'fast, then a soft tail' : 'evenly'} over ${s2(f.fadeS)}.`);
  }
  if (!x && f.peak.coverage > 0.85) add('coverage', 'warn', `At its peak the effect changes ${pct(f.peak.coverage)} % of the screen: it fills the frame. Scale it down, or stop rings earlier.`);
  if (f.burnFrames > Math.max(4, (x?.burnFrames ?? 0) + 2)) add('burn', 'warn', `More than 12 % of the screen burns out to white for ${f.burnFrames} frames: too many additive layers at once. White only in the first 100 ms.`);

  // the move's anticipation
  const antPhase = (ctx.phases ?? ctx.graph.phases ?? []).find((p) => p.name === 'anticipation' && p.end - p.start >= 0.2);
  if (f.anticipation.present) {
    add('anticipation', 'ok', `Anticipation from ${s2(f.anticipation.from ?? 0)}, ${s2(f.anticipation.seconds)} before the hit, at ${pct(f.anticipation.level)} % of the peak.`);
  } else if (ex?.facts.anticipation.present || antPhase) {
    const exHas = ex?.facts.anticipation.present ?? false;
    add(
      'anticipation',
      exHas ? 'warn' : 'info',
      `Nothing builds before the hit${antPhase ? ` while the move winds up from ${s2(antPhase.start)} to ${s2(antPhase.end)}` : ''}${exHas ? `; the exemplar ${ex!.name} builds for ${s2(ex!.facts.anticipation.seconds)}` : ''}. A trail or a gather on the weapon or hand from windup carries it.`,
    );
  }

  // the nearest exemplar
  if (ex && x) {
    const far = (name: string, what: string, v: number, ref: number, unit: (n: number) => string, advice: string) =>
      add(name, ratioOk(v, ref) ? 'ok' : 'warn', `${what} ${unit(v)}, the exemplar ${ex.name} ${unit(ref)}.${ratioOk(v, ref) ? '' : ` ${advice}`}`);
    far('vs_exemplar_hold', 'Hold', f.holdS, x.holdS, s2, f.holdS < x.holdS ? 'The body is gone too soon: longer lives or a later body layer.' : 'It hangs at full strength too long: shorter lives on the body.');
    far('vs_exemplar_fade', 'Fade', f.fadeS, x.fadeS, s2, f.fadeS < x.fadeS ? 'It vanishes abruptly: longer tails (smoke, embers, a stain).' : 'The tail drags: shorter smoke and stains.');
    far('vs_exemplar_coverage', 'At its peak it covers', f.peak.coverage, x.peak.coverage, (n) => `${pct(n)} % of the screen`, f.peak.coverage < x.peak.coverage ? 'It reads small: scale up the body or the ring.' : 'It floods the frame: scale down, or stop rings earlier.');
    if (x.anticipation.present && f.anticipation.present) add('vs_exemplar_anticipation', 'ok', `Both build up before the hit (${s2(f.anticipation.seconds)} here, ${s2(x.anticipation.seconds)} in the exemplar).`);
  }
  return out;
}

export function verdictLine(checks: TimingCheck[]): string {
  const fails = checks.filter((c) => c.verdict === 'fail').length;
  const warns = checks.filter((c) => c.verdict === 'warn').length;
  if (!fails && !warns) return 'Timing checks pass.';
  return `${fails} failing and ${warns} warning timing check${fails + warns === 1 ? '' : 's'}: ${checks
    .filter((c) => c.verdict === 'fail' || c.verdict === 'warn')
    .map((c) => c.check)
    .join(', ')}.`;
}

/** The graph a probe shoots: screen shake left out (it moves the camera, so every pixel would count as the effect). */
export function probeGraph(graph: FxGraph): FxGraph {
  return { ...graph, layers: graph.layers.filter((l) => l.type !== 'shake') };
}

/** The screen shake as the graph sets it (the probe leaves it out of the pictures): start and length per shake layer. */
export function shakeOf(graph: FxGraph): { start: number; life: number }[] {
  return graph.layers
    .filter((l) => l.type === 'shake')
    .map((l) => ({ start: typeof l.start === 'number' ? l.start : 0, life: typeof l.life === 'number' ? l.life : 0.3 }));
}

/** Renders the probe (every frame, small, the effect and the bare stage) and measures it. Needs renderer.clip. */
export async function measureMotion(
  renderer: Renderer,
  graph: FxGraph,
  o: { texDir: string; signal?: AbortSignal | undefined; view?: ClipView | undefined },
): Promise<{ facts: TimingFacts; curve: TimingCurve }> {
  if (!renderer.clip) throw new Error('This renderer makes no clips.');
  const length = typeof graph.length === 'number' && graph.length > 0 ? graph.length : 1;
  const times = clipTimes(length);
  const shot = await renderer.clip(probeGraph(graph), { texDir: o.texDir, signal: o.signal, times, view: o.view ?? PROBE_VIEW, baseline: true });
  if (!shot.baseline) throw new Error('The renderer did not shoot the bare stage.');
  const stats = await frameStats(shot.frames, shot.baseline);
  const facts = timingFacts(stats, shot.times, graph);
  return { facts, curve: timingCurve(stats, facts.step) };
}

/** effects/exemplars/clips/timing.json: per exemplar the hash of the graph it was measured on and its facts. */
export type ExemplarTimings = Record<string, { hash: string; facts: TimingFacts }>;

export function readExemplarTimings(dir: string): ExemplarTimings {
  const file = join(dir, 'timing.json');
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as ExemplarTimings;
  } catch {
    return {};
  }
}

/** The whole report: facts, curve, checks, and a one-line verdict. */
export function timingReport(m: { facts: TimingFacts; curve: TimingCurve }, ctx: TimingContext): TimingReport {
  const checks = checkTiming(m.facts, ctx);
  return { facts: m.facts, curve: m.curve, checks, exemplar: ctx.exemplar?.name ?? null, verdict: verdictLine(checks) };
}

/** What lookAtMotion shows: the report, and the strip (exposure lifted on a dark set) with its times. */
export type MotionLook = {
  report: TimingReport;
  /** The strip, or with `strip.views` the labelled grid: one row per view. */
  strip: Buffer | null;
  times: number[];
  gamma: number | null;
  shake: { start: number; life: number }[];
  /** With `strip.views`: the views of the grid's rows, in order, and each one's exposure lift. */
  views?: { view: ViewName; gamma: number | null }[];
};

/**
 * The critic's eyes: the probe (timing facts and checks) and, with `strip`, the strip of larger frames from the same
 * camera, rendered side by side. Both leave the screen shake out (listed in `shake` from the graph instead).
 */
export async function lookAtMotion(
  renderer: Renderer,
  graph: FxGraph,
  o: {
    texDir: string;
    signal?: AbortSignal | undefined;
    context: Omit<TimingContext, 'graph'>;
    strip?: { times: number[]; view?: ClipView | undefined; views?: readonly ViewName[] | undefined } | null | undefined;
  },
): Promise<MotionLook> {
  if (!renderer.clip) throw new Error('This renderer makes no clips.');
  const shown = probeGraph(graph);
  const [measured, clip] = await Promise.all([
    measureMotion(renderer, graph, { texDir: o.texDir, signal: o.signal }),
    o.strip
      ? renderer.clip(shown, { texDir: o.texDir, signal: o.signal, times: o.strip.times, view: o.strip.view ?? STRIP_VIEW, ...(o.strip.views?.length ? { views: o.strip.views } : {}) })
      : Promise.resolve(null),
  ]);
  const report = timingReport(measured, { ...o.context, graph });
  if (!clip) return { report, strip: null, times: [], gamma: null, shake: shakeOf(graph) };
  if (clip.views?.length) {
    const rows = await liftViews(clip.views);
    return {
      report,
      strip: await viewGrid(rows, clip.times),
      times: clip.times,
      gamma: rows[0]!.gamma,
      shake: shakeOf(graph),
      views: rows.map((r) => ({ view: r.view, gamma: r.gamma })),
    };
  }
  const lifted = await liftExposure(clip.frames);
  return { report, strip: await clipStrip(lifted.frames, clip.times, 4, 480), times: clip.times, gamma: lifted.gamma, shake: shakeOf(graph) };
}
