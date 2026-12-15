// The playbook for agents connected over MCP, from the one source the in-app effect agent's system prompt is built
// from (app/api/src/agent/prompt.ts): the server instructions (condensed), the resource fx://playbook and get_playbook
// (whole, or one part), the make_effect and change_effect prompts, and the Claude Code skill
// (.claude/skills/pyronudge/SKILL.md, written by `npm run skill`). A test keeps them in sync.

import { DEFAULT_ENGINE_DIR } from '@fx/api/src/compose/engine';
import { DEFAULT_LIMITS } from '@fx/api/src/agent';
import {
  joinSections,
  playbookSections,
  readRules,
  stockTextures,
  type PlaybookPart,
  type PlaybookSection,
} from '@fx/api/src/agent/prompt';

export { PLAYBOOK_PARTS, type PlaybookPart } from '@fx/api/src/agent/prompt';

/** The budget the playbook names: one run of the in-app agent (its default limits). */
const LIMITS = { ...DEFAULT_LIMITS, usd: 0 };

const cache = new Map<string, PlaybookSection[]>();

/** The playbook's parts for an MCP client; built once per engine folder (the HTTP transport makes a server per request). */
export function mcpPlaybookSections(engineDir = DEFAULT_ENGINE_DIR): PlaybookSection[] {
  let s = cache.get(engineDir);
  if (!s) {
    s = playbookSections({ rules: readRules(), stock: stockTextures(engineDir), limits: LIMITS, target: 'mcp' });
    cache.set(engineDir, s);
  }
  return s;
}

/** The whole playbook, or the parts asked for. */
export function mcpPlaybook(o: { engineDir?: string | undefined; parts?: readonly PlaybookPart[] | undefined } = {}): string {
  const all = mcpPlaybookSections(o.engineDir);
  return joinSections(o.parts?.length ? all.filter((s) => o.parts!.includes(s.id as PlaybookPart)) : all);
}

const section = (id: PlaybookPart, engineDir?: string) => mcpPlaybookSections(engineDir).find((s) => s.id === id)!;

/** The line that points from a condensed text to the whole playbook. */
export const FULL_PLAYBOOK =
  'The whole playbook (every tool, the stage, what worked with numbers for timing, layers and colour, the budget, the rules ' +
  'every effect is judged by): get_playbook, or the resource fx://playbook. It is the text the effect agent inside the app ' +
  'works by. Read it once before your first effect (the make_effect and change_effect prompts and the pyronudge skill ' +
  'already carry it). get_playbook with parts gives single sections, such as ["worked", "rules"].';

/** Requests the user types into the studio's AI box (spec 94a), for the server instructions. */
export const STUDIO_REQUESTS =
  'The studio has an AI box: while you are connected it sends what the user types there to you as a studio request. ' +
  'get_open_effect lists the waiting ones of the open effect (requests); get_studio_requests takes them (all, or of one ' +
  'effect). At the start of a session and after you finish something, check get_studio_requests and do what waits, ' +
  'each like a change_effect request on its effect. finish_effect closes the request of its effect with the version; ' +
  'when you stop without finish_effect or cannot do it, close it with update_studio_request (done or failed, and why). ' +
  'The prompt studio_requests keeps a chat waiting for the next request (get_studio_requests with wait). ' +
  'When the user asks to change or improve an effect without naming another, change the one they have open ' +
  '(get_open_effect) with update_effect_layers, remix_effect or save_effect_version, so they watch it change in the ' +
  'editor; make a new effect (compose_effect, use_exemplar, duplicate_effect) only when they ask for a new one.';

/** The server instructions: the intro, the order of work and where the rest is. Kept short; clients load it every session. */
export function serverInstructions(engineDir?: string): string {
  return joinSections([
    section('intro', engineDir),
    section('workflow', engineDir),
    { id: 'studio', title: 'Requests from the studio', body: STUDIO_REQUESTS },
    { id: 'more', title: 'More', body: FULL_PLAYBOOK },
  ]);
}

