import { describe, expect, it } from 'vitest';
import { newVersionAction, presenceKey, shouldReport } from '../src/studio/presence';

const base = { projectId: 'p', effectId: 'e', version: 3, selectedLayers: [], playhead: 0.5, playing: false };
const tab = { version: 3, dirty: false, viewing: false, agentRunning: false, dismissed: 0 };
const latest = (number: number, madeHere = false, madeInStudio = false) => ({ number, note: '', createdAt: '', madeHere, madeInStudio });

describe('studio presence', () => {
  it('reports a change at once, the same state only on the heartbeat', () => {
    const k = presenceKey(base);
    expect(shouldReport(null, 0, k, 1000)).toBe(true);
    expect(shouldReport(k, 1000, k, 3000, 5000)).toBe(false);
    expect(shouldReport(k, 1000, k, 6000, 5000)).toBe(true);
    expect(shouldReport(k, 1000, presenceKey({ ...base, unsaved: true }), 1500, 5000)).toBe(true);
  });

  it('the playhead counts while paused, not while playing', () => {
    expect(presenceKey({ ...base, playhead: 0.7 })).not.toBe(presenceKey(base));
    expect(presenceKey({ ...base, playing: true, playhead: 0.7 })).toBe(presenceKey({ ...base, playing: true, playhead: 0.1 }));
  });

  it('switches to a version the AI saved when nothing is unsaved', () => {
    expect(newVersionAction(latest(4), tab)).toEqual({ action: 'switch', version: { number: 4, fromAi: true } });
    expect(newVersionAction(latest(4, false, true), tab)).toEqual({ action: 'switch', version: { number: 4, fromAi: false } });
  });

  it('offers it instead while there are unsaved changes or an older version is open, until dismissed', () => {
    expect(newVersionAction(latest(4), { ...tab, dirty: true })).toEqual({ action: 'offer', version: { number: 4, fromAi: true } });
    expect(newVersionAction(latest(4), { ...tab, viewing: true })).toMatchObject({ action: 'offer' });
    expect(newVersionAction(latest(4), { ...tab, dirty: true, dismissed: 4 })).toEqual({ action: 'none' });
    expect(newVersionAction(latest(5), { ...tab, dirty: true, dismissed: 4 })).toMatchObject({ action: 'offer', version: { number: 5 } });
  });

  it('does nothing for the open version, this tab\'s own save or during an agent run', () => {
    expect(newVersionAction(latest(3), tab)).toEqual({ action: 'none' });
    expect(newVersionAction(null, tab)).toEqual({ action: 'none' });
    expect(newVersionAction(latest(4, true, true), tab)).toEqual({ action: 'none' });
    expect(newVersionAction(latest(4), { ...tab, agentRunning: true })).toEqual({ action: 'none' });
  });
});
