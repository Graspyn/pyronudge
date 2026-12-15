// What the aggregator learns from contributions (spec 94c), as pure functions: recipe and layer statistics of kept vs.
// undone effects, and lessons from repeated fixes (the same bar part failing before and passing after the same
// change). Deterministic: the same items give the same numbers and the same sentences, in any order.

import { keepRate, type KnowledgeLesson, type KnowledgeStats, type Recipe } from '@fx/shared';
import type { FxGraph } from '@fx/shared';
import { CRITERION_LABELS, LOOK_TEXT, lookOf, scoreBar, type Criterion, type Look } from '../agent/bar';

type Layer = Record<string, unknown> & { type?: unknown };
const layersOf = (g: unknown): Layer[] => (g && typeof g === 'object' && Array.isArray((g as { layers?: unknown }).layers) ? ((g as { layers: Layer[] }).layers) : []);
const typeOf = (l: Layer) => (typeof l.type === 'string' ? l.type : '?');
const texOf = (l: Layer): string | null =>
  typeof l.texture === 'string' ? l.texture : Array.isArray(l.textures) && typeof l.textures[0] === 'string' ? (l.textures[0] as string) : null;

/** Whether a graph holds a recipe's layers: each recipe layer has its own graph layer of its type (and texture). */
export function recipeIn(graph: unknown, recipe: Pick<Recipe, 'layers'>): boolean {
  const pool = layersOf(graph).map((l) => ({ type: typeOf(l), tex: texOf(l), used: false }));
  for (const rl of recipe.layers as Layer[]) {
    const t = typeOf(rl);
    const tex = texOf(rl);
    const hit = pool.find((p) => !p.used && p.type === t && (tex === null || p.tex === tex));
    if (!hit) return false;
    hit.used = true;
  }
  return recipe.layers.length > 0;
}

/** Parameters that say nothing about how an effect looks (ids, wiring) and are left out of the statistics. */
const SKIP_PARAMS = new Set(['type', 'anchor', 'start_at', 'id', 'name', 'bone', 'target']);

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2) * 1000) / 1000;
};

/** One effect for the statistics: its graph and whether people kept it. Duplicates (same hash) count once. */
export type StatEffect = { hash: string; graph: unknown; kept: boolean; install: string };

export function buildStats(items: StatEffect[], recipes: Pick<Recipe, 'name' | 'layers'>[], at: Date): KnowledgeStats {
  // one vote per graph: kept wins over undone when the same graph was both (kept by someone is what matters)
  const byHash = new Map<string, StatEffect>();
  for (const e of [...items].sort((a, b) => a.hash.localeCompare(b.hash) || Number(b.kept) - Number(a.kept))) if (!byHash.has(e.hash)) byHash.set(e.hash, e);
  const effects = [...byHash.values()];
  const tally = () => ({ kept: 0, undone: 0 });
  const recipeCounts = new Map<string, { kept: number; undone: number }>();
  const looks = new Map<string, { layers: Map<string, { kept: number; undone: number }>; params: Map<string, { kept: number; undone: number; values: number[] }> }>();
  for (const e of effects) {
    const look = lookOf((e.graph as { style_pack?: unknown }).style_pack);
    let L = looks.get(look);
    if (!L) looks.set(look, (L = { layers: new Map(), params: new Map() }));
    const key = e.kept ? 'kept' : 'undone';
    const types = new Set<string>();
    const params = new Map<string, number[]>();
    for (const l of layersOf(e.graph)) {
      const t = typeOf(l);
      types.add(t);
      for (const [k, v] of Object.entries(l)) {
        if (SKIP_PARAMS.has(k)) continue;
        const p = `${t}.${k}`;
        if (!params.has(p)) params.set(p, []);
        if (typeof v === 'number' && Number.isFinite(v)) params.get(p)!.push(v);
      }
    }
    for (const t of types) {
      const c = L.layers.get(t) ?? tally();
      c[key] += 1;
      L.layers.set(t, c);
    }
    for (const [p, values] of params) {
      const c = L.params.get(p) ?? { ...tally(), values: [] };
      c[key] += 1;
      if (e.kept) c.values.push(...values);
      L.params.set(p, c);
    }
    for (const r of recipes) {
      if (!recipeIn(e.graph, r)) continue;
      const c = recipeCounts.get(r.name) ?? tally();
      c[key] += 1;
      recipeCounts.set(r.name, c);
    }
  }
  const sorted = <T>(m: Map<string, T>) => [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  return {
    format: 'fx-knowledge-stats',
    version: 1,
    createdAt: at.toISOString(),
    effects: { kept: effects.filter((e) => e.kept).length, undone: effects.filter((e) => !e.kept).length, installs: new Set(items.map((e) => e.install)).size },
    recipes: Object.fromEntries(sorted(recipeCounts).map(([n, c]) => [n, { ...c, rate: keepRate(c.kept, c.undone) }])),
    looks: Object.fromEntries(
      sorted(looks).map(([look, L]) => [
        look,
        {
          layers: Object.fromEntries(sorted(L.layers).map(([t, c]) => [t, { ...c, rate: keepRate(c.kept, c.undone) }])),
          params: Object.fromEntries(sorted(L.params).map(([p, c]) => [p, { kept: c.kept, undone: c.undone, rate: keepRate(c.kept, c.undone), keptMedian: median(c.values) }])),
        },
      ]),
    ),
  };
}

export const emptyStats = (at = new Date(0)): KnowledgeStats => buildStats([], [], at);

// ------------------------------------------------------------------------------------------------ lessons

/** The change from one graph to another as atomic steps: `+layer smoke`, `-layer sprite`, `flare.streak down`. */
export function graphChanges(before: unknown, after: unknown): string[] {
  const out = new Set<string>();
  const group = (g: unknown) => {
    const m = new Map<string, Layer[]>();
    for (const l of layersOf(g)) m.set(typeOf(l), [...(m.get(typeOf(l)) ?? []), l]);
    return m;
  };
  const a = group(before);
  const b = group(after);
  for (const t of new Set([...a.keys(), ...b.keys()])) {
    const la = a.get(t) ?? [];
    const lb = b.get(t) ?? [];
    if (lb.length > la.length) out.add(`+layer ${t}`);
    if (lb.length < la.length) out.add(`-layer ${t}`);
    for (let i = 0; i < Math.min(la.length, lb.length); i++) {
      const x = la[i]!;
      const y = lb[i]!;
      for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
        if (SKIP_PARAMS.has(k)) continue;
        const vx = x[k];
        const vy = y[k];
        if (vx === undefined && vy !== undefined) out.add(`${t}.${k} set`);
        else if (vx !== undefined && vy === undefined) out.add(`${t}.${k} unset`);
        else if (typeof vx === 'number' && typeof vy === 'number') {
          const rel = Math.abs(vy - vx) / Math.max(1e-6, Math.abs(vx), Math.abs(vy));
          if (rel > 0.05) out.add(`${t}.${k} ${vy > vx ? 'up' : 'down'}`);
        } else if (JSON.stringify(vx) !== JSON.stringify(vy)) out.add(`${t}.${k} changed`);
      }
    }
  }
  for (const k of ['length', 'impact']) {
    const vx = (before as Record<string, unknown> | null)?.[k];
    const vy = (after as Record<string, unknown> | null)?.[k];
    if (typeof vx === 'number' && typeof vy === 'number' && Math.abs(vy - vx) > 0.05 * Math.max(Math.abs(vx), 0.1)) out.add(`${k} ${vy > vx ? 'up' : 'down'}`);
  }
  return [...out].sort();
}

