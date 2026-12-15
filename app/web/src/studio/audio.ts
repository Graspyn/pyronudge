// Sound in the preview (spec 31): plays an effect's placed sounds through Web Audio, driven by the player's calls.
// load and restart schedule every sound from 0, seek stops them and nothing plays while the player is held, play
// resumes from the held time. Sound never calls the player and never waits for it: a sound that is not decoded yet
// is skipped for that loop. Levels, pitch and ducking follow engine/tools/mix_one.py (the WAV the engine writes).

import { BUS_DB, DUCK_DB, DUCK_HOLD_S, DUCK_RELEASE_S, type FxGraph, type SoundBus } from '@fx/shared';
import { LOOP_GAP, type FxPlayer } from './player';

/** One sound to play: its file, its start in effect seconds and its settings. */
export type PreviewSound = { key: string; url: string; t: number; gain: number; pitch: number; bus: SoundBus; muted?: boolean };

/** What the module did, for tests (`window.__fxAudioLog`): a sound scheduled at effect time `t`, or all stopped. */
export type AudioLogEntry = { op: 'schedule'; key: string; t: number; offset: number } | { op: 'stop' } | { op: 'hold'; t: number };

type Settings = { muted: boolean; volume: number };
const STORE = 'fx.studio.sound';
const LOG_MAX = 200;

const db = (x: number) => Math.pow(10, x / 20);

function readSettings(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Settings>;
    return { muted: s.muted === true, volume: typeof s.volume === 'number' ? Math.min(1, Math.max(0, s.volume)) : 0.8 };
  } catch {
    return { muted: false, volume: 0.8 };
  }
}

/** The loudest sound on the impact bus, the one nearest `impact` on a tie (mix_one.py's main hit). */
export function mainHit(sounds: readonly PreviewSound[], impact: number): number {
  let best = -1;
  sounds.forEach((s, i) => {
    if (s.bus !== 'impact' || s.muted) return;
    const b = sounds[best];
    if (!b || s.gain > b.gain || (s.gain === b.gain && Math.abs(s.t - impact) < Math.abs(b.t - impact))) best = i;
  });
  return best;
}

export class SoundPreview {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private decoded = new Map<string, AudioBuffer>();
  private playing: AudioBufferSourceNode[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sounds: PreviewSound[] = [];
  private length = 1;
  private impact = 0;
  private listeners = new Set<() => void>();
  private settings: Settings = readSettings();
  private state = { unlocked: false, muted: this.settings.muted, volume: this.settings.volume };
  readonly log: AudioLogEntry[] = [];

  constructor() {
    if (typeof window !== 'undefined') {
      (window as unknown as { __fxAudioLog?: AudioLogEntry[] }).__fxAudioLog = this.log;
      // browsers start audio only after a user gesture: the first click or key unlocks it
      const unlock = () => {
        this.ensure();
        void this.ctx?.resume().then(() => this.set({ unlocked: this.ctx?.state === 'running' }));
      };
      window.addEventListener('pointerdown', unlock, { capture: true });
      window.addEventListener('keydown', unlock, { capture: true });
    }
  }

  getState() {
    return this.state;
  }
  /** Length of the effect now open, in seconds. */
  get effectLength() {
    return this.length;
  }
  subscribe(l: () => void) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private set(patch: Partial<typeof this.state>) {
    const next = { ...this.state, ...patch };
    if (next.unlocked === this.state.unlocked && next.muted === this.state.muted && next.volume === this.state.volume) return;
    this.state = next;
    try {
      localStorage.setItem(STORE, JSON.stringify({ muted: next.muted, volume: next.volume }));
    } catch {
      // storage off: the setting lasts for this page
    }
    this.applyVolume();
    this.listeners.forEach((f) => f());
  }
  setMuted(muted: boolean) {
    this.set({ muted });
  }
  setVolume(volume: number) {
    this.set({ volume: Math.min(1, Math.max(0, volume)) });
  }

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctx = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
    if (!Ctx) return null;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    // a limiter after the volume: stacked sounds on a busy hit stay loud but never clip or jump out
    const limit = this.ctx.createDynamicsCompressor?.();
    if (limit) {
      limit.threshold.value = -10;
      limit.knee.value = 6;
      limit.ratio.value = 12;
      limit.attack.value = 0.003;
      limit.release.value = 0.15;
      this.master.connect(limit).connect(this.ctx.destination);
    } else this.master.connect(this.ctx.destination);
    this.applyVolume();
    return this.ctx;
  }
  private applyVolume() {
    if (this.master && this.ctx) this.master.gain.setValueAtTime(this.state.muted ? 0 : this.state.volume, this.ctx.currentTime);
  }

