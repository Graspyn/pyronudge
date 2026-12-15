// The studio tells the API what this tab shows (effect, version, selected layers, playhead), so an agent over MCP can
// ask what "this effect" is (get_open_effect). The answer to each report names the newest saved version, which is how
// the studio hears of a version the AI saved.

import { STUDIO_HEARTBEAT_MS, type StudioReportAnswer, type StudioStateInput } from '@fx/shared';
import { useEffect, useEffectEvent, useRef } from 'react';
import { api, STUDIO_TAB } from '../api';

/** How often the hook looks for a change; a change is reported at most this often. */
const CHECK_MS = 1000;

/** What counts as a change: everything but the playhead while the effect plays (the server compares the same way). */
export const presenceKey = (s: StudioStateInput) => JSON.stringify({ ...s, playhead: s.playing ? null : s.playhead });

/** Whether to report now: the state changed, or the last report is a heartbeat old. */
export function shouldReport(lastKey: string | null, lastAt: number, key: string, now: number, heartbeatMs = STUDIO_HEARTBEAT_MS): boolean {
  return key !== lastKey || now - lastAt >= heartbeatMs;
}

export type NewVersion = { number: number; fromAi: boolean };

/**
 * What to do about the newest saved version: nothing (it is open, or this tab saved it, or the user dismissed it),
 * `switch` to it (nothing unsaved, no older version open, no agent run), or `offer` it in a bar.
 */
export function newVersionAction(
  latest: StudioReportAnswer['latest'],
  tab: { version: number; dirty: boolean; viewing: boolean; agentRunning: boolean; dismissed: number },
): { action: 'none' } | { action: 'switch' | 'offer'; version: NewVersion } {
  if (!latest || latest.number <= tab.version || latest.madeHere || tab.agentRunning) return { action: 'none' };
  const version = { number: latest.number, fromAi: !latest.madeInStudio };
  if (!tab.dirty && !tab.viewing) return { action: 'switch', version };
  if (latest.number <= tab.dismissed) return { action: 'none' };
  return { action: 'offer', version };
}

/**
 * Reports `state()` while the studio is open: on a change (checked every second), on every heartbeat, and when the
 * tab comes to the front; says goodbye when the page goes. `onLatest` gets each answer's newest version.
 */
export function useStudioPresence(state: () => StudioStateInput, onLatest: (latest: StudioReportAnswer['latest']) => void) {
  const last = useRef<{ key: string | null; at: number; busy: boolean; pending: Promise<unknown> | null }>({
    key: null,
    at: 0,
    busy: false,
    pending: null,
  });
  const tick = useEffectEvent((force = false) => {
    const s = state();
    const key = presenceKey(s);
    const l = last.current;
    if (l.busy || (!force && !shouldReport(l.key, l.at, key, Date.now()))) return;
    l.busy = true;
    l.pending = api
      .reportStudio(STUDIO_TAB, s)
      .then((r) => {
        l.key = key;
        l.at = Date.now();
        onLatest(r.latest);
      })
      .catch(() => {
        // the API is gone or the effect was deleted: try again on the next heartbeat
        l.at = Date.now();
      })
      .finally(() => {
        l.busy = false;
        l.pending = null;
      });
  });

  useEffect(() => {
    tick(true);
    const timer = setInterval(() => tick(), CHECK_MS);
    const onVisible = () => tick(true);
    // A report still on its way could reach the API after the goodbye and mark the tab open again, so the goodbye is
    // sent once more when that report has landed.
    const bye = () => {
      api.closeStudio(STUDIO_TAB);
      void last.current.pending?.finally(() => api.closeStudio(STUDIO_TAB));
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pagehide', bye);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pagehide', bye);
      bye();
    };
  }, []);
}
