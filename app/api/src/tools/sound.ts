import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';
import {
  AUTO_SOUND_BUDGET_USD,
  AUTO_SOUND_MAX_NEW,
  busOf,
  CUE_TYPES,
  CUE_TYPE_NAMES,
  MAX_SOUNDS,
  parseGraph,
  placeSounds,
  soundSchema,
  soundSeconds,
  soundStarts,
  type CueSheet,
  type CueType,
  type EffectVersion,
  type FxGraph,
  type PlacedSound,
} from '@fx/shared';
import { assets, effects } from '../db/schema';
import { ApiError, badRequest, notFound } from '../errors';
import { isId } from '../ids';
import type { SoundEngine } from '../sound/engine';
import { soundLibrary } from '../sound/library';
import type { effectTools } from './effects';
import type { generationTools } from './generation';
import type { reuseTools } from './reuse';
import type { textureTools } from './textures';
import { parseInput } from './input';
import { and, eq, isNull, ownedProject, type CurrentUser, type ToolDeps } from './context';

export const setSoundsInput = z.strictObject({
  sounds: z.array(soundSchema).max(MAX_SOUNDS, `At most ${MAX_SOUNDS} sounds per effect`),
  note: z.string().max(500).optional(),
});
export const autoSoundInput = z.strictObject({
  budgetUsd: z.number().min(0).max(5).default(AUTO_SOUND_BUDGET_USD).describe('What new sounds may cost in this call, in USD'),
  generate: z
    .boolean()
    .default(false)
    .describe(
      'Make new sounds with the sound model (needs ELEVENLABS_API_KEY) where the project has none, instead of the free ' +
        'starter library; the library still fills what cannot be made',
    ),
});

/** Where auto_sound's sound for a cue type came from: the project, the starter library or the sound model. */
export type SoundSource = 'project' | 'library' | 'made';
export type AutoSoundPick = {
  type: string;
  /** What the sounds list names: `asset:<id>` or `lib:<name>`. */
  asset: string;
  /** The project asset; null for a starter library sound. */
  assetId: string | null;
  source: SoundSource;
  /** True unless the sound was made in this call. */
  reused: boolean;
  costUsd: number;
};

export type AutoSoundResult = {
  sounds: PlacedSound[];
  /** Per cue type: the sound used, where it came from, and what it cost. */
  picks: AutoSoundPick[];
  /** Cue types left without a sound, with the reason. */
  skipped: { type: string; reason: string }[];
  costUsd: number;
  cues: CueSheet;
};

type Effects = ReturnType<typeof effectTools>;
type Generation = ReturnType<typeof generationTools>;
type Reuse = ReturnType<typeof reuseTools>;
type Textures = ReturnType<typeof textureTools>;

/**
 * Sound in the effect (spec 31): the cue sheet of an effect, placing sounds, auto_sound (reuse or make one sound per
 * cue type, place them) and the mixed WAV.
 */
