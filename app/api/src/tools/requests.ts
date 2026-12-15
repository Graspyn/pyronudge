// Studio requests (spec 94a): what the user types into the studio's AI box while it is in MCP mode. The text waits
// as a row (queued) until the connected MCP client takes it (get_studio_requests) or the server runs it through the
// client's model (sampling). Its tool calls stream in as steps; it ends done (the version it made) or failed (why).

import { and, desc, eq, gt, inArray, lt, max, sql } from 'drizzle-orm';
import {
  feedbackRequestText,
  OPEN_REQUEST_STATES,
  studioRequestInput,
  updateStudioRequestInput,
  type StudioRequest,
  type StudioRequestState,
} from '@fx/shared';
import { effects, effectVersions, studioRequests } from '../db/schema';
import { feedbackHints } from '../knowledge/feedback';
import { readStats } from '../knowledge/read';
import { ApiError, notFound } from '../errors';
import { isId, newId } from '../ids';
import { isNull, type CurrentUser, type ToolDeps } from './context';
import { parseInput } from './input';

type Row = typeof studioRequests.$inferSelect;

/** Steps kept per request: the newest ones. */
const MAX_STEPS = 60;
/** A taken request whose client went quiet for this long after it saved a version counts as done. */
export const SETTLE_MS = 2 * 60_000;
/** A taken request with no tool call for this long and no version: back to the queue, for the next client. */
export const STALE_PICK_MS = 10 * 60_000;
/** A request the client works on with no tool call for this long and no version: failed. */
export const STALE_WORK_MS = 20 * 60_000;

/** Tool names in plain words for the step lines (the rest are shown as they are). */
const TOOL_WORDS: Record<string, string> = {
  get_open_effect: 'Looked at what is open',
  get_studio_requests: 'Took the request',
  get_effect: 'Read the effect',
  get_effect_references: 'Read the references',
  view_reference: 'Looked at a reference',
  update_effect_layers: 'Changed layers',
  save_effect_version: 'Saved a version',
  remix_effect: 'Remixed the effect',
  use_exemplar: 'Started from an exemplar',
  apply_style_pack: 'Applied a style pack',
  compose_effect: 'Composed a base',
  render_clip: 'Watched it in motion',
  render_frames: 'Rendered frames',
  check_bar: 'Checked it against the bar',
  measure_perf: 'Measured the cost',
  make_texture: 'Made a texture',
  make_flipbook: 'Made a flipbook',
  make_sim_flipbook: 'Simulated a flipbook',
  make_sound: 'Made a sound',
  set_layer_texture: 'Set a layer texture',
  set_stage: 'Set the stage',
  finish_effect: 'Finished',
};
export const toolWords = (name: string) => TOOL_WORDS[name] ?? name.replace(/_/g, ' ');

