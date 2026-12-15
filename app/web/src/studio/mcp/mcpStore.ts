// MCP in the studio (spec 94a): one live connection per page to GET /api/mcp/stream, shared by everything that shows
// the MCP status (the header pill, the AI box, the first-run checks) and the studio requests. Polls when the stream
// cannot be opened, and asks for the open requests now and then (a stdio server on its own writes them without events).

import { OPEN_REQUEST_STATES, type McpImageEvent, type McpStatus, type McpStreamEvent, type StudioRequest } from '@fx/shared';
import { useEffect, useSyncExternalStore } from 'react';
import { api } from '../../api';

type State = {
  status: McpStatus | null;
  /** When the status arrived (Date.now), to count its quiet time on. */
  statusAt: number;
  /** The stream is open (false: polling, or not started). */
  live: boolean;
  /** Studio requests by effect, newest first. */
  requests: Record<string, StudioRequest[]>;
  /** Pictures being made over MCP or for the AI (spec 95b), newest first, the last few. */
  images: McpImageEvent[];
};

let state: State = { status: null, statusAt: 0, live: false, requests: {}, images: [] };
const imageListeners = new Set<(e: McpImageEvent) => void>();
/** How many picture events are kept for the studio's cards. */
const IMAGES_KEPT = 12;
const listeners = new Set<() => void>();
const watched = new Map<string, number>();
let source: EventSource | null = null;
let poll: ReturnType<typeof setInterval> | null = null;

function set(next: Partial<State>) {
  state = { ...state, ...next };
  for (const l of listeners) l();
}

/** A request as the newest word on it: replaces the one with its id (or goes first). */
export function mergeRequest(list: StudioRequest[], r: StudioRequest): StudioRequest[] {
  const i = list.findIndex((x) => x.id === r.id);
  if (i < 0) return [r, ...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (list[i]!.updatedAt > r.updatedAt) return list;
  const next = [...list];
  next[i] = r;
  return next;
}

/** A picture event as the newest word on its picture: replaces the one with its id, newest first. */
export function mergeImage(list: McpImageEvent[], e: McpImageEvent): McpImageEvent[] {
  const had = list.find((x) => x.id === e.id);
  if (had && had.at > e.at) return list;
  const rest = list.filter((x) => x.id !== e.id);
  return [e, ...rest].sort((a, b) => b.at.localeCompare(a.at)).slice(0, IMAGES_KEPT);
}

function putImage(e: McpImageEvent) {
  set({ images: mergeImage(state.images, e) });
  for (const l of imageListeners) l(e);
}

function putRequest(r: StudioRequest) {
  set({ requests: { ...state.requests, [r.effectId]: mergeRequest(state.requests[r.effectId] ?? [], r) } });
}

async function loadRequests(effectId: string) {
  try {
    const items = await api.studioRequests(effectId);
    // merged, not replaced: an event that came in while this was on its way is newer
    const list = items.reduce((acc, r) => mergeRequest(acc, r), state.requests[effectId] ?? []);
    set({ requests: { ...state.requests, [effectId]: list } });
  } catch {
    // the next look tries again
  }
}

async function loadStatus() {
  const asked = Date.now();
  try {
    const status = await api.mcpStatus();
    // a status the stream brought while this was on its way is newer: keep it
    if (state.statusAt >= asked) return;
    set({ status, statusAt: Date.now() });
  } catch {
    // offline: keep what we had
  }
}

function open() {
  if (source || typeof EventSource === 'undefined') return;
  const es = new EventSource(api.mcpStreamUrl);
  source = es;
  for (const type of ['status', 'request', 'image'] as const) {
    es.addEventListener(type, (m) => {
      const e = JSON.parse((m as MessageEvent<string>).data) as McpStreamEvent;
      if (e.type === 'status') set({ status: e.status, statusAt: Date.now(), live: true });
      else if (e.type === 'image') putImage(e.image);
      else putRequest(e.request);
    });
  }
  es.onopen = () => set({ live: true });
  es.onerror = () => {
    // the browser retries by itself; while it is down the status is asked for every few seconds
    set({ live: false });
  };
}

function start() {
  open();
  void loadStatus();
  // a slow look in any case: requests a stdio server on its own changes, and the status when the stream is down
  poll ??= setInterval(() => {
    if (!state.live) void loadStatus();
    for (const id of watched.keys()) {
      const list = state.requests[id] ?? [];
      if (!state.live || list.some((r) => OPEN_REQUEST_STATES.includes(r.state))) void loadRequests(id);
    }
  }, 4000);
}

function stop() {
  source?.close();
  source = null;
  if (poll) clearInterval(poll);
  poll = null;
  state = { ...state, live: false };
}

function subscribe(l: () => void) {
  listeners.add(l);
  if (listeners.size === 1) start();
  return () => {
    listeners.delete(l);
    if (listeners.size === 0) stop();
  };
}

const snapshot = () => state;

/** The MCP status, live (null until the first answer). Usable anywhere in the app. */
export function useMcpStatus(): McpStatus | null {
  return useSyncExternalStore(subscribe, snapshot).status;
}

/** The MCP status with the moment it arrived. */
export function useMcpStatusAt(): { status: McpStatus | null; at: number } {
  const s = useSyncExternalStore(subscribe, snapshot);
  return { status: s.status, at: s.statusAt };
}

/** The studio requests of an effect, newest first, live. */
export function useStudioRequests(effectId: string): StudioRequest[] {
  const s = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => {
    watched.set(effectId, (watched.get(effectId) ?? 0) + 1);
    void loadRequests(effectId);
    return () => {
      const n = (watched.get(effectId) ?? 1) - 1;
      if (n <= 0) watched.delete(effectId);
      else watched.set(effectId, n);
    };
  }, [effectId]);
  return s.requests[effectId] ?? EMPTY;
}
const EMPTY: StudioRequest[] = [];

/** The pictures being made for an effect (and those not tied to one), newest first, live. */
export function useMcpImages(effectId: string): McpImageEvent[] {
  const s = useSyncExternalStore(subscribe, snapshot);
  return s.images.filter((e) => e.effectId === effectId || e.effectId === null);
}

/** The newest picture event of any effect (the pill shows a step while one is on its way). */
export function useLatestMcpImage(): McpImageEvent | null {
  return useSyncExternalStore(subscribe, snapshot).images[0] ?? null;
}

/** Called for every picture event as it arrives (to refresh the lists it changes). */
export function useOnMcpImage(listener: (e: McpImageEvent) => void) {
  useEffect(() => {
    imageListeners.add(listener);
    return () => {
      imageListeners.delete(listener);
    };
  }, [listener]);
}

/** A request the studio just sent (the answer of the POST), before the stream brings it. */
export const noteRequest = putRequest;

/** Asks for the status again now (after Test connection). */
export const refreshMcpStatus = loadStatus;