export function soundTools(deps: ToolDeps, api: { effects: Effects; generation: Generation; reuse: Reuse; textures: Textures }) {
  const { db } = deps;
  const starter = soundLibrary(deps.soundLibraryDir);

  const engine = (): SoundEngine => {
    if (!deps.sound) throw new ApiError(503, 'sound_unavailable', 'Sound is not set up on this server (it needs Godot and Python).');
    return deps.sound;
  };

  async function effectOf(user: CurrentUser, effectId: unknown) {
    if (!isId(effectId)) throw notFound('Effect');
    const [row] = await db
      .select()
      .from(effects)
      .where(and(eq(effects.id, effectId), eq(effects.ownerId, user.id), isNull(effects.deletedAt)));
    if (!row) throw notFound('Effect');
    return row;
  }

  async function latestGraph(user: CurrentUser, effectId: string): Promise<{ version: EffectVersion; graph: FxGraph }> {
    const version = await api.effects.getVersion(user, { effectId, number: 'latest' });
    const parsed = parseGraph(version.graph);
    if (!parsed.ok) throw new ApiError(422, 'invalid_graph', 'The latest version is not a valid effect graph.');
    return { version, graph: parsed.graph };
  }

  /** The placed sounds, checked: at most 12, each `asset:<id>` a live sound of the project, each `lib:<name>` a starter sound. */
  async function checkSounds(user: CurrentUser, projectId: string, input: unknown): Promise<PlacedSound[]> {
    const { sounds } = parseInput(setSoundsInput, { sounds: input });
    for (const s of sounds) {
      if (s.asset.startsWith('lib:') && !starter.entry(s.asset.slice(4))) {
        throw badRequest(`${s.asset} is not in the starter sound library. It has: ${starter.list().map((e) => `lib:${e.name}`).join(', ')}.`);
      }
    }
    const ids = [...new Set(sounds.filter((s) => s.asset.startsWith('asset:')).map((s) => s.asset.slice(6).toLowerCase()))];
    const bad = ids.find((id) => !isId(id));
    if (bad) throw badRequest(`asset:${bad} is not an asset of this project.`);
    const rows = ids.length
      ? await db
          .select({ id: assets.id, kind: assets.kind, fileName: assets.fileName, projectId: assets.projectId })
          .from(assets)
          .where(and(inArray(assets.id, ids), eq(assets.ownerId, user.id), isNull(assets.deletedAt)))
      : [];
    for (const id of ids) {
      const row = rows.find((r) => r.id === id);
      if (!row || row.projectId !== projectId) throw badRequest(`asset:${id} is not an asset of this project.`);
      if (row.kind !== 'sound') throw badRequest(`asset:${id} (${row.fileName}) is a ${row.kind}, not a sound.`);
    }
    return sounds;
  }

  const tools = {
    /** The starter sound library (engine/sfx): one free sound per cue type, placed as `lib:<name>`. */
    starterSounds: () => starter.list(),
    /** The WAV of a starter sound; null when the library has none of that name. */
    starterSoundFile: (name: string): Buffer | null => starter.file(name),

    /** The cue sheet of a graph (engine/tools/cues_one.gd). */
    cuesOf: (graph: unknown): Promise<CueSheet> => engine().cues(graph),

    /** get_sound_cues: the engine's suggestions for the latest version, and the sounds it places now. */
    async getSoundCues(user: CurrentUser, input: { effectId: string }) {
      const effect = await effectOf(user, input.effectId);
      const { graph } = await latestGraph(user, effect.id);
      const sheet = await tools.cuesOf(graph);
      return { ...sheet, automatic: graph.sounds === undefined, sounds: graph.sounds ?? [] };
    },

    checkSounds,

    /** set_sounds: writes the `sounds` list of the latest version as a new version. */
    async setSounds(user: CurrentUser, input: { effectId: string } & Record<string, unknown>): Promise<EffectVersion> {
      const effect = await effectOf(user, input.effectId);
      await ownedProject(deps, user, effect.projectId, { forWriting: true });
      const { note } = parseInput(setSoundsInput.pick({ note: true }), input.note === undefined ? {} : { note: input.note });
      const sounds = await checkSounds(user, effect.projectId, input.sounds);
      const { graph } = await latestGraph(user, effect.id);
      return api.effects.createVersion(user, {
        effectId: effect.id,
        graph: { ...graph, sounds },
        note: note ?? `Sounds: ${sounds.length === 0 ? 'none' : `${sounds.length} placed`}`,
      });
    },

    /**
     * The work of auto_sound on a graph (the effect agent passes its working graph): cues, then per distinct cue type
     * a project sound tagged with that type (one of the same element first), else the starter library's sound for the
     * type (free, no key), else a new one from the sound model (at most 6, inside the budget). With `generate` the
     * sound model goes before the library, and the library fills what could not be made. Placed with the defaults of
     * placeSounds. Saves nothing.
     */
    async planAutoSound(
      user: CurrentUser,
      input: { projectId: string; effectId: string | null; graph: FxGraph; budgetUsd?: number | undefined; generate?: boolean | undefined },
    ): Promise<AutoSoundResult> {
      const budget = input.budgetUsd ?? AUTO_SOUND_BUDGET_USD;
      const sheet = await tools.cuesOf(input.graph);
      const palette = typeof input.graph.palette === 'string' ? input.graph.palette : '';
      // one sound per type: the main hits first, then by strength
      const types = new Map<CueType, { s: number; d: number }>();
      for (const c of sheet.cues) {
        if (!(CUE_TYPE_NAMES as string[]).includes(c.type)) continue;
        const was = types.get(c.type as CueType);
        types.set(c.type as CueType, { s: Math.max(was?.s ?? 0, c.s), d: Math.max(was?.d ?? 0, c.d) });
      }
      const order = [...types.entries()].sort(([ta, a], [tb, b]) => Number(busOf(tb) === 'impact') - Number(busOf(ta) === 'impact') || b.s - a.s);
      const picks: AutoSoundResult['picks'] = [];
      const skipped: AutoSoundResult['skipped'] = [];
      const fromLibrary = (type: CueType): boolean => {
        if (!starter.entry(type)) return false;
        picks.push({ type, asset: `lib:${type}`, assetId: null, source: 'library', reused: true, costUsd: 0 });
        return true;
      };
      let cost = 0;
      let made = 0;
      /** Set when the sound model cannot make any more in this call (the daily limit, no provider). */
      let stopped: string | null = null;
      for (const [type, cue] of order) {
        const found = await api.reuse.findAssets(user, { projectId: input.projectId, kind: 'sound', tags: [type], limit: 20 });
        const fit = found.find((a) => palette && a.tags.includes(palette.toLowerCase())) ?? found[0];
        if (fit) {
          picks.push({ type, asset: `asset:${fit.id}`, assetId: fit.id, source: 'project', reused: true, costUsd: 0 });
          continue;
        }
        if (!input.generate && fromLibrary(type)) continue;
        // the sound model: what it cannot make falls back to the library, else is left out with the reason
        const cannot = (reason: string) => {
          if (!fromLibrary(type)) skipped.push({ type, reason });
        };
        if (stopped) {
          cannot(stopped);
          continue;
        }
        if (made >= AUTO_SOUND_MAX_NEW) {
          cannot(`at most ${AUTO_SOUND_MAX_NEW} new sounds per call`);
          continue;
        }
        const seconds = soundSeconds(type, cue.d);
        const est = await api.generation.soundEstimate(seconds);
        if (est === null) {
          cannot('no sound model with a price on this server (add an ElevenLabs key in Settings > Keys)');
          continue;
        }
        if (cost + est > budget + 1e-9) {
          cannot(`over the budget of $${budget.toFixed(2)}`);
          continue;
        }
        try {
          const tags = [...new Set([type, busOf(type), ...(palette ? [palette.toLowerCase()] : []), 'auto-sound'])];
          const a = await api.textures.makeSound(user, {
            projectId: input.projectId,
            effectId: input.effectId ?? undefined,
            palette,
            prompt: 'short game effect sound',
            cue: { type, strength: cue.s, duration: cue.d },
            description: `${CUE_TYPES[type].words}${palette ? ` (${palette})` : ''}`.slice(0, 300),
            tags,
          });
          made += 1;
          const paid = a.costAmount ?? est;
          cost += paid;
          picks.push({ type, asset: `asset:${a.id}`, assetId: a.id, source: 'made', reused: false, costUsd: paid });
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'the sound could not be made';
          // the daily limit or a missing provider stops the rest too
          if (err instanceof ApiError && (err.status === 402 || err.status === 503)) stopped = reason;
          cannot(reason);
        }
      }
      const byType = Object.fromEntries(picks.map((p) => [p.type, p.asset]));
      const sounds = placeSounds(sheet, byType, String(input.graph.id ?? input.graph.name ?? ''));
      return { sounds, picks, skipped, costUsd: Math.round(cost * 1e4) / 1e4, cues: sheet };
    },

    /** auto_sound: plans the sound of the latest version and saves it as a new version. */
    async autoSound(user: CurrentUser, input: { effectId: string } & Record<string, unknown>): Promise<AutoSoundResult & { version: EffectVersion }> {
      const { effectId, ...rest } = input;
      const effect = await effectOf(user, effectId);
      await ownedProject(deps, user, effect.projectId, { forWriting: true });
      const { budgetUsd, generate } = parseInput(autoSoundInput, rest);
      const { graph } = await latestGraph(user, effect.id);
      const plan = await tools.planAutoSound(user, { projectId: effect.projectId, effectId: effect.id, graph, budgetUsd, generate });
      const count = (s: SoundSource) => plan.picks.filter((p) => p.source === s).length;
      const version = await api.effects.createVersion(user, {
        effectId: effect.id,
        graph: { ...graph, sounds: plan.sounds },
        note:
          `Automatic sound: ${plan.sounds.length} placed, ${count('made')} made, ${count('project')} reused, ` +
          `${count('library')} from the starter library ($${plan.costUsd.toFixed(3)})`,
      });
      return { ...plan, version };
    },

    /** One mixed WAV of a version's placed sounds (latest when no number); 404 when it places none. */
    async mixSound(user: CurrentUser, input: { effectId: string; number?: string | number | undefined }): Promise<Buffer> {
      const effect = await effectOf(user, input.effectId);
      const version = await api.effects.getVersion(user, { effectId: effect.id, number: input.number ?? 'latest' });
      const parsed = parseGraph(version.graph);
      if (!parsed.ok) throw new ApiError(422, 'invalid_graph', 'The version is not a valid effect graph.');
      const g = parsed.graph;
      if (!g.sounds || g.sounds.length === 0) throw notFound('Placed sound');
      const starts = soundStarts(g);
      await mkdir(deps.tmpDir, { recursive: true });
      const dir = await mkdtemp(join(deps.tmpDir, 'mix-'));
      try {
        const ids = [...new Set(g.sounds.filter((s) => s.asset.startsWith('asset:')).map((s) => s.asset.slice(6).toLowerCase()))].filter(isId);
        const rows = ids.length
          ? await db.select().from(assets).where(and(inArray(assets.id, ids), eq(assets.ownerId, user.id)))
          : [];
        const paths = new Map<string, string>();
        for (const r of rows) {
          const chunks: Buffer[] = [];
          for await (const c of await deps.storage.get(r.storageKey)) chunks.push(Buffer.from(c as Uint8Array));
          const p = join(dir, `${r.id}.${r.mime === 'audio/wav' ? 'wav' : 'mp3'}`);
          await writeFile(p, Buffer.concat(chunks));
          paths.set(r.id, p);
        }
        const sounds = g.sounds.flatMap((s, i) => {
          const path = s.asset.startsWith('lib:') ? starter.path(s.asset.slice(4)) : paths.get(s.asset.slice(6).toLowerCase());
          return path ? [{ path, t: starts[i]!, gain: s.gain, pitch: s.pitch, bus: s.bus }] : [];
        });
        return await engine().mix({ length: g.length ?? 1, impact: g.impact ?? 0, sounds });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
  return tools;
}
