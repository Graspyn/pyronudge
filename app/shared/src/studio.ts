// What the user has open in the studio, per browser tab: reported by the studio (PUT /api/studio/tabs/:tab) and read
// by the MCP tool get_open_effect, so an agent in a new chat knows which effect "this effect" is.

import { z } from 'zod';

/** A tab id the studio makes once per tab (crypto.randomUUID, or a fallback of the same shape). */
export const studioTabId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'Not a tab id');

/** The header the studio sends with every request, so a version it saves is known as its own. */
export { STUDIO_TAB_HEADER } from './constants';

/** A tab that has not reported for this long counts as closed (background tabs report about once a minute). */
export const STUDIO_TAB_OPEN_MS = 3 * 60_000;

/** How often an open studio tab reports, also when nothing changed; the answer says whether a newer version exists. */
export const STUDIO_HEARTBEAT_MS = 5_000;

export const studioLayerRef = z.strictObject({
  /** The layer's number in the graph the user sees, from 0 (the same numbers the MCP tools use). */
  index: z.number().int().min(0).max(999),
  type: z.string().max(40),
  name: z.string().max(120).default(''),
});
export type StudioLayerRef = z.infer<typeof studioLayerRef>;

export const studioStateInput = z.strictObject({
  projectId: z.string().min(1),
  effectId: z.string().min(1),
  /** The saved version the user's work is based on. */
  version: z.number().int().min(0),
  /** An older version the user is looking at read-only (the studio's "Version n, read-only" bar); null otherwise. */
  viewingVersion: z.number().int().min(1).nullable().default(null),
  /** The user has changes that are not saved as a version yet. */
  unsaved: z.boolean().default(false),
  selectedLayers: z.array(studioLayerRef).max(200).default([]),
  /** Where the playhead is, in seconds from the start of the effect. */
  playhead: z.number().min(0).max(3600).default(0),
  playing: z.boolean().default(false),
  /** The tab is in front (document.visibilityState). */
  visible: z.boolean().default(true),
});
export type StudioStateInput = z.input<typeof studioStateInput>;
export type StudioState = z.infer<typeof studioStateInput>;

/** The answer to a report: the newest saved version of the open effect, and which tab saved it (null: the AI). */
export type StudioReportAnswer = {
  latest: { number: number; note: string; createdAt: string; madeHere: boolean; madeInStudio: boolean } | null;
};

/** What get_open_effect answers. */
export type OpenEffect = {
  open: boolean;
  /** One sentence for the agent: what is open, or that nothing is and what to do. */
  message: string;
  project: { id: string; name: string } | null;
  effect: { id: string; name: string; latestVersion: number } | null;
  /** The saved version the user's work is based on. */
  version: number | null;
  viewingVersion: number | null;
  unsaved: boolean;
  selectedLayers: StudioLayerRef[];
  playhead: number;
  playing: boolean;
  /** When the user last changed something in this tab, and when the tab last reported. */
  changedAt: string | null;
  seenAt: string | null;
  link: string | null;
  /** Other open tabs, most recently changed first. */
  otherTabs: { effectId: string; effectName: string; projectId: string; version: number; changedAt: string }[];
  /** What the user sent from the studio's AI box for this effect and no client took yet (spec 94a), oldest first. */
  requests: { id: string; text: string; baseVersion: number; createdAt: string }[];
};
