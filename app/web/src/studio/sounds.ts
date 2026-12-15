// The sounds of the open effect as the studio edits them (spec 31): rows for the timeline's Sound group, the list the
// preview plays, and the edits. A file without `sounds` is automatic: the engine's cues show as hollow bars, and
// editing any of them writes the full list (the cues as `lib:<type>` samples of the starter library), as the format
// says. The starter library (engine/sfx) plays in the browser too, so an automatic effect is heard as it will mix.

import { automaticSounds, busOf, cueGain, soundStarts, type CueSheet, type FxGraph, type PlacedSound, type SoundBus } from '@fx/shared';
import type { PreviewSound } from './audio';

export type SoundRow = {
  /** Position in `sounds` (or in the automatic list). */
  index: number;
  label: string;
  /** Effect time of the start (start_at resolved). */
  t: number;
  /** Seconds the bar lasts. */
  d: number;
  bus: SoundBus;
  automatic: boolean;
  assetId: string | null;
  /** The file the bar's waveform and the preview use: the asset's, or the starter library sound's; null when none. */
  url: string | null;
  muted: boolean;
};

export const assetIdOf = (ref: string) => (ref.startsWith('asset:') ? ref.slice('asset:'.length).toLowerCase() : null);
/** The starter library name of a `lib:<name>` reference; null for anything else. */
export const libNameOf = (ref: string) => (ref.startsWith('lib:') ? ref.slice('lib:'.length) : null);

/** Where the browser finds sound files: a project asset's, and a starter library sound's (null when the library has none). */
export type SoundFiles = { asset: (assetId: string) => string; lib: (name: string) => string | null };

/** The file of a placed sound's reference. */
export const soundUrl = (ref: string, files: SoundFiles): string | null => {
  const id = assetIdOf(ref);
  if (id) return files.asset(id);
  const lib = libNameOf(ref);
  return lib ? files.lib(lib) : null;
};

/** The rows of the Sound group: the placed sounds, or the automatic cues when the file has none. */
export function soundRows(
  graph: FxGraph,
  cues: CueSheet | null,
  info: {
    duration: (assetId: string) => number | null;
    name: (assetId: string) => string | null;
    muted: ReadonlySet<number>;
    /** Seconds of a starter library sound; null when unknown. */
    libDuration?: (name: string) => number | null;
    files?: SoundFiles;
  },
): SoundRow[] {
  const url = (ref: string) => (info.files ? soundUrl(ref, info.files) : null);
  if (graph.sounds === undefined) {
    const list = materialize(cues);
    return automaticSounds(cues ?? { length: 0, impact: 0, cues: [] }).map((c, i) => ({
      index: i,
      label: c.type,
      t: c.start ?? 0,
      d: Math.max(c.d, info.libDuration?.(c.type) ?? 0, 0.15),
      bus: c.bus ?? 'sfx',
      automatic: true,
      assetId: null,
      url: list[i] ? url(list[i]!.asset) : null,
      muted: info.muted.has(i),
    }));
  }
  const starts = soundStarts(graph);
  return graph.sounds.map((s, i) => {
    const id = assetIdOf(s.asset);
    const lib = libNameOf(s.asset);
    const rate = Math.pow(2, (s.pitch ?? 0) / 12);
    const seconds = id ? info.duration(id) : lib ? (info.libDuration?.(lib) ?? null) : null;
    return {
      index: i,
      label: (id && info.name(id)) || (lib ? `${lib} (starter)` : s.asset),
      t: starts[i] ?? 0,
      d: (seconds || 0.3) / rate,
      bus: s.bus ?? 'sfx',
      automatic: false,
      assetId: id,
      url: url(s.asset),
      muted: info.muted.has(i),
    };
  });
}

/**
 * What the preview plays: the placed sounds with a file (project assets and starter library sounds), or, while the
 * file has no sounds, the cues as the starter library sounds a first edit would write.
 */
export function previewSounds(graph: FxGraph, muted: ReadonlySet<number>, files: SoundFiles, cues: CueSheet | null = null): PreviewSound[] {
  const g = graph.sounds === undefined ? { ...graph, sounds: materialize(cues) } : graph;
  const starts = soundStarts(g);
  return (g.sounds ?? []).flatMap((s, i) => {
    const url = soundUrl(s.asset, files);
    if (!url) return [];
    return [{ key: `${i}:${s.asset}`, url, t: starts[i] ?? 0, gain: s.gain ?? 0, pitch: s.pitch ?? 0, bus: s.bus ?? 'sfx', muted: muted.has(i) }];
  });
}

/** The full list a first edit of an automatic effect writes: one library sample per cue. */
export function materialize(cues: CueSheet | null): PlacedSound[] {
  const sheet = cues ?? { length: 0, impact: 0, cues: [] };
  // the same order as automaticSounds (the rows' indexes), with the mixer's levels: weak cues and repeats sit back
  const count: Record<string, number> = {};
  const levels = [...sheet.cues].sort((a, b) => a.t - b.t).map((c) => cueGain(sheet, c, (count[c.type] = (count[c.type] ?? 0) + 1)));
  return automaticSounds(sheet).map((c, i) => {
    const gain = Math.round((levels[i] ?? 0) * 10) / 10;
    return {
      asset: `lib:${c.type}`,
      start: c.start ?? 0,
      ...(busOf(c.type) !== 'sfx' ? { bus: busOf(c.type) } : {}),
      ...(Math.abs(gain) >= 0.05 ? { gain } : {}),
    };
  });
}

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** The graph with sound `index` moved by `dt` seconds (start_at kept: the offset changes). */
export function moveSound(graph: FxGraph, cues: CueSheet | null, index: number, start: number): FxGraph {
  const list = [...(graph.sounds ?? materialize(cues))];
  const s = list[index];
  if (!s) return graph;
  list[index] = { ...s, start: r6(start) };
  return { ...graph, sounds: list };
}

export function deleteSound(graph: FxGraph, cues: CueSheet | null, index: number): FxGraph {
  const list = [...(graph.sounds ?? materialize(cues))];
  if (!list[index]) return graph;
  list.splice(index, 1);
  return { ...graph, sounds: list };
}

/** One field of sound `index`; undefined or the default removes the field. */
export function setSoundField(graph: FxGraph, cues: CueSheet | null, index: number, field: keyof PlacedSound, value: unknown): FxGraph {
  const list = [...(graph.sounds ?? materialize(cues))];
  const s = list[index];
  if (!s) return graph;
  const next: Record<string, unknown> = { ...s };
  const isDefault = value === undefined || value === '' || (field === 'bus' && value === 'sfx') || ((field === 'gain' || field === 'pitch') && value === 0);
  if (isDefault && field !== 'asset') delete next[field];
  else next[field] = value;
  list[index] = next as PlacedSound;
  return { ...graph, sounds: list };
}

/** Muted rows after deleting `index`: the ones after it move up by one. */
export function mutedAfterDelete(muted: ReadonlySet<number>, index: number): Set<number> {
  return new Set([...muted].filter((i) => i !== index).map((i) => (i > index ? i - 1 : i)));
}

/** A row's start in the file for a bar dragged to effect time `t`: the start_at event's time is kept out. */
export function startFor(graph: FxGraph, cues: CueSheet | null, index: number, t: number): number {
  const list = graph.sounds ?? materialize(cues);
  const s = list[index];
  if (!s) return t;
  const resolved = soundStarts({ ...graph, sounds: list })[index] ?? 0;
  return (s.start ?? 0) + (t - resolved);
}
