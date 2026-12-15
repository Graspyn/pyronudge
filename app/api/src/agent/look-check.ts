// The look check (spec 96b): the rubric can count, but it cannot see. Before an effect is saved, the client that makes it
// (Claude over MCP, or the in-app agent) looks at its 2-view strip next to the look's north stars and answers fixed
// questions: does the main body read as its material from the main camera, is it at least as big, does the prop do its
// action on screen. A "no" sends it back for another round (at most LOOK_NO_CAP times per effect); the answers are kept
// with the effect (DATA_DIR/look-checks/<effectId>.jsonl), so the collection of spec 94c can calibrate the rubric with
// them later.

import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { z } from 'zod';
import type { FxGraph } from '@fx/shared';
import { graphFeatures, lookOf, MAIN_VIEW, SECOND_VIEW, type Look } from './bar';
import { liftViews, stripTimes, viewGrid, CLIP_TAIL_S, type Renderer, type ViewName } from './render';
import { probeGraph } from './timing';
import { lookKey } from './views-seen';

export type LookQuestionId = 'material' | 'size' | 'action';
export type LookQuestion = { id: LookQuestionId; question: string };
export type LookAnswer = { id: LookQuestionId; yes: boolean; why: string };

/** How many times a "no" sends an effect back before finish saves it anyway (the note then says what does not read). */
export const LOOK_NO_CAP = 2;

/**
 * How many times finish holds a graph whose look check was shown but never answered (a text-only reminder, no new
 * pictures) before it saves anyway. In the rerun of spec 96c a second finish without an answer saved twice: the answer
 * is the point of the check, so it is asked for again instead.
 */
export const LOOK_REMIND_CAP = 3;

/** What each named prop has to be seen doing. */
const ACTIONS: Record<string, string> = {
  chest: 'the lid swings open where the camera sees it, before the spill',
  bomb: 'it is seen rolling to the target, then it blows up',
  glove: 'it punches out and hits the target, big enough to see',
  rocket: 'it is seen flying up and bursts inside the frame',
  arrows: 'they fall as a volley and land where the camera sees them',
};

/** The words for what the main body is made of, from the name and the graph. */
function materialOf(graph: FxGraph, text?: string): string {
  const f = graphFeatures(graph, text);
  const m = f.materials[0];
  if (m) return `${m.material} (${m.body})`;
  if (f.body.asked === 'stream') return 'a stream of wet liquid';
  if (f.body.asked === 'column') return 'a solid column of fire or light';
  const named = f.named[0];
  if (named) return `a ${named.body === 'arrows' ? 'volley of arrows' : named.body}`;
  return `what its name says ("${String(graph.name ?? 'the effect')}")`;
}

/** The fixed questions for a graph (spec 96b), in the look's own camera words. */
export function lookQuestions(graph: FxGraph, text?: string): LookQuestion[] {
  const look = lookOf(graph.style_pack);
  const view = MAIN_VIEW[look];
  const f = graphFeatures(graph, text);
  const qs: LookQuestion[] = [
    { id: 'material', question: `Does the main body read as ${materialOf(graph, text)} from the ${view} camera, the way the north stars read as theirs?` },
    { id: 'size', question: `Is the main body at least as big on screen as the north stars' bodies from the ${view} camera?` },
  ];
  const prop = f.named.find((n) => ACTIONS[n.body]);
  if (prop) qs.push({ id: 'action', question: `Does the ${prop.body} do its action on screen from the ${view} camera: ${ACTIONS[prop.body]}?` });
  return qs;
}

export const lookAnswersSchema = z
  .array(
    z.strictObject({
      id: z.enum(['material', 'size', 'action']).describe('The question answered'),
      yes: z.boolean().describe('true: yes, it does'),
      why: z.string().trim().min(10).max(400).describe('What you see in the strip that makes it yes or no'),
    }),
  )
  .min(1)
  .max(3);

/** Checks the answers against the questions: every question answered once. */
export function judgeAnswers(questions: LookQuestion[], answers: LookAnswer[]): { ok: boolean; missing: LookQuestionId[]; no: LookAnswer[] } {
  const ids = new Set(answers.map((a) => a.id));
  const missing = questions.filter((q) => !ids.has(q.id)).map((q) => q.id);
  const asked = new Set(questions.map((q) => q.id));
  const no = answers.filter((a) => asked.has(a.id) && !a.yes);
  return { ok: missing.length === 0, missing, no };
}

/** One line of DATA_DIR/look-checks/<effectId>.jsonl. */
export type LookCheckRecord = {
  effectId: string;
  /** The saved version, on the line written at the save; null on an answer before it. */
  version: number | null;
  graph: string;
  look: Look;
  questions: LookQuestion[];
  answers: LookAnswer[];
  /** Every question answered yes. */
  passed: boolean;
  /** The rubric's verdict of the same graph, when it was scored: to calibrate the rubric against the eye. */
  bar: { score: number; verdict: string } | null;
  client: 'mcp' | 'agent';
  at: string;
};

const safeId = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, '_');

export async function recordLookCheck(dir: string | null | undefined, rec: LookCheckRecord): Promise<void> {
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await appendFile(join(dir, `${safeId(rec.effectId)}.jsonl`), `${JSON.stringify(rec)}\n`);
}

export async function readLookChecks(dir: string | null | undefined, effectId: string): Promise<LookCheckRecord[]> {
  if (!dir) return [];
  try {
    const text = await readFile(join(dir, `${safeId(effectId)}.jsonl`), 'utf8');
    return text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as LookCheckRecord);
  } catch {
    return [];
  }
}

