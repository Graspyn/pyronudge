// What the user has open in the studio (per browser tab), for an agent that starts without context: the studio reports
// its state (PUT /api/studio/tabs/:tab), get_open_effect reads it. Only the latest state per user and tab is kept.

import { desc, gte, lt } from 'drizzle-orm';
import {
  STUDIO_TAB_OPEN_MS,
  studioStateInput,
  studioTabId,
  type OpenEffect,
  type StudioReportAnswer,
  type StudioState,
} from '@fx/shared';
import { effects, effectVersions, projects, studioRequests, studioTabs } from '../db/schema';
import { notFound } from '../errors';
import { isId } from '../ids';
import { and, eq, isNull, type CurrentUser, type ToolDeps } from './context';
import { parseInput } from './input';

/** Rows of tabs that have not reported for a day are removed on the next write. */
const FORGET_MS = 24 * 3600_000;

/** What counts as a change by the user: everything but the playhead while the effect plays. */
const changeKey = (s: StudioState) => JSON.stringify({ ...s, playhead: s.playing ? null : s.playhead });

export function studioTools(deps: ToolDeps, now: () => Date = () => new Date()) {
  const { db } = deps;
  /** Per user and tab, the sequence number of its goodbye: a report sent before it that lands later is ignored. */
  const closedAt = new Map<string, number>();

  async function latestOf(effectId: string) {
    const [v] = await db
      .select({ number: effectVersions.number, note: effectVersions.note, createdAt: effectVersions.createdAt, studioTab: effectVersions.studioTab })
      .from(effectVersions)
      .where(eq(effectVersions.effectId, effectId))
      .orderBy(desc(effectVersions.number))
      .limit(1);
    return v ?? null;
  }

  return {
    /**
     * A studio tab says what it shows. Called when that changes and every few seconds while the tab is open; the
     * answer names the newest saved version of the effect, so the tab sees a version the AI saved.
     */
    async reportStudioTab(user: CurrentUser, input: { tabId: string } & Record<string, unknown>, seq?: number): Promise<StudioReportAnswer> {
      const { tabId: rawTab, ...rest } = input;
      const tabId = parseInput(studioTabId, rawTab);
      const state = parseInput(studioStateInput, rest);
      if (!isId(state.effectId) || !isId(state.projectId)) throw notFound('Effect');
      const [eff] = await db
        .select({ id: effects.id })
        .from(effects)
        .where(and(eq(effects.id, state.effectId), eq(effects.ownerId, user.id), eq(effects.projectId, state.projectId), isNull(effects.deletedAt)));
      if (!eff) throw notFound('Effect');

      // a report that left before this tab's goodbye but lands after it must not mark the tab open again
      const key = `${user.id}:${tabId}`;
      const closed = closedAt.get(key);
      if (seq === undefined || closed === undefined || seq > closed) {
        closedAt.delete(key);
        const t = now();
        const [before] = await db
          .select({ state: studioTabs.state })
          .from(studioTabs)
          .where(and(eq(studioTabs.userId, user.id), eq(studioTabs.tabId, tabId)));
        const changed = !before || changeKey(studioStateInput.parse(before.state)) !== changeKey(state);
        const row = { projectId: state.projectId, effectId: state.effectId, state, seenAt: t, ...(changed ? { changedAt: t } : {}) };
        await db
          .insert(studioTabs)
          .values({ userId: user.id, tabId, ...row, changedAt: t })
          .onConflictDoUpdate({ target: [studioTabs.userId, studioTabs.tabId], set: row });
        await db.delete(studioTabs).where(and(eq(studioTabs.userId, user.id), lt(studioTabs.seenAt, new Date(t.getTime() - FORGET_MS))));
      }

      const v = await latestOf(eff.id);
      return {
        latest: v
          ? { number: v.number, note: v.note, createdAt: v.createdAt.toISOString(), madeHere: v.studioTab === tabId, madeInStudio: v.studioTab !== null }
          : null,
      };
    },

    /** The tab closed (or left the studio). */
    async closeStudioTab(user: CurrentUser, input: { tabId: string }, seq?: number): Promise<{ closed: boolean }> {
      const tabId = parseInput(studioTabId, input.tabId);
      if (seq !== undefined) {
        const key = `${user.id}:${tabId}`;
        closedAt.set(key, Math.max(seq, closedAt.get(key) ?? 0));
        // tab ids are new per page load: keep the newest goodbyes only
        if (closedAt.size > 1000) closedAt.delete(closedAt.keys().next().value!);
      }
      const gone = await db
        .delete(studioTabs)
        .where(and(eq(studioTabs.userId, user.id), eq(studioTabs.tabId, tabId)))
        .returning({ tabId: studioTabs.tabId });
      return { closed: gone.length > 0 };
    },

    /**
     * get_open_effect: the effect the user is looking at in the studio. Of the tabs that reported in the last three
     * minutes, the one the user changed something in last; with none, the last one seen, marked as not open.
     */
    async getOpenEffect(user: CurrentUser, opts: { appUrl?: string } = {}): Promise<OpenEffect> {
      const t = now();
      const rows = await db
        .select({ tab: studioTabs, effectName: effects.name, projectName: projects.name, deleted: effects.deletedAt })
        .from(studioTabs)
        .innerJoin(effects, eq(effects.id, studioTabs.effectId))
        .innerJoin(projects, eq(projects.id, studioTabs.projectId))
        .where(and(eq(studioTabs.userId, user.id), gte(studioTabs.seenAt, new Date(t.getTime() - FORGET_MS))))
        .orderBy(desc(studioTabs.changedAt));
      const live = rows.filter((r) => !r.deleted && t.getTime() - r.tab.seenAt.getTime() <= STUDIO_TAB_OPEN_MS);
      const pick = live[0] ?? rows.filter((r) => !r.deleted).sort((a, b) => b.tab.seenAt.getTime() - a.tab.seenAt.getTime())[0];
      if (!pick) {
        return {
          open: false,
          message: 'The studio has no effect open. Ask the user which effect they mean, or find it with list_projects and list_effects.',
          project: null, effect: null, version: null, viewingVersion: null, unsaved: false, selectedLayers: [], playhead: 0,
          playing: false, changedAt: null, seenAt: null, link: null, otherTabs: [], requests: [],
        };
      }
      const s = studioStateInput.parse(pick.tab.state);
      const latest = await latestOf(pick.tab.effectId);
      const latestVersion = latest?.number ?? 0;
      const open = live.includes(pick);
      const app = opts.appUrl?.replace(/\/+$/, '');
      const waiting = await db
        .select({ id: studioRequests.id, text: studioRequests.text, baseVersion: studioRequests.baseVersion, createdAt: studioRequests.createdAt })
        .from(studioRequests)
        .where(and(eq(studioRequests.ownerId, user.id), eq(studioRequests.effectId, pick.tab.effectId), eq(studioRequests.state, 'queued')))
        .orderBy(studioRequests.createdAt)
        .limit(10);
      const notes = [
        open
          ? `The user has "${pick.effectName}" open in the studio (project "${pick.projectName}").`
          : `No studio tab is open now; the last effect the user had open was "${pick.effectName}" (project "${pick.projectName}"), seen ${pick.tab.seenAt.toISOString()}. Check with the user that they still mean it.`,
        s.viewingVersion !== null ? `They are looking at the older version ${s.viewingVersion} (read-only).` : '',
        s.unsaved
          ? `They have unsaved changes on top of version ${s.version}: the tools read and change the saved versions only, and the selected layer numbers are those of their unsaved layers.`
          : '',
        s.version < latestVersion && s.viewingVersion === null ? `Version ${latestVersion} is newer than the version ${s.version} their work is based on.` : '',
        s.selectedLayers.length
          ? `Selected: ${s.selectedLayers.map((l) => `layer ${l.index} (${l.name || l.type})`).join(', ')}; "this layer" means ${s.selectedLayers.length === 1 ? 'it' : 'these'}.`
          : '',
        waiting.length
          ? `The user sent ${waiting.length} request${waiting.length === 1 ? '' : 's'} from the studio's AI box for this effect (requests): take ${waiting.length === 1 ? 'it' : 'them'} with get_studio_requests and do ${waiting.length === 1 ? 'it' : 'them'}.`
          : '',
      ].filter(Boolean);
      return {
        open,
        message: notes.join(' '),
        project: { id: pick.tab.projectId, name: pick.projectName },
        effect: { id: pick.tab.effectId, name: pick.effectName, latestVersion },
        version: s.version,
        viewingVersion: s.viewingVersion,
        unsaved: s.unsaved,
        selectedLayers: s.selectedLayers,
        playhead: s.playhead,
        playing: s.playing,
        changedAt: pick.tab.changedAt.toISOString(),
        seenAt: pick.tab.seenAt.toISOString(),
        link: app ? `${app}/p/${pick.tab.projectId}/e/${pick.tab.effectId}` : null,
        otherTabs: live
          .filter((r) => r !== pick)
          .map((r) => ({
            effectId: r.tab.effectId,
            effectName: r.effectName,
            projectId: r.tab.projectId,
            version: studioStateInput.parse(r.tab.state).version,
            changedAt: r.tab.changedAt.toISOString(),
          })),
        requests: waiting.map((w) => ({ id: w.id, text: w.text, baseVersion: w.baseVersion, createdAt: w.createdAt.toISOString() })),
      };
    },
  };
}
