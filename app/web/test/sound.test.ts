import { describe, expect, it } from 'vitest';
import type { FxGraph } from '@fx/shared';
import { mainHit, SoundPreview, withSound } from '../src/studio/audio';
import { MockPlayer } from '../src/studio/player';
import { deleteSound, materialize, moveSound, mutedAfterDelete, previewSounds, setSoundField, soundRows, startFor } from '../src/studio/sounds';

// Spec 31, the studio side: the Sound group's rows, its edits, and the preview driven by the player's calls.

const A = 'asset:11111111-1111-4111-8111-111111111111';
const graph = (sounds?: FxGraph['sounds']): FxGraph =>
  ({ format: 'fxgraph', version: '0.2', length: 1, impact: 0.3, layers: [], ...(sounds ? { sounds } : {}) }) as FxGraph;
const cues = { length: 1, impact: 0.3, cues: [{ t: 0.1, type: 'swing', s: 0.8, d: 0.2 }, { t: 0.3, type: 'hit', s: 1, d: 0 }] };
const info = { duration: () => 0.5, name: () => 'whoosh.wav', muted: new Set<number>() };

describe('sound rows and edits', () => {
  it('shows the cues as automatic bars when the file has no sounds, and the placed sounds otherwise', () => {
    const auto = soundRows(graph(), cues, info);
    expect(auto.map((r) => [r.label, r.t, r.automatic])).toEqual([['swing', 0.1, true], ['hit', 0.3, true]]);
    const placed = soundRows(graph([{ asset: A, start: 0.05, start_at: 'impact', bus: 'impact', pitch: 12 }]), cues, info);
    expect(placed).toMatchObject([{ label: 'whoosh.wav', t: 0.35, automatic: false, bus: 'impact', d: 0.25 }]);
  });

  it('a first edit of an automatic effect writes the full list', () => {
    // with the mixer's levels: the weaker swing a little back, the main hit snapped up
    expect(materialize(cues)).toEqual([{ asset: 'lib:swing', start: 0.1, bus: 'whoosh', gain: -1 }, { asset: 'lib:hit', start: 0.3, bus: 'impact', gain: 2 }]);
    const moved = moveSound(graph(), cues, 1, 0.4);
    expect(moved.sounds).toEqual([{ asset: 'lib:swing', start: 0.1, bus: 'whoosh', gain: -1 }, { asset: 'lib:hit', start: 0.4, bus: 'impact', gain: 2 }]);
    expect(deleteSound(graph(), cues, 0).sounds).toEqual([{ asset: 'lib:hit', start: 0.3, bus: 'impact', gain: 2 }]);
  });

  it('moves keep start_at, fields at their default are left out, mutes follow a delete', () => {
    const g = graph([{ asset: A, start: 0.02, start_at: 'impact' }]);
    expect(startFor(g, null, 0, 0.5)).toBeCloseTo(0.2);
    expect(setSoundField(g, null, 0, 'gain', -3).sounds![0]).toMatchObject({ gain: -3 });
    expect(setSoundField(setSoundField(g, null, 0, 'gain', -3), null, 0, 'gain', 0).sounds![0]).not.toHaveProperty('gain');
    expect(setSoundField(g, null, 0, 'bus', 'sfx').sounds![0]).not.toHaveProperty('bus');
    expect([...mutedAfterDelete(new Set([0, 2, 3]), 2)]).toEqual([0, 2]);
  });

  it('the preview plays only sounds with a file, with their resolved start', () => {
    const p = previewSounds(graph([{ asset: 'lib:hit', start: 0 }, { asset: A, start: 0.1, start_at: 'impact', gain: -2 }]), new Set([1]), { asset: (id) => `/f/${id}`, lib: () => null });
    expect(p).toEqual([{ key: `1:${A}`, url: `/f/${A.slice(6)}`, t: 0.4, gain: -2, pitch: 0, bus: 'sfx', muted: true }]);
  });
});

describe('starter library sounds in the studio', () => {
  const files = { asset: (id: string) => `/f/${id}`, lib: (name: string) => (name === 'kazoo' ? null : `/lib/${name}.wav`) };
  it('the preview plays placed lib:<type> sounds, and an automatic effect plays its cues with them', () => {
    const placed = previewSounds(graph([{ asset: 'lib:hit', start: 0.3, bus: 'impact' }, { asset: 'lib:kazoo', start: 0 }]), new Set(), files);
    expect(placed).toEqual([{ key: '0:lib:hit', url: '/lib/hit.wav', t: 0.3, gain: 0, pitch: 0, bus: 'impact', muted: false }]);
    const auto = previewSounds(graph(), new Set(), files, cues);
    expect(auto.map((p) => [p.url, p.t, p.bus])).toEqual([['/lib/swing.wav', 0.1, 'whoosh'], ['/lib/hit.wav', 0.3, 'impact']]);
    expect(previewSounds(graph([]), new Set(), files, cues)).toEqual([]); // an empty list is silence
  });

  it('rows show starter sounds by name with their length and file', () => {
    const rows = soundRows(graph([{ asset: 'lib:boom', start: 0.3 }]), cues, { ...info, libDuration: () => 1, files });
    expect(rows).toMatchObject([{ label: 'boom (starter)', d: 1, url: '/lib/boom.wav', assetId: null }]);
  });
});

describe('the preview follows the player', () => {
  it('load and restart schedule from 0, seek holds, play resumes at the held time; the player is never called by sound', () => {
    const player = new MockPlayer('ready');
    const sound = new SoundPreview();
    sound.setSounds(
      [
        { key: 'a', url: '/a', t: 0.1, gain: 0, pitch: 0, bus: 'whoosh' },
        { key: 'b', url: '/b', t: 0.3, gain: 0, pitch: 0, bus: 'impact' },
      ],
      1,
      0.3,
    );
    const p = withSound(player, sound);
    p.load(graph());
    expect(sound.log.filter((e) => e.op === 'schedule').map((e) => e.op === 'schedule' && e.t)).toEqual([0.1, 0.3]);
    sound.log.length = 0;
    p.seek(0.2);
    expect(sound.log).toEqual([{ op: 'hold', t: 0.2 }]);
    expect(p.isHeld()).toBe(true);
    sound.log.length = 0;
    p.play();
    // the swing (not decoded here, so no length) is over; the hit is still ahead
    expect(sound.log).toEqual([{ op: 'schedule', key: 'b', t: 0.3, offset: 0 }]);
    sound.stop();
  });

  it('the main hit is the loudest impact sound, the nearest to the impact on a tie', () => {
    const s = (t: number, gain: number, bus: 'impact' | 'sfx' = 'impact') => ({ key: String(t), url: '', t, gain, pitch: 0, bus });
    expect(mainHit([s(0.1, 0), s(0.29, 0), s(0.5, 0, 'sfx')], 0.3)).toBe(1);
    expect(mainHit([s(0.1, 3), s(0.3, 0)], 0.3)).toBe(0);
    expect(mainHit([s(0.1, 0, 'sfx')], 0.3)).toBe(-1);
  });
});
