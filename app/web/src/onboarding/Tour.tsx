// The guided tour (spec 94d.1): steps that point at parts of a screen, grouped in parts, about three minutes in all.
// Skippable at every step (Skip tour, Esc), and a part at a time (Skip this part); arrow keys move through it.

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ui from '../components/ui.module.css';
import css from './Tour.module.css';

export type TourStep = {
  /** a CSS selector, or several to try in order (the first on screen wins); a step with none on screen shows in the
   * middle */
  target?: string | string[];
  /** the part of the tour this step belongs to; Skip this part jumps to the first step of the next part */
  part?: string;
  title: string;
  body: string;
  /** one small thing to do right now, shown under the body */
  tip?: string;
};

/** The studio's tour: the parts a first user needs, in the order they would use them. */
export const STUDIO_TOUR: TourStep[] = [
  // ---- look around
  {
    part: 'Look around',
    title: 'A quick walk through the studio',
    body: 'This is where you make and change one effect. The tour has four parts: looking around, making the effect, shaping it, and keeping and exporting it. It takes about three minutes.',
    tip: 'Skip a part or the whole tour any time. Help (top right) > Take the tour brings it back.',
  },
  {
    part: 'Look around',
    target: '[data-testid="viewport"]',
    title: 'The live preview',
    body: 'Your effect plays here in a loop, in the game engine itself, on a character that moves. What you see is what your game will show.',
    tip: 'Drag to turn, scroll to zoom, right-drag to move. Space holds it at the current moment and plays it again; Home starts it over.',
  },
  {
    part: 'Look around',
    target: ['[data-testid="camera-controls"]', '[data-testid="viewport"]'],
    title: 'Camera views',
    body: 'Jump to the game camera or to top, side and front views. Fit frames the characters and the effect, Reset puts the camera back. Effect camera plays the camera moves the effect brings with it.',
    tip: 'Shortcuts: . fits, 0 resets, 7 looks from the top.',
  },
  {
    part: 'Look around',
    target: '[data-testid="status-line"]',
    title: 'The status line',
    body: 'How many layers play at once, how long the effect is, the moment and frame you are looking at, and the frame rate. Many layers at once costs performance in a game, so keep an eye on the first number.',
  },
  {
    part: 'Look around',
    target: '[aria-label="Panels"]',
    title: 'Make room',
    body: 'Show or hide the references panel, the timeline and the layers panel. Focus mode keeps only the preview and the timeline. The edges between panels can be dragged.',
    tip: 'Keys 1, 2 and 3 toggle the panels; F toggles focus mode.',
  },
  // ---- make it
  {
    part: 'Make it',
    target: '[data-testid="left-panel"]',
    title: 'Say what you want',
    body: 'Write a description, like "a fireball that leaves a trail of embers". Pictures, a video and keyframes show the look and the timing better than words; add any you have.',
  },
  {
    part: 'Make it',
    target: ['[data-section="stage"]', '[data-testid="left-panel"]'],
    title: 'The stage',
    body: 'Who casts the effect, who it hits, which move they play and the backdrop. The effect is built and previewed for this scene.',
  },
  {
    part: 'Make it',
    target: ['[data-testid="generate-effect"]', '[data-testid="left-panel"]'],
    title: 'Generate the effect',
    body: 'Generate effect builds the effect from the description and references. With an API key the in-app AI builds it step by step and you watch each step in the preview.',
    tip: 'Ctrl+Enter in the description generates too.',
  },
  {
    part: 'Make it',
    target: '[data-testid="exemplars-button"]',
    title: 'Or start from an exemplar',
    body: 'Exemplars are finished effects for common kinds: hits, projectiles, auras and more, in each look. Start from one and change it; it is often the fastest way.',
  },
  {
    part: 'Make it',
    target: ['[data-testid="ai-mode"]', '#studio-change'],
    title: 'Who the AI is',
    body: 'In-app AI uses your API key on this machine. MCP sends your words to your own Claude (Claude Code, Claude Desktop). The dot shows whether a client is connected.',
  },
  {
    part: 'Make it',
    target: '#studio-change',
    title: 'Change it in words',
    body: 'Type a change, like "more sparks at the base", and press Apply. Each change becomes a new version, so you can always go back.',
  },
  // ---- shape it
  {
    part: 'Shape it',
    target: '[data-testid="timeline"]',
    title: 'The timeline',
    body: 'Every layer of the effect is a bar: when it starts and how long it lives. Drag a bar to retime it, drag its end to make it longer, click one to select it. Shift or Ctrl+click selects several.',
  },
  {
    part: 'Shape it',
    target: ['[data-testid="layers"]', '[data-testid="right-panel"]'],
    title: 'Layers',
    body: 'An effect is a stack of layers: a core, a glow, sparks, smoke. The eye hides a layer in the preview only; the menu of each layer duplicates, moves or deletes it.',
  },
  {
    part: 'Shape it',
    target: ['[data-testid="inspector"]', '[data-testid="right-panel"]'],
    title: 'Fine-tune by hand',
    body: 'The selected layer\'s settings: color, size, speed, texture and more. Arrow keys step number fields, and every edit can be undone with Ctrl+Z.',
  },
  {
    part: 'Shape it',
    target: '[data-testid="feedback-bar"]',
    title: 'Tell the AI what is off',
    body: 'Pick feedback chips for a layer in the inspector, or for the whole effect here, and send them. The AI fixes exactly what you marked instead of guessing.',
  },
  // ---- keep it
  {
    part: 'Keep and export',
    target: '[data-testid="version-button"]',
    title: 'Versions',
    body: 'Ctrl+S (or Save version) saves a version with a note. Open any earlier one here to look at it and restore it; nothing is ever overwritten. A dot means unsaved changes.',
  },
  {
    part: 'Keep and export',
    target: '[data-testid="export-button"]',
    title: 'Into your game',
    body: 'Export downloads the effect as a Godot scene, a web player page or the graph file, ready to drop into your project.',
  },
  {
    part: 'Keep and export',
    target: '[data-testid="help-menu"]',
    title: 'When you are stuck',
    body: 'The Help menu has the user guide, the keyboard shortcuts and this tour. Press ? any time for the shortcuts.',
  },
  {
    part: 'Keep and export',
    title: 'Your turn',
    body: 'A good first try: press Space to hold the fireball, click its brightest bar in the timeline, and change its color in the inspector. Then ask the AI for a change in words and compare the versions.',
  },
];

