import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CUE_TYPE_NAMES, MAX_SOUNDS, SOUND_PROMPT_END, type CueSheet } from '@fx/shared';
import { soundLibrary } from '../src/sound/library';
import { DEFAULT_ENGINE_DIR } from '../src/compose/engine';
import { createCatalogue } from '../src/models';
import { createStandInSoundProvider } from '../src/models/standin';
import { createSoundEngine, type SoundEngine } from '../src/sound/engine';
import { AI_TOKEN, asAi, call, effectsDir, makeApp, multipart, type TestApp } from './helpers';

// Spec 31: cues, auto_sound, set_sounds, make_sound with a cue, and the mixed WAV. ElevenLabs is a stand-in that
// makes tones; the cue sheet is a stand-in unless GODOT_PATH is set (then the engine's own cues are checked too).
// Preparing and mixing run the real Python mixer (engine/tools/mix_one.py).

const python = process.env.PYTHON_PATH || 'python3';
const real = createSoundEngine({ godotPath: process.env.GODOT_PATH || 'godot', engineDir: DEFAULT_ENGINE_DIR, pythonPath: python });
/** A strike: a swing before the impact, the hit and a boom on it, a twinkle after. */
const STRIKE: CueSheet = {
  length: 1.2,
  impact: 0.4,
  cues: [
    { t: 0.1, type: 'swing', s: 0.8, d: 0.25 },
    { t: 0.4, type: 'hit', s: 1, d: 0 },
    { t: 0.4, type: 'boom', s: 0.9, d: 0 },
    { t: 0.62, type: 'twinkle', s: 0.4, d: 0 },
    { t: 0.8, type: 'hit', s: 0.6, d: 0 },
  ],
};
const asked: string[] = [];
const sound: SoundEngine = { cues: async () => STRIKE, prepare: real.prepare, mix: real.mix };

let t: TestApp;
let projectId: string;
const sample = JSON.parse(readFileSync(join(effectsDir, 'samples/knight__melee_hit__team_blue.fx.json'), 'utf8'));

