// The studio layout, remembered in localStorage under one versioned key. Only this hook knows where the layout is
// stored, so it can move to the server later without touching the screen.

import { useCallback, useEffect, useState } from 'react';
import { clampLayout, LAYOUT_KEY, LAYOUT_VERSION, type Layout } from './layout';

type Stored = { version: number; layout: unknown };

const windowSize = () => ({ width: window.innerWidth, height: window.innerHeight });

export function readLayout(storage: Pick<Storage, 'getItem'> | null, win: { width: number; height: number }): Layout {
  let raw: unknown = undefined;
  try {
    const text = storage?.getItem(LAYOUT_KEY);
    const parsed = text ? (JSON.parse(text) as Stored) : null;
    if (parsed && parsed.version === LAYOUT_VERSION) raw = parsed.layout;
  } catch {
    // private mode, blocked storage or a broken value: start from the defaults
  }
  return clampLayout(raw, win);
}

export function writeLayout(storage: Pick<Storage, 'setItem'> | null, layout: Layout) {
  try {
    storage?.setItem(LAYOUT_KEY, JSON.stringify({ version: LAYOUT_VERSION, layout } satisfies Stored));
  } catch {
    // not stored this time; the layout still works
  }
}

const storage = (): Storage | null => {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
};

/** The layout and a setter. Values are clamped to the window on load and when the window is resized. */
export function useLayout(): [Layout, (update: (l: Layout) => Layout) => void, { width: number; height: number }] {
  const [win, setWin] = useState(windowSize);
  const [layout, setLayoutState] = useState(() => readLayout(storage(), windowSize()));

  useEffect(() => {
    const onResize = () => {
      const w = windowSize();
      setWin(w);
      setLayoutState((l) => clampLayout(l, w));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => writeLayout(storage(), layout), [layout]);

  const setLayout = useCallback((update: (l: Layout) => Layout) => setLayoutState((l) => update(l)), []);
  return [layout, setLayout, win];
}