type Rect = { top: number; left: number; width: number; height: number };

const PAD = 6;
const CARD_W = 340;

/** The part of an element that is on screen: a long list inside a scrolling panel is cut to the panel. */
function visiblePart(el: Element): Rect | null {
  const r = el.getBoundingClientRect();
  let top = r.top;
  let left = r.left;
  let bottom = r.bottom;
  let right = r.right;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p);
    if (o.overflowX === 'visible' && o.overflowY === 'visible') continue;
    const c = p.getBoundingClientRect();
    top = Math.max(top, c.top);
    left = Math.max(left, c.left);
    bottom = Math.min(bottom, c.bottom);
    right = Math.min(right, c.right);
  }
  if (right - left <= 0 || bottom - top <= 0) return null;
  return { top, left, width: right - left, height: bottom - top };
}

function rectOf(target: string | string[] | undefined): Rect | null {
  for (const selector of typeof target === 'string' ? [target] : (target ?? [])) {
    const el = document.querySelector(selector);
    if (!el) continue;
    const r = visiblePart(el);
    if (!r) continue;
    return { top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 };
  }
  return null;
}

/** The first step of the part after step i, or null in the last part (or a tour without parts). */
export function nextPartStart(steps: TourStep[], i: number): number | null {
  const part = steps[i]?.part;
  if (!part) return null;
  const n = steps.findIndex((s, k) => k > i && s.part !== part);
  return n === -1 ? null : n;
}

