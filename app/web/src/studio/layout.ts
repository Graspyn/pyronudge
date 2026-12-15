// Panel layout of the studio: sizes, hidden panels, folded sections, focus mode. Pure functions; the hook that
// stores it is in useLayout.ts.

import { clampCamera, DEFAULT_CAMERA, sameCamera, type CameraState } from './camera';

export const LAYOUT_KEY = 'fx.studio.layout';
export const LAYOUT_VERSION = 1;

export const SECTIONS = ['description', 'pictures', 'video', 'keyframes', 'generate', 'stage'] as const;
export type SectionId = (typeof SECTIONS)[number];

export type PanelId = 'left' | 'right' | 'timeline';

export type Layout = {
  left: number;
  right: number;
  timeline: number;
  /** Share of the right panel's height the layer list takes, 0.15 to 0.85. */
  layersSplit: number;
  hidden: Record<PanelId, boolean>;
  folded: Record<SectionId, boolean>;
  focus: boolean;
  /** The preview camera per effect id. Effects at the default game view are not listed. */
  cameras: Record<string, CameraState>;
  /** The viewport hint ("Drag to turn...") has done its job: the user moved the camera once. */
  hintSeen: boolean;
};

/** How many effects keep a stored camera; the least recently moved one drops out. */
export const MAX_CAMERAS = 50;

export const LIMITS = {
  left: { min: 220, max: 480, def: 280 },
  right: { min: 260, max: 520, def: 320 },
  timeline: { min: 120, maxShare: 0.6, def: 220 },
  split: { min: 0.15, max: 0.85, def: 0.42 },
} as const;

/** The viewport never gets narrower than this. */
export const VIEWPORT_MIN = 480;
/** Width of a drag edge. */
export const EDGE = 5;

export const DEFAULT_LAYOUT: Layout = {
  left: LIMITS.left.def,
  right: LIMITS.right.def,
  timeline: LIMITS.timeline.def,
  layersSplit: LIMITS.split.def,
  hidden: { left: false, right: false, timeline: false },
  folded: { description: false, pictures: false, video: true, keyframes: true, generate: true, stage: true },
  focus: false,
  cameras: {},
  hintSeen: false,
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finite = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

export const timelineMax = (windowHeight: number) =>
  Math.max(LIMITS.timeline.min, Math.floor(windowHeight * LIMITS.timeline.maxShare));

/**
 * Makes any stored value fit: unknown or broken fields fall back to the defaults, sizes are clamped to their limits
 * and to the window.
 */
export function clampLayout(raw: unknown, win: { width: number; height: number }): Layout {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Layout, unknown>>;
  const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
  const hidden = obj(r.hidden);
  const folded = obj(r.folded);
  // the side panels may not leave the viewport less than its minimum
  const room = Math.max(0, win.width - VIEWPORT_MIN - 2 * EDGE);
  const left = clamp(finite(r.left, LIMITS.left.def), LIMITS.left.min, Math.max(LIMITS.left.min, Math.min(LIMITS.left.max, room)));
  const right = clamp(
    finite(r.right, LIMITS.right.def),
    LIMITS.right.min,
    Math.max(LIMITS.right.min, Math.min(LIMITS.right.max, room)),
  );
  return {
    left: Math.round(left),
    right: Math.round(right),
    timeline: Math.round(clamp(finite(r.timeline, LIMITS.timeline.def), LIMITS.timeline.min, timelineMax(win.height))),
    layersSplit: clamp(finite(r.layersSplit, LIMITS.split.def), LIMITS.split.min, LIMITS.split.max),
    hidden: {
      left: hidden.left === true,
      right: hidden.right === true,
      timeline: hidden.timeline === true,
    },
    folded: Object.fromEntries(
      SECTIONS.map((s) => [s, typeof folded[s] === 'boolean' ? folded[s] : DEFAULT_LAYOUT.folded[s]]),
    ) as Record<SectionId, boolean>,
    focus: r.focus === true,
    cameras: cleanCameras(r.cameras),
    hintSeen: r.hintSeen === true,
  };
}

function cleanCameras(raw: unknown): Record<string, CameraState> {
  const out: Record<string, CameraState> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, c] of Object.entries(raw as Record<string, unknown>).slice(-MAX_CAMERAS)) {
    if (c && typeof c === 'object') out[id] = clampCamera(c);
  }
  return out;
}

/** The camera list with `camera` stored for the effect (or the entry removed when it is the default game view). */
export function putCamera(cameras: Record<string, CameraState>, effectId: string, camera: CameraState) {
  const rest = Object.fromEntries(Object.entries(cameras).filter(([id]) => id !== effectId));
  if (sameCamera(camera, DEFAULT_CAMERA, 0.5)) return rest;
  return Object.fromEntries(Object.entries({ ...rest, [effectId]: camera }).slice(-MAX_CAMERAS));
}

/**
 * Which panels are on screen. Focus mode shows only viewport and timeline. When the window is too narrow for the
 * viewport's minimum, the right panel goes first, then the left. These are not stored: a wider window brings them back.
 */
export function visiblePanels(layout: Layout, windowWidth: number): Record<PanelId, boolean> & { prompt: boolean } {
  let left = !layout.hidden.left && !layout.focus;
  let right = !layout.hidden.right && !layout.focus;
  const timeline = !layout.hidden.timeline;
  const used = () => (left ? layout.left + EDGE : 0) + (right ? layout.right + EDGE : 0);
  if (right && windowWidth - used() < VIEWPORT_MIN) right = false;
  if (left && windowWidth - used() < VIEWPORT_MIN) left = false;
  return { left, right, timeline, prompt: !layout.focus };
}

/**
 * Size after dragging an edge to `raw` px. Below the minimum the panel hides (with a little slack so it does not
 * flicker at the limit).
 */
export function dragSize(panel: PanelId, raw: number, windowHeight: number): { size: number; hide: boolean } {
  const lim =
    panel === 'timeline'
      ? { min: LIMITS.timeline.min, max: timelineMax(windowHeight) }
      : { min: LIMITS[panel].min, max: LIMITS[panel].max };
  if (raw < lim.min - 40) return { size: lim.min, hide: true };
  return { size: Math.round(clamp(raw, lim.min, lim.max)), hide: false };
}

export const defaultSize = (panel: PanelId) => LIMITS[panel].def;

export function togglePanel(layout: Layout, panel: PanelId): Layout {
  if (layout.focus && panel !== 'timeline') {
    // leaving focus mode by asking for a side panel: show it, keep the rest as it was before focus mode
    return { ...layout, focus: false, hidden: { ...layout.hidden, [panel]: false } };
  }
  return { ...layout, hidden: { ...layout.hidden, [panel]: !layout.hidden[panel] } };
}
