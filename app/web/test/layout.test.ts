import { describe, expect, it } from 'vitest';
import {
  clampLayout,
  DEFAULT_LAYOUT,
  dragSize,
  LAYOUT_KEY,
  togglePanel,
  VIEWPORT_MIN,
  visiblePanels,
} from '../src/studio/layout';
import { readLayout, writeLayout } from '../src/studio/useLayout';

const big = { width: 1440, height: 900 };

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
}

describe('layout clamping', () => {
  it('falls back to the defaults for nothing or garbage', () => {
    expect(clampLayout(undefined, big)).toEqual(DEFAULT_LAYOUT);
    expect(clampLayout({ left: 'x', hidden: 3, folded: null }, big)).toEqual(DEFAULT_LAYOUT);
  });

  it('clamps sizes to their limits', () => {
    const l = clampLayout({ left: 10, right: 9999, timeline: 5, layersSplit: 2 }, big);
    expect(l.left).toBe(220);
    expect(l.right).toBe(520);
    expect(l.timeline).toBe(120);
    expect(l.layersSplit).toBe(0.85);
  });

  it('clamps the timeline to 60 % of the window height', () => {
    expect(clampLayout({ timeline: 800 }, { width: 1440, height: 700 }).timeline).toBe(420);
  });

  it('keeps folded sections and hidden panels', () => {
    const l = clampLayout({ hidden: { right: true }, folded: { pictures: true }, focus: true }, big);
    expect(l.hidden).toEqual({ left: false, right: true, timeline: false });
    expect(l.folded.pictures).toBe(true);
    expect(l.folded.description).toBe(false);
    expect(l.focus).toBe(true);
  });
});

describe('visible panels', () => {
  it('shows only viewport and timeline in focus mode', () => {
    const v = visiblePanels({ ...DEFAULT_LAYOUT, focus: true }, 1440);
    expect(v).toEqual({ left: false, right: false, timeline: true, prompt: false });
  });

  it('hides the right panel first, then the left, to keep the viewport at 480 px', () => {
    const l = { ...DEFAULT_LAYOUT, left: 400, right: 400 };
    expect(visiblePanels(l, 1440)).toMatchObject({ left: true, right: true });
    expect(visiblePanels(l, 1100)).toMatchObject({ left: true, right: false });
    expect(visiblePanels(l, 700)).toMatchObject({ left: false, right: false });
  });

  it('never leaves the viewport under its minimum', () => {
    for (let w = 900; w <= 1600; w += 10) {
      const l = { ...DEFAULT_LAYOUT, left: 480, right: 520 };
      const v = visiblePanels(l, w);
      const used = (v.left ? l.left + 5 : 0) + (v.right ? l.right + 5 : 0);
      expect(w - used).toBeGreaterThanOrEqual(VIEWPORT_MIN);
    }
  });

  it('brings back exactly the panels from before focus mode', () => {
    const before = { ...DEFAULT_LAYOUT, hidden: { left: false, right: true, timeline: false } };
    const focused = { ...before, focus: true };
    expect(visiblePanels({ ...focused, focus: false }, 1440)).toEqual(visiblePanels(before, 1440));
  });

  it('leaves focus mode when a side panel is asked for', () => {
    const l = togglePanel({ ...DEFAULT_LAYOUT, focus: true, hidden: { left: true, right: true, timeline: false } }, 'left');
    expect(l.focus).toBe(false);
    expect(l.hidden).toEqual({ left: false, right: true, timeline: false });
  });
});

describe('dragging an edge', () => {
  it('clamps to the limits and hides below the minimum', () => {
    expect(dragSize('left', 300, 900)).toEqual({ size: 300, hide: false });
    expect(dragSize('left', 900, 900)).toEqual({ size: 480, hide: false });
    expect(dragSize('left', 200, 900)).toEqual({ size: 220, hide: false });
    expect(dragSize('left', 100, 900).hide).toBe(true);
    expect(dragSize('timeline', 700, 900)).toEqual({ size: 540, hide: false });
  });
});

describe('stored layout', () => {
  it('round-trips through storage under one versioned key', () => {
    const s = new MemoryStorage();
    const l = { ...DEFAULT_LAYOUT, left: 400, hidden: { ...DEFAULT_LAYOUT.hidden, right: true } };
    writeLayout(s, l);
    expect([...s.data.keys()]).toEqual([LAYOUT_KEY]);
    expect(JSON.parse(s.data.get(LAYOUT_KEY)!).version).toBe(1);
    expect(readLayout(s, big)).toEqual(l);
  });

  it('ignores another version and broken JSON', () => {
    const s = new MemoryStorage();
    s.setItem(LAYOUT_KEY, JSON.stringify({ version: 99, layout: { left: 400 } }));
    expect(readLayout(s, big)).toEqual(DEFAULT_LAYOUT);
    s.setItem(LAYOUT_KEY, '{nope');
    expect(readLayout(s, big)).toEqual(DEFAULT_LAYOUT);
  });

  it('clamps stored values that do not fit the window any more', () => {
    const s = new MemoryStorage();
    writeLayout(s, { ...DEFAULT_LAYOUT, timeline: 500 });
    expect(readLayout(s, { width: 1440, height: 600 }).timeline).toBe(360);
  });
});
