// Sound in the effect (spec 31): cue types, the fixed prompt wording per type, the placement defaults ported from the
// lab mixer (fx-lab/sfx/sfx_mix.py) and the resolution of a placed sound's start. engine/fx/fx_sound.gd derives the
// cues from the layers; engine/tools/mix_one.py mixes the placed sounds into one WAV with the same levels and ducking
// the browser preview (app/web/src/studio/audio.ts) uses.

import { z } from 'zod';
import type { SOUND_BUSES, FxGraph } from './fxgraph';
import { resolveStage, startOf } from './stage';

export type SoundBus = (typeof SOUND_BUSES)[number];
/** A placed sound as the file stores it (docs/fxgraph-0.2.md, section 6.1). */
export type PlacedSound = NonNullable<FxGraph['sounds']>[number];

/** At most this many placed sounds per effect. */
export const MAX_SOUNDS = 12;
/** auto_sound makes at most this many new sounds per call; the rest are reused or left out. */
export const AUTO_SOUND_MAX_NEW = 6;
/** auto_sound's budget when none is given, in USD. */
export const AUTO_SOUND_BUDGET_USD = 0.25;

/**
 * Cue types of fx_sound.gd, each with its bus and the fixed words of its ElevenLabs prompt: material, attack, tail.
 * `seconds` is the length asked for when the cue has no duration of its own.
 */
export const CUE_TYPES = {
  charge: { bus: 'sfx', seconds: 1.0, words: 'magical energy charging up, rising swell, ends on a sharp snap' },
  swing: { bus: 'whoosh', seconds: 0.6, words: 'fast weapon swing whoosh, airy cut, short swish tail' },
  launch: { bus: 'whoosh', seconds: 0.6, words: 'projectile launch, quick punchy release, short airy tail' },
  fly: { bus: 'whoosh', seconds: 1.0, words: 'projectile flying past, steady whoosh that swells, no impact' },
  hit: { bus: 'impact', seconds: 0.8, words: 'heavy impact hit, hard transient attack, short punchy tail' },
  boom: { bus: 'impact', seconds: 1.0, words: 'deep low boom thump, sub bass attack, short rumble tail' },
  explosion: { bus: 'impact', seconds: 1.5, words: 'explosion burst, sharp attack, crackling debris tail' },
  shock: { bus: 'sfx', seconds: 0.8, words: 'ground shockwave, fast low whump, dusty tail' },
  zap: { bus: 'sfx', seconds: 0.6, words: 'electric zap, crackling sharp attack, buzzing short tail' },
  beam: { bus: 'ambience', seconds: 2.0, words: 'steady magical energy hum, soft attack, sustained tone' },
  rumble: { bus: 'ambience', seconds: 2.0, words: 'low earth rumble, slow attack, long fading tail' },
  crystal: { bus: 'sfx', seconds: 0.8, words: 'crystals growing, glassy chiming attack, ringing tail' },
  shatter: { bus: 'sfx', seconds: 1.0, words: 'ice crystals shattering, sharp glassy crack, tinkling shards tail' },
  rubble: { bus: 'sfx', seconds: 1.0, words: 'rocks and rubble falling, clattering stones, settling tail' },
  shards: { bus: 'sfx', seconds: 1.0, words: 'glass shards scattering, bright clinks, short tail' },
  coins: { bus: 'sfx', seconds: 1.0, words: 'gold coins scattering, metallic jingle, bouncing tail' },
  crack: { bus: 'sfx', seconds: 0.8, words: 'ground cracking, dry stone crack attack, gritty tail' },
  poof: { bus: 'sfx', seconds: 0.7, words: 'soft smoke puff, airy poof attack, quick fade' },
  dust: { bus: 'sfx', seconds: 0.6, words: 'dust puff, soft thud, sandy short tail' },
  twinkle: { bus: 'sfx', seconds: 0.6, words: 'magical sparkle twinkle, bright chime attack, shimmering tail' },
  embers: { bus: 'ambience', seconds: 1.5, words: 'crackling embers, soft pops, fading crackle' },
  sizzle: { bus: 'ambience', seconds: 1.0, words: 'electric sizzle of sparks, crackling, fading hiss' },
  bubbles: { bus: 'ambience', seconds: 1.5, words: 'bubbling liquid, soft pops, gurgling tail' },
  drips: { bus: 'ambience', seconds: 1.5, words: 'liquid drips, small wet drops, quiet tail' },
  leaves: { bus: 'ambience', seconds: 1.5, words: 'rustling leaves swirling, soft papery rustle, fading tail' },
  wind: { bus: 'ambience', seconds: 2.0, words: 'gusting magical wind, swelling whoosh, long airy tail' },
} as const satisfies Record<string, { bus: SoundBus; seconds: number; words: string }>;
export type CueType = keyof typeof CUE_TYPES;
export const CUE_TYPE_NAMES = Object.keys(CUE_TYPES) as CueType[];
/** The same ending on every sound prompt. */
export const SOUND_PROMPT_END = 'Single sound effect, no music, no voice.';

