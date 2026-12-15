import type { FxGraph } from '@fx/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGraphSender, LOOP_GAP, MockPlayer, PlayClock } from '../src/studio/player';

const graph = (n: number): FxGraph => ({ format: 'fxgraph', version: '0.1', length: n, layers: [] });

describe('sending graphs to the player', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads 120 ms after the last edit, only the last graph', () => {
    const p = new MockPlayer();
    const s = createGraphSender(p, 120);
    s.send(graph(1));
    vi.advanceTimersByTime(100);
    s.send(graph(2));
    vi.advanceTimersByTime(100);
    s.send(graph(3));
    vi.advanceTimersByTime(119);
    expect(p.loads).toBe(0);
    vi.advanceTimersByTime(1);
    expect(p.loads).toBe(1);
    expect(p.calls).toEqual([{ fn: 'load', graph: graph(3) }]);
  });

  it('loads at once with now(), and flush() sends what is pending', () => {
    const p = new MockPlayer();
    const s = createGraphSender(p, 120);
    s.now(graph(1));
    expect(p.loads).toBe(1);
    s.send(graph(2));
    s.flush();
    expect(p.loads).toBe(2);
    vi.advanceTimersByTime(500);
    expect(p.loads).toBe(2);
  });

  it('cancel() drops a pending graph', () => {
    const p = new MockPlayer();
    const s = createGraphSender(p, 120);
    s.send(graph(1));
    s.cancel();
    vi.advanceTimersByTime(500);
    expect(p.loads).toBe(0);
  });
});

describe('play clock', () => {
  it('loops over the length plus the pause between loops', () => {
    let now = 0;
    const c = new PlayClock(() => now);
    now = 250;
    expect(c.time(1)).toBeCloseTo(0.25);
    now = (1 + LOOP_GAP) * 1000 + 100;
    expect(c.time(1)).toBeCloseTo(0.1);
    now = 1200;
    expect(c.time(1)).toBe(1); // in the pause the last frame shows
  });

  it('holds on seek and plays on from there', () => {
    let now = 0;
    const p = new MockPlayer('ready', () => now);
    p.seek(0.3);
    now = 5000;
    expect(p.currentTime(1)).toBeCloseTo(0.3);
    expect(p.isHeld()).toBe(true);
    p.play();
    now = 5100;
    expect(p.currentTime(1)).toBeCloseTo(0.4);
    expect(p.calls.map((c) => c.fn)).toEqual(['seek', 'play']);
  });
});