async function newEffect(name: string, palette = 'fire') {
  const r = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/effects`, payload: { name, graph: { ...sample, palette } } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return (r.json.effect ?? r.json).id as string;
}
const latest = async (effectId: string) => (await call(t.app, { method: 'GET', url: `/api/effects/${effectId}/versions/latest` })).json.graph;

/** Onset of the sound that starts near `at` (s) in a 16-bit mono WAV: first sample above 10 % of the window's peak. */
function onsetNear(wav: Buffer, at: number, window = 0.03): number {
  const data = wav.indexOf('data', 12, 'latin1') + 8;
  const rate = wav.readUInt32LE(24);
  const a = Math.max(0, Math.round((at - window) * rate));
  const b = Math.round((at + window) * rate);
  let peak = 0;
  for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(wav.readInt16LE(data + i * 2)));
  for (let i = a; i < b; i++) if (Math.abs(wav.readInt16LE(data + i * 2)) > peak * 0.1) return i / rate;
  return -1;
}
function peakDb(wav: Buffer): number {
  const data = wav.indexOf('data', 12, 'latin1') + 8;
  let peak = 0;
  for (let i = data; i + 1 < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
  return 20 * Math.log10(peak / 32768);
}

beforeAll(async () => {
  t = await makeApp({ catalogue: createCatalogue([createStandInSoundProvider(asked)]), aiTokens: [AI_TOKEN], generationLimitUsd: 5, sound });
  projectId = (await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'Sound' } })).json.id;
});
afterAll(() => t.close());

describe('cues and auto_sound', () => {
  it('get_sound_cues answers the cue sheet and says the effect is automatic', async () => {
    const effectId = await newEffect('Strike');
    const r = await call(t.app, { method: 'GET', url: `/api/effects/${effectId}/sound-cues` });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ length: 1.2, impact: 0.4, automatic: true, sounds: [] });
    expect(r.json.cues.map((c: { type: string }) => c.type)).toEqual(['swing', 'hit', 'boom', 'twinkle', 'hit']);
  });

  it('auto_sound on a strike makes swing and hit, places them inside the budget, and reuses them on a second effect', async () => {
    const first = await newEffect('Strike one');
    asked.length = 0;
    const r = await call(t.app, { method: 'POST', url: `/api/internal/effects/${first}/auto-sound`, headers: asAi, payload: { budgetUsd: 0.5, generate: true } });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const types = r.json.picks.map((p: { type: string }) => p.type);
    expect(types).toEqual(expect.arrayContaining(['swing', 'hit']));
    expect(r.json.picks.every((p: { reused: boolean; source: string }) => !p.reused && p.source === 'made')).toBe(true);
    expect(r.json.costUsd).toBeGreaterThan(0);
    expect(r.json.costUsd).toBeLessThanOrEqual(0.5);
    // the prompt is built from the cue type, the element and the ending
    expect(asked.find((p) => p.startsWith('heavy impact hit'))).toMatch(new RegExp(`fiery, burning.*${SOUND_PROMPT_END.replace(/\./g, '\\.')}$`));
    const g = await latest(first);
    expect(g.sounds.length).toBe(5);
    const hit = g.sounds.find((s: { start: number; bus: string }) => s.start === 0.4 && s.bus === 'impact');
    expect(hit.gain).toBeGreaterThan(0); // the snap gets the biggest punch
    const repeat = g.sounds.find((s: { start: number }) => s.start === 0.8);
    expect(Math.abs(repeat.pitch)).toBeLessThanOrEqual(1);
    // the sounds are stored trimmed to their first transient (the stand-in's 40 ms of silence are gone)
    const asset = await call(t.app, { method: 'GET', url: `/api/assets/${r.json.picks[0].assetId}` });
    expect(asset.json).toMatchObject({ kind: 'sound', origin: 'ai', mime: 'audio/wav', effectId: first });
    expect(asset.json.tags).toEqual(expect.arrayContaining([r.json.picks[0].type]));

    const second = await newEffect('Strike two');
    asked.length = 0;
    const again = await call(t.app, { method: 'POST', url: `/api/internal/effects/${second}/auto-sound`, headers: asAi, payload: { generate: true } });
    expect(again.status).toBe(201);
    expect(again.json.picks.every((p: { reused: boolean; source: string }) => p.reused && p.source === 'project')).toBe(true);
    expect(again.json.costUsd).toBe(0);
    expect(asked).toEqual([]);
  });

  it('stays inside the budget: what does not fit comes from the starter library instead', async () => {
    const p = (await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'Tight' } })).json.id;
    const r0 = await call(t.app, { method: 'POST', url: `/api/projects/${p}/effects`, payload: { name: 'x', graph: sample } });
    const effectId = (r0.json.effect ?? r0.json).id;
    const r = await call(t.app, { method: 'POST', url: `/api/internal/effects/${effectId}/auto-sound`, headers: asAi, payload: { budgetUsd: 0.0025, generate: true } });
    expect(r.status).toBe(201);
    expect(r.json.costUsd).toBeLessThanOrEqual(0.0025);
    expect(r.json.picks.some((x: { source: string }) => x.source === 'library')).toBe(true);
    expect(r.json.skipped).toEqual([]);
    // every cue type has a sound: nothing is left silent
    expect(new Set(r.json.picks.map((x: { type: string }) => x.type))).toEqual(new Set(STRIKE.cues.map((c) => c.type)));
  });

  it('by default uses the starter library before making anything: free, no sound model asked', async () => {
    const p = (await call(t.app, { method: 'POST', url: '/api/projects', payload: { name: 'Starter' } })).json.id;
    const r0 = await call(t.app, { method: 'POST', url: `/api/projects/${p}/effects`, payload: { name: 'x', graph: { ...sample, palette: 'frost' } } });
    const effectId = (r0.json.effect ?? r0.json).id;
    asked.length = 0;
    const r = await call(t.app, { method: 'POST', url: `/api/internal/effects/${effectId}/auto-sound`, headers: asAi, payload: {} });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(asked).toEqual([]);
    expect(r.json.costUsd).toBe(0);
    expect(r.json.picks).toEqual(
      expect.arrayContaining([{ type: 'hit', asset: 'lib:hit', assetId: null, source: 'library', reused: true, costUsd: 0 }]),
    );
    const g = await latest(effectId);
    expect(g.sounds.map((s: { asset: string }) => s.asset)).toEqual(['lib:swing', 'lib:hit', 'lib:boom', 'lib:twinkle', 'lib:hit']);
    // and it mixes on the server
    const mix = await call(t.app, { method: 'GET', url: `/api/effects/${effectId}/sound-mix` });
    expect(mix.status).toBe(200);
    expect(Math.abs(onsetNear(mix.body, 0.4) - 0.4)).toBeLessThanOrEqual(0.01);
  });
});

describe('the starter library', () => {
  it('has a sound for every cue type the engine derives, small, 16-bit mono WAV starting on its transient', () => {
    const lib = soundLibrary();
    expect(lib.list().map((s) => s.name).sort()).toEqual([...CUE_TYPE_NAMES].sort());
    let total = 0;
    for (const s of lib.list()) {
      const wav = lib.file(s.name)!;
      total += statSync(lib.path(s.name)!).size;
      expect(wav.subarray(8, 12).toString('latin1')).toBe('WAVE');
      expect(wav.readUInt16LE(22)).toBe(1); // mono
      expect(wav.readUInt32LE(24)).toBe(44100);
      expect(wav.readUInt16LE(34)).toBe(16);
      expect(peakDb(wav)).toBeLessThan(-2.5);
      if (!s.loop && !['charge', 'fly'].includes(s.name)) expect(onsetNear(wav, 0.01, 0.01)).toBeLessThan(0.005);
    }
    expect(total).toBeLessThan(5 * 1024 * 1024);
    expect(lib.path('../library')).toBeNull();
  });
});

describe('without any key', () => {
  it('auto_sound still places a sound on every cue, and the studio can fetch the files', async () => {
    const e = await makeApp({ aiTokens: [AI_TOKEN], sound });
    try {
      const p = (await call(e.app, { method: 'POST', url: '/api/projects', payload: { name: 'No key' } })).json.id;
      const made = await call(e.app, { method: 'POST', url: `/api/projects/${p}/effects`, payload: { name: 'k', graph: sample } });
      const effectId = (made.json.effect ?? made.json).id;
      // even when asked to make new ones, there is no sound model: the library fills in, nothing is skipped
      const r = await call(e.app, { method: 'POST', url: `/api/internal/effects/${effectId}/auto-sound`, headers: asAi, payload: { generate: true } });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json.skipped).toEqual([]);
      expect(r.json.picks.every((x: { source: string }) => x.source === 'library')).toBe(true);
      expect(r.json.sounds.length).toBe(STRIKE.cues.length);

      const list = await call(e.app, { method: 'GET', url: '/api/sound-library' });
      expect(list.json.items.length).toBeGreaterThanOrEqual(26);
      const wav = await call(e.app, { method: 'GET', url: '/api/sound-library/hit.wav' });
      expect(wav.status).toBe(200);
      expect(wav.headers['content-type']).toMatch(/audio\/wav/);
      expect(wav.body.subarray(0, 4).toString('latin1')).toBe('RIFF');
      expect((await call(e.app, { method: 'GET', url: '/api/sound-library/nope.wav' })).status).toBe(404);
      expect((await call(e.app, { method: 'GET', url: '/api/sound-library/..%2Flibrary.json' })).status).toBe(404);
    } finally {
      await e.close();
    }
  });
});

describe('set_sounds', () => {
  it('refuses a 13th entry and an asset that is not a sound, and saves a valid list', async () => {
    const effectId = await newEffect('Placed');
    const auto = await call(t.app, { method: 'POST', url: `/api/internal/effects/${effectId}/auto-sound`, headers: asAi, payload: { generate: true } });
    const asset = `asset:${auto.json.picks[0].assetId}`;
    const put = (sounds: unknown) => call(t.app, { method: 'PUT', url: `/api/internal/effects/${effectId}/sounds`, headers: asAi, payload: { sounds } });
    const many = Array.from({ length: MAX_SOUNDS + 1 }, (_, i) => ({ asset, start: i * 0.05 }));
    const r13 = await put(many);
    expect(r13.status).toBe(400);
    expect(r13.json.error.message).toMatch(/At most 12/);
    // a picture is not a sound
    const png = readFileSync(join(import.meta.dirname, '../../fixtures/flare.png'));
    const body = multipart('flare.png', png, 'image/png');
    const pic = await call(t.app, { method: 'POST', url: `/api/projects/${projectId}/assets`, payload: body.payload, headers: body.headers });
    expect(pic.status).toBe(201);
    const bad = await put([{ asset: `asset:${pic.json.asset?.id ?? pic.json.id}`, start: 0 }]);
    expect(bad.status).toBe(400);
    expect(bad.json.error.message).toMatch(/not a sound/);
    const ok = await put(many.slice(0, MAX_SOUNDS));
    expect(ok.status).toBe(201);
    expect((await latest(effectId)).sounds.length).toBe(MAX_SOUNDS);
    // starter sounds are placed by name; an unknown name is refused with the list
    expect((await put([{ asset: 'lib:hit', start: 0 }])).status).toBe(201);
    const unknown = await put([{ asset: 'lib:kazoo', start: 0 }]);
    expect(unknown.status).toBe(400);
    expect(unknown.json.error.message).toMatch(/lib:hit/);
    // an empty list is silence, and stays in the file
    expect((await put([])).status).toBe(201);
    expect((await latest(effectId)).sounds).toEqual([]);
  });
});

describe('the mixed WAV', () => {
  it('starts every sound within 10 ms of its start and peaks below 0 dBFS', async () => {
    const effectId = await newEffect('Mixed');
    const auto = await call(t.app, { method: 'POST', url: `/api/internal/effects/${effectId}/auto-sound`, headers: asAi, payload: { generate: true } });
    const [a, b] = auto.json.picks.map((p: { assetId: string }) => `asset:${p.assetId}`);
    const sounds = [
      { asset: a, start: 0.05, bus: 'whoosh' },
      { asset: b, start: 0.0, start_at: 'impact', bus: 'impact', gain: 6 },
      { asset: a, start: 0.7, pitch: 1, bus: 'sfx' },
    ];
    expect((await call(t.app, { method: 'PUT', url: `/api/internal/effects/${effectId}/sounds`, headers: asAi, payload: { sounds } })).status).toBe(201);
    const r = await call(t.app, { method: 'GET', url: `/api/effects/${effectId}/sound-mix` });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/audio\/wav/);
    const g = await latest(effectId);
    for (const at of [0.05, g.impact, 0.7]) expect(Math.abs(onsetNear(r.body, at) - at)).toBeLessThanOrEqual(0.01);
    expect(peakDb(r.body)).toBeLessThan(0);
  });
});

describe.skipIf(!process.env.GODOT_PATH)('with the engine\'s cues', () => {
  it('auto_sound on a melee strike gives at least swing and hit', async () => {
    const e = await makeApp({ catalogue: createCatalogue([createStandInSoundProvider()]), aiTokens: [AI_TOKEN], sound: real });
    try {
      const p = (await call(e.app, { method: 'POST', url: '/api/projects', payload: { name: 'Engine' } })).json.id;
      const made = await call(e.app, { method: 'POST', url: `/api/projects/${p}/effects`, payload: { name: 'Knight', graph: sample } });
      const effectId = (made.json.effect ?? made.json).id;
      const cues = await call(e.app, { method: 'GET', url: `/api/effects/${effectId}/sound-cues` });
      expect(cues.json.cues.map((c: { type: string }) => c.type)).toEqual(expect.arrayContaining(['swing', 'hit']));
      const r = await call(e.app, { method: 'POST', url: `/api/internal/effects/${effectId}/auto-sound`, headers: asAi, payload: {} });
      expect(r.status, JSON.stringify(r.json)).toBe(201);
      expect(r.json.picks.map((x: { type: string }) => x.type)).toEqual(expect.arrayContaining(['swing', 'hit']));
    } finally {
      await e.close();
    }
  });
});
