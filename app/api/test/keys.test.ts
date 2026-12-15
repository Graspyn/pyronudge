// Spec 95a: keys entered in Settings > Keys stay on this computer: encrypted with a machine key outside the data
// folder, file mode 600, never sent back (set or not, the source, the last four characters), changed only from
// loopback with the studio's header, and they count at once (generation, the Claude client, the MCP token).

import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { liveAnthropic } from '../src/anthropic';
import { createGeneration, type LiveCatalogue } from '../src/boot';
import { loadConfig } from '../src/config';
import { createKeyring, decryptKeys, type Keyring } from '../src/secrets';
import { testKey } from '../src/secrets/check';
import { makeApp, type TestApp } from './helpers';

const FAL = 'fal-test-key-1234567890abcdWXYZ';
const CLAUDE = 'sk-ant-test-0000000000000000LAST';
const WRITE = { 'x-fx-keys': '1' };

let dir: string;
const ring = (env: NodeJS.ProcessEnv = {}, envFile: string | null = null) =>
  createKeyring({ dataDir: join(dir, 'data'), env, envFile, machineKeyFile: join(dir, 'config', 'machine.key') });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fx-keys-'));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('the key store', () => {
  it('encrypts saved keys with a machine key outside the data folder, file mode 600', async () => {
    const r = ring();
    await r.set('fal', FAL);
    const file = join(dir, 'data', 'secrets', 'keys.enc.json');
    const text = await readFile(file, 'utf8');
    expect(text).not.toContain(FAL);
    expect(text).not.toContain(FAL.slice(-8));
    if (process.platform !== 'win32') {
      expect((await stat(file)).mode & 0o777).toBe(0o600);
      expect((await stat(join(dir, 'data', 'secrets'))).mode & 0o777).toBe(0o700);
      expect((await stat(join(dir, 'config', 'machine.key'))).mode & 0o777).toBe(0o600);
    }
    // the machine key is not in the data folder
    await expect(stat(join(dir, 'data', 'secrets', 'machine.key'))).rejects.toThrow();
    // a new keyring on the same computer reads it back
    expect(ring().get('fal')).toBe(FAL);
    // with another machine key it cannot be read, and says so
    const other = createKeyring({ dataDir: join(dir, 'data'), env: {}, envFile: null, machineKeyFile: join(dir, 'other.key') });
    expect(other.get('fal')).toBe('');
    expect(other.status(true).unreadable).toBe(true);
    expect(() => decryptKeys(Buffer.alloc(32), text)).toThrow();
  });

  it('lets .env and the environment win, and says which source is in use', async () => {
    const envFile = join(dir, '.env');
    await import('node:fs/promises').then((f) => f.writeFile(envFile, `FAL_KEY=${FAL}\n`));
    const fromFile = ring({ FAL_KEY: FAL }, envFile);
    expect(fromFile.source('fal')).toBe('env-file');
    const fromShell = ring({ FAL_AI_KEY: 'shell-key-000000000000' }, envFile);
    expect(fromShell.source('fal')).toBe('environment');
    expect(fromShell.get('fal')).toBe('shell-key-000000000000');
    const s = fromShell.status(true).keys.find((k) => k.name === 'fal')!;
    expect(s).toMatchObject({ set: true, source: 'environment', envName: 'FAL_AI_KEY', savedButOverridden: true, last4: '0000' });
    expect(ring().source('fal')).toBe('settings');
    expect(ring().source('elevenlabs')).toBe('none');
  });

  it('takes every known key out of a text', () => {
    const r = ring({ ANTHROPIC_API_KEY: CLAUDE });
    expect(r.redact(`refused ${CLAUDE} and ${FAL}`)).toBe('refused [key hidden] and [key hidden]');
  });

  it('removes a key', async () => {
    const r = ring();
    await r.remove('fal');
    expect(r.get('fal')).toBe('');
    expect(ring().get('fal')).toBe('');
  });
});

