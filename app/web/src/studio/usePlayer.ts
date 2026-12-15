import { useSyncExternalStore } from 'react';
import { MockPlayer, sharedPlayer, type FxPlayer, type PlayerState } from './player';

let fallback: MockPlayer | null = null;

/**
 * The tab's player and its state. When the build is missing, calls go to a MockPlayer so the editor still works
 * (the viewport says what to run). The state is the player's calm state: it does not change for every new frame rate
 * (the player reports one ten times a second; a page re-rendering as often runs on the thread the player runs on), so
 * `state.fps` and `state.firstFrameMs` are as of the last other change. Read the frame rate with usePlayerFps.
 */
export function usePlayer(): { player: FxPlayer; state: PlayerState; iframe: ReturnType<typeof sharedPlayer> } {
  const iframe = sharedPlayer();
  const state = useSyncExternalStore(
    (l) => iframe.subscribe(l),
    () => iframe.getCalmState(),
  );
  if (state.status === 'missing') {
    fallback ??= new MockPlayer('missing');
    return { player: fallback, state, iframe };
  }
  return { player: iframe, state, iframe };
}

/** The player's frame rate, rounded; null until the player is ready. */
export function usePlayerFps(): number | null {
  const iframe = sharedPlayer();
  return useSyncExternalStore(
    (l) => iframe.subscribe(l),
    () => {
      const s = iframe.getState();
      return s.status === 'ready' ? Math.round(s.fps) : null;
    },
  );
}
