// The owner's picks calibrate the bar (spec 92e). On the rating page's bar pairs the owner compares exemplars of one
// look; those picks (and any other rating-page pick between two exemplars of the same look) do two things here:
// - they rank the exemplars of each look (Bradley-Terry strengths), and the three strongest become that look's north
//   stars once there are enough picks;
// - they refit the rubric's weights per look: how much each criterion's difference between the two explains which one
//   the owner picked, pulled towards the shipped weights so a few picks cannot swing it.
// The result is DATA_DIR/judge/bar.json, which check_bar and finish read. Pure functions: no database here.

import { CRITERIA, DEFAULT_BAR_WEIGHTS, LOOKS, normaliseWeights, type Criterion, type Look } from '../agent/bar';
import type { BarOverride } from '../agent/north-star';

/** A bench key of a bundled exemplar (`sample:exemplars/<style>/<name>.fx.json`) to its name; null for anything else. */
export function exemplarOfKey(key: string | null | undefined): string | null {
  const m = /^sample:exemplars\/[a-z_]+\/([a-z_]+__[a-z_]+)\.fx\.json$/.exec(key ?? '');
  return m ? m[1]! : null;
}

/** A pick between two exemplars: 1 = a better, 0 = b better, 0.5 = equal. */
export type BarPick = { a: string; b: string; outcome: number };

/** Picks a look needs before its north stars follow them, and before its weights are refitted. */
export const NORTH_STAR_PICKS = 20;
export const WEIGHT_PICKS = 15;
/** An exemplar needs this many comparisons to become a north star from picks. */
export const MIN_COMPARISONS = 3;

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/**
 * Bradley-Terry strengths (log scale, mean 0) of the items from the picks, with a small pull to 0 so an item picked
 * once is not infinitely strong. Ties count half a win each way.
 */
export function bradleyTerry(items: string[], picks: BarPick[], o: { iterations?: number; prior?: number } = {}): Map<string, number> {
  const idx = new Map(items.map((n, i) => [n, i]));
  const s = new Float64Array(items.length);
  const prior = o.prior ?? 0.1;
  const rate = 0.5;
  for (let it = 0; it < (o.iterations ?? 400); it++) {
    const g = new Float64Array(items.length);
    for (const p of picks) {
      const i = idx.get(p.a);
      const j = idx.get(p.b);
      if (i === undefined || j === undefined) continue;
      const e = sigmoid(s[i]! - s[j]!);
      g[i]! += p.outcome - e;
      g[j]! -= p.outcome - e;
    }
    for (let k = 0; k < s.length; k++) s[k]! += (rate * (g[k]! - prior * s[k]!)) / Math.max(1, picks.length / items.length);
    const mean = s.reduce((a, b) => a + b, 0) / Math.max(1, s.length);
    for (let k = 0; k < s.length; k++) s[k]! -= mean;
  }
  return new Map(items.map((n, i) => [n, Math.round(s[i]! * 1000) / 1000]));
}

/** How sharply a difference in the weighted rubric predicts a pick (the rubric's criteria are 0 to 1). */
const SHARPNESS = 8;

/** Mean log-likelihood of the picks under the weights. */
function logLik(w: number[], pairs: { a: number[]; b: number[]; outcome: number }[]): number {
  let ll = 0;
  for (const p of pairs) {
    let d = 0;
    for (let c = 0; c < w.length; c++) d += w[c]! * (p.a[c]! - p.b[c]!);
    const q = Math.min(1 - 1e-9, Math.max(1e-9, sigmoid(SHARPNESS * d)));
    ll += p.outcome * Math.log(q) + (1 - p.outcome) * Math.log(1 - q);
  }
  return ll / Math.max(1, pairs.length);
}

/**
 * Refits the weights of one look from picks between effects whose rubric vectors are known (CRITERIA order, 0 to 1):
 * weights stay positive and sum to 1 (a softmax), and a pull towards the starting weights keeps them sensible.
 * Returns the weights and how often they predict the pick before and after (ties left out).
 */
