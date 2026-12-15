// The nightly aggregator (spec 94c): many contribution bundles in, one knowledge pack out. It runs as a GitHub Action
// (scripts/knowledge-aggregate.mjs) on free minutes and needs no GPU and no model: everything here is counting,
// Bradley-Terry and the bar rubric, all local. Re-checks everything a client claims (format, safety, scores).
//
// 1. dedupe, re-check safety and score every contributed effect with the bar rubric
// 2. library growth: the best shared textures and flipbooks
// 3. exemplar candidates: effects at the bar that fill a gap (a style and kind without an exemplar); the owner
//    approves them on the review page, or a very strict measured score promotes them on its own
// 4. calibration: everyone's picks refit the bar's weights and north stars
// 5. recipe statistics: which recipes, layers and parameters people keep (stats.json)
// 6. lessons: repeated fixes condensed into playbook lines (deterministic; an optional LLM pass is the owner's, by hand)
// 7. feedback (spec 97a): per chip and layer kind, which fixes people kept, into the stats and the lessons
// 8. training readiness (spec 97a): generator-ready examples counted and exported as JSONL (docs/training-export.md)

import { createHash } from 'node:crypto';
import {
  canonicalJson,
  checkBundle,
  feedbackRequestText,
  parseGraph,
  personalBits,
  styleFamily,
  type ContribBar,
  type ContribBundle,
  type ContribEffect,
  type ContribFeedback,
  type FeedbackNote,
  type FxGraph,
  type KnowledgeCandidate,
  type KnowledgeExemplar,
  type KnowledgeLesson,
  type KnowledgeLibraryEntry,
  type KnowledgePack,
  type Recipe,
  type ReviewDecisions,
  PACK_FORMAT,
  PACK_VERSION,
} from '@fx/shared';
import { AT_BAR, barVector, CRITERIA, DEFAULT_BAR_WEIGHTS, LOOKS, lookOf, scoreBar, type BarReport, type Look } from '../agent/bar';
import { exemplarBar, type ExemplarBars, type NorthStarFile } from '../agent/north-star';
import { calibrateBar, fitBarWeights, WEIGHT_PICKS, type BarPick } from '../judge/bar';
import { cosine, wordFlags } from '../library/safety';
import { EXEMPLAR_KINDS, EXEMPLAR_STYLES, rankExemplars, type Exemplar, type ExemplarKind } from '../tools/exemplars';
import { buildFeedback, feedbackFix, type FeedbackOutcome } from './feedback';
import { buildStats, summariseLessons, type Fix, type StatEffect } from './learn';

export type AggregateOptions = {
  at: Date;
  exemplars: Exemplar[];
  /** effects/exemplars/clips/bar.json: the shipped measurements the exemplars' rubric vectors come from. */
  exemplarBars: ExemplarBars;
  northStars: NorthStarFile;
  recipes: Recipe[];
  decisions: ReviewDecisions;
  /** Install ids whose data was deleted (tombstones): left out even if a bundle slipped through. */
  deleted?: Set<string>;
  /**
   * Measures an effect's full rubric (render with Godot). Without it nothing is promoted on its own: every candidate
   * waits for the owner, because a score a client claims is never trusted.
   */
  measure?: ((graph: FxGraph) => Promise<BarReport | null>) | undefined;
  /** Picks a look needs from this many installs before its calibration ships. Default 3. */
  minCalibrationInstalls?: number;
  /** Picks counted per install and look (so one install cannot steer the bar). Default 200. */
  picksPerInstall?: number;
  /** A graph's own score (no render) a candidate needs, or a measured one. Defaults 7 and AT_BAR. */
  candidateStatic?: number;
  /** A measured score that promotes a candidate on its own. Default 8.5. */
  autoPromote?: number;
  /** Library additions per pack and their bytes. Defaults 60 and 40 MB. */
  libraryMax?: number;
  libraryBytes?: number;
  lessons?: { minFixes?: number; minInstalls?: number };
  /**
   * Lessons written by hand (the optional monthly pass with the owner's own AI, knowledge/lessons.json): one with the
   * id of a counted lesson replaces its wording and keeps the counts; the others are added as they are.
   */
  curatedLessons?: KnowledgeLesson[];
};