  /** Fetches and decodes a sound once (an offline context decodes before any user gesture). */
  private fetch(url: string) {
    if (this.buffers.has(url) || typeof OfflineAudioContext === 'undefined') return;
    const p = fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((b) => new OfflineAudioContext(1, 1, 44100).decodeAudioData(b))
      .then((buf) => {
        this.decoded.set(url, buf);
        this.listeners.forEach((f) => f());
        return buf;
      })
      .catch(() => null);
    this.buffers.set(url, p);
  }

  /** `n` peak values 0..1 of a decoded sound, for its waveform; null until it is decoded. */
  peaks(url: string, n = 48): number[] | null {
    const buf = this.decoded.get(url);
    if (!buf) return null;
    const x = buf.getChannelData(0);
    const step = Math.max(1, Math.floor(x.length / n));
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      let m = 0;
      for (let j = i * step; j < Math.min(x.length, (i + 1) * step); j++) m = Math.max(m, Math.abs(x[j]!));
      out.push(m);
    }
    const top = Math.max(...out, 1e-6);
    return out.map((v) => v / top);
  }

  /** The sounds of the graph now open. Takes effect at the next load, restart or play. */
  setSounds(sounds: PreviewSound[], length: number, impact: number) {
    this.sounds = sounds;
    this.length = length;
    this.impact = impact;
    for (const s of sounds) this.fetch(s.url);
  }

  private stopAll() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const n of this.playing) {
      try {
        n.stop();
      } catch {
        // already ended
      }
    }
    this.playing = [];
  }

  private push(e: AudioLogEntry) {
    this.log.push(e);
    if (this.log.length > LOG_MAX) this.log.splice(0, this.log.length - LOG_MAX);
  }

  /** Plays the effect from `from` seconds, and every loop after it (the player's loop: length plus LOOP_GAP). */
  private scheduleFrom(from: number) {
    this.stopAll();
    const ctx = this.ensure();
    const now = ctx?.currentTime ?? 0;
    const hit = mainHit(this.sounds, this.impact);
    const hitT = hit >= 0 ? this.sounds[hit]!.t : null;
    this.sounds.forEach((s, i) => {
      if (s.muted) return;
      const rate = Math.pow(2, s.pitch / 12);
      const buf = this.decoded.get(s.url);
      const end = s.t + (buf ? buf.duration / rate : 0);
      if (s.t < from && (!buf || end <= from)) return;
      const offset = Math.max(0, from - s.t);
      this.push({ op: 'schedule', key: s.key, t: s.t, offset });
      if (!ctx || !this.master || !buf) return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rate;
      const g = ctx.createGain();
      const level = db(BUS_DB[s.bus] + s.gain);
      const at = now + Math.max(0, s.t - from);
      g.gain.setValueAtTime(level, now);
      if (hitT !== null && i !== hit && hitT >= from) {
        // ducked at the main hit (mix_one.py)
        const h = now + (hitT - from);
        g.gain.setValueAtTime(level, h);
        g.gain.setValueAtTime(level * db(DUCK_DB), h + 0.0001);
        g.gain.setValueAtTime(level * db(DUCK_DB), h + DUCK_HOLD_S);
        g.gain.linearRampToValueAtTime(level, h + DUCK_HOLD_S + DUCK_RELEASE_S);
      }
      src.connect(g).connect(this.master);
      src.start(at, offset * rate);
      src.onended = () => (this.playing = this.playing.filter((n) => n !== src));
      this.playing.push(src);
    });
    const loop = this.length + LOOP_GAP;
    this.timer = setTimeout(() => this.scheduleFrom(0), Math.max(50, (loop - from) * 1000));
  }

  restart() {
    this.scheduleFrom(0);
  }
  hold(t: number) {
    this.stopAll();
    this.push({ op: 'hold', t });
  }
  resume(t: number) {
    this.scheduleFrom(t);
  }
  stop() {
    this.stopAll();
    this.push({ op: 'stop' });
  }
}

let shared: SoundPreview | null = null;
/** The tab's sound preview. */
export function sharedSound(): SoundPreview {
  shared ??= new SoundPreview();
  return shared;
}

/**
 * The player with sound: load and restart start the sounds from 0, seek holds them, play resumes them at the held
 * time. Everything else goes to the player as it is.
 */
export function withSound(player: FxPlayer, sound: SoundPreview): FxPlayer {
  const hooks: Partial<FxPlayer> = {
    load(graph: FxGraph) {
      player.load(graph);
      sound.restart();
    },
    restart() {
      player.restart();
      sound.restart();
    },
    seek(seconds: number) {
      player.seek(seconds);
      sound.hold(seconds);
    },
    play() {
      const held = player.isHeld();
      player.play();
      if (held) sound.resume(player.currentTime(sound.effectLength));
    },
  };
  return new Proxy(player, {
    get(target, prop, receiver) {
      if (prop in hooks) return hooks[prop as keyof FxPlayer];
      const v = Reflect.get(target, prop, receiver) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}
