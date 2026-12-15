// Buttons and hint over the preview canvas: Game, Top, Side, Front, Fit and Reset, the Effect camera toggle (plays the
// graph's `camera` track; off by default, the free camera stays the default), and the one-time mouse hint.

import { useSyncExternalStore } from 'react';
import { type AngleView, viewOf } from './camera';
import css from './Studio.module.css';
import type { FxPlayer } from './player';

const VIEW_LABELS: [AngleView, string, string][] = [
  ['game', 'Game', 'Game view (Shift+1)'],
  ['top', 'Top', 'Top view (7)'],
  ['side', 'Side', 'Side view (Shift+3)'],
  ['front', 'Front', 'Front view'],
];

type ControlsPlayer = Pick<
  FxPlayer,
  | 'getCamera'
  | 'onCamera'
  | 'setView'
  | 'resetCamera'
  | 'canFit'
  | 'canEffectCamera'
  | 'setEffectCamera'
  | 'getState'
  | 'subscribe'
>;

type Props = { player: ControlsPlayer; hintSeen: boolean; hasTrack?: boolean };

/** `hasTrack`: the graph has a `camera` track with keys. */
export function CameraControls({ player, hintSeen, hasTrack = false }: Props) {
  const camera = useSyncExternalStore(
    (l) => player.onCamera(l),
    () => player.getCamera(),
    () => player.getCamera(),
  );
  const effectOn = useSyncExternalStore(
    (l) => player.subscribe(l),
    () => player.getState().effectCamera,
    () => player.getState().effectCamera,
  );
  const canEffect = player.canEffectCamera();
  const effectActive = effectOn && hasTrack && canEffect;
  const current = effectActive ? null : viewOf(camera);
  return (
    <>
      <div className={css.cameraBar} role="group" aria-label="Camera view" data-testid="camera-controls">
        {VIEW_LABELS.map(([v, label, title]) => (
          <button
            key={v}
            type="button"
            className={css.cameraButton}
            aria-pressed={current === v}
            title={title}
            onClick={() => player.setView(v)}
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className={css.cameraButton}
          title={player.canFit() ? 'Frame the characters and the effect (.)' : 'Needs a newer player build'}
          disabled={!player.canFit()}
          onClick={() => player.setView('fit')}
        >
          Fit
        </button>
        <button type="button" className={css.cameraButton} title="Reset camera (0)" onClick={() => player.resetCamera()}>
          Reset
        </button>
        <button
          type="button"
          className={css.cameraButton}
          aria-pressed={effectActive}
          title={effectTitle(canEffect, hasTrack)}
          disabled={!canEffect || !hasTrack}
          data-testid="effect-camera"
          onClick={() => player.setEffectCamera(!effectActive)}
        >
          Effect camera
        </button>
      </div>
      <div className={css.cameraHint} data-seen={hintSeen} data-testid="camera-hint" aria-hidden={hintSeen}>
        Drag to turn, wheel to zoom, right-drag to move
      </div>
    </>
  );
}

function effectTitle(canEffect: boolean, hasTrack: boolean) {
  if (!canEffect) return 'Needs a newer player build';
  return hasTrack ? "Play the effect's own camera (drag the view to leave it)" : 'This effect has no camera track';
}
