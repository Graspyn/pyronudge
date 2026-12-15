import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ENGINE_DIR } from '@fx/api/src/compose/engine';
import { createCatalogue } from '@fx/api/src/models';
import { createStandInSoundProvider } from '@fx/api/src/models/standin';
import { createSoundEngine } from '@fx/api/src/sound/engine';
import { jsonOf, makeEnv, textOf, type TestEnv } from './helpers';

// Spec 31 over MCP: get_sound_cues, auto_sound (stand-in for ElevenLabs, stand-in cues) and set_sounds.

const real = createSoundEngine({ godotPath: 'godot', engineDir: DEFAULT_ENGINE_DIR, pythonPath: process.env.PYTHON_PATH || 'python3' });
const cues = { length: 0.9, impact: 0.3, cues: [{ t: 0.05, type: 'swing', s: 0.8, d: 0.2 }, { t: 0.3, type: 'hit', s: 1, d: 0 }] };

let env: TestEnv;
let mcp: Client;
let projectId: string;
const mkProject = async (name: string) => jsonOf(await call('create_project', { name })).id as string;
const call = async (name: string, args: Record<string, unknown> = {}) => (await mcp.callTool({ name, arguments: args })) as CallToolResult;

beforeAll(async () => {
  env = await makeEnv({ images: createCatalogue([createStandInSoundProvider()]), sound: { ...real, cues: async () => cues } });
  mcp = await env.connect();
  projectId = jsonOf(await call('create_project', { name: 'Sound' })).id;
});
afterAll(() => env.close());

describe('sound tools', () => {
  it('reads the cues, gives an effect its sound, reuses it on the next one and places sounds by hand', async () => {
    const a = jsonOf(await call('compose_effect', { projectId, name: 'Strike', archetype: 'melee_hit', element: 'fire' })).effectId;
    const c = jsonOf(await call('get_sound_cues', { effectId: a }));
    expect(c).toMatchObject({ automatic: true, impact: 0.3 });
    const auto = await call('auto_sound', { effectId: a, budgetUsd: 0.2, generate: true });
    expect(auto.isError, textOf(auto)).toBeFalsy();
    const r = jsonOf(auto);
    expect(r.picks.map((p: { type: string }) => p.type).sort()).toEqual(['hit', 'swing']);
    expect(r.costUsd).toBeGreaterThan(0);
    expect(r.version).toBe(2);
    expect(textOf(auto)).toContain(`/e/${a}`);

    const b = jsonOf(await call('compose_effect', { projectId, name: 'Strike 2', archetype: 'melee_hit', element: 'fire' })).effectId;
    const again = jsonOf(await call('auto_sound', { effectId: b }));
    expect(again.picks.every((p: { source: string }) => p.source === 'project')).toBe(true);
    expect(again.costUsd).toBe(0);

    const sound = `asset:${r.picks[0].assetId}`;
    const set = await call('set_sounds', { effectId: b, sounds: [{ asset: sound, start: 0, start_at: 'impact', bus: 'impact' }] });
    expect(set.isError, textOf(set)).toBeFalsy();
    expect(jsonOf(set).version).toBe(3);
    const many = await call('set_sounds', { effectId: b, sounds: Array.from({ length: 13 }, () => ({ asset: sound })) });
    expect(many.isError).toBe(true);
    const cuesNow = jsonOf(await call('get_sound_cues', { effectId: b }));
    expect(cuesNow).toMatchObject({ automatic: false, sounds: [{ asset: sound, start_at: 'impact' }] });
  });

  it('places the starter library by default, with no sound model', async () => {
    const free = await mkProject('Free');
    const e = jsonOf(await call('compose_effect', { projectId: free, name: 'Free', archetype: 'melee_hit', element: 'frost' })).effectId;
    const r = jsonOf(await call('auto_sound', { effectId: e }));
    expect(r.costUsd).toBe(0);
    expect(r.picks.map((p: { asset: string }) => p.asset).sort()).toEqual(['lib:hit', 'lib:swing']);
  });

  it('import_sound brings in a sound the caller made, tagged with its cue so auto_sound uses it', async () => {
    const own = await mkProject('Own sound');
    const wav = readFileSync(join(DEFAULT_ENGINE_DIR, 'sfx/boom.wav'));
    const r = await call('import_sound', {
      projectId: own, base64: wav.toString('base64'), fileName: 'my_hit.wav', cue: 'hit', model: 'my sound model',
      description: 'deep thump with a short low tail', tags: ['thump', 'low'],
    });
    expect(r.isError, textOf(r)).toBeFalsy();
    const got = jsonOf(r);
    expect(got).toMatchObject({ created: true, sound: { kind: 'sound' } });
    expect(got.use).toMatch(/^asset:/);
    const e = jsonOf(await call('compose_effect', { projectId: own, name: 'Mine', archetype: 'melee_hit', element: 'fire' })).effectId;
    const auto = jsonOf(await call('auto_sound', { effectId: e }));
    expect(auto.picks).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'hit', asset: got.use, source: 'project' })]));
    expect(auto.picks).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'swing', asset: 'lib:swing', source: 'library' })]));
    // not a sound: refused
    const bad = await call('import_sound', { projectId: own, base64: Buffer.from('not a sound at all, just text').toString('base64'), description: 'nothing at all', tags: ['x1', 'x2'] });
    expect(bad.isError).toBe(true);
    expect(textOf(bad)).toMatch(/WAV or MP3/);
  });
});