describe('keys count at once', () => {
  it('generation follows a saved fal key', async () => {
    const r = ring();
    const cfg = loadConfig({ DATA_DIR: join(dir, 'data') });
    const { catalogue } = createGeneration(cfg, {}, r);
    const live = catalogue as LiveCatalogue;
    expect(live.available()).toBe(false);
    await r.set('fal', FAL);
    expect(live.available()).toBe(true);
    await r.remove('fal');
    expect(live.available()).toBe(false);
  });

  it('generation follows a saved Gemini or OpenAI key, each to its own provider', async () => {
    const r = ring();
    const cfg = loadConfig({ DATA_DIR: join(dir, 'data-direct') });
    const live = createGeneration(cfg, {}, r).catalogue as LiveCatalogue;
    expect(live.available()).toBe(false);
    await r.set('gemini', FAL);
    expect(live.available()).toBe(true);
    expect(live.provider('gemini')?.label).toBe('Google Gemini');
    expect(live.provider('openai')).toBeUndefined();
    await r.set('openai', CLAUDE);
    expect(live.provider('openai')?.label).toBe('OpenAI');
    await r.remove('gemini');
    await r.remove('openai');
    expect(live.available()).toBe(false);
  });

  it('the Claude client follows a saved key, and sends a saved key to the public API', async () => {
    const r = ring();
    const client = liveAnthropic(r, {});
    expect(client()).toBeNull();
    await r.set('anthropic', CLAUDE);
    const c = client();
    expect(c?.apiKey).toBe(CLAUDE);
    expect(c?.baseURL).toBe('https://api.anthropic.com');
    expect(client()).toBe(c);
    await r.remove('anthropic');
    expect(client()).toBeNull();
  });
});

describe('the Test button', () => {
  const answer = (status: number, body = '') => async () => new Response(body, { status });
  it('says what the provider said, never the key', async () => {
    const redact = (t: string) => t.split(FAL).join('[key hidden]');
    expect(await testKey('fal', FAL, { fetch: answer(200), redact })).toMatchObject({ ok: true });
    expect(await testKey('fal', FAL, { fetch: answer(401), redact })).toMatchObject({ ok: false, message: expect.stringMatching(/refused/) });
    expect((await testKey('elevenlabs', FAL, { fetch: answer(401, '{"detail":{"status":"missing_permissions"}}'), redact })).ok).toBe(true);
    // Google answers 400 for a wrong key
    expect((await testKey('gemini', FAL, { fetch: answer(400, '{"error":{"message":"API key not valid.","status":"INVALID_ARGUMENT"}}'), redact })).ok).toBe(false);
    expect(await testKey('gemini', FAL, { fetch: answer(200), redact })).toMatchObject({ ok: true, message: expect.stringMatching(/billing/) });
    expect(await testKey('openai', FAL, { fetch: answer(401), redact })).toMatchObject({ ok: false, message: expect.stringMatching(/refused/) });
    const broken = await testKey('fal', FAL, {
      fetch: async () => {
        throw new Error(`connect failed for ${FAL}`);
      },
      redact,
    });
    expect(broken.ok).toBe(false);
    expect(broken.message).not.toContain(FAL);
    expect((await testKey('mcpToken', 'short-token', { redact })).ok).toBe(false);
    expect((await testKey('anthropic', '', { redact })).message).toBe('No key is set.');
  });

  it('sends the key only to the provider, in its header', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const f = async (url: string, init?: RequestInit) => {
      seen.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()) });
      return new Response('{}', { status: 200 });
    };
    await testKey('anthropic', CLAUDE, { fetch: f, redact: (t) => t });
    await testKey('fal', FAL, { fetch: f, redact: (t) => t });
    await testKey('elevenlabs', FAL, { fetch: f, redact: (t) => t });
    await testKey('gemini', FAL, { fetch: f, redact: (t) => t });
    await testKey('openai', FAL, { fetch: f, redact: (t) => t });
    expect(seen.map((s) => new URL(s.url).host)).toEqual([
      'api.anthropic.com', 'api.fal.ai', 'api.elevenlabs.io', 'generativelanguage.googleapis.com', 'api.openai.com',
    ]);
    expect(seen[0]!.headers['x-api-key']).toBe(CLAUDE);
    expect(seen[1]!.headers.authorization).toBe(`Key ${FAL}`);
    expect(seen[2]!.headers['xi-api-key']).toBe(FAL);
    expect(seen[3]!.headers['x-goog-api-key']).toBe(FAL);
    expect(seen[4]!.headers.authorization).toBe(`Bearer ${FAL}`);
    expect(seen.every((s) => !s.url.includes(CLAUDE) && !s.url.includes(FAL))).toBe(true);
  });
});