export function toRequest(r: Row): StudioRequest {
  return {
    id: r.id,
    projectId: r.projectId,
    effectId: r.effectId,
    text: r.text,
    state: r.state as StudioRequestState,
    via: (r.via as StudioRequest['via']) ?? null,
    client: r.client,
    baseVersion: r.baseVersion,
    steps: (r.steps as StudioRequest['steps']) ?? [],
    version: r.versionNumber,
    note: r.note,
    error: r.error,
    runId: r.runId,
    feedback: (r.feedback as StudioRequest['feedback']) ?? null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function requestTools(deps: ToolDeps, now: () => Date = () => new Date()) {
  const { db } = deps;
  const tell = (r: Row) => {
    try {
      deps.onStudioRequest?.(r.ownerId, toRequest(r));
    } catch {
      // a listener never breaks the request
    }
  };

  async function ownedRequest(user: CurrentUser, id: unknown): Promise<Row> {
    if (!isId(id)) throw notFound('Request');
    const [row] = await db.select().from(studioRequests).where(and(eq(studioRequests.id, id), eq(studioRequests.ownerId, user.id)));
    if (!row) throw notFound('Request');
    return row;
  }

  async function update(id: string, set: Partial<typeof studioRequests.$inferInsert>): Promise<Row> {
    const [row] = await db
      .update(studioRequests)
      .set({ ...set, updatedAt: now() })
      .where(eq(studioRequests.id, id))
      .returning();
    tell(row!);
    return row!;
  }

  const withStep = (r: Row, text: string) => [...((r.steps as StudioRequest['steps']) ?? []), { at: now().toISOString(), text }].slice(-MAX_STEPS);

  /** The newest version of the effect made over MCP after a moment, if any. */
  async function mcpVersionSince(effectId: string, since: Date): Promise<number | null> {
    const [v] = await db
      .select({ n: max(effectVersions.number) })
      .from(effectVersions)
      .where(and(eq(effectVersions.effectId, effectId), eq(effectVersions.via, 'mcp'), gt(effectVersions.createdAt, since)));
    return v?.n ?? null;
  }

  async function latestNumber(effectId: string): Promise<number> {
    const [v] = await db.select({ n: max(effectVersions.number) }).from(effectVersions).where(eq(effectVersions.effectId, effectId));
    return v?.n ?? 0;
  }

  return {
    /** POST /api/effects/:id/requests: the user's text for the MCP client, queued. */
    async createStudioRequest(user: CurrentUser, input: { effectId: string } & Record<string, unknown>): Promise<StudioRequest> {
      const { effectId, ...rest } = input;
      const req = parseInput(studioRequestInput, rest);
      if (!isId(effectId)) throw notFound('Effect');
      const [eff] = await db
        .select({ id: effects.id, projectId: effects.projectId })
        .from(effects)
        .where(and(eq(effects.id, effectId), eq(effects.ownerId, user.id), isNull(effects.deletedAt)));
      if (!eff) throw notFound('Effect');
      const open = await db
        .select({ n: sql<number>`count(*)` })
        .from(studioRequests)
        .where(and(eq(studioRequests.ownerId, user.id), inArray(studioRequests.state, [...OPEN_REQUEST_STATES])));
      if (Number(open[0]?.n ?? 0) >= 20) {
        throw new ApiError(429, 'too_many_requests', 'Twenty requests are already waiting for your MCP client. Let it catch up, or cancel some.');
      }
      const t = now();
      const [row] = await db
        .insert(studioRequests)
        .values({
          id: newId(),
          ownerId: user.id,
          projectId: eff.projectId,
          effectId: eff.id,
          text: req.text ?? feedbackRequestText(req.feedback!.notes),
          state: 'queued',
          // the notes, and what people's kept fixes say about the same chips on the same layer kinds (spec 97a)
          feedback: req.feedback ? { notes: req.feedback.notes, hints: feedbackHints(readStats(deps.knowledgeDir), req.feedback.notes) } : null,
          baseVersion: req.baseVersion ?? (await latestNumber(eff.id)),
          steps: [{ at: t.toISOString(), text: 'Sent to your MCP client' }],
          createdAt: t,
          updatedAt: t,
        })
        .returning();
      tell(row!);
      return toRequest(row!);
    },

    /** The requests of an effect for the studio, newest first: the open ones and the last few that ended. */
    async listStudioRequests(user: CurrentUser, input: { effectId: string; limit?: number }): Promise<StudioRequest[]> {
      if (!isId(input.effectId)) throw notFound('Effect');
      const rows = await db
        .select()
        .from(studioRequests)
        .where(and(eq(studioRequests.ownerId, user.id), eq(studioRequests.effectId, input.effectId)))
        .orderBy(desc(studioRequests.createdAt))
        .limit(Math.min(Math.max(input.limit ?? 10, 1), 50));
      return rows.map(toRequest);
    },

    async getStudioRequest(user: CurrentUser, input: { id: string }): Promise<StudioRequest> {
      return toRequest(await ownedRequest(user, input.id));
    },

    /** The requests that wait for a client (queued), oldest first; optionally of one effect. Reads only. */
    async pendingStudioRequests(user: CurrentUser, input: { effectId?: string | undefined } = {}): Promise<StudioRequest[]> {
      const rows = await db
        .select()
        .from(studioRequests)
        .where(
          and(
            eq(studioRequests.ownerId, user.id),
            eq(studioRequests.state, 'queued'),
            ...(input.effectId && isId(input.effectId) ? [eq(studioRequests.effectId, input.effectId)] : []),
          ),
        )
        .orderBy(studioRequests.createdAt)
        .limit(20);
      return rows.map(toRequest);
    },

    /**
     * get_studio_requests: the queued requests (of one effect, or all), marked as taken by `client`, oldest first;
     * also the ones this client took before and has not closed.
     */
    async takeStudioRequests(user: CurrentUser, input: { effectId?: string | undefined; client: string }): Promise<StudioRequest[]> {
      const scope = input.effectId && isId(input.effectId) ? [eq(studioRequests.effectId, input.effectId)] : [];
      const queued = await db
        .select()
        .from(studioRequests)
        .where(and(eq(studioRequests.ownerId, user.id), eq(studioRequests.state, 'queued'), ...scope))
        .orderBy(studioRequests.createdAt)
        .limit(10);
      const taken: Row[] = [];
      for (const r of queued) {
        const t = now();
        // only if it is still queued: two clients never take the same request
        const [row] = await db
          .update(studioRequests)
          .set({ state: 'picked_up', via: 'client', client: input.client.slice(0, 120), pickedAt: t, updatedAt: t, steps: withStep(r, `Picked up by ${input.client}`) })
          .where(and(eq(studioRequests.id, r.id), eq(studioRequests.state, 'queued')))
          .returning();
        if (row) {
          tell(row);
          taken.push(row);
        }
      }
      const mine = await db
        .select()
        .from(studioRequests)
        .where(
          and(
            eq(studioRequests.ownerId, user.id),
            inArray(studioRequests.state, ['picked_up', 'working']),
            eq(studioRequests.via, 'client'),
            eq(studioRequests.client, input.client.slice(0, 120)),
            ...scope,
          ),
        )
        .orderBy(studioRequests.createdAt);
      const ids = new Set(taken.map((r) => r.id));
      return [...taken, ...mine.filter((r) => !ids.has(r.id))].map(toRequest);
    },

    /** update_studio_request: the client says it works on it, finished it (with the version) or cannot do it. */
    async updateStudioRequest(user: CurrentUser, input: unknown): Promise<StudioRequest> {
      const req = parseInput(updateStudioRequestInput, input);
      const row = await ownedRequest(user, req.requestId);
      if (!OPEN_REQUEST_STATES.includes(row.state as StudioRequestState)) {
        throw new ApiError(409, 'request_closed', `This request is already ${row.state.replace('_', ' ')}.`);
      }
      if (row.via === 'sampling') throw new ApiError(409, 'request_sampling', 'The server runs this request itself; it closes when its run ends.');
      if (req.state === 'working') {
        return toRequest(await update(row.id, { state: 'working', via: row.via ?? 'client', steps: withStep(row, 'Working on it') }));
      }
      if (req.state === 'failed') {
        const error = req.error || req.note || 'Your MCP client could not do this request.';
        return toRequest(await update(row.id, { state: 'failed', error, steps: withStep(row, 'Stopped') }));
      }
      const version = req.version ?? (await mcpVersionSince(row.effectId, row.pickedAt ?? row.createdAt)) ?? row.versionNumber;
      return toRequest(
        await update(row.id, {
          state: 'done',
          versionNumber: version ?? null,
          note: req.note ?? row.note,
          steps: withStep(row, version ? `Done: version ${version}` : 'Done'),
        }),
      );
    },

    /** The user cancels a request that has not ended (a sampling run is cancelled by the caller). */
    async cancelStudioRequest(user: CurrentUser, input: { id: string }): Promise<StudioRequest> {
      const row = await ownedRequest(user, input.id);
      if (!OPEN_REQUEST_STATES.includes(row.state as StudioRequestState)) return toRequest(row);
      return toRequest(await update(row.id, { state: 'cancelled', steps: withStep(row, 'Cancelled in the studio') }));
    },

    /**
     * A tool call of an MCP client: the open request of that effect taken by that client becomes working, and the call
     * is its next step; a version the call saved is remembered. Calls without an effect, or of another client, change
     * nothing. Never throws.
     */
    async noteToolCall(user: CurrentUser, input: { client: string; tool: string; effectId: string | null; ok: boolean }): Promise<void> {
      if (!input.effectId || !isId(input.effectId) || input.tool === 'get_studio_requests' || input.tool === 'update_studio_request') return;
      try {
        const rows = await db
          .select()
          .from(studioRequests)
          .where(
            and(
              eq(studioRequests.ownerId, user.id),
              eq(studioRequests.effectId, input.effectId),
              inArray(studioRequests.state, ['picked_up', 'working']),
              eq(studioRequests.via, 'client'),
              eq(studioRequests.client, input.client.slice(0, 120)),
            ),
          )
          .orderBy(studioRequests.createdAt)
          .limit(1);
        const r = rows[0];
        if (!r) return;
        const version = await mcpVersionSince(r.effectId, r.pickedAt ?? r.createdAt);
        await update(r.id, {
          state: 'working',
          steps: withStep(r, `${toolWords(input.tool)}${input.ok ? '' : ' (failed)'}`),
          ...(version !== null ? { versionNumber: version } : {}),
        });
      } catch {
        // the request's bookkeeping never breaks the tool call
      }
    },

    /** finish_effect saved a version: the open request of that effect taken by that client is done with it. */
    async finishRequestsOf(user: CurrentUser, input: { client: string; effectId: string; version: number; note: string }): Promise<StudioRequest[]> {
      const rows = await db
        .select()
        .from(studioRequests)
        .where(
          and(
            eq(studioRequests.ownerId, user.id),
            eq(studioRequests.effectId, input.effectId),
            inArray(studioRequests.state, ['picked_up', 'working']),
            eq(studioRequests.via, 'client'),
            eq(studioRequests.client, input.client.slice(0, 120)),
          ),
        );
      const out: StudioRequest[] = [];
      for (const r of rows) {
        out.push(
          toRequest(await update(r.id, { state: 'done', versionNumber: input.version, note: input.note.slice(0, 1000), steps: withStep(r, `Done: version ${input.version}`) })),
        );
      }
      return out;
    },

    /** The server runs a request through the client's model (sampling): it is that client's, as an agent run. */
    async startSamplingRequest(user: CurrentUser, input: { id: string; client: string; runId: string }): Promise<StudioRequest> {
      const row = await ownedRequest(user, input.id);
      const t = now();
      return toRequest(
        await update(row.id, {
          state: 'working',
          via: 'sampling',
          client: input.client.slice(0, 120),
          runId: input.runId,
          pickedAt: t,
          steps: withStep(row, `Running on ${input.client}'s model (sampling)`),
        }),
      );
    },

    /** A step, the end or a failure of a sampling request, from its agent run. */
    async samplingProgress(
      user: CurrentUser,
      input: { id: string; step?: string; end?: { state: 'done' | 'failed' | 'cancelled'; version: number | null; note: string | null; error: string | null } },
    ): Promise<StudioRequest> {
      const row = await ownedRequest(user, input.id);
      if (!OPEN_REQUEST_STATES.includes(row.state as StudioRequestState)) return toRequest(row);
      if (input.end) {
        const e = input.end;
        return toRequest(
          await update(row.id, {
            state: e.state,
            versionNumber: e.version,
            note: e.note,
            error: e.error,
            steps: withStep(row, e.state === 'done' ? `Done${e.version ? `: version ${e.version}` : ''}` : e.state === 'failed' ? 'Stopped' : 'Cancelled'),
          }),
        );
      }
      return toRequest(await update(row.id, { steps: withStep(row, input.step ?? '') }));
    },

    /**
     * Requests whose client went quiet: done with the version it saved (after two minutes), back to the queue when it
     * was only taken (ten minutes), failed when it was worked on without a version (twenty minutes). Sampling
     * requests end with their run. Returns how many changed.
     */
    async sweepStudioRequests(): Promise<number> {
      const t = now().getTime();
      const rows = await db
        .select()
        .from(studioRequests)
        .where(and(inArray(studioRequests.state, ['picked_up', 'working']), eq(studioRequests.via, 'client'), lt(studioRequests.updatedAt, new Date(t - SETTLE_MS))));
      let n = 0;
      for (const r of rows) {
        const quiet = t - r.updatedAt.getTime();
        const version = r.versionNumber ?? (await mcpVersionSince(r.effectId, r.pickedAt ?? r.createdAt));
        if (version !== null) {
          await update(r.id, {
            state: 'done',
            versionNumber: version,
            note: r.note ?? 'Your MCP client saved this version and went quiet without closing the request.',
            steps: withStep(r, `Done: version ${version}`),
          });
          n++;
        } else if (r.state === 'picked_up' && quiet > STALE_PICK_MS) {
          await update(r.id, { state: 'queued', via: null, client: null, pickedAt: null, steps: withStep(r, `Back in the queue: ${r.client ?? 'the client'} did not start on it`) });
          n++;
        } else if (r.state === 'working' && quiet > STALE_WORK_MS) {
          await update(r.id, {
            state: 'failed',
            error: `${r.client ?? 'Your MCP client'} stopped working on it without saving a version.`,
            steps: withStep(r, 'Stopped'),
          });
          n++;
        }
      }
      return n;
    },

    /** Sampling requests that were running when the server stopped cannot go on. */
    async recoverStudioRequests(): Promise<number> {
      const rows = await db
        .update(studioRequests)
        .set({ state: 'failed', error: 'The server restarted while it ran this request. Send it again.', updatedAt: now() })
        .where(and(eq(studioRequests.via, 'sampling'), inArray(studioRequests.state, [...OPEN_REQUEST_STATES])))
        .returning({ id: studioRequests.id });
      return rows.length;
    },
  };
}