/** A cue: a suggestion of the engine (engine/fx/fx_sound.gd). `t` and `d` in seconds, `s` (strength) 0 to 1. */
export type SoundCue = { t: number; type: string; s: number; d: number };
export type CueSheet = { length: number; impact: number; cues: SoundCue[] };

/** The `cue` of make_sound: what the sound is for. */
export const soundCueInput = z.strictObject({
  type: z.enum(CUE_TYPE_NAMES as [CueType, ...CueType[]]).describe('The cue type, from get_sound_cues'),
  strength: z.number().min(0).max(1).default(0.7).describe('0 to 1, from the cue'),
  duration: z.number().min(0).max(30).default(0).describe('Seconds the cue lasts (0 for a one-shot), from the cue'),
});
export type SoundCueInput = z.output<typeof soundCueInput>;

const ELEMENT_WORDS: Record<string, string> = {
  fire: 'fiery, burning',
  frost: 'icy, frosty',
  ice: 'icy, frosty',
  lightning: 'electric, crackling',
  toxic: 'toxic, bubbling acid',
  holy: 'holy, radiant, bell-like',
  shadow: 'dark, shadowy',
  arcane: 'arcane, magical',
  nature: 'natural, earthy, leafy',
  gold: 'golden, metallic',
  blood: 'wet, visceral',
  water: 'watery, splashing',
};

/** The element words of an effect's palette, e.g. "fire" -> "fiery, burning"; team colours and unknown palettes give none. */
export function elementWords(palette: string | undefined): string {
  if (!palette) return '';
  return ELEMENT_WORDS[palette] ?? ELEMENT_WORDS[palette.split('_')[0]!] ?? '';
}

/**
 * The prompt make_sound sends for a cue: the type's fixed words, the element of the effect, the caller's
 * description, then "Single sound effect, no music, no voice."
 */
export function soundPrompt(type: CueType, palette: string | undefined, description: string): string {
  const parts = [CUE_TYPES[type].words, elementWords(palette), description.trim()].filter((p) => p.length > 0);
  return `${parts.join('; ')}. ${SOUND_PROMPT_END}`;
}

/** The length to ask for: the caller's, else the cue's duration plus a short tail, else the type's default; 0.5 to 30 s. */
export function soundSeconds(type: CueType, duration: number, lengthS?: number): number {
  const s = lengthS ?? (duration > 0 ? duration + 0.3 : CUE_TYPES[type].seconds);
  return Math.round(Math.min(30, Math.max(0.5, s)) * 100) / 100;
}

export const busOf = (type: string): SoundBus => (CUE_TYPES as Record<string, { bus: SoundBus }>)[type]?.bus ?? 'sfx';

/**
 * Level per bus in dB, ported from the lab mixer's gains (hit and explosion 0.95 to 1.0; shatter, zap, crystal, shock
 * 0.5 to 0.8; swing and launch 0.55 to 0.6; the beds 0.28 to 0.45). A sound's own `gain` adds to it.
 */
export const BUS_DB: Record<SoundBus, number> = { impact: 0, sfx: -4, whoosh: -5, ambience: -9, voice: -2 };
/** Ducking at the main hit: every other sound is this much lower for DUCK_HOLD_S, then back over DUCK_RELEASE_S. */
export const DUCK_DB = -6;
export const DUCK_HOLD_S = 0.08;
export const DUCK_RELEASE_S = 0.15;