/** The studio_requests prompt: wait for what the user sends from the studio, do it, close it, wait again. */
export function studioRequestsPrompt(engineDir?: string): string {
  return [
    'Work on the requests the user sends from the studio\'s AI box until they tell you to stop.',
    '1. Call get_studio_requests with wait 120. When it answers no request, call it again (say nothing in between).',
    '2. For each request: its effect is effectId, and baseVersion is the saved version the user\'s work was based on. Do it like a change_effect request: get_effect, keep what the request does not touch, a remix_effect or edits, the critic (render_clip, or render: true on the edit) and a second view, then finish_effect with a note of one or two sentences. finish_effect closes the request with its version and the user sees it in the studio at once.',
    '3. When you cannot do a request, call update_studio_request with state failed and say why and what the user could do instead.',
    '4. Then go back to step 1.',
    'Work exactly by the playbook below, the same one the effect agent inside the app follows.',
    '',
    mcpPlaybook({ engineDir }),
  ].join('\n');
}

/** The make_effect prompt: the wish, where it goes, and the whole playbook. */
export function makeEffectPrompt(a: { wish: string; projectId?: string | undefined; effectId?: string | undefined }, engineDir?: string): string {
  const where = a.effectId
    ? `The effect is ${a.effectId}: read its references (get_effect_references) and build it there.`
    : a.projectId
      ? `Use the project ${a.projectId}: make the effect there with compose_effect (projectId), then build on it.`
      : 'First find the effect the user means, or pick a project with list_projects (or make one with create_project) for a new one.';
  return [
    `Make this game effect: "${a.wish}".`,
    where,
    'Work exactly by the playbook below, the same one the effect agent inside the app follows: references first, the brief split into parts (plan_parts) when it names more than one thing, a plan of beats, the nearest exemplar (use_exemplar) or a remix as the base for the parts it carries and own layers for the rest, reuse before you make anything, the critic (render_clip, or render: true on the edit) on its timing checks, a look from at least two views (render_clip views), variants ranked by the judge when the request leaves room for more than one take, then finish_effect with the note (naming the parts that are approximate or not done) and the link for the user.',
    '',
    mcpPlaybook({ engineDir }),
  ].join('\n');
}

/** The change_effect prompt: the change to an existing effect, and the whole playbook. */
export function changeEffectPrompt(a: { effectId: string; change: string }, engineDir?: string): string {
  return [
    `Change the effect ${a.effectId} as the user asks: "${a.change}".`,
    "Start from its latest version (get_effect) and keep what the request does not touch. Read its references (get_effect_references) first; a change in words that remix_effect reads (an element, bigger, faster, more or less debris or shake) is one remix_effect call with render: true, then refine with update_effect_layers. Check every change that matters with the critic (render_clip, or render: true) and from at least two views (render_clip views), then finish_effect with the note and give the user the link.",
    'Work exactly by the playbook below, the same one the effect agent inside the app follows.',
    '',
    mcpPlaybook({ engineDir }),
  ].join('\n');
}

/** The Claude Code skill: when to use it, and the whole playbook. */
export function skillMarkdown(engineDir?: string): string {
  return [
    '---',
    'name: pyronudge',
    'description: Make or change game VFX in PyroNudge through the pyronudge MCP tools (effects, exemplars, textures, flipbooks, sound, render_clip critic). Use whenever a request is about an effect in PyroNudge.',
    '---',
    '',
    '<!-- Generated by `npm run skill` from app/api/src/agent/prompt.ts (the in-app effect agent\'s playbook). Do not edit by hand. -->',
    '',
    'This is the playbook the effect agent inside PyroNudge works by, written for the pyronudge MCP tools. With it loaded you do not need get_playbook.',
    '',
    mcpPlaybook({ engineDir }),
    '',
  ].join('\n');
}

/** Every name in the playbook that looks like a tool (snake_case words that are tool names), for the sync test. */
export function toolNamesIn(text: string, known: Iterable<string>): string[] {
  const words = new Set(text.match(/\b[a-z]+(?:_[a-z0-9]+)+\b/g) ?? []);
  return [...known].filter((k) => words.has(k)).sort();
}