/** Where the card goes: beside the target where there is room, else below or above it, always on screen. */
function cardPosition(r: Rect | null, cardH: number): { top: number; left: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!r) return { top: Math.max(16, (vh - cardH) / 2), left: (vw - CARD_W) / 2 };
  const clampTop = (t: number) => Math.max(12, Math.min(t, vh - cardH - 12));
  const clampLeft = (l: number) => Math.max(12, Math.min(l, vw - CARD_W - 12));
  if (r.left + r.width + 16 + CARD_W < vw) return { top: clampTop(r.top), left: r.left + r.width + 16 };
  if (r.left - 16 - CARD_W > 0) return { top: clampTop(r.top), left: r.left - 16 - CARD_W };
  if (r.top + r.height + 16 + cardH < vh) return { top: r.top + r.height + 16, left: clampLeft(r.left) };
  if (r.top - 16 - cardH > 0) return { top: r.top - 16 - cardH, left: clampLeft(r.left) };
  // a target as big as the window (the viewport in focus mode): the card sits inside it, bottom right
  return { top: vh - cardH - 24, left: vw - CARD_W - 24 };
}

export function Tour({ steps, onDone }: { steps: TourStep[]; onDone: (how: 'finished' | 'skipped') => void }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardH, setCardH] = useState(180);
  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const step = steps[i]!;
  const last = i === steps.length - 1;
  const partEnd = useMemo(() => nextPartStart(steps, i), [steps, i]);
  const parts = useMemo(() => [...new Set(steps.map((s) => s.part).filter(Boolean))], [steps]);

  // follow the target while the layout moves (panels open, the window is resized)
  useEffect(() => {
    const update = () => setRect((old) => {
      const r = rectOf(step.target);
      // whole pixels, and a move under 2 px is ignored: a layout that settles by fractions would keep the card sliding
      const near = (a: number, b: number) => Math.abs(a - b) < 2;
      if (old && r && near(old.top, r.top) && near(old.left, r.left) && near(old.width, r.width) && near(old.height, r.height)) return old;
      return r && { top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height) };
    });
    update();
    const t = setInterval(update, 250);
    window.addEventListener('resize', update);
    return () => {
      clearInterval(t);
      window.removeEventListener('resize', update);
    };
  }, [step.target]);

  useLayoutEffect(() => {
    if (card.current) setCardH(card.current.offsetHeight);
  }, [i]);

  useEffect(() => {
    next.current?.focus();
  }, [i]);

  const go = useCallback(
    (d: number) => {
      if (d > 0 && last) onDone('finished');
      else setI((n) => Math.max(0, Math.min(steps.length - 1, n + d)));
    },
    [last, onDone, steps.length],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onDone('skipped');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        go(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        go(-1);
      }
    };
    // capture: the studio's own keys (Space, numbers) do nothing while the tour is open
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [go, onDone]);

  const pos = cardPosition(rect, cardH);
  return (
    <div className={css.layer} data-testid="tour">
      {rect ? (
        <div className={css.hole} style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }} />
      ) : (
        <div className={css.dim} />
      )}
      <div
        ref={card}
        className={css.card}
        style={{ top: pos.top, left: pos.left, width: CARD_W }}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        data-testid="tour-card"
      >
        <span className={css.count}>
          {step.part && parts.length > 1 && (
            <span data-testid="tour-part">
              Part {parts.indexOf(step.part) + 1} of {parts.length}: {step.part} ·{' '}
            </span>
          )}
          {i + 1} of {steps.length}
        </span>
        <span className={css.bar} aria-hidden>
          <span style={{ width: `${((i + 1) / steps.length) * 100}%` }} />
        </span>
        <strong id={titleId} className={css.title}>
          {step.title}
        </strong>
        <p className={css.body}>{step.body}</p>
        {step.tip && (
          <p className={css.tip} data-testid="tour-tip">
            {step.tip}
          </p>
        )}
        <div className={css.actions}>
          <span className={css.skips}>
            <button type="button" className={css.skip} onClick={() => onDone('skipped')} data-testid="tour-skip">
              Skip tour
            </button>
            {partEnd !== null && (
              <button type="button" className={css.skip} onClick={() => setI(partEnd)} data-testid="tour-skip-part">
                Skip this part
              </button>
            )}
          </span>
          <span className={ui.spacer} />
          {i > 0 && (
            <button type="button" className={ui.button} onClick={() => go(-1)}>
              Back
            </button>
          )}
          <button ref={next} type="button" className={ui.primary} onClick={() => go(1)} data-testid="tour-next">
            {last ? 'Done' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}