export function fitBarWeights(
  pairs: { a: number[]; b: number[]; outcome: number }[],
  start: Record<Criterion, number>,
  o: { pull?: number; iterations?: number } = {},
): { weights: Record<Criterion, number>; accuracyBefore: number | null; accuracyAfter: number | null } {
  const theta0 = CRITERIA.map((c) => Math.log(Math.max(1e-3, start[c])));
  let theta = [...theta0];
  const pull = o.pull ?? 0.05;
  const weightsOf = (t: number[]) => {
    const m = Math.max(...t);
    const e = t.map((x) => Math.exp(x - m));
    const sum = e.reduce((a, b) => a + b, 0);
    return e.map((x) => x / sum);
  };
  const objective = (t: number[]) => logLik(weightsOf(t), pairs) - pull * t.reduce((a, x, i) => a + (x - theta0[i]!) ** 2, 0);
  const h = 1e-4;
  for (let it = 0; it < (o.iterations ?? 300); it++) {
    const base = objective(theta);
    const grad = theta.map((_, i) => {
      const t = [...theta];
      t[i]! += h;
      return (objective(t) - base) / h;
    });
    theta = theta.map((x, i) => x + 0.5 * grad[i]!);
  }
  const accuracy = (w: number[]) => {
    const decided = pairs.filter((p) => p.outcome !== 0.5);
    if (!decided.length) return null;
    const right = decided.filter((p) => {
      let d = 0;
      for (let c = 0; c < w.length; c++) d += w[c]! * (p.a[c]! - p.b[c]!);
      return (d > 0 ? 1 : 0) === p.outcome;
    }).length;
    return Math.round((right / decided.length) * 1000) / 1000;
  };
  const w = weightsOf(theta);
  return {
    weights: normaliseWeights(Object.fromEntries(CRITERIA.map((c, i) => [c, w[i]!])) as Record<Criterion, number>),
    accuracyBefore: accuracy(weightsOf(theta0)),
    accuracyAfter: accuracy(w),
  };
}

/**
 * The calibration from the owner's picks: per look, the exemplars' strengths, the north stars (once a look has
 * NORTH_STAR_PICKS picks; the curated ones until then) and the refitted weights (once it has WEIGHT_PICKS picks
 * between exemplars whose rubric was measured).
 */
export function calibrateBar(o: {
  picks: BarPick[];
  /** Every exemplar of the three looks: its look and its rubric vector (null when not measured). */
  exemplars: { name: string; look: Look; vector: number[] | null }[];
  /** What a look's north stars are now, with why (kept as the reason for those the picks keep). */
  current: Record<Look, { name: string; why: string }[]>;
  at?: Date;
}): BarOverride & { report: string[] } {
  const lookOfName = new Map(o.exemplars.map((e) => [e.name, e.look]));
  const vector = new Map(o.exemplars.map((e) => [e.name, e.vector]));
  const out: BarOverride & { report: string[] } = { at: (o.at ?? new Date()).toISOString(), picks: {}, weights: {}, northStars: {}, strengths: {}, report: [] };
  for (const look of LOOKS) {
    const picks = o.picks.filter((p) => lookOfName.get(p.a) === look && lookOfName.get(p.b) === look && p.a !== p.b);
    out.picks[look] = picks.length;
    if (!picks.length) {
      out.report.push(`${look}: no picks yet; curated north stars and shipped weights.`);
      continue;
    }
    const items = o.exemplars.filter((e) => e.look === look).map((e) => e.name);
    const strength = bradleyTerry(items, picks);
    const comparisons = new Map(items.map((n) => [n, picks.filter((p) => p.a === n || p.b === n).length]));
    const ranked = items
      .map((name) => ({ name, strength: strength.get(name) ?? 0, comparisons: comparisons.get(name) ?? 0 }))
      .sort((a, b) => b.strength - a.strength);
    out.strengths![look] = ranked.filter((r) => r.comparisons > 0);
    if (picks.length >= NORTH_STAR_PICKS) {
      const top = ranked.filter((r) => r.comparisons >= MIN_COMPARISONS).slice(0, 3);
      if (top.length === 3) {
        out.northStars![look] = top.map((r) => ({
          name: r.name,
          why: o.current[look].find((c) => c.name === r.name)?.why ?? `Chosen by the owner's picks (strength ${r.strength.toFixed(2)} over ${r.comparisons} comparisons).`,
        }));
      }
    }
    const pairs = picks
      .map((p) => ({ a: vector.get(p.a), b: vector.get(p.b), outcome: p.outcome }))
      .filter((p): p is { a: number[]; b: number[]; outcome: number } => Array.isArray(p.a) && Array.isArray(p.b));
    if (pairs.length >= WEIGHT_PICKS) {
      const fit = fitBarWeights(pairs, DEFAULT_BAR_WEIGHTS[look]);
      out.weights![look] = fit.weights;
      out.report.push(
        `${look}: ${picks.length} picks; weights refitted on ${pairs.length} (the rubric agrees with ${fit.accuracyBefore === null ? 'n/a' : `${Math.round(fit.accuracyBefore * 100)} %`} of them before, ${fit.accuracyAfter === null ? 'n/a' : `${Math.round(fit.accuracyAfter * 100)} %`} after)` +
          `${out.northStars![look] ? `; north stars ${out.northStars![look]!.map((n) => n.name).join(', ')}` : `; north stars stay curated until ${NORTH_STAR_PICKS} picks`}.`,
      );
    } else {
      out.report.push(
        `${look}: ${picks.length} picks; weights refit from ${WEIGHT_PICKS} measured ones (${pairs.length} so far)` +
          `${out.northStars![look] ? `; north stars ${out.northStars![look]!.map((n) => n.name).join(', ')}` : `; north stars stay curated until ${NORTH_STAR_PICKS} picks`}.`,
      );
    }
  }
  return out;
}