/** The bar parts a graph fails by itself (no render): `criterion|part`. */
export function failingParts(graph: unknown): Set<string> {
  try {
    const r = scoreBar({ graph: graph as FxGraph });
    return new Set(r.criteria.flatMap((c) => c.parts.filter((p) => p.score < 0.7).map((p) => `${c.criterion}|${p.part}`)));
  } catch {
    return new Set();
  }
}

/** A kept fix: the graph before and after, which install made it. */
export type Fix = { before: unknown; after: unknown; install: string };

export const phrase = (change: string): string => {
  const m = /^([+-])layer (.+)$/.exec(change);
  if (m) return `${m[1] === '+' ? 'adding' : 'removing'} a ${m[2]} layer`;
  const p = /^(.+) (up|down|set|unset|changed)$/.exec(change);
  if (!p) return change;
  const verb = { up: 'raising', down: 'lowering', set: 'setting', unset: 'leaving out', changed: 'changing' }[p[2] as 'up'];
  return `${verb} ${p[1]}`;
};

/**
 * Lessons from repeated fixes: for each look and bar part, the changes that came with most fixes of it. A lesson
 * needs `minFixes` fixes of the part from `minInstalls` installs, and the change in at least half of them.
 */
export function summariseLessons(fixes: Fix[], o: { minFixes?: number; minInstalls?: number; perPart?: number } = {}): KnowledgeLesson[] {
  const minFixes = o.minFixes ?? 3;
  const minInstalls = o.minInstalls ?? 2;
  type Acc = { fixes: number; installs: Set<string>; changes: Map<string, { n: number; installs: Set<string> }> };
  const acc = new Map<string, Acc>();
  for (const f of fixes) {
    const look = lookOf((f.after as { style_pack?: unknown }).style_pack);
    const before = failingParts(f.before);
    const after = failingParts(f.after);
    const fixed = [...before].filter((p) => !after.has(p));
    if (!fixed.length) continue;
    const changes = graphChanges(f.before, f.after);
    if (!changes.length) continue;
    for (const part of fixed) {
      const key = `${look}|${part}`;
      const a = acc.get(key) ?? { fixes: 0, installs: new Set<string>(), changes: new Map() };
      a.fixes += 1;
      a.installs.add(f.install);
      for (const c of changes) {
        const x = a.changes.get(c) ?? { n: 0, installs: new Set<string>() };
        x.n += 1;
        x.installs.add(f.install);
        a.changes.set(c, x);
      }
      acc.set(key, a);
    }
  }
  const out: KnowledgeLesson[] = [];
  for (const [key, a] of [...acc.entries()].sort(([x], [y]) => x.localeCompare(y))) {
    if (a.fixes < minFixes || a.installs.size < minInstalls) continue;
    const [look, criterion, part] = key.split('|') as [Look, Criterion, string];
    const best = [...a.changes.entries()]
      .filter(([, x]) => x.n / a.fixes >= 0.5 && x.installs.size >= minInstalls)
      .sort(([ca, xa], [cb, xb]) => xb.n - xa.n || ca.localeCompare(cb))
      .slice(0, o.perPart ?? 2);
    for (const [change, x] of best) {
      const lookName = (LOOK_TEXT[look]?.title ?? look).split(':')[0]!;
      out.push({
        id: `${look}|${criterion}|${part}|${change}`,
        look,
        part: `${CRITERION_LABELS[criterion] ?? criterion}: ${part}`,
        change,
        text: `${lookName}: when "${part}" (${(CRITERION_LABELS[criterion] ?? criterion).toLowerCase()}) falls short, ${phrase(change)} fixed it in ${x.n} of ${a.fixes} kept fixes from ${x.installs.size} installs.`,
        fixes: x.n,
        installs: x.installs.size,
      });
    }
  }
  return out;
}