export type AggregateReport = {
  bundles: { read: number; invalid: number; deleted: number };
  items: { read: number; duplicates: number; dropped: Record<string, number> };
  /** Generator-ready examples (spec 97a): prompt + kept graph at the bar, and critique + kept fix. */
  training: { generator: number; fixes: number };
  lines: string[];
};

/** One line of training/generator.jsonl: a prompt and an effect people kept that is at the bar. */
export type TrainingGeneratorExample = {
  id: string;
  look: string;
  style_pack: string;
  prompt: string;
  graph: Record<string, unknown>;
  /** The rubric's score from the graph alone, computed here (never the client's claim). */
  bar: number;
  installs: number;
};

/** One line of training/fixes.jsonl: feedback on a graph and the fix people kept. */
export type TrainingFixExample = {
  id: string;
  look: string;
  target: { scope: 'layer' | 'effect'; layer_index: number | null; layer_kind: string | null };
  chips: string[];
  /** The feedback as the AI read it (the same words the studio sends). */
  critique: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  /** The fix as atomic changes, e.g. `sparks.size up`. */
  changes: string[];
  installs: number;
};

/** The training export (spec 97a): JSONL lines for a later fine-tune; nothing is trained here. */
export type TrainingExport = { generator: TrainingGeneratorExample[]; fixes: TrainingFixExample[] };

const hashOf = (v: unknown) => createHash('sha256').update(canonicalJson(v)).digest('hex').slice(0, 32);

/** The pack number of a moment: yyyymmddhhmm in UTC, so packs grow with time. */
export const packNumber = (at: Date) => Number(at.toISOString().replace(/[-:T]/g, '').slice(0, 12));

/** The exemplar style an effect's style pack belongs to. */
export function exemplarStyleOf(stylePack: string): string {
  const p = stylePack.trim().toLowerCase().replace(/-/g, '_');
  if ((EXEMPLAR_STYLES as readonly string[]).includes(p)) return p;
  return styleFamily(stylePack) === 'realistic' ? 'realistic' : 'stylized';
}

/** The exemplar kind an effect is: its kind tag, else the nearest exemplar to its prompt when the words say so clearly. */
export function exemplarKindOf(graph: FxGraph, prompt: string | null, exemplars: Exemplar[]): ExemplarKind | null {
  const tag = (graph.tags ?? []).find((t): t is ExemplarKind => (EXEMPLAR_KINDS as readonly string[]).includes(t));
  if (tag) return tag;
  if (!prompt) return null;
  const best = rankExemplars(exemplars, { text: prompt, stylePack: graph.style_pack })[0];
  return best && best.score >= 1.5 ? best.exemplar.kind : null;
}

export function cardFor(o: { name: string; style: string; kind: string; prompt: string | null; bar: ContribBar; installs: number; graph: FxGraph }): { title: string; card: string } {
  const kindWords = o.kind.replace(/_/g, ' ');
  const title = `${kindWords[0]!.toUpperCase()}${kindWords.slice(1)} (${o.style.replace(/_/g, ' ')}, contributed)`;
  const words = [...new Set(`${kindWords} ${o.style.replace(/_/g, ' ')} ${(o.prompt ?? '').toLowerCase()}`.match(/[a-z]{3,}/g) ?? [])].slice(0, 16).join(' ');
  const types = new Map<string, number>();
  for (const l of o.graph.layers as { type: string }[]) types.set(l.type, (types.get(l.type) ?? 0) + 1);
  const budget = [...types.entries()].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${n} ${t}`).join(', ');
  const card = [
    '---',
    `title: ${title}`,
    `kind: ${o.kind}`,
    `style: ${o.style}`,
    `palette: ${String(o.graph.palette ?? '')}`,
    `peak: ${o.graph.layers.length}`,
    `words: ${words}`,
    '---',
    `# ${title}`,
    '',
    `**What.** An effect people made with PyroNudge and kept (${o.installs} install${o.installs === 1 ? '' : 's'}), shared under CC0.${o.prompt ? ` Asked for as: "${o.prompt}".` : ''}`,
    '',
    `**Layer budget.** ${o.graph.layers.length} layers: ${budget}.`,
    '',
    `**Why it is here.** It fills a gap: there was no ${o.style} ${kindWords} exemplar. Bar score ${o.bar.score.toFixed(1)} / 10 (${o.bar.measured === 'full' ? 'measured' : 'from the graph alone'}).`,
  ].join('\n');
  return { title, card };
}

