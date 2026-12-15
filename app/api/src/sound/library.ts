// The starter sound library (engine/sfx): one sound per cue type, synthesised by engine/tools/gen_starter_sfx.py and
// shipped in the repository, so every effect has sound without a sound model or a key. A placed sound names one as
// `lib:<name>`; the mix reads the file from here and the browser fetches it from GET /api/sound-library/<name>.wav.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_ENGINE_DIR } from '../compose/engine';

export const DEFAULT_SOUND_LIBRARY_DIR = join(DEFAULT_ENGINE_DIR, 'sfx');

/** One sound of the library, as engine/sfx/library.json lists it. */
export type StarterSound = { name: string; file: string; seconds: number; loop: boolean; description: string; tags: string[] };

const NAME = /^[a-z][a-z0-9_-]{0,63}$/;

export type SoundLibrary = {
  /** Every sound, in the order of the manifest; empty when the folder or its manifest is missing. */
  list(): StarterSound[];
  entry(name: string): StarterSound | undefined;
  /** The file of a sound on disk; null when the library has no sound of that name. */
  path(name: string): string | null;
  /** The WAV bytes of a sound; null when unknown. */
  file(name: string): Buffer | null;
};

export function soundLibrary(dir: string = DEFAULT_SOUND_LIBRARY_DIR): SoundLibrary {
  let cache: StarterSound[] | null = null;
  const list = (): StarterSound[] => {
    if (cache) return cache;
    try {
      const doc = JSON.parse(readFileSync(join(dir, 'library.json'), 'utf8')) as { sounds?: StarterSound[] };
      cache = (doc.sounds ?? []).filter((s) => NAME.test(s.name) && /^[a-z0-9_-]+\.wav$/.test(s.file) && existsSync(join(dir, s.file)));
    } catch {
      cache = [];
    }
    return cache;
  };
  const entry = (name: string) => (NAME.test(name) ? list().find((s) => s.name === name) : undefined);
  const path = (name: string) => {
    const e = entry(name);
    return e ? join(dir, e.file) : null;
  };
  return {
    list,
    entry,
    path,
    file: (name) => {
      const p = path(name);
      return p ? readFileSync(p) : null;
    },
  };
}
