// The free camera of the preview: its state, limits and the named views. Pure; the player (player.ts) and the stored
// layout (layout.ts) both use it. The limits are the ones of `engine/player.gd`.

export type CameraState = {
  /** Degrees around the target, 0 = looking along -z (the game view's side). */
  yaw: number;
  /** Degrees above the ground, -5 to 89. */
  pitch: number;
  /** Units from the target, 1.5 to 160 (four times the game view's distance). */
  distance: number;
  target: [number, number, number];
};

/** The views with fixed angles. */
export type AngleView = 'game' | 'top' | 'side' | 'front';
/** `fit` frames the stage's characters and the effect's layers at the current yaw and pitch; only the player can do it. */
export type CameraView = AngleView | 'fit';

export const CAMERA_VIEWS: readonly AngleView[] = ['game', 'top', 'side', 'front'];

/** Distance of the game view: the fight camera, 40 units out (`GAME_DIST` in engine/player.gd). */
export const GAME_DISTANCE = 40;

export const CAMERA_LIMITS = {
  pitch: { min: -5, max: 89 },
  distance: { min: 1.5, max: GAME_DISTANCE * 4 },
  /** The target stays within +-18 units on the ground (the stage is 40 x 40) and up to 6 units high. */
  stage: 18,
  height: 6,
} as const;

/** The game view (what renders for scoring): the fight camera, 40 units out, aimed at chest height. */
export const DEFAULT_CAMERA: CameraState = { yaw: 0, pitch: 64, distance: GAME_DISTANCE, target: [0, 0.9, 0] };

/** Yaw and pitch of each named view. The game view also has the default distance and target. */
export const VIEW_ANGLES: Record<AngleView, { yaw: number; pitch: number }> = {
  game: { yaw: 0, pitch: DEFAULT_CAMERA.pitch },
  top: { yaw: 0, pitch: CAMERA_LIMITS.pitch.max },
  side: { yaw: 90, pitch: 0 },
  front: { yaw: 0, pitch: 0 },
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const wrapYaw = (y: number) => ((((y + 180) % 360) + 360) % 360) - 180;

/** Makes any value a valid camera: missing fields keep `base`, numbers are clamped to the limits. */
export function clampCamera(raw: unknown, base: CameraState = DEFAULT_CAMERA): CameraState {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const t = Array.isArray(r.target) ? (r.target as unknown[]) : [];
  return {
    yaw: wrapYaw(num(r.yaw, base.yaw)),
    pitch: clamp(num(r.pitch, base.pitch), CAMERA_LIMITS.pitch.min, CAMERA_LIMITS.pitch.max),
    distance: clamp(num(r.distance, base.distance), CAMERA_LIMITS.distance.min, CAMERA_LIMITS.distance.max),
    target: [
      clamp(num(t[0], base.target[0]), -CAMERA_LIMITS.stage, CAMERA_LIMITS.stage),
      clamp(num(t[1], base.target[1]), 0, CAMERA_LIMITS.height),
      clamp(num(t[2], base.target[2]), -CAMERA_LIMITS.stage, CAMERA_LIMITS.stage),
    ],
  };
}

export function sameCamera(a: CameraState, b: CameraState, eps = 0.001): boolean {
  return (
    Math.abs(a.yaw - b.yaw) < eps &&
    Math.abs(a.pitch - b.pitch) < eps &&
    Math.abs(a.distance - b.distance) < eps &&
    a.target.every((v, i) => Math.abs(v - b.target[i]!) < eps)
  );
}

/** The camera after choosing a view: the named angles; the game view also resets distance and target. */
export function viewCamera(view: CameraView, current: CameraState): CameraState {
  if (view === 'fit') return clampCamera(current, current); // the stage is in the player; this side cannot frame it
  if (view === 'game') return DEFAULT_CAMERA;
  return clampCamera(VIEW_ANGLES[view], current);
}

/** Which named view the camera shows (angles within 1 degree; distance and target are free), or null. */
export function viewOf(c: CameraState): AngleView | null {
  for (const v of CAMERA_VIEWS) {
    const a = VIEW_ANGLES[v];
    if (Math.abs(wrapYaw(c.yaw - a.yaw)) < 1 && Math.abs(c.pitch - a.pitch) < 1) return v;
  }
  return null;
}
