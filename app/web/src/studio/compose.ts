// Description -> effect graph: POST /api/projects/:id/effects/compose with { text, target, save: false }.
// A server without the route (it answers 404 "No route ...") gets composeMock below, labelled as a sample.

import { COMPOSE_TARGETS as TARGETS, parseGraph, type ComposePlan, type FxGraph } from '@fx/shared';
import { ApiRequestError } from '../api';
import knight from '../../../../effects/samples/knight__melee_hit__team_blue.fx.json';
import slam from '../../../../effects/samples/warrior_king__heavy_slam__fire.fx.json';
import meteor from '../../../../effects/samples/hero__meteor_shower__fire.fx.json';

export type { ComposePlan };

export type ComposeResult = {
  graph: FxGraph;
  notes: string[];
  plan: ComposePlan | null;
  /** True when the result came from the stand-in below, not from the API. */
  mock: boolean;
};

export type ComposeRequest = { text: string; target: string };

/** The API knows three targets; an effect with another target composes as mobile. */
export const composeTarget = (t: string) => ((TARGETS as readonly string[]).includes(t) ? t : 'mobile');

function readResult(body: unknown, mock: boolean): ComposeResult {
  const b = (body ?? {}) as { graph?: unknown; notes?: unknown; plan?: unknown };
  // the agreed answer is { graph, notes, plan }; a bare graph is accepted too
  const rawGraph = b.graph !== undefined ? b.graph : body;
  const parsed = parseGraph(rawGraph);
  if (!parsed.ok) {
    throw new ApiRequestError(502, 'invalid_graph', 'The composer returned a graph that does not pass the schema.', parsed.issues);
  }
  return {
    graph: parsed.graph,
    notes: Array.isArray(b.notes) ? b.notes.filter((n): n is string => typeof n === 'string') : [],
    plan: b.plan && typeof b.plan === 'object' ? (b.plan as ComposePlan) : null,
    mock,
  };
}

const isMissingRoute = (status: number, body: unknown) => {
  const msg = (body as { error?: { message?: unknown } } | null)?.error?.message;
  return status === 404 && typeof msg === 'string' && msg.startsWith('No route');
};

export async function composeEffect(
  projectId: string,
  req: ComposeRequest,
  { signal, fetchImpl = fetch }: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<ComposeResult> {
  let res: Response;
  try {
    res = await fetchImpl(`/api/projects/${projectId}/effects/compose`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: req.text, target: req.target, save: false }),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiRequestError(0, 'offline', 'The server cannot be reached.');
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    throw new ApiRequestError(res.status, 'error', `The server answered ${res.status}.`);
  }
  if (isMissingRoute(res.status, body)) return composeMock(req);
  if (!res.ok) {
    const e = (body as { error?: { code?: string; message?: string; details?: string[] } } | null)?.error;
    throw new ApiRequestError(res.status, e?.code ?? 'error', e?.message ?? `The server answered ${res.status}.`, e?.details ?? []);
  }
  return readResult(body, false);
}

/**
 * Stand-in while the API has no compose route: picks one of the three sample graphs by a few words of the
 * description. It does not generate anything, and the studio labels its result as a sample.
 */
export function composeMock(req: ComposeRequest): ComposeResult {
  const t = req.text.toLowerCase();
  const pick = /meteor|rain|shower|hero|ultimate|sky/.test(t)
    ? meteor
    : /slam|ground|shock|quake|heavy|stomp/.test(t)
      ? slam
      : knight;
  const graph = structuredClone(pick) as unknown as FxGraph;
  return {
    ...readResult({ graph }, true),
    notes: ['The compose endpoint is not on this server yet. This is a sample graph, not generated from the text.'],
    plan: {
      name: String(graph.name ?? 'sample'),
      archetype: '',
      element: '',
      weight: 0,
      power: 0,
      weapon: '',
      size: 0,
      seed: Number(graph.seed ?? 0),
      fit: 'poor',
      note: 'Sample graph picked by keyword while the compose endpoint is missing.',
      planner: 'rules',
    },
    mock: true,
  };
}