describe('Settings > Keys over HTTP', () => {
  let t: TestApp;
  let r: Keyring;
  const fetched: string[] = [];
  beforeAll(async () => {
    r = createKeyring({ dataDir: join(dir, 'routes'), env: {}, envFile: null, machineKeyFile: join(dir, 'config', 'machine.key') });
    t = await makeApp({
      keyring: r,
      keysFetch: async (url) => (fetched.push(url), new Response('{}', { status: 200 })),
    });
  });
  afterAll(async () => {
    await t.close();
  });

  it('saves, shows only set, source and the last four characters, tests and removes', async () => {
    const empty = await t.app.inject({ url: '/api/settings/keys' });
    expect(empty.statusCode).toBe(200);
    expect(empty.headers['cache-control']).toBe('no-store');
    expect(empty.json().keys.map((k: { name: string; set: boolean }) => [k.name, k.set])).toEqual([
      ['anthropic', false], ['fal', false], ['gemini', false], ['openai', false], ['elevenlabs', false], ['mcpToken', false],
    ]);
    const put = await t.app.inject({ method: 'PUT', url: '/api/settings/keys/fal', headers: WRITE, payload: { value: FAL } });
    expect(put.statusCode).toBe(200);
    expect(put.body).not.toContain(FAL);
    expect(put.json().keys.find((k: { name: string }) => k.name === 'fal')).toMatchObject({ set: true, source: 'settings', last4: 'WXYZ' });
    expect(r.get('fal')).toBe(FAL);
    const get = await t.app.inject({ url: '/api/settings/keys' });
    expect(get.body).not.toContain(FAL.slice(0, -4));
    const test = await t.app.inject({ method: 'POST', url: '/api/settings/keys/fal/test', headers: WRITE });
    expect(test.json()).toMatchObject({ ok: true });
    expect(fetched.at(-1)).toMatch(/^https:\/\/api\.fal\.ai\//);
    const del = await t.app.inject({ method: 'DELETE', url: '/api/settings/keys/fal', headers: WRITE });
    expect(del.json().keys.find((k: { name: string }) => k.name === 'fal').set).toBe(false);
  });

  it('refuses keys that are not keys, and unknown names', async () => {
    const bad = await t.app.inject({ method: 'PUT', url: '/api/settings/keys/fal', headers: WRITE, payload: { value: 'two words here' } });
    expect(bad.statusCode).toBe(400);
    expect((await t.app.inject({ method: 'PUT', url: '/api/settings/keys/nope', headers: WRITE, payload: { value: FAL } })).statusCode).toBe(400);
  });

  it('answers only to this computer and the studio itself', async () => {
    const put = (o: { headers?: Record<string, string>; remoteAddress?: string }) =>
      t.app.inject({ method: 'PUT', url: '/api/settings/keys/fal', payload: { value: FAL }, ...o });
    expect((await put({ headers: WRITE, remoteAddress: '192.168.1.20' })).statusCode).toBe(403);
    expect((await t.app.inject({ url: '/api/settings/keys', remoteAddress: '10.0.0.5' })).statusCode).toBe(403);
    // a page on another site: its Origin, or a name that was rebound to 127.0.0.1
    expect((await put({ headers: { ...WRITE, origin: 'https://evil.example' } })).statusCode).toBe(403);
    expect((await put({ headers: { ...WRITE, host: 'evil.example:3001' } })).statusCode).toBe(403);
    expect((await put({ headers: { ...WRITE, 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(403);
    expect((await put({ headers: { ...WRITE, 'x-forwarded-for': '203.0.113.9' } })).statusCode).toBe(403);
    // without the studio's header
    const plain = await put({});
    expect(plain.statusCode).toBe(403);
    expect(plain.json().error.code).toBe('keys_header_missing');
    expect(r.get('fal')).toBe('');
    // the studio through its dev proxy
    expect((await put({ headers: { ...WRITE, origin: 'http://127.0.0.1:5173', host: '127.0.0.1:5173' } })).statusCode).toBe(200);
    expect((await put({ headers: { ...WRITE, origin: 'http://localhost:5173', host: 'localhost:3001' } })).statusCode).toBe(200);
  });

  it('makes an MCP token, shows it once, and /mcp takes it at once', async () => {
    expect((await t.app.inject({ method: 'POST', url: '/mcp', payload: {} })).statusCode).toBe(404);
    const made = await t.app.inject({ method: 'POST', url: '/api/settings/keys/mcpToken/generate', headers: WRITE });
    const { token, status } = made.json();
    expect(token).toMatch(/^[\w-]{40,}$/);
    expect(status.keys.find((k: { name: string }) => k.name === 'mcpToken')).toMatchObject({ set: true, source: 'settings', last4: token.slice(-4) });
    expect((await t.app.inject({ url: '/api/settings/keys' })).body).not.toContain(token);
    const wrong = await t.app.inject({ method: 'POST', url: '/mcp', headers: { authorization: 'Bearer nope' }, payload: {} });
    expect(wrong.statusCode).toBe(401);
    const init = await t.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    });
    expect(init.statusCode).toBe(200);
    expect((await t.app.inject({ url: '/api/mcp/status' })).json().setup.httpUrl).toBeNull();
    await r.remove('mcpToken');
    expect((await t.app.inject({ method: 'POST', url: '/mcp', headers: { authorization: `Bearer ${token}` }, payload: {} })).statusCode).toBe(404);
  });
});
