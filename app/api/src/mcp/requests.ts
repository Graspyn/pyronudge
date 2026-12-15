// Studio requests and the connected MCP client (spec 94a): a new request is run hands-free when a connected client
// offers sampling with tools (the in-app agent's loop on the client's model); otherwise it waits for the client to
// take it (get_studio_requests). Its agent run's steps and end are mirrored into the request.

import type { StudioRequest } from '@fx/shared';
import type { Agent } from '../agent';
import { ApiError } from '../errors';
import type { CurrentUser, Tools } from '../tools';
import type { McpHub } from './presence';
import { createSamplingClient } from './sampling';

/** How long one model turn may take on the client (it may ask the user to approve it). */
const TURN_TIMEOUT_MS = 10 * 60_000;

export function createRequestRunner(deps: { tools: Tools; agent: Agent; hub: McpHub }) {
  const { tools, agent, hub } = deps;

  /** Runs a queued request through a sampling client, if one is connected; leaves it queued otherwise. */
  async function dispatch(user: CurrentUser, request: StudioRequest): Promise<StudioRequest> {
    const sc = hub.samplingClient(user.id);
    if (!sc) return request;
    const client = createSamplingClient((req, o) => sc.createMessage(req, o), { timeoutMs: TURN_TIMEOUT_MS, clientName: sc.name });
    let runId: string;
    try {
      const run = await agent.start(
        user,
        { effectId: request.effectId, task: request.text, ...(request.feedback ? { feedback: { notes: request.feedback.notes } } : {}) },
        { client, via: 'mcp' },
      );
      runId = run.id;
    } catch (err) {
      // busy, over today's limit, ...: the client can still take it itself
      const why = err instanceof ApiError ? err.message : 'the run could not start';
      return tools.samplingProgress(user, { id: request.id, step: `Not run hands-free (${why}); waiting for your MCP client to take it` });
    }
    const started = await tools.startSamplingRequest(user, { id: request.id, client: sc.name, runId });
    const stop = await agent.subscribe(user, { id: runId }, (e) => {
      if (e.type === 'step') void tools.samplingProgress(user, { id: request.id, step: e.step.text }).catch(() => undefined);
      if (e.type === 'end') {
        const r = e.run;
        const state = r.state === 'done' ? 'done' : r.state === 'cancelled' ? 'cancelled' : 'failed';
        void tools
          .samplingProgress(user, { id: request.id, end: { state, version: r.version, note: r.note, error: r.error } })
          .catch(() => undefined)
          .finally(() => setImmediate(() => stop()));
      }
    });
    return started;
  }

  return {
    /** POST /api/effects/:id/requests */
    async create(user: CurrentUser, input: { effectId: string } & Record<string, unknown>): Promise<StudioRequest> {
      const r = await tools.createStudioRequest(user, input);
      return dispatch(user, r);
    },

    /** POST /api/requests/:id/cancel: a sampling request's run is cancelled too. */
    async cancel(user: CurrentUser, input: { id: string }): Promise<StudioRequest> {
      const r = await tools.getStudioRequest(user, input);
      if (r.via === 'sampling' && r.runId && (r.state === 'working' || r.state === 'picked_up')) {
        await agent.cancel(user, { id: r.runId });
        return tools.getStudioRequest(user, input);
      }
      return tools.cancelStudioRequest(user, input);
    },
  };
}