const snap = (v: number) => Math.round(v * 1000) / 1000;

/** A small seeded random number in [-1, 1] (the same effect always gets the same pitches). */
function wobble(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return ((h >>> 0) / 0xffffffff) * 2 - 1;
}

/**
 * Placement defaults: one placed sound per cue whose type has a sound in `picks` (type -> `asset:<id>` or
 * `lib:<name>`), at the cue's time, on the type's bus. Rules from the mixer:
 * - gain from the cue's strength: 0.45 + 0.55 * s as a level (a weak cue is about 7 dB below a full one);
 * - the snap: an impact-bus sound within 60 ms of `impact` gets +2 dB, repeats of a type step back 1.4 dB each
 *   (the mixer's 1.25 and 0.85 per repeat);
 * - repeats of a type get a seeded pitch of up to +-1 semitone, so multi-hit effects do not machine-gun.
 * At most MAX_SOUNDS, the strongest kept, in time order.
 */
export function placeSounds(sheet: CueSheet, picks: Partial<Record<string, string>>, seed = ''): PlacedSound[] {
  const count: Record<string, number> = {};
  const out: (PlacedSound & { strength: number })[] = [];
  for (const c of [...sheet.cues].sort((a, b) => a.t - b.t)) {
    const asset = picks[c.type];
    if (!asset) continue;
    const k = (count[c.type] = (count[c.type] ?? 0) + 1);
    const bus = busOf(c.type);
    const gain = cueGain(sheet, c, k);
    const sound: PlacedSound & { strength: number } = { asset, start: snap(c.t), bus, strength: c.s };
    if (Math.abs(gain) >= 0.05) sound.gain = Math.round(gain * 10) / 10;
    if (k > 1) sound.pitch = Math.round(wobble(`${seed}|${c.type}|${k}`) * 100) / 100;
    out.push(sound);
  }
  const kept = out.length <= MAX_SOUNDS ? out : [...out].sort((a, b) => b.strength - a.strength).slice(0, MAX_SOUNDS);
  return kept.sort((a, b) => (a.start ?? 0) - (b.start ?? 0)).map(({ strength: _s, ...s }) => s);
}

/** The level (dB, added to the bus) of the `k`-th cue of its type: its strength, the snap on the main hit, repeats back. */
export function cueGain(sheet: CueSheet, c: CueSheet['cues'][number], k: number): number {
  let gain = 20 * Math.log10(0.45 + 0.55 * Math.min(1, Math.max(0, c.s)));
  if (busOf(c.type) === 'impact' && Math.abs(c.t - sheet.impact) < 0.06) gain += 2;
  else gain -= 1.4 * (k - 1);
  return gain;
}

/** The cues shown as "automatic" in the timeline when a file has no `sounds`: one per cue, without an asset. */
export function automaticSounds(sheet: CueSheet): (Omit<PlacedSound, 'asset'> & { type: string; d: number })[] {
  return [...sheet.cues]
    .sort((a, b) => a.t - b.t)
    .map((c) => ({ type: c.type, start: snap(c.t), bus: busOf(c.type), d: c.d }));
}

/** Effect time of a placed sound's start (`start_at` as for layers, docs/fxgraph-0.2.md section 5.3). */
export function soundStarts(g: Pick<FxGraph, 'layers'> & Partial<FxGraph>): number[] {
  const sounds = g.sounds ?? [];
  if (sounds.length === 0) return [];
  const stage = sounds.some((s) => s.start_at) ? resolveStage(g) : null;
  const impact = typeof g.impact === 'number' ? g.impact : 0;
  return sounds.map((s) => (stage ? startOf(stage, impact, s.start_at ?? '', s.start ?? 0) : s.start ?? 0));
}

/** The ids of the sound assets (`asset:<id>`) a graph places. */
export function soundAssetIds(g: Partial<FxGraph>): string[] {
  const ids = new Set<string>();
  for (const s of g.sounds ?? []) if (s.asset.startsWith('asset:')) ids.add(s.asset.slice('asset:'.length).toLowerCase());
  return [...ids];
}