/** The look's main camera and its second view, five moments over the effect, as one JPEG (for the look check). */
export async function lookStrip(renderer: Renderer, graph: FxGraph, o: { texDir: string; signal?: AbortSignal | undefined }): Promise<{ strip: Buffer; views: ViewName[] }> {
  if (!renderer.clip) throw new Error('This renderer makes no clips.');
  const look = lookOf(graph.style_pack);
  const views: ViewName[] = [MAIN_VIEW[look], SECOND_VIEW[look]];
  const length = typeof graph.length === 'number' && graph.length > 0 ? graph.length : 1;
  const clip = await renderer.clip(probeGraph(graph), {
    texDir: o.texDir,
    signal: o.signal,
    times: stripTimes(5, 0, length + CLIP_TAIL_S),
    view: { camera: 'wide', width: 480, height: 360, settle: 2 },
    views,
  });
  const rows = await liftViews(clip.views ?? [{ view: views[0]!, frames: clip.frames }]);
  return { strip: await sharp(await viewGrid(rows, clip.times, 300)).jpeg({ quality: 80 }).toBuffer(), views };
}

/** The words of the hold, for both clients. */
export function lookCheckCritic(questions: LookQuestion[], o: { tool: string; finish: string; views: ViewName[] }): string {
  return (
    `Not saved yet: look at it by eye first. The first picture is this effect from the ${o.views.join(' and the ')} camera (one row each), ` +
    `the second puts it next to the north stars of its look from the ${o.views[0]} camera. The rubric counts, but it cannot see: answer ` +
    `these questions honestly with ${o.tool} (yes or no, and what you see): ${questions.map((q) => `${q.id}: ${q.question}`).join(' ')} ` +
    `A "no" means another round: fix it, then ${o.finish} again.`
  );
}

/** The hold when the last answers for this very graph were no. */
export function lookFixText(o: { update: string; finish: string; tool: string }): string {
  return `Not saved yet: you answered no in the look check for this very graph. Fix what does not read with ${o.update}, then ${o.finish} again (it asks again); or answer ${o.tool} again if you looked wrong.`;
}

/** The hold when the look check was shown for this very graph and not answered yet (no new pictures). */
export function lookRemindText(o: { tool: string; finish: string }): string {
  return `Not saved yet: the look check for this very graph is not answered. Look at the strip and the north stars the last ${o.finish} returned and answer ${o.tool} (yes or no, and what you see), then ${o.finish} again.`;
}

/** The answer to look_check, for both clients. */
export function lookCheckReply(r: ReturnType<typeof judgeAnswers>, o: { noSoFar: number; update: string; finish: string }): { passed: boolean; text: string } {
  if (!r.ok) return { passed: false, text: `Answer every question (missing: ${r.missing.join(', ')}).` };
  if (!r.no.length) return { passed: true, text: `Recorded. It reads by eye: call ${o.finish} again to save.` };
  if (o.noSoFar >= LOOK_NO_CAP)
    return {
      passed: true,
      text: `Recorded. It still does not read by eye (${r.no.map((a) => a.id).join(', ')}), after ${o.noSoFar} rounds of no: the round cap is reached, so call ${o.finish} again to save, and say in the note what does not read and why.`,
    };
  return {
    passed: false,
    text: `Recorded: it does not read yet (${r.no.map((a) => `${a.id}: ${a.why}`).join('; ')}). Go back and fix that with ${o.update} (the playbook's recipes and check_bar's fix say how), look again, then ${o.finish} again: it asks again.`,
  };
}

/** Graphs whose look check is done, per scope (user or run), bounded. */
export class LookChecks {
  private readonly passed = new Map<string, true>();
  private readonly noes = new Map<string, number>();
  private readonly last = new Map<string, { questions: LookQuestion[]; answers: LookAnswer[] }>();
  constructor(private readonly max = 500) {}

  private trim(m: Map<string, unknown>) {
    while (m.size > this.max) m.delete(m.keys().next().value!);
  }

  /** Graphs shown and not answered, with how many times finish was held for the answer since. */
  private readonly shown = new Map<string, number>();

  isPassed(graph: unknown, scope = ''): boolean {
    return this.passed.has(scope + lookKey(graph));
  }

  /**
   * What finish does with a graph: `pass` (answered yes, the round cap reached, or shown and left unanswered through
   * LOOK_REMIND_CAP reminders), `fix` (answered no: hold it with words, no new pictures), `remind` (shown and not
   * answered: hold it with words until look_check is called), `ask` (show the pictures and the questions; it counts as
   * shown).
   */
  step(graph: unknown, scope = ''): 'pass' | 'fix' | 'remind' | 'ask' {
    const k = scope + lookKey(graph);
    if (this.passed.has(k)) return 'pass';
    if (this.last.has(k)) return 'fix';
    const held = this.shown.get(k);
    if (held !== undefined) {
      if (held >= LOOK_REMIND_CAP) return 'pass';
      this.shown.set(k, held + 1);
      return 'remind';
    }
    this.shown.set(k, 0);
    this.trim(this.shown);
    return 'ask';
  }

  /** Records answers for a graph; returns how many "no" rounds the effect has had so far (this one included). */
  answer(graph: unknown, effectId: string, questions: LookQuestion[], answers: LookAnswer[], passed: boolean, scope = ''): number {
    const k = scope + lookKey(graph);
    this.last.set(k, { questions, answers });
    this.trim(this.last);
    if (passed) {
      this.passed.set(k, true);
      this.trim(this.passed);
    }
    return this.noes.get(scope + effectId) ?? 0;
  }

  countNo(effectId: string, scope = ''): number {
    const k = scope + effectId;
    const n = (this.noes.get(k) ?? 0) + 1;
    this.noes.set(k, n);
    this.trim(this.noes);
    return n;
  }

  lastAnswers(graph: unknown, scope = '') {
    return this.last.get(scope + lookKey(graph)) ?? null;
  }
}