/** An approved candidate as an exemplar of the pack (the review page writes it into the decisions file). */
export function candidateExemplar(c: KnowledgeCandidate, from: KnowledgeExemplar['from'] = 'approved'): KnowledgeExemplar {
  const { title, card } = cardFor({ name: c.name, style: c.style, kind: c.kind, prompt: c.prompt, bar: c.bar, installs: c.installs, graph: c.graph as unknown as FxGraph });
  return { name: c.name, style: c.style, kind: c.kind, title, card, graph: c.graph, from };
}

export async function aggregate(bundlesIn: unknown[], o: AggregateOptions): Promise<{ pack: KnowledgePack; report: AggregateReport; training: TrainingExport }> {
  const dropped: Record<string, number> = {};
  const drop = (why: string) => (dropped[why] = (dropped[why] ?? 0) + 1);
  const lines: string[] = [];
  let invalid = 0;
  let deleted = 0;
  const bundles: ContribBundle[] = [];
  for (const b of bundlesIn) {
    const r = checkBundle(b);
    if (!r.ok) {
      invalid += 1;
      continue;
    }
    if (o.deleted?.has(r.bundle.installId)) {
      deleted += 1;
      continue;
    }
    bundles.push(r.bundle);
  }
  // in bundle order (by creation time, then id), so the result does not depend on the order they were listed in
  bundles.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

  // 1. dedupe and re-check
  type Tagged<T> = T & { install: string };
  const seen = new Set<string>();
  let read = 0;
  let duplicates = 0;
  const effects: Tagged<ContribEffect & { g: FxGraph; own: BarReport }>[] = [];
  const statItems: StatEffect[] = [];
  const fixes: Fix[] = [];
  const picks: Tagged<Extract<ContribBundle['items'][number], { kind: 'pick' }>>[] = [];
  const textures: Tagged<Extract<ContribBundle['items'][number], { kind: 'texture' }>>[] = [];
  const feedback: Tagged<ContribFeedback & { b: FxGraph; a: FxGraph | null }>[] = [];
  const strict = (g: unknown): FxGraph | null => {
    const r = parseGraph(g);
    return r.ok ? r.graph : null;
  };
  for (const b of bundles) {
    for (const item of b.items) {
      read += 1;
      const { day: _day, ...content } = item;
      const key = `${b.installId}:${hashOf(content)}`;
      if (seen.has(key)) {
        duplicates += 1;
        continue;
      }
      seen.add(key);
      const install = b.installId;
      if (item.kind === 'effect') {
        const g = strict(item.graph);
        if (!g) {
          drop('effect: not a valid graph');
          continue;
        }
        if (item.prompt && personalBits(item.prompt).length) {
          drop('effect: personal data in the prompt');
          continue;
        }
        if (hashOf(item.graph) !== item.hash) {
          drop('effect: hash does not match');
          continue;
        }
        effects.push({ ...item, install, g, own: scoreBar({ graph: g }) });
        statItems.push({ hash: item.hash, graph: g, kept: true, install });
      } else if (item.kind === 'change') {
        const after = strict(item.after);
        const before = item.before ? strict(item.before) : null;
        if (!after || (item.before && !before)) {
          drop('change: not a valid graph');
          continue;
        }
        if (item.request && personalBits(item.request).length) {
          drop('change: personal data in the request');
          continue;
        }
        statItems.push({ hash: item.afterHash, graph: after, kept: item.kept, install });
        if (item.kept && before) fixes.push({ before, after, install });
      } else if (item.kind === 'pick') {
        const sides = [item.a, item.b];
        if (sides.some((s) => 'graph' in s && !strict(s.graph))) {
          drop('pick: not a valid graph');
          continue;
        }
        picks.push({ ...item, install });
      } else if (item.kind === 'texture') {
        const words = wordFlags([item.prompt, item.description, ...item.tags]);
        if (item.safety.text || item.safety.logo || item.safety.face || words.text || words.logo || words.face) {
          drop('texture: safety flag');
          continue;
        }
        const bytes = Buffer.from(item.data, 'base64');
        if (bytes.length !== item.bytes || createHash('sha256').update(bytes).digest('hex') !== item.sha256) {
          drop('texture: file does not match its hash');
          continue;
        }
        if (!isImage(bytes, item.mime)) {
          drop('texture: not the picture it says');
          continue;
        }
        textures.push({ ...item, install });
      } else if (item.kind === 'feedback') {
        const b = strict(item.before);
        const a = item.after ? strict(item.after) : null;
        if (!b || (item.after && !a)) {
          drop('feedback: not a valid graph');
          continue;
        }
        if (item.text && personalBits(item.text).length) {
          drop('feedback: personal data in the text');
          continue;
        }
        if (hashOf(item.before) !== item.beforeHash || (item.after && hashOf(item.after) !== item.afterHash)) {
          drop('feedback: hash does not match');
          continue;
        }
        if (item.layerIndex !== null && (b.layers[item.layerIndex] as { type?: string } | undefined)?.type !== item.layerKind) {
          drop('feedback: the layer is not in the graph');
          continue;
        }
        feedback.push({ ...item, install, b, a });
      }
    }
  }
  lines.push(`${bundles.length} bundles from ${new Set(bundles.map((b) => b.installId)).size} installs; ${read} items, ${duplicates} duplicates, ${Object.values(dropped).reduce((a, b) => a + b, 0)} dropped.`);

  // 5. statistics and 6. lessons, 7. what feedback taught
  const outcomes: FeedbackOutcome[] = feedback.flatMap((f) => (f.a && f.kept !== null ? [{ chips: f.chips, layerKind: f.layerKind, before: f.b, after: f.a, kept: f.kept, install: f.install }] : []));
  const learned = buildFeedback(outcomes, o.lessons);
  const stats = { ...buildStats(statItems, o.recipes, o.at), feedback: learned.stats };
  const counted = [...summariseLessons(fixes, o.lessons), ...learned.lessons];
  const curated = new Map((o.curatedLessons ?? []).map((l) => [l.id, l]));
  const lessons = [
    ...counted.map((l) => (curated.has(l.id) ? { ...l, text: curated.get(l.id)!.text } : l)),
    ...[...curated.values()].filter((c) => !counted.some((l) => l.id === c.id)),
  ];
  lines.push(`Stats: ${stats.effects.kept} kept and ${stats.effects.undone} undone effects; ${lessons.length} lessons from ${fixes.length} kept fixes${curated.size ? ` (${curated.size} written by hand)` : ''}.`);
  const settled = outcomes.length;
  lines.push(
    `Feedback: ${feedback.length} notes (${feedback.length - settled} praise), ${outcomes.filter((x) => x.kept).length} of ${settled} fixes kept; ${Object.keys(learned.stats).length} chip and layer kinds, ${learned.lessons.length} lessons.`,
  );

  // 8. training readiness
  const training = trainingExport(effects, feedback);
  lines.push(`Training: ${training.generator.length} generator-ready examples (prompt + kept graph at the bar), ${training.fixes.length} critique + kept fix examples.`);

  // 4. calibration
  const bar = calibrate(picks, o, lines);

  // 2. library growth
  const library = libraryAdditions(textures, o, lines);

  // 3. exemplar candidates
  const shippedNames = new Set(o.exemplars.map((e) => e.name));
  const approved: KnowledgeExemplar[] = [];
  for (const [, d] of Object.entries(o.decisions.decisions).sort(([a], [b]) => a.localeCompare(b))) {
    if (d.decision === 'approve' && d.exemplar && !shippedNames.has(d.exemplar.name) && !approved.some((x) => x.name === d.exemplar!.name)) approved.push(d.exemplar);
  }
  const taken = new Set([...shippedNames, ...approved.map((e) => e.name)]);
  const byHash = new Map<string, (typeof effects)[number][]>();
  for (const e of effects) byHash.set(e.hash, [...(byHash.get(e.hash) ?? []), e]);
  const candidates: KnowledgeCandidate[] = [];
  const auto: KnowledgeExemplar[] = [];
  const minStatic = o.candidateStatic ?? 7;
  for (const [hash, group] of [...byHash.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const first = group[0]!;
    const installs = new Set(group.map((g) => g.install)).size;
    const decision = o.decisions.decisions[hash];
    if (decision) continue;
    const style = exemplarStyleOf(first.stylePack || String(first.g.style_pack ?? ''));
    const kind = exemplarKindOf(first.g, first.prompt, o.exemplars);
    if (!kind) continue;
    const name = `${style}__${kind}`;
    if (taken.has(name)) continue;
    const claimed = group.map((g) => g.bar).find((b) => b?.measured === 'full') ?? null;
    const own = first.own;
    const ownBar: ContribBar = { score: own.score, measured: 'graph', criteria: Object.fromEntries(own.criteria.map((c) => [c.criterion, c.score])) };
    if (own.score < minStatic && !(claimed && claimed.score >= AT_BAR && own.score >= minStatic - 1.5)) continue;
    let barShown = claimed && claimed.score >= own.score ? claimed : ownBar;
    // promoted on its own only from a score measured here, never one a client claims
    if (o.measure) {
      const m = await o.measure(first.g).catch(() => null);
      if (m) {
        barShown = { score: m.score, measured: 'full', criteria: Object.fromEntries(m.criteria.map((c) => [c.criterion, c.score])) };
        if (m.score >= (o.autoPromote ?? 8.5) && m.verdict === 'at the bar' && installs >= 2 && !auto.some((a) => a.name === name)) {
          const { title, card } = cardFor({ name, style, kind, prompt: first.prompt, bar: barShown, installs, graph: first.g });
          auto.push({ name, style, kind, title, card, graph: first.g as unknown as Record<string, unknown>, from: 'auto' });
          taken.add(name);
          continue;
        }
        if (m.score < AT_BAR) continue;
      }
    }
    candidates.push({
      id: hash,
      name,
      style,
      kind,
      look: lookOf(first.g.style_pack),
      prompt: first.prompt,
      graph: first.g as unknown as Record<string, unknown>,
      bar: barShown,
      installs,
      why: `No ${style} ${kind.replace(/_/g, ' ')} exemplar yet; kept by ${installs} install${installs === 1 ? '' : 's'}, bar ${barShown.score.toFixed(1)} (${barShown.measured === 'full' ? 'measured' : 'graph only'}).`,
    });
  }
  // the best candidate per gap first, at most 50 to review
  candidates.sort((a, b) => b.bar.score - a.bar.score || b.installs - a.installs || a.id.localeCompare(b.id));
  const perName = new Map<string, number>();
  const shortlist = candidates.filter((c) => {
    const n = perName.get(c.name) ?? 0;
    perName.set(c.name, n + 1);
    return n < 3;
  }).slice(0, 50);
  lines.push(`Exemplars: ${approved.length} approved, ${auto.length} promoted on a measured score, ${shortlist.length} candidates to review.`);

  const pack: KnowledgePack = {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    pack: packNumber(o.at),
    createdAt: o.at.toISOString(),
    source: { bundles: bundles.length, installs: new Set(bundles.map((b) => b.installId)).size, items: read },
    stats,
    lessons,
    bar,
    exemplars: [...approved, ...auto],
    library,
    review: { candidates: shortlist },
  };
  return {
    pack,
    report: { bundles: { read: bundlesIn.length, invalid, deleted }, items: { read, duplicates, dropped }, training: { generator: training.generator.length, fixes: training.fixes.length }, lines },
    training,
  };
}

/**
 * The generator-ready examples: prompts with a kept effect at the bar (from the graph alone, scored here), and
 * feedback with the fix people kept. One line per distinct example, with how many installs it came from.
 */
export function trainingExport(
  effects: { hash: string; prompt: string | null; g: FxGraph; graph: Record<string, unknown>; own: BarReport; stylePack: string; install: string }[],
  feedback: { install: string; target: 'layer' | 'effect'; layerIndex: number | null; layerKind: string | null; chips: ContribFeedback['chips']; text: string | null; before: Record<string, unknown>; after: Record<string, unknown> | null; b: FxGraph; a: FxGraph | null; kept: boolean | null }[],
): TrainingExport {
  const gen = new Map<string, TrainingGeneratorExample & { from: Set<string> }>();
  for (const e of effects) {
    if (!e.prompt || e.own.score < AT_BAR) continue;
    const id = hashOf({ prompt: e.prompt, graph: e.hash });
    const have = gen.get(id);
    if (have) {
      have.from.add(e.install);
      continue;
    }
    gen.set(id, { id, look: lookOf(e.g.style_pack), style_pack: e.stylePack || String(e.g.style_pack ?? ''), prompt: e.prompt, graph: e.graph, bar: e.own.score, installs: 0, from: new Set([e.install]) });
  }
  const fix = new Map<string, TrainingFixExample & { from: Set<string> }>();
  for (const f of feedback) {
    if (!f.after || !f.a || f.kept !== true) continue;
    const changes = feedbackFix(f.b, f.a, f.layerKind);
    if (!changes.length) continue;
    const id = hashOf({ before: f.before, after: f.after, chips: f.chips, text: f.text, target: f.target, index: f.layerIndex });
    const have = fix.get(id);
    if (have) {
      have.from.add(f.install);
      continue;
    }
    const note: FeedbackNote = {
      target: f.target === 'layer' ? { scope: 'layer', index: f.layerIndex!, type: f.layerKind!, name: '' } : { scope: 'effect' },
      chips: f.chips,
      text: f.text ?? '',
    };
    fix.set(id, {
      id,
      look: lookOf(f.a.style_pack),
      target: { scope: f.target, layer_index: f.layerIndex, layer_kind: f.layerKind },
      chips: [...f.chips],
      critique: feedbackRequestText([note]),
      before: f.before,
      after: f.after,
      changes,
      installs: 0,
      from: new Set([f.install]),
    });
  }
  const done = <T extends { id: string; from: Set<string>; installs: number }>(m: Map<string, T>) =>
    [...m.values()].sort((a, b) => a.id.localeCompare(b.id)).map(({ from, ...rest }) => ({ ...rest, installs: from.size }));
  return { generator: done(gen), fixes: done(fix) };
}

/** The first bytes of the file say it is the picture its type names. */
function isImage(b: Buffer, mime: string): boolean {
  if (mime === 'image/png') return b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (mime === 'image/jpeg') return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (mime === 'image/webp') return b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP';
  return false;
}

function calibrate(picks: { install: string; a: unknown; b: unknown; outcome: number }[], o: AggregateOptions, lines: string[]): KnowledgePack['bar'] {
  const cap = o.picksPerInstall ?? 200;
  const minInstalls = o.minCalibrationInstalls ?? 3;
  const lookOfName = new Map(o.exemplars.map((e) => [e.name, lookOf(e.graph.style_pack)]));
  const perInstallLook = new Map<string, number>();
  const installsPerLook = new Map<Look, Set<string>>();
  const exemplarPicks: BarPick[] = [];
  const effectPairs = new Map<Look, { a: number[]; b: number[]; outcome: number }[]>();
  const vec = (bar: ContribBar | null) => (bar && bar.measured === 'full' ? CRITERIA.map((c) => (typeof bar.criteria[c] === 'number' ? bar.criteria[c]! / 10 : 0.5)) : null);
  for (const p of picks) {
    const a = p.a as { exemplar?: string; look?: string; bar?: ContribBar | null };
    const b = p.b as { exemplar?: string; look?: string; bar?: ContribBar | null };
    const look = (a.exemplar ? lookOfName.get(a.exemplar) : a.look) as Look | undefined;
    const lookB = (b.exemplar ? lookOfName.get(b.exemplar) : b.look) as Look | undefined;
    if (!look || look !== lookB || !(LOOKS as readonly string[]).includes(look)) continue;
    const k = `${p.install}:${look}`;
    const n = perInstallLook.get(k) ?? 0;
    if (n >= cap) continue;
    perInstallLook.set(k, n + 1);
    if (!installsPerLook.has(look)) installsPerLook.set(look, new Set());
    installsPerLook.get(look)!.add(p.install);
    if (a.exemplar && b.exemplar) exemplarPicks.push({ a: a.exemplar, b: b.exemplar, outcome: p.outcome });
    else {
      const va = a.exemplar ? exemplarVector(a.exemplar, o) : vec(a.bar ?? null);
      const vb = b.exemplar ? exemplarVector(b.exemplar, o) : vec(b.bar ?? null);
      if (va && vb) effectPairs.set(look, [...(effectPairs.get(look) ?? []), { a: va, b: vb, outcome: p.outcome }]);
    }
  }
  const ready = new Set(LOOKS.filter((l) => (installsPerLook.get(l)?.size ?? 0) >= minInstalls));
  if (!ready.size) {
    lines.push(`Calibration: no look has picks from ${minInstalls} installs yet; the shipped bar stays.`);
    return null;
  }
  const exemplars = o.exemplars
    .filter((e) => ready.has(lookOf(e.graph.style_pack)))
    .map((e) => ({ name: e.name, look: lookOf(e.graph.style_pack), vector: exemplarVector(e.name, o) }));
  const cal = calibrateBar({
    picks: exemplarPicks.filter((p) => ready.has(lookOfName.get(p.a)!)),
    exemplars,
    current: o.northStars.looks,
    at: o.at,
  });
  // picks between effects with measured rubrics refit the weights too
  for (const look of ready) {
    const extra = effectPairs.get(look) ?? [];
    if (!extra.length) continue;
    const exPairs = exemplarPicks
      .filter((p) => lookOfName.get(p.a) === look)
      .map((p) => ({ a: exemplarVector(p.a, o), b: exemplarVector(p.b, o), outcome: p.outcome }))
      .filter((p): p is { a: number[]; b: number[]; outcome: number } => !!p.a && !!p.b);
    const pairs = [...exPairs, ...extra];
    if (pairs.length >= WEIGHT_PICKS) {
      const fit = fitBarWeights(pairs, DEFAULT_BAR_WEIGHTS[look]);
      cal.weights = { ...(cal.weights ?? {}), [look]: fit.weights };
      cal.report.push(`${look}: weights refitted on ${pairs.length} picks with measured rubrics (${extra.length} between contributed effects).`);
    }
  }
  cal.report = cal.report.filter((line) => [...ready].some((l) => line.startsWith(`${l}:`)));
  for (const look of LOOKS) if (!ready.has(look)) cal.report.push(`${look}: picks from ${installsPerLook.get(look)?.size ?? 0} installs; needs ${minInstalls}.`);
  lines.push(`Calibration: ${[...ready].join(', ')} from ${exemplarPicks.length} exemplar picks and ${[...effectPairs.values()].reduce((a, p) => a + p.length, 0)} measured effect picks.`);
  return {
    at: cal.at,
    picks: cal.picks as Record<string, number>,
    ...(cal.weights && Object.keys(cal.weights).length ? { weights: cal.weights as Record<string, Record<string, number>> } : {}),
    ...(cal.northStars && Object.keys(cal.northStars).length ? { northStars: cal.northStars as Record<string, { name: string; why: string }[]> } : {}),
    ...(cal.strengths && Object.keys(cal.strengths).length ? { strengths: cal.strengths as Record<string, { name: string; strength: number; comparisons: number }[]> } : {}),
    report: cal.report,
  };
}

function exemplarVector(name: string, o: AggregateOptions): number[] | null {
  const r = exemplarBar(name, { bars: o.exemplarBars });
  return r ? barVector(r) : null;
}

function libraryAdditions(textures: { install: string; sha256: string; assetKind: 'texture' | 'flipbook'; mime: string; width: number | null; height: number | null; bytes: number; data: string; prompt: string | null; description: string; tags: string[]; meta: Record<string, unknown> | null; model: string | null; embedModel: string | null; embedding: number[] | null; quality: { via: string | null; score: number | null } }[], o: AggregateOptions, lines: string[]): KnowledgeLibraryEntry[] {
  const quality = (t: (typeof textures)[number]) => t.quality.score ?? (t.quality.via ? 0.7 : 0.5);
  const bySha = new Map<string, (typeof textures)[number]>();
  for (const t of textures) if (!bySha.has(t.sha256) || quality(t) > quality(bySha.get(t.sha256)!)) bySha.set(t.sha256, t);
  const ranked = [...bySha.values()].sort((a, b) => quality(b) - quality(a) || a.sha256.localeCompare(b.sha256));
  const out: KnowledgeLibraryEntry[] = [];
  let bytes = 0;
  for (const t of ranked) {
    if (out.length >= (o.libraryMax ?? 60) || bytes + t.bytes > (o.libraryBytes ?? 40 * 1024 * 1024)) break;
    // the same picture made twice: the better one stays
    if (t.embedding && out.some((x) => x.embedModel === t.embedModel && x.embedding && cosine(x.embedding, t.embedding!) >= 0.97)) continue;
    out.push({
      sha256: t.sha256,
      assetKind: t.assetKind,
      mime: t.mime,
      width: t.width,
      height: t.height,
      prompt: t.prompt,
      description: t.description,
      tags: t.tags,
      meta: t.meta,
      model: t.model,
      embedModel: t.embedModel,
      embedding: t.embedding,
      quality: t.quality.score,
      data: t.data,
    });
    bytes += t.bytes;
  }
  lines.push(`Library: ${out.length} of ${textures.length} shared textures and flipbooks join it.`);
  return out;
}
